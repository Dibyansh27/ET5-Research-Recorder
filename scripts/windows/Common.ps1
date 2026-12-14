Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

$script:Et5HardwareId = '2104:0313'
$script:Et5VidPidPattern = '(?i)^USB\\VID_2104&PID_0313\\'
$script:AppDataRoot = Join-Path $env:LOCALAPPDATA 'ET5ResearchRecorder'
$script:ProgramDataRoot = Join-Path $env:ProgramData 'ET5ResearchRecorder'
$script:RuntimeStatePath = Join-Path $script:AppDataRoot 'runtime-state.json'
$script:WindowsServiceStatePath = Join-Path $script:ProgramDataRoot 'windows-services.json'

function Get-ProjectRoot {
    return [System.IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..\..'))
}

function Initialize-Et5LocalDirectories {
    foreach ($path in @($script:AppDataRoot, (Join-Path $script:AppDataRoot 'logs'))) {
        if (-not (Test-Path -LiteralPath $path)) {
            New-Item -ItemType Directory -Path $path -Force | Out-Null
        }
    }
}

function Write-Step([string]$Message) {
    Write-Host "[....] $Message" -ForegroundColor Cyan
}

function Write-Pass([string]$Message) {
    Write-Host "[PASS] $Message" -ForegroundColor Green
}

function Write-Warn([string]$Message) {
    Write-Host "[WARN] $Message" -ForegroundColor Yellow
}

function Write-Fail([string]$Message) {
    Write-Host "[FAIL] $Message" -ForegroundColor Red
}

function Get-Et5Config {
    $configPath = Join-Path (Get-ProjectRoot) 'config\device.json'
    if (-not (Test-Path -LiteralPath $configPath)) {
        throw "Configuration is missing: $configPath. Run SETUP_FIRST.cmd."
    }

    $config = Get-Content -LiteralPath $configPath -Raw | ConvertFrom-Json
    foreach ($required in @('distro', 'hardwareId', 'repositoryUrl', 'repositoryCommit', 'windowsNodeVersion', 'windowsNodeSha256', 'webSocketUrl', 'applicationUrl', 'healthUrl')) {
        if (-not ($config.PSObject.Properties.Name -contains $required) -or [string]::IsNullOrWhiteSpace([string]$config.$required)) {
            throw "Configuration field '$required' is missing or empty in $configPath."
        }
    }

    if ([string]$config.hardwareId -ne $script:Et5HardwareId) {
        throw "Only Tobii Eye Tracker 5 runtime hardware ID $script:Et5HardwareId is supported."
    }
    if (-not ([string]$config.webSocketUrl).StartsWith('ws://127.0.0.1:', [System.StringComparison]::OrdinalIgnoreCase)) {
        throw 'webSocketUrl must use loopback (ws://127.0.0.1:...).'
    }
    if (-not ([string]$config.applicationUrl).StartsWith('http://127.0.0.1:', [System.StringComparison]::OrdinalIgnoreCase)) {
        throw 'applicationUrl must use loopback (http://127.0.0.1:...).'
    }
    return $config
}

function Get-UsbipdExecutable {
    $command = Get-Command usbipd.exe -ErrorAction SilentlyContinue
    if ($null -ne $command) {
        return $command.Source
    }

    $installedPath = Join-Path $env:ProgramFiles 'usbipd-win\usbipd.exe'
    if (Test-Path -LiteralPath $installedPath) {
        return $installedPath
    }
    throw 'usbipd-win is not installed. Run SETUP_FIRST.cmd.'
}

function Get-UsbipdVersion {
    $usbipd = Get-UsbipdExecutable
    $raw = (& $usbipd --version 2>&1 | Out-String).Trim()
    if ($LASTEXITCODE -ne 0 -or $raw -notmatch '^(\d+)\.(\d+)\.(\d+)') {
        throw "Could not determine usbipd-win version. Output: $raw"
    }
    return [version]("{0}.{1}.{2}" -f $Matches[1], $Matches[2], $Matches[3])
}

function Get-Et5Device {
    param(
        [Parameter(Mandatory = $false)]
        [AllowEmptyString()]
        [string]$Serial = ''
    )

    $usbipd = Get-UsbipdExecutable
    $rawState = (& $usbipd state 2>&1 | Out-String)
    if ($LASTEXITCODE -ne 0) {
        throw "usbipd could not read USB state: $rawState"
    }

    try {
        $state = $rawState | ConvertFrom-Json
    } catch {
        throw "usbipd returned invalid JSON state: $($_.Exception.Message)"
    }

    # usbipd can retain an unplugged/pending record with the correct InstanceId
    # but a null BusId. That record is useful to usbipd for persistence, but it
    # is not attachable and must never be returned as a connected ET5.
    $matches = @($state.Devices | Where-Object {
        [string]$_.InstanceId -match $script:Et5VidPidPattern -and
        -not [string]::IsNullOrWhiteSpace([string]$_.BusId)
    })
    if (-not [string]::IsNullOrWhiteSpace($Serial)) {
        $serialPattern = '(?i)\\' + [regex]::Escape($Serial) + '$'
        $matches = @($matches | Where-Object { [string]$_.InstanceId -match $serialPattern })
    }

    if ($matches.Count -eq 0) {
        if ([string]::IsNullOrWhiteSpace($Serial)) {
            throw "No connected Tobii Eye Tracker 5 ($script:Et5HardwareId) was found."
        }
        throw "Tobii Eye Tracker 5 serial '$Serial' is not connected."
    }
    if ($matches.Count -gt 1) {
        throw 'Multiple Tobii Eye Tracker 5 devices are connected. Put the required serial in config\device.json.'
    }
    return $matches[0]
}

function Get-SerialFromInstanceId([string]$InstanceId) {
    $match = [regex]::Match($InstanceId, '\\([^\\]+)$')
    if (-not $match.Success) {
        return ''
    }
    return $match.Groups[1].Value
}

function Test-IsAdministrator {
    $identity = [Security.Principal.WindowsIdentity]::GetCurrent()
    $principal = New-Object Security.Principal.WindowsPrincipal($identity)
    return $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
}

function Quote-PowerShellArgument([string]$Value) {
    if ($Value.Contains('"')) {
        throw 'Paths and arguments containing a double quote are not supported.'
    }
    return '"' + $Value + '"'
}

function Invoke-ElevatedPowerShell {
    param(
        [Parameter(Mandatory = $true)][string]$ScriptPath,
        [Parameter(Mandatory = $false)][string[]]$Arguments = @()
    )

    $parts = @('-NoLogo', '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', (Quote-PowerShellArgument $ScriptPath))
    foreach ($argument in $Arguments) {
        $parts += Quote-PowerShellArgument $argument
    }
    $process = Start-Process -FilePath 'powershell.exe' -Verb RunAs -Wait -PassThru -ArgumentList ($parts -join ' ')
    if ($process.ExitCode -ne 0) {
        throw "Administrator helper failed with exit code $($process.ExitCode)."
    }
}

function Get-WslDistributionNames {
    $output = @(& wsl.exe --list --quiet 2>$null)
    return @($output | ForEach-Object { ([string]$_ -replace "`0", '').Trim() } | Where-Object { $_ })
}

function Get-WslHostStorageInfo([string]$Distro) {
    $lxssRoot = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Lxss'
    if (-not (Test-Path -LiteralPath $lxssRoot)) {
        return $null
    }

    $entry = @(Get-ChildItem -LiteralPath $lxssRoot -ErrorAction SilentlyContinue |
        ForEach-Object { Get-ItemProperty -LiteralPath $_.PSPath } |
        Where-Object { [string]$_.DistributionName -eq $Distro } |
        Select-Object -First 1)
    if ($entry.Count -eq 0 -or [string]::IsNullOrWhiteSpace([string]$entry[0].BasePath)) {
        return $null
    }

    $basePath = [Environment]::ExpandEnvironmentVariables([string]$entry[0].BasePath)
    $volume = [System.IO.Path]::GetPathRoot([System.IO.Path]::GetFullPath($basePath)).TrimEnd('\')
    if ($volume -notmatch '^[A-Za-z]:$') {
        return $null
    }

    $escapedVolume = $volume.Replace("'", "''")
    $disk = Get-CimInstance Win32_LogicalDisk -Filter "DeviceID='$escapedVolume'" -ErrorAction SilentlyContinue
    if ($null -eq $disk) {
        return $null
    }

    return [pscustomobject]@{
        Distro = $Distro
        BasePath = $basePath
        Volume = $volume
        FreeBytes = [long]$disk.FreeSpace
        FreeGiB = [math]::Round(([long]$disk.FreeSpace / 1GB), 2)
    }
}

function Assert-WslHostFreeSpace {
    param(
        [Parameter(Mandatory = $true)][string]$Distro,
        [double]$MinimumFreeGiB = 2,
        [double]$WarningFreeGiB = 10
    )

    $storage = Get-WslHostStorageInfo -Distro $Distro
    if ($null -eq $storage) {
        return
    }

    if ($storage.FreeBytes -lt ($MinimumFreeGiB * 1GB)) {
        throw "WSL storage volume $($storage.Volume) is critically full ($($storage.FreeGiB) GiB free). '$Distro' is stored under $($storage.BasePath). Free at least 10 GiB on $($storage.Volume) (prefer 15-20 GiB), then retry. Do not delete ext4.vhdx or unregister Ubuntu."
    }
    if ($storage.FreeBytes -lt ($WarningFreeGiB * 1GB)) {
        Write-Warn "WSL storage volume $($storage.Volume) has only $($storage.FreeGiB) GiB free. Keep at least 10 GiB free to avoid corrupt or failed acquisitions."
    }
}

function Assert-WslReady([string]$Distro) {
    if (-not (Get-Command wsl.exe -ErrorAction SilentlyContinue)) {
        throw 'WSL is not installed. Run SETUP_FIRST.cmd.'
    }
    if ((Get-WslDistributionNames) -notcontains $Distro) {
        throw "WSL distribution '$Distro' is not installed or has not completed first-launch setup."
    }

    $kernel = ((& wsl.exe -d $Distro -- uname -r 2>&1 | Out-String) -replace "`0", '').Trim()
    if ($LASTEXITCODE -ne 0 -or $kernel -notmatch '(?i)microsoft.*WSL2|microsoft-standard-WSL2') {
        throw "'$Distro' is not a working WSL2 distribution. Kernel output: $kernel"
    }
    return $kernel
}

function Convert-ToWslPath {
    param(
        [Parameter(Mandatory = $true)][string]$Distro,
        [Parameter(Mandatory = $true)][string]$WindowsPath
    )
    # Native WSL argument forwarding can consume backslashes as escapes. A
    # drive path written with forward slashes remains one argument, including
    # when the project path contains spaces.
    $normalizedWindowsPath = [System.IO.Path]::GetFullPath($WindowsPath).Replace('\', '/')
    $converted = (& wsl.exe -d $Distro -- wslpath -a -u $normalizedWindowsPath 2>&1 | Out-String).Trim()
    if ($LASTEXITCODE -ne 0 -or [string]::IsNullOrWhiteSpace($converted)) {
        throw "Could not convert Windows path to WSL path: $WindowsPath"
    }
    return $converted
}

function Test-TcpPort {
    param(
        [string]$HostName = '127.0.0.1',
        [int]$Port,
        [int]$TimeoutMilliseconds = 700
    )
    $client = New-Object System.Net.Sockets.TcpClient
    try {
        $task = $client.ConnectAsync($HostName, $Port)
        if (-not $task.Wait($TimeoutMilliseconds)) {
            return $false
        }
        return $client.Connected
    } catch {
        return $false
    } finally {
        $client.Dispose()
    }
}

function Wait-TcpPort {
    param(
        [string]$HostName = '127.0.0.1',
        [int]$Port,
        [int]$TimeoutSeconds = 30
    )
    $deadline = [DateTime]::UtcNow.AddSeconds($TimeoutSeconds)
    do {
        if (Test-TcpPort -HostName $HostName -Port $Port) {
            return $true
        }
        Start-Sleep -Milliseconds 500
    } while ([DateTime]::UtcNow -lt $deadline)
    return $false
}

function Get-HttpHealth([string]$HealthUrl) {
    try {
        return Invoke-RestMethod -Uri $HealthUrl -Method Get -TimeoutSec 3
    } catch {
        return $null
    }
}

function Wait-RecorderHealth {
    param(
        [string]$HealthUrl,
        [int]$TimeoutSeconds = 45,
        [switch]$RequireDaemon,
        [switch]$RequireSample
    )
    $deadline = [DateTime]::UtcNow.AddSeconds($TimeoutSeconds)
    do {
        $health = Get-HttpHealth -HealthUrl $HealthUrl
        if ($null -ne $health -and $health.ok -eq $true) {
            $daemonReady = (-not $RequireDaemon -or $health.daemon_connected -eq $true)
            $sampleReady = (-not $RequireSample -or $health.sample_received -eq $true)
            if ($daemonReady -and $sampleReady) {
                return $health
            }
        }
        Start-Sleep -Milliseconds 750
    } while ([DateTime]::UtcNow -lt $deadline)
    return $null
}

function Get-WindowsNode22 {
    param([Parameter(Mandatory = $false)][string]$RequiredVersion = '')

    $candidates = @()
    if (-not [string]::IsNullOrWhiteSpace($RequiredVersion)) {
        $bundledPath = Join-Path $script:AppDataRoot "runtime\node-v$RequiredVersion-win-x64\node.exe"
        $candidates += $bundledPath
    }
    $command = Get-Command node.exe -ErrorAction SilentlyContinue
    if ($null -ne $command) {
        $candidates += $command.Source
    }

    foreach ($candidate in @($candidates | Select-Object -Unique)) {
        if (-not (Test-Path -LiteralPath $candidate -PathType Leaf)) { continue }
        $versionText = (& $candidate --version 2>&1 | Out-String).Trim()
        if ($LASTEXITCODE -ne 0 -or $versionText -notmatch '^v(\d+)\.(\d+)\.(\d+)$') { continue }
        if (-not [string]::IsNullOrWhiteSpace($RequiredVersion)) {
            if ($versionText -ne "v$RequiredVersion") { continue }
        } elseif ([int]$Matches[1] -lt 22) {
            continue
        }
        return [pscustomobject]@{ Path = $candidate; Version = $versionText }
    }
    return $null
}

function Install-Et5WindowsNode {
    param(
        [Parameter(Mandatory = $true)][string]$Version,
        [Parameter(Mandatory = $true)][string]$Sha256
    )

    if ($Version -notmatch '^\d+\.\d+\.\d+$') {
        throw "Invalid pinned Windows Node version: $Version"
    }
    if ($Sha256 -notmatch '^[a-fA-F0-9]{64}$') {
        throw 'The pinned Windows Node SHA-256 value is invalid.'
    }

    Initialize-Et5LocalDirectories
    $existing = Get-WindowsNode22 -RequiredVersion $Version
    $expectedRoot = [System.IO.Path]::GetFullPath((Join-Path $script:AppDataRoot "runtime\node-v$Version-win-x64"))
    if ($null -ne $existing -and [System.IO.Path]::GetFullPath((Split-Path -Parent $existing.Path)) -eq $expectedRoot) {
        return $existing
    }

    $runtimeRoot = [System.IO.Path]::GetFullPath((Join-Path $script:AppDataRoot 'runtime'))
    $downloadRoot = [System.IO.Path]::GetFullPath((Join-Path $script:AppDataRoot 'downloads'))
    foreach ($directory in @($runtimeRoot, $downloadRoot)) {
        if (-not (Test-Path -LiteralPath $directory)) {
            New-Item -ItemType Directory -Path $directory -Force | Out-Null
        }
    }

    $archiveName = "node-v$Version-win-x64.zip"
    $archivePath = Join-Path $downloadRoot $archiveName
    $downloadUrl = "https://nodejs.org/dist/v$Version/$archiveName"
    $archiveValid = $false
    if (Test-Path -LiteralPath $archivePath -PathType Leaf) {
        $archiveValid = ((Get-FileHash -LiteralPath $archivePath -Algorithm SHA256).Hash -eq $Sha256)
    }
    if (-not $archiveValid) {
        Write-Step "Downloading official pinned Windows Node.js v$Version..."
        [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
        Invoke-WebRequest -UseBasicParsing -Uri $downloadUrl -OutFile $archivePath
    }
    $actualHash = (Get-FileHash -LiteralPath $archivePath -Algorithm SHA256).Hash.ToLowerInvariant()
    if ($actualHash -ne $Sha256.ToLowerInvariant()) {
        throw "Windows Node archive checksum mismatch. Expected $Sha256 but received $actualHash."
    }

    $stagingRoot = [System.IO.Path]::GetFullPath((Join-Path $runtimeRoot ('.node-staging-' + [guid]::NewGuid().ToString('N'))))
    if (-not $stagingRoot.StartsWith($runtimeRoot + [System.IO.Path]::DirectorySeparatorChar, [System.StringComparison]::OrdinalIgnoreCase)) {
        throw 'Refusing an unsafe runtime staging path.'
    }
    New-Item -ItemType Directory -Path $stagingRoot | Out-Null
    try {
        Expand-Archive -LiteralPath $archivePath -DestinationPath $stagingRoot
        $extractedRoot = Join-Path $stagingRoot "node-v$Version-win-x64"
        $extractedNode = Join-Path $extractedRoot 'node.exe'
        if (-not (Test-Path -LiteralPath $extractedNode -PathType Leaf)) {
            throw 'The official Node archive did not contain the expected node.exe.'
        }
        $extractedVersion = (& $extractedNode --version 2>&1 | Out-String).Trim()
        if ($LASTEXITCODE -ne 0 -or $extractedVersion -ne "v$Version") {
            throw "Extracted Node version was '$extractedVersion', expected v$Version."
        }
        if (Test-Path -LiteralPath $expectedRoot) {
            $backupRoot = "$expectedRoot.invalid-$(Get-Date -Format 'yyyyMMdd-HHmmss')"
            Move-Item -LiteralPath $expectedRoot -Destination $backupRoot
            Write-Warn "Preserved the previous invalid runtime at $backupRoot"
        }
        Move-Item -LiteralPath $extractedRoot -Destination $expectedRoot
    } finally {
        if (Test-Path -LiteralPath $stagingRoot) {
            Remove-Item -LiteralPath $stagingRoot -Recurse -Force
        }
    }

    $installed = Get-WindowsNode22 -RequiredVersion $Version
    if ($null -eq $installed) {
        throw 'Pinned Windows Node installation did not validate.'
    }
    return $installed
}

function Convert-ToProcessArgument([string]$Value) {
    if ($Value.Contains('"')) {
        throw 'Arguments containing a double quote are not supported.'
    }
    return '"' + $Value + '"'
}

function Save-RuntimeState([object]$State) {
    Initialize-Et5LocalDirectories
    $State | ConvertTo-Json -Depth 6 | Set-Content -LiteralPath $script:RuntimeStatePath -Encoding UTF8
}

function Get-RuntimeState {
    if (-not (Test-Path -LiteralPath $script:RuntimeStatePath)) {
        return $null
    }
    try {
        return Get-Content -LiteralPath $script:RuntimeStatePath -Raw | ConvertFrom-Json
    } catch {
        Write-Warn "Runtime state is unreadable: $script:RuntimeStatePath"
        return $null
    }
}

function Remove-RuntimeState {
    if (Test-Path -LiteralPath $script:RuntimeStatePath) {
        Remove-Item -LiteralPath $script:RuntimeStatePath -Force
    }
}

function Get-SystemServiceState {
    param([string]$Distro, [string]$ServiceName)
    $output = (& wsl.exe -d $Distro -u root -- systemctl is-active $ServiceName 2>&1 | Out-String).Trim()
    return [pscustomobject]@{ Active = ($LASTEXITCODE -eq 0 -and $output -eq 'active'); Text = $output }
}

function Invoke-WslSystemctl {
    param([string]$Distro, [ValidateSet('start', 'stop', 'restart', 'reset-failed')][string]$Action, [string]$ServiceName)
    $output = (& wsl.exe -d $Distro -u root -- systemctl $Action $ServiceName 2>&1 | Out-String).Trim()
    if ($LASTEXITCODE -ne 0) {
        throw "systemctl $Action $ServiceName failed: $output"
    }
}

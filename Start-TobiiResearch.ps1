[CmdletBinding()]
param([switch]$NoBrowser)

$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'scripts\windows\Common.ps1')

Initialize-Et5LocalDirectories
$logPath = Join-Path (Join-Path $script:AppDataRoot 'logs') ("start-{0}.log" -f (Get-Date -Format 'yyyyMMdd-HHmmss'))
$launcherMutex = New-Object System.Threading.Mutex($false, 'Local\ET5ResearchRecorderLauncher')
$hasMutex = $false
$transcriptStarted = $false
$keepAlive = $null
$nodeProcess = $null
$config = $null
$device = $null
$detectedSerial = ''
$usbipd = $null
$attachedThisRun = $false
$preparedWindowsServices = $false
$nodeMode = ''
$wslReady = $false
$daemonStarted = $false

function Invoke-AttachEt5([string]$Usbipd, [string]$Distro, [object]$Device) {
    $busId = [string]$Device.BusId
    if ([string]::IsNullOrWhiteSpace($busId)) {
        return [pscustomobject]@{
            ExitCode = 2
            Output = 'The ET5 has no current BUSID. Unplug only the tracker, wait five seconds, reconnect it, and retry START.'
        }
    }
    $savedPreference = $ErrorActionPreference
    try {
        $ErrorActionPreference = 'Continue'
        $output = (& $Usbipd attach --wsl $Distro --busid $busId 2>&1 | Out-String).Trim()
        $code = $LASTEXITCODE
    } finally {
        $ErrorActionPreference = $savedPreference
    }
    return [pscustomobject]@{ ExitCode = $code; Output = $output }
}

function Stop-TrackedProcess([AllowNull()][System.Diagnostics.Process]$Process) {
    if ($null -ne $Process -and -not $Process.HasExited) {
        try { Stop-Process -Id $Process.Id -Force -ErrorAction SilentlyContinue } catch { }
    }
}

try {
    $hasMutex = $launcherMutex.WaitOne(0)
    if (-not $hasMutex) {
        throw 'Another START or STOP operation is already running.'
    }
    Start-Transcript -LiteralPath $logPath -Force | Out-Null
    $transcriptStarted = $true

    Write-Host ''
    Write-Host 'ET5 Research Recorder - starting' -ForegroundColor White
    Write-Host '================================' -ForegroundColor White

    $config = Get-Et5Config
    $priorRuntimeState = Get-RuntimeState
    $existingHealth = Get-HttpHealth -HealthUrl ([string]$config.healthUrl)
    if ($null -ne $existingHealth -and $existingHealth.ok -eq $true -and $existingHealth.daemon_connected -eq $true -and $existingHealth.sample_received -eq $true) {
        Write-Pass 'Recorder is already running and connected to the tracker.'
        if (-not $NoBrowser) { Start-Process ([string]$config.applicationUrl) }
        exit 0
    }
    if ($null -ne $priorRuntimeState) {
        throw 'An incomplete prior launcher state exists. Run STOP_EYE_TRACKER.cmd once before START so it can safely recover services, USB attachment, and tracked processes.'
    }

    $usbipd = Get-UsbipdExecutable
    $usbipdVersion = Get-UsbipdVersion
    if ($usbipdVersion.Major -lt 5) {
        throw "usbipd-win $usbipdVersion is too old. Run SETUP_FIRST.cmd to install version 5 or newer."
    }
    Write-Pass "usbipd-win $usbipdVersion"

    Assert-WslHostFreeSpace -Distro ([string]$config.distro)
    $kernel = Assert-WslReady -Distro ([string]$config.distro)
    $wslReady = $true
    Write-Pass "WSL2 $kernel"

    Write-Step 'Keeping the WSL2 VM alive while the USB device is attached...'
    $keepAlive = Start-Process -FilePath 'wsl.exe' -ArgumentList @(
        '-d', [string]$config.distro, '--', 'sleep', 'infinity'
    ) -WindowStyle Hidden -PassThru
    Start-Sleep -Milliseconds 800
    if ($keepAlive.HasExited) {
        throw 'WSL keepalive exited before USB attachment. Open Ubuntu once and rerun START.'
    }

    Write-Step 'Waiting for the reconnected ET5 to receive a current USB BUSID...'
    $device = $null
    $deviceError = $null
    $deviceDeadline = [DateTime]::UtcNow.AddSeconds(15)
    do {
        try {
            $device = Get-Et5Device -Serial ([string]$config.serial)
            break
        } catch {
            $deviceError = $_
            Start-Sleep -Milliseconds 500
        }
    } while ([DateTime]::UtcNow -lt $deviceDeadline)
    if ($null -eq $device) {
        if ($null -ne $deviceError) { throw $deviceError }
        throw 'The ET5 did not receive a current USB BUSID. Unplug only the tracker, wait five seconds, reconnect it, and retry START.'
    }
    $detectedSerial = Get-SerialFromInstanceId ([string]$device.InstanceId)
    if ([string]::IsNullOrWhiteSpace($detectedSerial)) {
        throw 'The ET5 USB instance did not expose a serial number; refusing an unidentifiable research session.'
    }
    Write-Pass "ET5 detected: serial $detectedSerial, current BUSID $($device.BusId)"

    if ($null -eq $device.PersistedGuid) {
        Write-Step 'The tracker needs its one-time administrator binding.'
        $prepareScript = Join-Path $PSScriptRoot 'scripts\windows\Prepare-Device-Admin.ps1'
        Invoke-ElevatedPowerShell -ScriptPath $prepareScript -Arguments @(
            '-HardwareId', [string]$config.hardwareId,
            '-Serial', [string]$config.serial
        )
        $preparedWindowsServices = Test-Path -LiteralPath $script:WindowsServiceStatePath
        $device = Get-Et5Device -Serial ([string]$config.serial)
    }

    $wslAlreadySeesDevice = $false
    if ($null -ne $device.ClientIPAddress) {
        & wsl.exe -d ([string]$config.distro) -- lsusb -d ([string]$config.hardwareId) *> $null
        $wslAlreadySeesDevice = ($LASTEXITCODE -eq 0)
        if (-not $wslAlreadySeesDevice) {
            throw 'The ET5 is attached to another USB/IP client, not this WSL2 instance. Detach it there and retry.'
        }
    }

    if (-not $wslAlreadySeesDevice) {
        Write-Step "Attaching current BUSID $($device.BusId) to WSL2..."
        $attach = Invoke-AttachEt5 -Usbipd $usbipd -Distro ([string]$config.distro) -Device $device
        if ($attach.ExitCode -ne 0 -and $attach.Output -match '(?i)busy|appears to be used by Windows') {
            Write-Warn 'Windows Tobii software currently owns the tracker. A narrow UAC helper will stop only active Tobii runtime services.'
            $prepareScript = Join-Path $PSScriptRoot 'scripts\windows\Prepare-Device-Admin.ps1'
            Invoke-ElevatedPowerShell -ScriptPath $prepareScript -Arguments @(
                '-HardwareId', [string]$config.hardwareId,
                '-Serial', [string]$config.serial
            )
            $preparedWindowsServices = Test-Path -LiteralPath $script:WindowsServiceStatePath
            $device = Get-Et5Device -Serial ([string]$config.serial)
            $attach = Invoke-AttachEt5 -Usbipd $usbipd -Distro ([string]$config.distro) -Device $device
        }
        if ($attach.ExitCode -ne 0) {
            throw "USB attachment failed: $($attach.Output)`nCompletely exit Tobii Experience and retry. This launcher will not force-bind the device."
        }
        $attachedThisRun = $true
    }

    Write-Step 'Waiting for Ubuntu to enumerate the ET5...'
    $usbVisible = $false
    $deadline = [DateTime]::UtcNow.AddSeconds(20)
    do {
        & wsl.exe -d ([string]$config.distro) -- lsusb -d ([string]$config.hardwareId) *> $null
        if ($LASTEXITCODE -eq 0) { $usbVisible = $true; break }
        Start-Sleep -Milliseconds 500
    } while ([DateTime]::UtcNow -lt $deadline)
    if (-not $usbVisible) {
        throw 'ET5 attachment succeeded in Windows, but Ubuntu did not enumerate 2104:0313.'
    }
    Write-Pass 'Ubuntu sees ET5 2104:0313.'

    Write-Step 'Starting the patched TobiiFree daemon as its non-root Linux service user...'
    Invoke-WslSystemctl -Distro ([string]$config.distro) -Action 'restart' -ServiceName 'et5-tobiifreed.service'
    $daemonStarted = $true
    if (-not (Wait-TcpPort -HostName '127.0.0.1' -Port 7081 -TimeoutSeconds 30)) {
        $journal = (& wsl.exe -d ([string]$config.distro) -u root -- journalctl -u et5-tobiifreed.service -n 60 --no-pager 2>&1 | Out-String)
        throw "Daemon did not open loopback port 7081.`n$journal"
    }
    Write-Pass 'Tobii daemon is listening only on 127.0.0.1:7081.'

    $healthBeforeNode = Get-HttpHealth -HealthUrl ([string]$config.healthUrl)
    if ($null -eq $healthBeforeNode) {
        $windowsNode = Get-WindowsNode22 -RequiredVersion ([string]$config.windowsNodeVersion)
        if ($null -eq $windowsNode) {
            throw 'The pinned Windows recorder runtime is missing. Run SETUP_FIRST.cmd once, then retry START.'
        }
        $nodeMode = 'windows'
        $timestamp = Get-Date -Format 'yyyyMMdd-HHmmss'
        $stdoutLog = Join-Path (Join-Path $script:AppDataRoot 'logs') "server-$timestamp.stdout.log"
        $stderrLog = Join-Path (Join-Path $script:AppDataRoot 'logs') "server-$timestamp.stderr.log"
        $serverPath = Join-Path $PSScriptRoot 'server\server.mjs'
        if (-not (Test-Path -LiteralPath $serverPath)) {
            throw "Recorder server is missing: $serverPath"
        }
        $arguments = @(
            $serverPath,
            '--port', '5174',
            '--recordings', (Join-Path $PSScriptRoot 'recordings'),
            '--web-root', (Join-Path $PSScriptRoot 'web'),
            '--daemon-url', [string]$config.webSocketUrl,
            '--device-serial', $detectedSerial,
            '--daemon-revision', [string]$config.repositoryCommit
        )
        $argumentLine = (($arguments | ForEach-Object { Convert-ToProcessArgument ([string]$_) }) -join ' ')
        Write-Step "Starting the recorder with pinned Windows $($windowsNode.Version)..."
        $nodeProcess = Start-Process -FilePath $windowsNode.Path -ArgumentList $argumentLine `
            -WorkingDirectory $PSScriptRoot -WindowStyle Hidden -PassThru `
            -RedirectStandardOutput $stdoutLog -RedirectStandardError $stderrLog
    } else {
        $nodeMode = 'existing'
        Write-Warn 'A recorder server already owns port 5174; it will be reused and not terminated as an unowned process.'
    }

    $state = [ordered]@{
        schemaVersion = 1
        startedUtc = [DateTime]::UtcNow.ToString('o')
        distro = [string]$config.distro
        serial = $detectedSerial
        busIdAtStart = [string]$device.BusId
        attachedByLauncher = $attachedThisRun
        windowsServicesPrepared = $preparedWindowsServices
        keepAlivePid = $keepAlive.Id
        nodeMode = $nodeMode
        nodePid = if ($null -ne $nodeProcess) { $nodeProcess.Id } else { $null }
    }
    Save-RuntimeState -State $state

    Write-Step 'Waiting for the recorder and its daemon connection...'
    $health = Wait-RecorderHealth -HealthUrl ([string]$config.healthUrl) -TimeoutSeconds 45 -RequireDaemon -RequireSample
    if ($null -eq $health) {
        $nodeJournal = ''
        if ($nodeMode -eq 'windows') {
            $nodeJournal = "Recorder log: $stderrLog"
        }
        throw "Recorder health check did not report both daemon_connected=true and sample_received=true.`n$nodeJournal"
    }

    Write-Pass 'FULL DATA PATH IS READY.'
    Write-Host "Open: $($config.applicationUrl)" -ForegroundColor White
    Write-Host 'Use STOP_EYE_TRACKER.cmd when finished so data is flushed and Windows services are restored.' -ForegroundColor Yellow
    if (-not $NoBrowser) {
        Start-Process ([string]$config.applicationUrl)
    }
    exit 0
} catch {
    Write-Host ''
    Write-Fail $_.Exception.Message
    Write-Warn 'Start did not complete; performing best-effort rollback.'
    Stop-TrackedProcess -Process $nodeProcess
    if ($wslReady -and $daemonStarted -and $null -ne $config) {
        try { Invoke-WslSystemctl -Distro ([string]$config.distro) -Action 'stop' -ServiceName 'et5-tobiifreed.service' } catch { }
    }
    if ($attachedThisRun -and $null -ne $device) {
        try { & $usbipd detach --busid ([string]$device.BusId) | Out-Null } catch { }
    }
    Stop-TrackedProcess -Process $keepAlive
    if (Test-Path -LiteralPath $script:WindowsServiceStatePath) {
        try {
            Invoke-ElevatedPowerShell -ScriptPath (Join-Path $PSScriptRoot 'scripts\windows\Restore-Device-Admin.ps1')
        } catch {
            Write-Warn 'Windows Tobii services still need restoration. Run STOP_EYE_TRACKER.cmd.'
        }
    }
    Remove-RuntimeState
    Write-Host "Start log: $logPath"
    exit 1
} finally {
    if ($transcriptStarted) {
        try { Stop-Transcript | Out-Null } catch { }
    }
    if ($hasMutex) {
        try { $launcherMutex.ReleaseMutex() } catch { }
    }
    $launcherMutex.Dispose()
}

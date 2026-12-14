[CmdletBinding()]
param()

$ErrorActionPreference = 'Stop'
$common = Join-Path $PSScriptRoot 'scripts\windows\Common.ps1'
. $common

Initialize-Et5LocalDirectories
$logPath = Join-Path (Join-Path $script:AppDataRoot 'logs') ("setup-{0}.log" -f (Get-Date -Format 'yyyyMMdd-HHmmss'))
$transcriptStarted = $false

try {
    Start-Transcript -LiteralPath $logPath -Force | Out-Null
    $transcriptStarted = $true

    Write-Host ''
    Write-Host 'ET5 Research Recorder - one-time setup' -ForegroundColor White
    Write-Host '========================================' -ForegroundColor White

    $examplePath = Join-Path $PSScriptRoot 'config\device.example.json'
    $configPath = Join-Path $PSScriptRoot 'config\device.json'
    if (-not (Test-Path -LiteralPath $configPath)) {
        Copy-Item -LiteralPath $examplePath -Destination $configPath
        Write-Pass 'Created config\device.json from the safe defaults.'
    }
    $config = Get-Et5Config
    Assert-WslHostFreeSpace -Distro ([string]$config.distro)

    $windowsNode = Install-Et5WindowsNode `
        -Version ([string]$config.windowsNodeVersion) `
        -Sha256 ([string]$config.windowsNodeSha256)
    Write-Pass "Pinned Windows Node runtime $($windowsNode.Version)"

    Write-Step 'Requesting the one-time Windows administrator setup...'
    $adminScript = Join-Path $PSScriptRoot 'scripts\windows\Setup-Admin.ps1'
    Invoke-ElevatedPowerShell -ScriptPath $adminScript -Arguments @(
        '-Distro', [string]$config.distro,
        '-HardwareId', [string]$config.hardwareId,
        '-Serial', [string]$config.serial
    )

    $distros = Get-WslDistributionNames
    if ($distros -notcontains [string]$config.distro) {
        throw "Ubuntu installation is not finished. Restart Windows if requested, launch '$($config.distro)' once, create your Linux username/password, then run SETUP_FIRST.cmd again."
    }

    try {
        $kernel = Assert-WslReady -Distro ([string]$config.distro)
        Write-Pass "WSL2 is ready ($kernel)."
    } catch {
        Write-Warn "The Ubuntu first-launch screen will open. Create a Linux username and password, then type exit."
        $arguments = '-d ' + (Quote-PowerShellArgument ([string]$config.distro))
        Start-Process -FilePath 'wsl.exe' -ArgumentList $arguments -Wait
        $kernel = Assert-WslReady -Distro ([string]$config.distro)
        Write-Pass "WSL2 is ready ($kernel)."
    }

    $wslProjectRoot = Convert-ToWslPath -Distro ([string]$config.distro) -WindowsPath $PSScriptRoot
    $bootstrapPath = "$wslProjectRoot/scripts/linux/bootstrap.sh"
    Write-Step 'Running the Ubuntu bootstrap. Enter your Ubuntu password when sudo asks for it.'
    & wsl.exe -d ([string]$config.distro) -- bash $bootstrapPath $wslProjectRoot ([string]$config.repositoryUrl) ([string]$config.repositoryCommit)
    if ($LASTEXITCODE -ne 0) {
        throw "Ubuntu bootstrap failed with exit code $LASTEXITCODE. See $logPath"
    }

    try {
        $device = Get-Et5Device -Serial ([string]$config.serial)
        if ([string]::IsNullOrWhiteSpace([string]$config.serial)) {
            $detectedSerial = Get-SerialFromInstanceId -InstanceId ([string]$device.InstanceId)
            if (-not [string]::IsNullOrWhiteSpace($detectedSerial)) {
                $config.serial = $detectedSerial
                $config | ConvertTo-Json -Depth 6 | Set-Content -LiteralPath $configPath -Encoding UTF8
                Write-Pass "Saved tracker serial $detectedSerial so another ET5 cannot be selected accidentally."
            }
        }
    } catch {
        Write-Warn 'Tracker serial was not saved because the ET5 is not connected. Connect it and rerun setup before collecting data.'
    }

    Write-Host ''
    Write-Pass 'ONE-TIME SETUP IS COMPLETE.'
    Write-Host 'Next: connect the tracker and double-click START_EYE_TRACKER.cmd.' -ForegroundColor White
    Write-Host "Setup log: $logPath"
    exit 0
} catch {
    Write-Host ''
    Write-Fail $_.Exception.Message
    Write-Host "Setup log: $logPath"
    exit 1
} finally {
    if ($transcriptStarted) {
        try { Stop-Transcript | Out-Null } catch { }
    }
}

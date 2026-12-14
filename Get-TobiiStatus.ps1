[CmdletBinding()]
param()

$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'scripts\windows\Common.ps1')

$failures = 0
function Status-Pass([string]$Text) { Write-Pass $Text }
function Status-Warn([string]$Text) { Write-Warn $Text }
function Status-Fail([string]$Text) { Write-Fail $Text; $script:failures++ }

Write-Host ''
Write-Host 'ET5 Research Recorder - status' -ForegroundColor White
Write-Host '==============================' -ForegroundColor White

try {
    $config = Get-Et5Config
    Status-Pass 'Configuration loaded.'
} catch {
    Status-Fail $_.Exception.Message
    exit 10
}

try {
    $kernel = Assert-WslReady -Distro ([string]$config.distro)
    Status-Pass "WSL2 $kernel"
} catch {
    Status-Fail $_.Exception.Message
}

try {
    $usbipdVersion = Get-UsbipdVersion
    if ($usbipdVersion.Major -ge 5) { Status-Pass "usbipd-win $usbipdVersion" } else { Status-Fail "usbipd-win $usbipdVersion is too old." }
} catch {
    Status-Fail $_.Exception.Message
}

$device = $null
try {
    $device = Get-Et5Device -Serial ([string]$config.serial)
    $serial = Get-SerialFromInstanceId ([string]$device.InstanceId)
    Status-Pass "ET5 $serial detected at current BUSID $($device.BusId)."
    if ($null -ne $device.PersistedGuid) { Status-Pass 'ET5 is persistently shared.' } else { Status-Fail 'ET5 is not shared; rerun setup.' }
    if ($null -ne $device.ClientIPAddress) { Status-Pass 'ET5 is attached to USB/IP.' } else { Status-Fail 'ET5 is not attached to WSL.' }
} catch {
    Status-Fail $_.Exception.Message
}

try {
    & wsl.exe -d ([string]$config.distro) -- lsusb -d ([string]$config.hardwareId) *> $null
    if ($LASTEXITCODE -eq 0) { Status-Pass 'Ubuntu sees USB device 2104:0313.' } else { Status-Fail 'Ubuntu does not see USB device 2104:0313.' }
} catch {
    Status-Fail 'Could not query USB devices inside Ubuntu.'
}

try {
    $daemonState = Get-SystemServiceState -Distro ([string]$config.distro) -ServiceName 'et5-tobiifreed.service'
    if ($daemonState.Active) { Status-Pass 'TobiiFree daemon service is active.' } else { Status-Fail "TobiiFree daemon service is $($daemonState.Text)." }
} catch {
    Status-Fail 'Could not query the TobiiFree daemon service.'
}

if (Test-TcpPort -HostName '127.0.0.1' -Port 7081) { Status-Pass 'Windows reaches loopback WebSocket port 7081.' } else { Status-Fail 'Nothing is reachable on loopback port 7081.' }

$health = Get-HttpHealth -HealthUrl ([string]$config.healthUrl)
if ($null -eq $health) {
    Status-Fail 'Recorder health endpoint is unavailable on port 5174.'
} else {
    if ($health.ok -eq $true) { Status-Pass 'Recorder health endpoint reports ready.' } else { Status-Fail 'Recorder health endpoint reports not ready.' }
    if ($health.daemon_connected -eq $true) { Status-Pass 'Recorder is connected to the gaze daemon.' } else { Status-Fail 'Recorder is not connected to the gaze daemon.' }
    if ($health.sample_received -eq $true) {
        Status-Pass "Recorder has received live gaze data ($($health.samples_received) samples; last $($health.last_sample_at_utc))."
    } else {
        Status-Fail 'Recorder has not received a live gaze sample.'
    }
    if ($health.session_active -eq $true) { Status-Warn 'A recording session is currently active.' } else { Status-Pass 'No recording session is active.' }
}

if (Test-Path -LiteralPath $script:WindowsServiceStatePath) {
    Status-Warn 'Windows Tobii services are intentionally paused for this session; STOP will restore them.'
}

if ($failures -gt 0) {
    Write-Host ''
    Write-Fail "$failures status check(s) failed. If START was not run, these failures are expected."
    Write-Host 'Run START_EYE_TRACKER.cmd, or read docs\TROUBLESHOOTING.md.'
    exit 1
}

Write-Host ''
Write-Pass 'ALL RUNTIME CHECKS PASSED.'
exit 0

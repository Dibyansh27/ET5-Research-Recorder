[CmdletBinding()]
param()

$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'scripts\windows\Common.ps1')

Initialize-Et5LocalDirectories
$logPath = Join-Path (Join-Path $script:AppDataRoot 'logs') ("stop-{0}.log" -f (Get-Date -Format 'yyyyMMdd-HHmmss'))
$launcherMutex = New-Object System.Threading.Mutex($false, 'Local\ET5ResearchRecorderLauncher')
$hasMutex = $false
$transcriptStarted = $false
$hadError = $false

try {
    $hasMutex = $launcherMutex.WaitOne(0)
    if (-not $hasMutex) {
        throw 'Another START or STOP operation is already running.'
    }
    Start-Transcript -LiteralPath $logPath -Force | Out-Null
    $transcriptStarted = $true

    Write-Host ''
    Write-Host 'ET5 Research Recorder - stopping safely' -ForegroundColor White
    Write-Host '=======================================' -ForegroundColor White

    $config = Get-Et5Config
    $state = Get-RuntimeState

    Write-Step 'Asking the recorder to close, checksum, and flush any active session...'
    $healthBeforeStop = Get-HttpHealth -HealthUrl ([string]$config.healthUrl)
    if ($null -ne $healthBeforeStop) {
      try {
        $body = @{ reason = 'launcher_shutdown' } | ConvertTo-Json -Compress
        Invoke-RestMethod -Uri 'http://127.0.0.1:5174/api/session/stop' -Method Post `
            -ContentType 'application/json' -Body $body -TimeoutSec 120 | Out-Null
        Write-Pass 'Recording session is closed and flushed.'
      } catch {
        Write-Fail "Recorder finalization did not complete: $($_.Exception.Message)"
        throw 'Safe stop was aborted before terminating services. Retry STOP. If it repeats, preserve the .partial file and follow the recovery guide.'
      }
    } else {
        # Do not tear down a process that may still own an open .partial recording
        # merely because its HTTP endpoint is temporarily unresponsive.
        $recorderStillRunning = $false
        if ($null -ne $state -and [string]$state.nodeMode -eq 'windows' -and $null -ne $state.nodePid) {
            $trackedNodePid = [int]$state.nodePid
            $trackedNode = Get-CimInstance Win32_Process -Filter "ProcessId = $trackedNodePid" -ErrorAction SilentlyContinue
            if ($null -ne $trackedNode -and
                [string]$trackedNode.Name -match '(?i)^node(\.exe)?$' -and
                [string]$trackedNode.CommandLine -match '(?i)server[\\/]server\.mjs') {
                $recorderStillRunning = $true
            }
        }
        if ($recorderStillRunning) {
            throw 'The recorder process is running but its safety endpoint is unavailable. STOP was aborted to protect any open .partial recording. See the stop log and TROUBLESHOOTING.md; do not force-close it until the file is preserved.'
        }
        Write-Warn 'Recorder is already unavailable and no tracked recorder process is running; no active HTTP session needed finalization.'
    }

    if ($null -ne $state -and [string]$state.nodeMode -eq 'windows' -and $null -ne $state.nodePid) {
        $pidValue = [int]$state.nodePid
        $processInfo = Get-CimInstance Win32_Process -Filter "ProcessId = $pidValue" -ErrorAction SilentlyContinue
        if ($null -ne $processInfo) {
            if ([string]$processInfo.Name -match '(?i)^node(\.exe)?$' -and [string]$processInfo.CommandLine -match '(?i)server[\\/]server\.mjs') {
                Write-Step "Stopping the tracked Windows recorder process $pidValue..."
                Stop-Process -Id $pidValue -Force -ErrorAction Stop
            } else {
                Write-Warn "PID $pidValue no longer belongs to this recorder; it was not terminated."
            }
        }
    }

    try {
        Invoke-WslSystemctl -Distro ([string]$config.distro) -Action 'stop' -ServiceName 'et5-tobiifreed.service'
        Write-Pass 'TobiiFree daemon stopped.'
    } catch {
        Write-Warn "TobiiFree daemon was already stopped or unavailable: $($_.Exception.Message)"
    }

    try {
        $device = Get-Et5Device -Serial ([string]$config.serial)
        if ($null -ne $device.ClientIPAddress) {
            $usbipd = Get-UsbipdExecutable
            Write-Step "Detaching current ET5 BUSID $($device.BusId) from WSL..."
            & $usbipd detach --busid ([string]$device.BusId)
            if ($LASTEXITCODE -ne 0) {
                throw 'usbipd detach failed.'
            }
            Write-Pass 'ET5 returned to Windows.'
        } else {
            Write-Pass 'ET5 is already detached from WSL.'
        }
    } catch {
        if ($_.Exception.Message -match 'not connected|No connected') {
            Write-Warn 'ET5 is unplugged, so no detach command was needed.'
        } else {
            Write-Fail $_.Exception.Message
            $hadError = $true
        }
    }

    if ($null -ne $state -and $null -ne $state.keepAlivePid) {
        $keepAlivePid = [int]$state.keepAlivePid
        $processInfo = Get-CimInstance Win32_Process -Filter "ProcessId = $keepAlivePid" -ErrorAction SilentlyContinue
        if ($null -ne $processInfo) {
            $commandLine = [string]$processInfo.CommandLine
            if ([string]$processInfo.Name -match '(?i)^wsl(\.exe)?$' -and $commandLine -match '(?i)sleep\s+infinity') {
                Write-Step "Stopping the tracked WSL keepalive process $keepAlivePid..."
                Stop-Process -Id $keepAlivePid -Force -ErrorAction SilentlyContinue
            } else {
                Write-Warn "PID $keepAlivePid is not the recorded WSL keepalive; it was not terminated."
            }
        }
    }

    if (Test-Path -LiteralPath $script:WindowsServiceStatePath) {
        Write-Step 'Restoring exactly the Windows Tobii services that were running before START...'
        try {
            Invoke-ElevatedPowerShell -ScriptPath (Join-Path $PSScriptRoot 'scripts\windows\Restore-Device-Admin.ps1')
        } catch {
            Write-Fail $_.Exception.Message
            Write-Warn 'Recovery state was retained. Run STOP_EYE_TRACKER.cmd again.'
            $hadError = $true
        }
    } else {
        Write-Pass 'No Windows Tobii services need restoration.'
    }

    if (-not $hadError) {
        Remove-RuntimeState
        Write-Pass 'SAFE STOP IS COMPLETE.'
        Write-Host 'Your recording files remain in the recordings folder.' -ForegroundColor White
        exit 0
    }
    exit 1
} catch {
    Write-Fail $_.Exception.Message
    Write-Host "Stop log: $logPath"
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

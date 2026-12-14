param(
    [Parameter(Mandatory = $true)][string]$HardwareId,
    [Parameter(Mandatory = $false)][AllowEmptyString()][string]$Serial = ''
)

$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'Common.ps1')

if (-not (Test-IsAdministrator)) {
    Write-Fail 'This helper must run as Administrator.'
    exit 5
}
if ($HardwareId -ne $script:Et5HardwareId) {
    Write-Fail "Unsupported hardware ID: $HardwareId"
    exit 6
}

$knownRuntimeServices = @(
    'Tobii Service',
    'Tobii VRU02 Runtime',
    'TobiiGeneric',
    'TobiiDEVICE-SERIAL'
)

try {
    $device = Get-Et5Device -Serial $Serial
    if ($null -eq $device.PersistedGuid) {
        $usbipd = Get-UsbipdExecutable
        Write-Step "Sharing ET5 at current BUSID $($device.BusId)..."
        & $usbipd bind --busid $device.BusId
        if ($LASTEXITCODE -ne 0) {
            throw 'Could not bind the ET5 for WSL.'
        }
    }

    $priorNames = @()
    if (Test-Path -LiteralPath $script:WindowsServiceStatePath) {
        try {
            $priorState = Get-Content -LiteralPath $script:WindowsServiceStatePath -Raw | ConvertFrom-Json
            $priorNames = @($priorState.originallyRunning | ForEach-Object { [string]$_ })
        } catch {
            throw "Existing service recovery state is unreadable: $script:WindowsServiceStatePath"
        }
    }

    $runningCandidates = @(Get-CimInstance Win32_Service | Where-Object {
        $_.State -eq 'Running' -and
        $_.Name -notmatch '(?i)update' -and
        $_.DisplayName -notmatch '(?i)update' -and
        (
            $knownRuntimeServices -contains $_.Name -or
            (
                $_.DisplayName -match '(?i)^Tobii' -and
                $_.PathName -match '(?i)Tobii|eyetracker5'
            )
        )
    })

    $runningNames = @($runningCandidates | ForEach-Object { [string]$_.Name })
    $originallyRunning = @($priorNames + $runningNames | Sort-Object -Unique)

    if ($originallyRunning.Count -gt 0) {
        if (-not (Test-Path -LiteralPath $script:ProgramDataRoot)) {
            New-Item -ItemType Directory -Path $script:ProgramDataRoot -Force | Out-Null
        }
        $serviceState = [ordered]@{
            schemaVersion = 1
            capturedUtc = [DateTime]::UtcNow.ToString('o')
            deviceInstanceId = [string]$device.InstanceId
            originallyRunning = $originallyRunning
        }
        $temporaryState = "$script:WindowsServiceStatePath.tmp"
        $serviceState | ConvertTo-Json -Depth 4 | Set-Content -LiteralPath $temporaryState -Encoding UTF8
        Move-Item -LiteralPath $temporaryState -Destination $script:WindowsServiceStatePath -Force
    }

    $stoppedThisRun = New-Object System.Collections.Generic.List[string]
    try {
        foreach ($service in $runningCandidates) {
            Write-Step "Temporarily stopping Windows service: $($service.Name)"
            Stop-Service -Name $service.Name -ErrorAction Stop
            $stoppedThisRun.Add([string]$service.Name)
        }

        foreach ($name in $stoppedThisRun) {
            $service = Get-Service -Name $name -ErrorAction Stop
            $service.WaitForStatus([System.ServiceProcess.ServiceControllerStatus]::Stopped, [TimeSpan]::FromSeconds(15))
        }
    } catch {
        foreach ($name in $stoppedThisRun) {
            try { Start-Service -Name $name -ErrorAction SilentlyContinue } catch { }
        }
        throw "Could not safely stop Tobii runtime services: $($_.Exception.Message)"
    }

    Write-Pass 'Windows ET5 runtime services are prepared for this research session.'
    exit 0
} catch {
    Write-Fail $_.Exception.Message
    exit 1
}

param(
    [Parameter(Mandatory = $true)][string]$Distro,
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

try {
    Write-Step 'Checking Windows Subsystem for Linux...'
    $previousPreference = $ErrorActionPreference
    $ErrorActionPreference = 'Continue'
    $wslStatus = (& wsl.exe --status 2>&1 | Out-String)
    $wslStatusCode = $LASTEXITCODE
    $ErrorActionPreference = $previousPreference

    if ($wslStatusCode -ne 0) {
        Write-Warn 'WSL is not ready. Windows will install WSL and Ubuntu now.'
        & wsl.exe --install -d $Distro
        if ($LASTEXITCODE -ne 0) {
            throw 'wsl --install failed.'
        }
        Write-Warn 'Restart Windows if the WSL installer requested it, then run SETUP_FIRST.cmd again.'
    } else {
        & wsl.exe --update
        if ($LASTEXITCODE -ne 0) {
            Write-Warn 'WSL update did not complete. Existing WSL will still be checked by the normal setup.'
        }

        $distros = Get-WslDistributionNames
        if ($distros -notcontains $Distro) {
            Write-Step "Installing $Distro..."
            & wsl.exe --install -d $Distro
            if ($LASTEXITCODE -ne 0) {
                throw "Could not install WSL distribution '$Distro'."
            }
            Write-Warn "Launch $Distro once and create its Linux username and password when prompted."
        }
    }

    Write-Step 'Checking usbipd-win...'
    $usbipdCommand = Get-Command usbipd.exe -ErrorAction SilentlyContinue
    $installedUsbipd = Join-Path $env:ProgramFiles 'usbipd-win\usbipd.exe'
    if ($null -eq $usbipdCommand -and -not (Test-Path -LiteralPath $installedUsbipd)) {
        $winget = Get-Command winget.exe -ErrorAction SilentlyContinue
        if ($null -eq $winget) {
            throw 'Windows Package Manager (winget) is unavailable. Install usbipd-win 5.x manually, then retry.'
        }
        & $winget.Source install --interactive --exact dorssel.usbipd-win --accept-source-agreements --accept-package-agreements
        if ($LASTEXITCODE -ne 0) {
            throw 'usbipd-win installation failed.'
        }
    }

    $version = Get-UsbipdVersion
    if ($version.Major -lt 5) {
        throw "usbipd-win $version is too old. Version 5.0 or newer is required."
    }
    Write-Pass "usbipd-win $version"

    try {
        $device = Get-Et5Device -Serial $Serial
        if ($null -eq $device.PersistedGuid) {
            $usbipd = Get-UsbipdExecutable
            Write-Step "Persistently sharing ET5 at current BUSID $($device.BusId)..."
            & $usbipd bind --busid $device.BusId
            if ($LASTEXITCODE -ne 0) {
                throw 'usbipd bind failed.'
            }
        } else {
            Write-Pass 'ET5 is already persistently shared for WSL.'
        }
    } catch {
        if ($_.Exception.Message -match 'not connected|No connected') {
            Write-Warn 'ET5 is not connected. Setup can continue, but START will request elevation once to bind it.'
        } else {
            throw
        }
    }

    Write-Pass 'Windows administrator setup completed.'
    exit 0
} catch {
    Write-Fail $_.Exception.Message
    exit 1
}

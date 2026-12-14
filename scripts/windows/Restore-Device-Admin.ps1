$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'Common.ps1')

if (-not (Test-IsAdministrator)) {
    Write-Fail 'This helper must run as Administrator.'
    exit 5
}

try {
    if (-not (Test-Path -LiteralPath $script:WindowsServiceStatePath)) {
        Write-Pass 'No Windows Tobii services need restoration.'
        exit 0
    }

    $state = Get-Content -LiteralPath $script:WindowsServiceStatePath -Raw | ConvertFrom-Json
    $names = @($state.originallyRunning | ForEach-Object { [string]$_ })
    $errors = New-Object System.Collections.Generic.List[string]

    foreach ($name in $names) {
        $service = Get-Service -Name $name -ErrorAction SilentlyContinue
        if ($null -eq $service) {
            Write-Warn "Previously running service no longer exists: $name"
            continue
        }
        if ($service.Status -ne [System.ServiceProcess.ServiceControllerStatus]::Running) {
            try {
                Write-Step "Restoring Windows service: $name"
                Start-Service -Name $name -ErrorAction Stop
                (Get-Service -Name $name).WaitForStatus(
                    [System.ServiceProcess.ServiceControllerStatus]::Running,
                    [TimeSpan]::FromSeconds(20)
                )
            } catch {
                $errors.Add("$name - $($_.Exception.Message)")
            }
        }
    }

    if ($errors.Count -gt 0) {
        throw "Some services could not be restored. Recovery state was retained. $($errors -join '; ')"
    }

    Remove-Item -LiteralPath $script:WindowsServiceStatePath -Force
    Write-Pass 'The exact Windows Tobii services used before the session were restored.'
    exit 0
} catch {
    Write-Fail $_.Exception.Message
    exit 1
}

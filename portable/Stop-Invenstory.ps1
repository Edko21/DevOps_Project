$ErrorActionPreference = 'Stop'
$packageRoot = Split-Path -Parent $MyInvocation.MyCommand.Path
$statePath = Join-Path $packageRoot '.runtime\server.json'
$serverPath = Join-Path $packageRoot 'inventory-api.exe'
try {
    if (-not (Test-Path -LiteralPath $statePath)) { Write-Host 'Invenstory is already stopped.'; exit 0 }
    $savedState = Get-Content -LiteralPath $statePath -Raw | ConvertFrom-Json
    $backendProcess = Get-Process -Id $savedState.pid -ErrorAction SilentlyContinue
    if ($null -ne $backendProcess) {
        if ($backendProcess.Path -ne $serverPath -or $backendProcess.StartTime.ToUniversalTime().ToString('o') -ne $savedState.started) {
            throw 'The saved process does not belong to this Invenstory folder. No process was stopped.'
        }
        Stop-Process -InputObject $backendProcess
        $backendProcess.WaitForExit(5000) | Out-Null
    }
    Remove-Item -LiteralPath $statePath
    Write-Host 'Invenstory stopped. Your database remains in data\inventory.sqlite.'
} catch {
    Write-Host $_.Exception.Message -ForegroundColor Red
    exit 1
}

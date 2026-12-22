param([Parameter(Mandatory=$true)][string]$SourcePackage, [Parameter(Mandatory=$true)][string]$TargetFolder)
$ErrorActionPreference = 'Stop'
$workspaceRoot = Split-Path -Parent $PSScriptRoot
$sourceRoot = (Resolve-Path -LiteralPath $SourcePackage).Path
$targetRoot = (Resolve-Path -LiteralPath $TargetFolder).Path
$targetBinary = Join-Path $targetRoot 'inventory-api.exe'
if (-not (Test-Path -LiteralPath $targetBinary) -or -not (Test-Path -LiteralPath (Join-Path $sourceRoot 'web\index.html'))) { throw 'Unexpected source or target application folder.' }
$runtimeState = Join-Path $targetRoot '.runtime\server.json'
$before = $null
$port = 8080
if (Test-Path -LiteralPath $runtimeState) {
    $savedState = Get-Content -LiteralPath $runtimeState -Raw | ConvertFrom-Json
    $savedStarted = if ($savedState.started -is [DateTime]) { $savedState.started.ToUniversalTime().ToString('o') } else { [string]$savedState.started }
    $backendProcess = Get-Process -Id $savedState.pid -ErrorAction SilentlyContinue
    if ($null -ne $backendProcess) {
        if ($backendProcess.Path -ne $targetBinary -or $backendProcess.StartTime.ToUniversalTime().ToString('o') -ne $savedStarted) { throw 'The saved process does not match this application. Nothing was changed.' }
        $before = Invoke-RestMethod -Uri "$($savedState.url)/api/state" -TimeoutSec 5
        $port = ([Uri]$savedState.url).Port
        Stop-Process -InputObject $backendProcess
        $backendProcess.WaitForExit(5000) | Out-Null
    }
}
$backupRoot = Join-Path $workspaceRoot ('backups\before-invoice-update-' + [DateTime]::UtcNow.ToString('yyyyMMdd-HHmmss'))
New-Item -Path $backupRoot -ItemType Directory -Force | Out-Null
if (Test-Path -LiteralPath (Join-Path $targetRoot 'data')) { Copy-Item -LiteralPath (Join-Path $targetRoot 'data') -Destination $backupRoot -Recurse }
Copy-Item -LiteralPath $targetBinary -Destination (Join-Path $backupRoot 'inventory-api.exe')
Copy-Item -LiteralPath (Join-Path $targetRoot 'web') -Destination (Join-Path $backupRoot 'web') -Recurse
Copy-Item -LiteralPath (Join-Path $sourceRoot 'inventory-api.exe') -Destination $targetBinary -Force
foreach ($entry in (Get-ChildItem -LiteralPath (Join-Path $sourceRoot 'web') -Force)) { Copy-Item -LiteralPath $entry.FullName -Destination (Join-Path $targetRoot 'web') -Recurse -Force }
foreach ($name in @('Start-Invenstory.ps1','Stop-Invenstory.ps1','Start-Invenstory.cmd','Stop-Invenstory.cmd','Прочети ме.txt')) {
    Copy-Item -LiteralPath (Join-Path $sourceRoot $name) -Destination (Join-Path $targetRoot $name) -Force
}
& powershell.exe -NoProfile -ExecutionPolicy Bypass -File (Join-Path $targetRoot 'Start-Invenstory.ps1') -NoBrowser -Port $port
if ($LASTEXITCODE -ne 0) { throw "Updated application did not start. Backup: $backupRoot" }
$updatedRuntime = Get-Content -LiteralPath $runtimeState -Raw | ConvertFrom-Json
$after = Invoke-RestMethod -Uri "$($updatedRuntime.url)/api/state" -TimeoutSec 5
if ($null -ne $before) {
    foreach ($name in @('materials','orders','movements','checks','types','warehouse','balances')) {
        $oldValue = ConvertTo-Json -InputObject $before.database.$name -Depth 80 -Compress
        $newValue = ConvertTo-Json -InputObject $after.database.$name -Depth 80 -Compress
        if ($oldValue -ne $newValue) { throw "Unexpected data difference in $name. Backup: $backupRoot" }
    }
    if ($before.revision -ne $after.revision) { throw 'The update unexpectedly changed the database revision.' }
}
Write-Host "Updated the local application; existing warehouse data and revision are preserved. Backup: $backupRoot"

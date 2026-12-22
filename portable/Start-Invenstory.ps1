param([switch]$NoBrowser, [int]$Port = 8080)
$ErrorActionPreference = 'Stop'
$packageRoot = Split-Path -Parent $MyInvocation.MyCommand.Path
$serverPath = Join-Path $packageRoot 'inventory-api.exe'
$databasePath = Join-Path $packageRoot 'data\inventory.sqlite'
$webPath = Join-Path $packageRoot 'web'
$runtimePath = Join-Path $packageRoot '.runtime'
$statePath = Join-Path $runtimePath 'server.json'
$startupMutex = $null
$ownsStartupMutex = $false

function Open-App([string]$Address) {
    Write-Host "Invenstory: $Address"
    if (-not $NoBrowser) { Start-Process $Address }
}

try {
    $digest = [System.Security.Cryptography.SHA256]::Create()
    try { $rootHash = [BitConverter]::ToString($digest.ComputeHash([Text.Encoding]::UTF8.GetBytes($packageRoot.ToLowerInvariant()))).Replace('-', '') } finally { $digest.Dispose() }
    $startupMutex = [System.Threading.Mutex]::new($false, ('Local\InvenstoryStart-' + $rootHash))
    try { $ownsStartupMutex = $startupMutex.WaitOne(25000) } catch [System.Threading.AbandonedMutexException] { $ownsStartupMutex = $true }
    if (-not $ownsStartupMutex) { throw 'Invenstory is already starting. Please wait and try again.' }
    if (-not (Test-Path -LiteralPath $serverPath) -or -not (Test-Path -LiteralPath (Join-Path $webPath 'index.html'))) {
        throw 'Extract the complete ZIP archive to a folder before starting Invenstory.'
    }
    New-Item -ItemType Directory -Force -Path (Join-Path $packageRoot 'data'), $runtimePath | Out-Null
    if (Test-Path -LiteralPath $statePath) {
        try {
            $savedState = Get-Content -LiteralPath $statePath -Raw | ConvertFrom-Json
            $savedProcess = Get-Process -Id $savedState.pid -ErrorAction Stop
            if ($savedProcess.Path -eq $serverPath -and $savedProcess.StartTime.ToUniversalTime().ToString('o') -eq $savedState.started) {
                $existing = Invoke-RestMethod -Uri "$($savedState.url)/api/health" -TimeoutSec 2
                if ($existing.application -eq 'invenstory') { Open-App $savedState.url; exit 0 }
            }
        } catch { # A previous run may have been stopped or the computer restarted.
        }
    }
    if ($Port -lt 1 -or $Port -gt 65525) { throw 'Port must be between 1 and 65525.' }
    # Select an unused loopback port without changing firewall settings.
    $chosenPort = $null
    for ($candidatePort = $Port; $candidatePort -lt ($Port + 10); $candidatePort++) {
        $listener = [System.Net.Sockets.TcpListener]::new([System.Net.IPAddress]::Loopback, $candidatePort)
        try { $listener.Start(); $chosenPort = $candidatePort; break } catch { } finally { $listener.Stop() }
    }
    if ($null -eq $chosenPort) { throw 'No available local port. Close the conflicting application and try again.' }
    $url = "http://127.0.0.1:$chosenPort"
    $serverArguments = '--port ' + $chosenPort + ' --database "' + $databasePath + '" --static-dir "' + $webPath + '"'
    $backendProcess = Start-Process -FilePath $serverPath -ArgumentList $serverArguments -WorkingDirectory $packageRoot -WindowStyle Hidden -RedirectStandardOutput (Join-Path $runtimePath 'server.log') -RedirectStandardError (Join-Path $runtimePath 'server-error.log') -PassThru
    $deadline = [DateTime]::UtcNow.AddSeconds(20)
    $healthy = $false
    while ([DateTime]::UtcNow -lt $deadline) {
        $backendProcess.Refresh()
        if ($backendProcess.HasExited) { throw "Invenstory failed to start. See .runtime\server-error.log (exit $($backendProcess.ExitCode))." }
        try {
            $health = Invoke-RestMethod -Uri "$url/api/health" -TimeoutSec 1
            if ($health.application -eq 'invenstory') { $healthy = $true; break }
        } catch { }
        Start-Sleep -Milliseconds 200
    }
    if (-not $healthy) {
        if (-not $backendProcess.HasExited) { Stop-Process -InputObject $backendProcess }
        throw 'Invenstory did not become ready. See the logs in .runtime.'
    }
    @{ pid = $backendProcess.Id; started = $backendProcess.StartTime.ToUniversalTime().ToString('o'); url = $url } | ConvertTo-Json | Set-Content -LiteralPath $statePath -Encoding UTF8
    Open-App $url
} catch {
    Write-Host $_.Exception.Message -ForegroundColor Red
    exit 1
} finally {
    if ($ownsStartupMutex) { $startupMutex.ReleaseMutex() }
    if ($null -ne $startupMutex) { $startupMutex.Dispose() }
}

param([switch]$NoBrowser)
$ErrorActionPreference = 'Stop'
$root = Join-Path $PSScriptRoot 'studio'
$base = 'http://127.0.0.1:4417'
Set-Location -LiteralPath $root
function Test-UnionReady {
    try {
        $health = Invoke-RestMethod -Uri "$base/api/health" -TimeoutSec 2
        return $health.app -eq 'xhs-ai-studio' -and $health.ready
    } catch { return $false }
}
if (-not (Test-UnionReady)) {
    $nodePath = (Get-Command node.exe -CommandType Application -ErrorAction Stop | Select-Object -First 1).Source
    if (-not (Test-Path -LiteralPath 'node_modules\vite\package.json')) {
        & npm.cmd ci --no-audit --no-fund
        if ($LASTEXITCODE -ne 0) { throw 'npm ci failed' }
    }
    $bundle = Get-Item -LiteralPath 'dist\index.html' -ErrorAction SilentlyContinue
    $changed = -not $bundle -or (Get-ChildItem -LiteralPath 'src','shared','index.html','vite.config.ts','package-lock.json' -File -Recurse |
        Where-Object { $_.LastWriteTimeUtc -gt $bundle.LastWriteTimeUtc } | Select-Object -First 1)
    if ($changed) {
        & npm.cmd run build
        if ($LASTEXITCODE -ne 0) { throw 'Unable to build Studio' }
    }
    $env:UNION_CODEX_PORT = '4417'
    $logDir = Join-Path $root 'tmp'
    [IO.Directory]::CreateDirectory($logDir) | Out-Null
    $log = Join-Path $logDir ('studio-' + (Get-Date -Format 'yyyyMMdd-HHmmss-fff'))
    $process = Start-Process -FilePath $nodePath -ArgumentList 'server/index.mjs' -WorkingDirectory $root -WindowStyle Hidden -RedirectStandardOutput "$log.log" -RedirectStandardError "$log.err.log" -PassThru
    for ($attempt = 0; $attempt -lt 60; $attempt++) {
        if (Test-UnionReady) { break }
        if ($process.HasExited) { break }
        Start-Sleep -Milliseconds 350
    }
    if (-not (Test-UnionReady)) { throw "Studio did not start. See $log.err.log" }
}
Write-Output "UNION Studio  $base"
if (-not $NoBrowser) { Start-Process $base }

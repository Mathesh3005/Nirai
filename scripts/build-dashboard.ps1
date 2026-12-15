$ErrorActionPreference = 'Stop'

$RepoRoot = Split-Path -Parent $PSScriptRoot
$DashboardDir = Join-Path $RepoRoot 'dashboard'

Write-Host '[build-dashboard] Stopping any running dashboard / Vite processes...'

# Kill node processes associated with Vite or the dashboard directory
$procs = Get-CimInstance Win32_Process -Filter "Name = 'node.exe'" -ErrorAction SilentlyContinue |
    Where-Object {
        $_.CommandLine -and (
            $_.CommandLine -match 'vite' -or
            $_.CommandLine -match [regex]::Escape($DashboardDir)
        )
    }

foreach ($proc in $procs) {
    Write-Host "  Killing PID $($proc.ProcessId): $($proc.CommandLine)"
    Stop-Process -Id $proc.ProcessId -Force -ErrorAction SilentlyContinue
}

# Also stop any process still listening on default Vite dev/preview ports (5173, 4173)
foreach ($port in @(5173, 4173)) {
    $conns = Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue
    foreach ($conn in $conns) {
        if ($conn.OwningProcess -gt 0) {
            Write-Host "  Killing PID $($conn.OwningProcess) listening on port $port"
            Stop-Process -Id $conn.OwningProcess -Force -ErrorAction SilentlyContinue
        }
    }
}

Write-Host "[build-dashboard] Building dashboard in $DashboardDir..."
Push-Location $DashboardDir
try {
    npm run build
    if ($LASTEXITCODE -ne 0) {
        throw "Dashboard build failed with exit code $LASTEXITCODE"
    }
    Write-Host '[build-dashboard] Dashboard build succeeded.'
    Write-Host '[build-dashboard] Starting and opening dashboard at http://localhost:4173...'
    npm run preview -- --port 4173 --open
}
finally {
    Pop-Location
}

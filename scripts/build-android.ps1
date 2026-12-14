param(
    [switch]$Release
)

$ErrorActionPreference = 'Stop'

$RepoRoot = Split-Path -Parent $PSScriptRoot
$AndroidDir = Join-Path $RepoRoot 'android'
$Task = if ($Release) { 'buildAllAndroidAppsRelease' } else { 'buildAllAndroidApps' }

Write-Host "[build-android] Running Gradle task '$Task' in $AndroidDir..."
Push-Location $AndroidDir
try {
    & .\gradlew.bat $Task
    if ($LASTEXITCODE -ne 0) {
        throw "Android Gradle build failed with exit code $LASTEXITCODE"
    }
    Write-Host "[build-android] Both Android applications (:app and :drone) built successfully."
}
finally {
    Pop-Location
}

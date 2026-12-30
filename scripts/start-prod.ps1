# Starts NEXUS production server in a supervised loop (restarts on crash)
$ErrorActionPreference = 'Continue'

$Root = Split-Path -Parent $PSScriptRoot
$ServerDir = Join-Path $Root 'server'
$LogsDir = Join-Path $ServerDir 'logs'
$LogFile = Join-Path $LogsDir 'server.log'

if (-not (Test-Path $LogsDir)) {
  New-Item -ItemType Directory -Path $LogsDir -Force | Out-Null
}

Set-Location $ServerDir

while ($true) {
  $ts = Get-Date -Format 'yyyy-MM-dd HH:mm:ss'
  Add-Content -Path $LogFile -Value "[$ts] Starting NEXUS server..." -Encoding UTF8
  & cmd.exe /c "node src/index.js >> `"$LogFile`" 2>&1"
  $code = $LASTEXITCODE
  $ts = Get-Date -Format 'yyyy-MM-dd HH:mm:ss'
  Add-Content -Path $LogFile -Value "[$ts] NEXUS server exited with code $code. Restarting in 3s..." -Encoding UTF8
  Start-Sleep -Seconds 3
}

# Stops NEXUS supervised production server cleanly
$ErrorActionPreference = 'SilentlyContinue'

$supervisors = Get-CimInstance Win32_Process -Filter "Name = 'powershell.exe' OR Name = 'pwsh.exe'" |
  Where-Object { $_.CommandLine -like '*start-prod.ps1*' -and $_.ProcessId -ne $PID }

foreach ($proc in $supervisors) {
  Stop-Process -Id $proc.ProcessId -Force
  Write-Host "Stopped supervisor PID $($proc.ProcessId)"
}

$nodes = Get-CimInstance Win32_Process -Filter "Name = 'node.exe'" |
  Where-Object { $_.CommandLine -like '*src/index.js*' -or $_.CommandLine -like '*src\index.js*' }

foreach ($proc in $nodes) {
  Stop-Process -Id $proc.ProcessId -Force
  Write-Host "Stopped NEXUS node PID $($proc.ProcessId)"
}

if (-not $supervisors -and -not $nodes) {
  Write-Host "No running NEXUS server process found."
}

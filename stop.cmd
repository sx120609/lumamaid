@echo off
rem Stops a LumaMaid started by start.cmd / start-hidden.vbs: first the restart loop, then node.
rem Usage: stop.cmd [config file]   (default config.json)
set "CFG=%~1"
if "%CFG%"=="" set "CFG=config.json"
powershell -NoProfile -Command "$c='%CFG%'; Get-CimInstance Win32_Process | Where-Object { $_.ProcessId -ne $PID -and $_.Name -in 'cmd.exe','node.exe' -and ($_.CommandLine -like ('*start.cmd*' + $c + '*') -or $_.CommandLine -like ('*src\main.mjs*' + $c + '*')) } | Sort-Object Name | ForEach-Object { Stop-Process -Id $_.ProcessId -Force; Write-Host ('stopped ' + $_.Name + ' ' + $_.ProcessId) }"

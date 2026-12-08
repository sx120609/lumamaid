@echo off
rem LumaMaid launcher: node src\main.mjs [config file], restarted after ,restart (exit 75) or a crash.
rem Uses %LUMAMAID_NODE% if set, else SnowLuma's bundled node.exe in ..\SnowLuma, else node on PATH.
cd /d "%~dp0"
set "NODE=node"
if exist "%~dp0..\SnowLuma\node.exe" set "NODE=%~dp0..\SnowLuma\node.exe"
if defined LUMAMAID_NODE set "NODE=%LUMAMAID_NODE%"
:loop
"%NODE%" src\main.mjs %*
if %errorlevel%==0 goto :eof
if %errorlevel%==75 goto loop
echo LumaMaid exited with %errorlevel%, restarting in 5s...
timeout /t 5 /nobreak >nul
goto loop

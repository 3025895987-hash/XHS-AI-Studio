@echo off
setlocal
cd /d "%~dp0"
powershell.exe -NoLogo -NoProfile -ExecutionPolicy RemoteSigned -File "%~dp0server\setup-image-key.ps1" -Seedream
set "result=%errorlevel%"
pause
exit /b %result%

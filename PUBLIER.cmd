@echo off
setlocal
cd /d "%~dp0"
set /p "MOTION_PUBLISH_VERSION=Nouvelle version (ex. 0.4.1) : "
set /p "MOTION_PUBLISH_MESSAGE=Modification : "
powershell.exe -NoProfile -File "%~dp0scripts\publish.ps1"
pause

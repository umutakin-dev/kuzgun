@echo off
setlocal
set "PATH=%USERPROFILE%\.local\bin;%USERPROFILE%\.cargo\bin;%PATH%"
kuzgun-server status
echo.
pause

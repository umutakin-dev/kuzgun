@echo off
setlocal
set "PATH=%USERPROFILE%\.local\bin;%USERPROFILE%\.cargo\bin;%PATH%"
read-aloud-server status
echo.
pause

@echo off
setlocal
cd /d "%~dp0"
set "DOUBLE_CLICKED="
echo %cmdcmdline% | findstr /i /l /c:"%~f0" >nul && set "DOUBLE_CLICKED=1"

node "%~dp0scripts\release-desktop.mjs" %*
set "EXIT_CODE=%ERRORLEVEL%"

if not "%EXIT_CODE%"=="0" (
  echo.
  pause
) else if defined DOUBLE_CLICKED (
  echo.
  pause
)
exit /b %EXIT_CODE%

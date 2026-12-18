@echo off
setlocal
cd /d "%~dp0"
set "DOUBLE_CLICKED="
echo %cmdcmdline% | findstr /i /l /c:"%~f0" >nul && set "DOUBLE_CLICKED=1"

where node >nul 2>&1
if errorlevel 1 (
  echo [aimux] Node.js 18+ is required. Please install it from https://nodejs.org/
  set "EXIT_CODE=1"
) else (
  node "%~dp0scripts\studio\server.mjs" %*
  set "EXIT_CODE=%ERRORLEVEL%"
)

if not "%EXIT_CODE%"=="0" (
  echo.
  pause
) else if defined DOUBLE_CLICKED (
  echo.
  pause
)
exit /b %EXIT_CODE%

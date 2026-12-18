@echo off
chcp 65001 >nul
title Easy-report - Upgrade
cd /d "%~dp0.."
if not exist ".venv\Scripts\python.exe" (
  echo [ERROR] Run install.bat first.
  pause
  exit /b 1
)
set "PKG="
set /p "PKG=Official package zip path: "
if "%PKG%"=="" (
  echo [ERROR] No package specified.
  pause
  exit /b 1
)
".venv\Scripts\python.exe" deploy\tools\upgrade.py --package "%PKG%"
echo.
echo [TIP ] Run restart.bat to apply the new code.
pause

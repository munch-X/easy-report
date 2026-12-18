@echo off
chcp 65001 >nul
title Easy-report
cd /d "%~dp0.."
if not exist ".venv\Scripts\python.exe" (
  echo [ERROR] Not installed. Run install.bat first.
  pause
  exit /b 1
)
if exist "data\port.conf" set /p PORT=<"data\port.conf"
if not defined PORT set PORT=8090
if not exist "data\report_meta.db" (
  echo [INIT] First run - initializing ...
  ".venv\Scripts\python.exe" backend\install.py --silent
)
echo [START] Easy-report  http://127.0.0.1:%PORT%
echo [TIP ] Press Ctrl+C to stop, or run stop.bat.
echo.
".venv\Scripts\python.exe" backend\app.py
pause

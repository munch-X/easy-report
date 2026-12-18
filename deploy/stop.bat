@echo off
chcp 65001 >nul
title Easy-report - Stop
cd /d "%~dp0.."
if exist "data\port.conf" set /p PORT=<"data\port.conf"
if not defined PORT set PORT=8090
for /f "tokens=5" %%a in ('netstat -ano ^| findstr ":%PORT% " ^| findstr "LISTENING"') do (
  echo [STOP] Killing PID %%a on port %PORT%
  taskkill /f /pid %%a >nul 2>&1
)
echo [DONE] Stopped (if the service was running).
timeout /t 1 >nul

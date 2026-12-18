@echo off
chcp 65001 >nul
title Easy-report - Install
cd /d "%~dp0.."
echo.
echo === Easy-report Install / Init ===
where python >nul 2>&1
if errorlevel 1 (
  echo [ERROR] Python not found in PATH. Install Python 3.10+ first.
  pause
  exit /b 1
)
if not exist ".venv\Scripts\python.exe" (
  echo [1/3] Creating virtual environment ...
  python -m venv .venv
) else (
  echo [1/3] Virtual environment exists, skip.
)
echo [2/3] Installing dependencies ...
".venv\Scripts\python.exe" -m pip install --upgrade pip -q
if errorlevel 1 goto :fail
".venv\Scripts\python.exe" -m pip install -r backend\requirements.txt -q
if errorlevel 1 goto :fail
echo [3/3] Initializing database and admin account ...
".venv\Scripts\python.exe" backend\install.py %*
if errorlevel 1 goto :fail
echo.
echo [DONE] Run start.bat to launch the service.
pause
exit /b 0
:fail
echo [ERROR] Install failed. See messages above.
pause
exit /b 1

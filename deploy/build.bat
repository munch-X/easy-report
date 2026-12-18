@echo off
chcp 65001 >nul
title Easy-report - Build Release
cd /d "%~dp0.."
if not exist ".venv\Scripts\python.exe" (
  echo [ERROR] Run install.bat first.
  pause
  exit /b 1
)
set "TAG="
set /p "TAG=Release tag (e.g. v1.0.0, Enter = VERSION.txt): "
if "%TAG%"=="" (
  ".venv\Scripts\python.exe" deploy\tools\build_release.py
) else (
  ".venv\Scripts\python.exe" deploy\tools\build_release.py --release-tag %TAG%
)
echo.
pause

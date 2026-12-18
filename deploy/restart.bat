@echo off
chcp 65001 >nul
title Easy-report - Restart
cd /d "%~dp0.."
call "%~dp0stop.bat"
start "Easy-report" cmd /k "%~dp0start.bat"
echo [DONE] Restart requested in a new window.
timeout /t 2 >nul

@echo off
title HAMBAK Private AI Node (Windows CPU)
cd /d "%~dp0"
where python >nul 2>nul
if errorlevel 1 (
    echo [ERROR] Python 3.9+ was not found on PATH. Install Python 3 from https://www.python.org/downloads/
    pause
    exit /b 1
)
if not exist config.json (
    echo [SETUP] First run detected - running setup_windows.ps1...
    powershell -ExecutionPolicy Bypass -File setup_windows.ps1
    pause
    exit /b 0
)
echo Starting HAMBAK Private AI Node...
echo Local status dashboard: http://127.0.0.1:8090
python hambak_node.py
pause

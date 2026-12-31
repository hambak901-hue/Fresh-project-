@echo off
setlocal EnableExtensions
title HAMBAK Private AI Node (Windows CPU)
cd /d "%~dp0"

if not exist "%~dp0config.json" goto :run_setup
if not exist "%~dp0bin\llama-server.exe" goto :run_setup
goto :check_python

:run_setup
echo [SETUP] First run or missing runtime detected - running setup_windows.ps1...
if not exist "%~dp0setup_windows.ps1" (
    echo [ERROR] setup_windows.ps1 was not found in "%~dp0".
    pause
    exit /b 1
)
set "PS_EXE=powershell.exe"
where powershell.exe >nul 2>nul
if errorlevel 1 (
    where pwsh.exe >nul 2>nul
    if errorlevel 1 goto :no_powershell
    set "PS_EXE=pwsh.exe"
)
"%PS_EXE%" -NoProfile -ExecutionPolicy Bypass -File "%~dp0setup_windows.ps1"
set "SETUP_EXIT=%ERRORLEVEL%"
if not "%SETUP_EXIT%"=="0" (
    echo.
    echo [ERROR] setup_windows.ps1 failed with exit code %SETUP_EXIT%.
    pause
    exit /b %SETUP_EXIT%
)
if not exist "%~dp0config.json" (
    echo.
    echo [ERROR] Setup finished, but config.json was not created in "%~dp0".
    pause
    exit /b 1
)
echo.
echo [SETUP] First-run setup completed successfully.
echo Confirm your node_token in config.json and copy your .gguf model into .\models\,
echo then double-click start_hambak_node.bat again to start the node.
pause
exit /b 0

:no_powershell
echo [ERROR] Neither powershell.exe nor pwsh.exe was found on PATH.
pause
exit /b 1

:check_python
set "PY_CMD="
python -c "import sys; raise SystemExit(0 if sys.version_info >= (3,9) else 2)" >nul 2>nul
if not errorlevel 1 set "PY_CMD=python"
if defined PY_CMD goto :start_node

py -3 -c "import sys; raise SystemExit(0 if sys.version_info >= (3,9) else 2)" >nul 2>nul
if not errorlevel 1 set "PY_CMD=py -3"
if defined PY_CMD goto :start_node

echo [ERROR] Python 3.9+ was not found on PATH.
echo Install Python 3 from https://www.python.org/downloads/ and enable "Add python.exe to PATH".
pause
exit /b 1

:start_node
if not exist "%~dp0hambak_node.py" (
    echo [ERROR] hambak_node.py was not found in "%~dp0".
    pause
    exit /b 1
)
echo Starting HAMBAK Private AI Node...
echo Local status dashboard: http://127.0.0.1:8090
%PY_CMD% "%~dp0hambak_node.py"
set "NODE_EXIT=%ERRORLEVEL%"
if not "%NODE_EXIT%"=="0" (
    echo.
    echo [ERROR] HAMBAK Private AI Node exited with code %NODE_EXIT%.
    pause
    exit /b %NODE_EXIT%
)
pause
exit /b 0

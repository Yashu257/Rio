@echo off
REM RIO Local Agent - Windows installer helper
REM Checks Python, installs optional desktop-automation deps, and explains pairing.
echo === RIO Local Agent setup ===
python --version >nul 2>&1
if errorlevel 1 (
  echo Python was not found. Install Python 3.10+ from https://python.org and tick "Add python.exe to PATH", then run this file again.
  pause
  exit /b 1
)
python -c "import sys; sys.exit(0 if sys.version_info >= (3, 10) else 1)" >nul 2>&1
if errorlevel 1 (
  echo Python 3.10 or newer is required, but an older Python was found:
  python --version
  echo Install Python 3.10+ from https://python.org, then run this file again.
  pause
  exit /b 1
)
python --version
echo Installing optional automation libraries (pyautogui for keyboard/mouse, Pillow for screenshots)...
python -m pip install --user pyautogui pillow
echo.
echo Setup complete. Next:
echo   1) Run start-agent.bat
echo   2) The first run creates a pairing token in .pairing_token next to agent.py - keep it on this PC.
echo   3) Start the RIO backend (node backend\server.js) and open http://localhost:4177
echo   4) The Command Center "Connected Device" card should show the agent online.
pause

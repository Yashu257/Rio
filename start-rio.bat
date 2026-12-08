@echo off
REM RIO — single startup procedure (Windows, primary target machine).
REM Mirrors start-rio.sh. Run from the RIO project folder.
REM Prerequisites (docs/WINDOWS_SETUP.md): Node.js, Python 3.11+, Ollama
REM installed, project dependencies installed, .env configured.
cd /d %~dp0

if not exist .env echo WARNING: no .env file found — copy .env.example to .env and fill in your keys first (see docs\WINDOWS_INSTALL.md).
echo [1/4] Ollama (local models, localhost only)...
start "RIO Ollama" /min cmd /c "set OLLAMA_HOST=127.0.0.1:11434&& ollama serve"

echo [2/4] Backend (port 4177)...
start "RIO Backend" /min cmd /c "node backend\server.js"

echo [3/4] Local desktop agent (port 4180)...
start "RIO Agent" /min cmd /c "set JARVIS_SANDBOX=%~dp0sandbox&& python local-runtime\windows-agent\agent.py"

echo [4/4] XTTS voice service (port 4191, loads the Ananta clone model once)...
start "RIO Voice" /min cmd /c "tools\xtts-service-start.bat"

echo.
echo RIO is starting. The voice service needs ~1 minute to load its model.
echo Command Center: http://localhost:4177
echo To stop everything, close the four RIO windows (or run stop-rio.bat).
pause

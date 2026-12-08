@echo off
REM RIO Local Agent - starter. Approved folders default to Desktop + JarvisSandbox in your home folder.
cd /d %~dp0
if "%JARVIS_DESKTOP%"=="" set JARVIS_DESKTOP=%USERPROFILE%\Desktop
if "%JARVIS_SANDBOX%"=="" set JARVIS_SANDBOX=%USERPROFILE%\JarvisSandbox
echo Starting RIO local agent (localhost only, pairing token required)...
python agent.py
pause

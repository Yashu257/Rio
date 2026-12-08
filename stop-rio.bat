@echo off
REM RIO — stop all services on Windows (closes the four service windows
REM by title and frees the ports). Data on disk is untouched; an engaged
REM emergency-stop latch persists across restarts by design.
for %%T in ("RIO Ollama" "RIO Backend" "RIO Agent" "RIO Voice") do taskkill /FI "WINDOWTITLE eq %%~T" /T /F 2>nul
echo RIO stopped.
pause

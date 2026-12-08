@echo off
REM RIO — XTTS voice service launcher (Windows).
REM Sets the model-cache environment so a transferred tools\hf-cache is used
REM (no re-download), agrees to the Coqui model licence terms for local use,
REM and runs the persistent voice service from the Windows venv.
cd /d %~dp0\..
set "COQUI_TOS_AGREED=1"
set "HF_HOME=%CD%\tools\hf-cache"
set "XDG_DATA_HOME=%CD%\tools\xdg-data"
tools\xtts-venv\Scripts\python.exe tools\xtts_service.py

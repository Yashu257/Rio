# RIO — Installation Guide

## Requirements
- Node.js 18+ (backend + UI). No npm packages needed — the backend is zero-dependency.
- Python 3.10+ (local agent). No pip packages needed — the agent uses only the standard library.
- A modern browser (Chrome/Edge recommended for voice).

## Run RIO
```bash
cd rio
node backend/server.js
# open http://localhost:4177
```

## Run the local agent (on the machine RIO should control)
```bash
cd rio
JARVIS_SANDBOX=/path/to/approved/folder JARVIS_DESKTOP=/path/to/approved/folder \
  python3 local-runtime/windows-agent/agent.py
```
On first run the agent creates a pairing token at `local-runtime/windows-agent/.pairing_token` — keep it on that machine; the backend's device status only needs the agent reachable at `http://127.0.0.1:4180` (override with env `JARVIS_LOCAL_AGENT`).

## Optional: live AI providers
Set any of these environment variables before starting the backend — keys are never stored in code or shown in the UI:
```bash
OPENAI_API_KEY=... ANTHROPIC_API_KEY=... GEMINI_API_KEY=... node backend/server.js
```
Without keys, collaboration mode is clearly labelled SIMULATED.

## Keeping it running
On this development VM the two processes stop when the environment restarts and are restarted on demand. For a permanent install, run each under a service manager (systemd on Linux, Task Scheduler/NSSM on Windows) with the same commands above.

## Data
All state lives in `backend/data/` (tasks, memory, projects, audit). Back up that folder to preserve RIO's memory. Delete a memory any time from the Command Center.

## One-command startup (added 2026-11-19)
- Linux/dev VM: `bash start-rio.sh` starts Ollama, the backend, the local
  agent and the persistent XTTS voice service (skip the voice service with
  `--no-voice`); `bash stop-rio.sh` stops them. Both are idempotent.
- Windows: `start-rio.bat` / `stop-rio.bat` (see WINDOWS_SETUP.md).
- Upgrade = replace the project files, keep `backend/data/` and `.env`,
  restart. Uninstall = stop the services and delete the project folder;
  nothing is installed system-wide. Recovery: BACKUP_AND_RECOVERY.md.
  Problems: TROUBLESHOOTING.md.

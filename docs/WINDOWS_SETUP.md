# RIO — Windows Setup (Local Agent)

Status: agent built and verified on a Linux VM (pairing, approved-roots guard, folder creation). **Real Windows verification is pending** — it must be tested on Karna's Windows PC before Windows automation is called fully verified.

## Steps on the Windows PC
1. Install Python 3.10+ from python.org (tick "Add python.exe to PATH"). `install-windows.bat` verifies the version and refuses older Pythons.
2. Copy the `rio` folder to the PC (e.g. `C:\rio`).
3. Run `local-runtime\windows-agent\install-windows.bat` once (installs the optional pyautogui + Pillow libraries used for typing/clicks/screenshots; the agent's core needs only the Python standard library).
4. Run `local-runtime\windows-agent\start-agent.bat`. It defaults the approved folders to your Desktop and `%USERPROFILE%\RioSandbox`, starts the agent on `http://127.0.0.1:4180`, and on first run creates `.pairing_token` next to `agent.py` and prints the token once — the backend reads that same file automatically when both run on this PC. The agent only accepts connections from the same PC.
5. Start the backend (`node backend\server.js`) and open http://localhost:4177 — log in with the install token (backend prints where it is: `backend\data\.api_token`) and the Connected Device card should show the agent online.
6. Run the automated validation: `python local-runtime\windows-agent\run-windows-validation.py`. For the full kit including the backend safety checks (per-task cancel + emergency-stop cycle), set the backend token first — it is used only as an auth header and never printed or written into the report:
   ```powershell
   $env:JARVIS_BACKEND_TOKEN = Get-Content backend\data\.api_token
   python local-runtime\windows-agent\run-windows-validation.py
   ``` — it executes the Phase 2.2 desktop + safety tests against the agent and writes an evidence report (`windows-validation-results.md`) into the sandbox folder. Then do the voice checks in `docs/VOICE_TEST_PLAN.md`.

## Ollama on Windows (local AI — optional but recommended)
1. Install Ollama from https://ollama.com (Windows installer). It runs in the system tray and serves `http://localhost:11434` automatically at sign-in.
2. Pull the models: `ollama pull nomic-embed-text` (embeddings) and a chat model, e.g. `ollama pull qwen2.5:0.5b` (small) or a larger one your PC can handle.
3. Start the RIO backend with the chat model name if it differs from the default: `set OLLAMA_MODEL=qwen2.5:0.5b` before `node backend\server.js`. Embeddings need no configuration — the backend detects Ollama automatically.

## Configuration reference (verified from the code, Phase 2.2)
| Setting | Where | Default |
|---|---|---|
| Agent port | env `JARVIS_AGENT_PORT` | 4180 |
| Agent approved folders | env `JARVIS_SANDBOX`, `JARVIS_DESKTOP` | `%USERPROFILE%\RioSandbox`, Desktop |
| Agent pairing token | `local-runtime\windows-agent\.pairing_token` (auto-created, never commit) | — |
| Backend port | `backend\server.js` | 4177 |
| Backend install token | `backend\data\.api_token` (auto-created, shown as a hint in logs only) | — |
| Backend → agent address | env `JARVIS_LOCAL_AGENT` | `http://127.0.0.1:4180` |
| Ollama address / chat model / embedding model | env `OLLAMA_URL`, `OLLAMA_MODEL`, `OLLAMA_EMBED_MODEL` | `http://localhost:11434`, `llama3.1`, `nomic-embed-text` |
| Cloud model keys (optional) | env `OPENAI_API_KEY`, `ANTHROPIC_API_KEY`, `GEMINI_API_KEY` | unset |

## Startup and shutdown
- Startup order: Ollama (automatic) → `start-agent.bat` → `node backend\server.js` → open http://localhost:4177.
- Shutdown: close the backend console (Ctrl+C), close the agent console (Ctrl+C), quit Ollama from the tray if desired. Nothing runs as a Windows service; nothing survives sign-out unless you add the optional Task Scheduler entry below.
- Restart persistence: memory, projects, tasks and document embeddings live in `backend\data\` JSON files and survive restarts (verified at the backend level; the Windows restart check is part of the validation run).

## Security rules (built in)
- Localhost-only binding; pairing token required for every tool call.
- File tools refuse anything outside `JARVIS_SANDBOX` / `JARVIS_DESKTOP`.
- App launching is allowlisted (Notepad, Chrome, Calculator, Explorer, VS Code).
- The backend never claims a window opened unless the agent verifies the process.

## Troubleshooting
- Device card shows offline → agent not running, or port 4180 blocked by a local firewall prompt (allow Python on private/localhost).
- 401 errors → token file mismatch; restart both agent and backend.
- Run at login (optional): create a Task Scheduler task running the agent command at sign-in.

## Full-stack startup & voice service (added 2026-11-19)
- `start-rio.bat` (project root) starts Ollama, the backend, the desktop
  agent and the XTTS voice service in four windows; `stop-rio.bat` stops
  them. For auto-start at login, point a Task Scheduler task at
  `start-rio.bat` instead of the agent alone.
- The voice service (`tools\xtts_service.py`, run with
  `tools\xtts-venv\Scripts\python.exe`) holds the XTTS model in memory
  (~4 GB RAM) so cloned-voice replies don't reload it per sentence. On a
  memory-tight PC, set XTTS_IDLE_UNLOAD_S=1800 in its environment so the
  model unloads after 30 idle minutes. Details: VOICE_SETUP_GUIDE.md.
- Wake word: the openWakeWord "hey_jarvis" detector is proven locally
  (VOICE_SETUP_GUIDE.md) but is NOT yet wired into the agent's microphone
  loop — that lands with the Windows validation session, off by default.

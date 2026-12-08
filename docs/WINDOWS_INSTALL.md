# RIO — Windows Installation Guide (exact steps)

Target: Karna's personal Windows PC on his trusted home Wi-Fi.
Status of this guide: prepared and cross-checked against the code
(2026-11-19). **RIO has NOT yet been executed on Windows hardware** — the
final section is the first-run validation that completes the port. All
logic is verified on Linux; the platform-specific pieces below are the
known differences, and the backend now resolves Windows binary paths
(.exe) automatically.

## What runs (4 processes, started by start-rio.bat)
| Process | Port | Reachable from |
|---|---|---|
| RIO backend (Node.js) | 4177 | LAN (needed by the phone) — every API call requires the owner token or a paired-device token |
| Desktop agent (Python) | 4180 | **localhost only** |
| XTTS voice service (Python) | 4191 | **localhost only** |
| Ollama | 11434 | **localhost only** |

Never port-forward any of these on your router. The phone reaches the
backend only inside your home network.

## Step 0 — Transfer the project to the PC
The project is **not on GitHub** (no git repository exists yet). Choose
ONE transfer route:

**Route A — transfer archive (recommended).** Ask Gandiva Dari to build
the transfer ZIP (code + your data + config, with or without the 1.8 GB
voice-model cache). Copy it to the PC by USB/local network, extract to
e.g. `C:\RIO`, delete the ZIP afterwards — the full variant contains your
`.env` keys and tokens, so treat the file itself as a secret.

**Route B — manual copy.** Copy the whole project folder EXCEPT these
rebuildable directories (they contain Linux binaries/caches that cannot
run on Windows anyway):
`tools\xtts-venv`, `tools\ollama`, `tools\pw-browsers`, `tools\venv`,
`tools\android`, `tools\xdg-data`, `backups`, `apps\android\app\build`,
`apps\android\build`.

**Route C — GitHub (only with your explicit approval).** A private repo
can be created and pushed on your word; `.gitignore` already excludes
.env, tokens, data files, keystores and all model caches. Nothing has
been pushed anywhere.

## Step 1 — Install prerequisites
1. **Node.js LTS** (v20 or v22) from nodejs.org — default installer options.
2. **Python 3.11+** from python.org — tick **"Add python.exe to PATH"**.
3. **Ollama for Windows** from ollama.com/download.
4. Optional: **ffmpeg** (for audio conversion; `winget install ffmpeg`),
   **Tesseract OCR** + **Poppler** (only for scanned-PDF OCR).

Verify in a new Command Prompt:
```
node --version
python --version
ollama --version
```

## Step 2 — Configure
In the project folder:
```
copy .env.example .env
notepad .env
```
Fill in the same keys you use now (OpenAI, Anthropic, ElevenLabs…). If
you transferred your data, your existing `.env`, memory, projects and
paired devices come with it — do NOT copy `.env` content through chat or
email; it moves only inside the transfer file.

## Step 3 — Local AI models (Ollama)
```
ollama pull nomic-embed-text
ollama pull qwen2.5:0.5b
```

## Step 4 — Voice + browser Python environments
XTTS cloned voice (CPU install; a GPU machine may use the default torch):
```
python -m venv tools\xtts-venv
tools\xtts-venv\Scripts\pip install --upgrade pip
tools\xtts-venv\Scripts\pip install coqui-tts --index-url https://download.pytorch.org/whl/cpu --extra-index-url https://pypi.org/simple
```
Playwright (only needed for the agent's `browse` tool):
```
pip install playwright
python -m playwright install chromium
```

## Step 5 — Piper + whisper.cpp (Windows binaries)
- **Piper**: download `piper_windows_amd64.zip` from the rhasspy/piper
  GitHub releases and extract it so the binary lands at
  `tools\piper\piper\piper.exe`. The voice files (`*.onnx`) are already in
  `tools\piper\` — they are platform-independent, keep them.
- **whisper.cpp**: download a Windows build from the ggml-org/whisper.cpp
  GitHub releases (e.g. `whisper-bin-x64.zip`), put `whisper-cli.exe`
  (older zips call it `main.exe` — rename it) into
  `tools\whisper-src\build\bin\`, and make sure
  `tools\whisper-src\models\ggml-tiny.en.bin` is present (it transfers
  with the project; otherwise download it from the whisper.cpp repo's
  model links).

## Step 6 — XTTS model cache (choose one)
- **Copy**: transfer `tools\hf-cache` (1.8 GB) — the launcher
  (`tools\xtts-service-start.bat`) already points HF_HOME at it.
- **Re-download**: skip the copy; the model downloads automatically the
  first time the voice service starts (internet needed once).

## Step 7 — Firewall
The first time the backend starts, Windows may ask about Node.js —
choose **Private networks only**. To pre-allow it (admin PowerShell):
```
New-NetFirewallRule -DisplayName "RIO Backend (Private LAN)" -Direction Inbound -Program "<node.exe path>" -Action Allow -Profile Private
```
Keep your Wi-Fi network profile set to **Private** at home. RIO's other
ports (4180/4191/11434) bind to localhost in code and need no rule.

## Step 8 — Start RIO
```
cd C:\RIO
start-rio.bat
```
Four minimized windows open (Ollama, Backend, Agent, Voice). The voice
service needs ~1 minute to load its model. Open
**http://localhost:4177** — the Command Center. Paste the install token
from `backend\data\.api_token` when prompted (first run only).
Stop everything later with `stop-rio.bat`.

Quick health checks (Command Prompt):
```
curl.exe http://localhost:4177/api/health
curl.exe http://127.0.0.1:4180/health
curl.exe http://127.0.0.1:4191/health
```

## Step 9 — Connect the Android phone
Same Wi-Fi as the PC. Find the PC address with `ipconfig` (e.g.
192.168.1.10). In the Command Center start pairing, then in the RIO
Companion app enter `http://192.168.1.10:4177` and the 6-digit code.
(The app refuses public http:// addresses; LAN addresses are accepted by
design. Remote access from outside home is NOT set up — it needs the
hosted-HTTPS route in PRODUCTION_DEPLOYMENT.md and your approval.)

## Step 10 — First-run Windows validation (do once)
```
python local-runtime\windows-agent\run-windows-validation.py
```
Then work through `docs\VOICE_TEST_PLAN.md` (microphone/speaker checks)
and `docs\ANDROID_DEVICE_CHECKLIST.md` on the phone, and send the results
back — that session is what turns every "Windows PENDING" item in the
reports into a real PASS/FAIL.

## Transfer-size reference (measured 2026-11-19)
- Core project (code, docs, data, assets): **under 100 MB**
- `tools\hf-cache` (XTTS model): 1.8 GB — optional copy (Step 6)
- Piper voices inside `tools\piper`: ~190 MB — keep (Step 5)
- Ollama models: ~640 MB — re-pulled in Step 3 (or copy `%USERPROFILE%\.ollama` equivalent from a Windows machine later)
- NOT transferable (Linux builds — recreated above): `tools\xtts-venv`
  1.9 GB, `tools\ollama` 1.9 GB, `tools\pw-browsers` 700 MB,
  `tools\venv` 182 MB, `tools\android` 1.6 GB (only needed to rebuild
  the APK; Android Studio on the PC replaces it)

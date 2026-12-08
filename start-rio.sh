#!/bin/bash
# RIO — single startup procedure (Linux/dev VM).
# Starts, in order: Ollama -> backend -> local agent -> XTTS voice service,
# skipping anything already healthy, then prints a status summary.
# Usage: bash start-jarvis.sh [--no-voice]   (--no-voice skips the ~4 GB XTTS service)
cd ~/workspace/jarvis
VOICE=1; [ "$1" = "--no-voice" ] && VOICE=0
up() { curl -s -m 2 "$1" >/dev/null 2>&1; }

if up http://127.0.0.1:11434/api/tags; then echo "Ollama: already up"; else
  TMPDIR=$HOME/ollama-tmp OLLAMA_HOST=127.0.0.1:11434 nohup tools/ollama/bin/ollama serve > /tmp/rio-ollama.log 2>&1 &
  echo "Ollama: started"; fi
if up http://localhost:4177/api/health; then echo "Backend: already up"; else
  nohup node backend/server.js > /tmp/rio-backend.log 2>&1 & echo "Backend: started"; fi
if up http://127.0.0.1:4180/health; then echo "Local agent: already up"; else
  RIO_SANDBOX=$HOME/workspace/jarvis/sandbox RIO_DESKTOP=$HOME/workspace/jarvis/sandbox \
  PYTHONPATH=$HOME/workspace/jarvis/tools/venv/lib/python3.12/site-packages \
  PLAYWRIGHT_BROWSERS_PATH=$HOME/workspace/jarvis/tools/pw-browsers \
  JARVIS_SANDBOX="$PWD/sandbox" nohup python3 local-runtime/windows-agent/agent.py > /tmp/rio-agent.log 2>&1 & echo "Local agent: started"; fi
if [ "$VOICE" = "1" ]; then
  if up http://127.0.0.1:4191/health; then echo "XTTS voice service: already up"; else bash tools/xtts-service-start.sh; fi
else echo "XTTS voice service: skipped (--no-voice); speak falls back to per-call XTTS, then Piper"; fi
sleep 3
echo "--- status ---"
curl -s http://localhost:4177/api/health && echo " <- backend"
curl -s http://127.0.0.1:4180/health | head -c 90; echo " <- agent"
curl -s http://127.0.0.1:11434/api/tags >/dev/null && echo "ollama OK"
[ "$VOICE" = "1" ] && curl -s http://127.0.0.1:4191/health | python3 -c "import json,sys; d=json.load(sys.stdin); print('xtts service: loaded =', d['loaded'], '(model takes ~45-60 s to load after start)')" 2>/dev/null
echo "Open the Command Center: http://localhost:4177"

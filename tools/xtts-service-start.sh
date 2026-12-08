#!/bin/bash
# Start the persistent XTTS voice service (loads the model once).
# PID: tools/.xtts_service.pid   Log: /tmp/rio-xtts-service.log
# Optional env: XTTS_PORT (4191), XTTS_MAX_QUEUE (4), XTTS_RSS_LIMIT_MB (5600),
#               XTTS_IDLE_UNLOAD_S (0 = never unload; set e.g. 1800 on
#               memory-tight machines to free ~4 GB after 30 idle minutes)
cd ~/workspace/jarvis
if [ -f tools/.xtts_service.pid ] && kill -0 "$(cat tools/.xtts_service.pid)" 2>/dev/null; then
  echo "xtts service already running (pid $(cat tools/.xtts_service.pid))"
  exit 0
fi
COQUI_TOS_AGREED=1 HF_HOME=$HOME/workspace/jarvis/tools/hf-cache XDG_DATA_HOME=$HOME/workspace/jarvis/tools/xdg-data \
  nohup tools/xtts-venv/bin/python tools/xtts_service.py > /tmp/rio-xtts-service.log 2>&1 &
echo $! > tools/.xtts_service.pid
echo "xtts service starting (pid $!) — model loads in ~45 s; check: curl -s http://127.0.0.1:${XTTS_PORT:-4191}/health"

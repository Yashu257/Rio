#!/bin/bash
# Stop the persistent XTTS voice service cleanly (API shutdown, then PID).
cd ~/workspace/jarvis
TOK=""
[ -f tools/.xtts_token ] && TOK=$(cat tools/.xtts_token)
if [ -n "$TOK" ]; then
  curl -s -X POST -H "X-Jarvis-Service-Token: $TOK" -H "Content-Type: application/json" -d '{}' http://127.0.0.1:${XTTS_PORT:-4191}/shutdown >/dev/null 2>&1
  sleep 1
fi
if [ -f tools/.xtts_service.pid ]; then
  PID=$(cat tools/.xtts_service.pid)
  if kill -0 "$PID" 2>/dev/null; then kill "$PID"; echo "stopped pid $PID"; else echo "service not running"; fi
  rm -f tools/.xtts_service.pid
else
  echo "no pid file — service not running under this script"
fi

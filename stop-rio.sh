#!/bin/bash
# RIO — stop all services started by start-rio.sh (Linux/dev VM).
# Data is on disk and untouched; the emergency-stop latch, if engaged,
# persists across restarts by design.
cd ~/workspace/jarvis
bash tools/xtts-service-stop.sh 2>/dev/null || true
for pat in "[s]erver.js" "[a]gent.py" "[o]llama serve"; do
  PID=$(ps aux | grep "$pat" | awk '{print $2}' | head -1)
  if [ -n "$PID" ]; then kill "$PID" && echo "stopped $pat (pid $PID)"; fi
done
echo "RIO stopped."

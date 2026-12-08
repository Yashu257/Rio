#!/usr/bin/env python3
"""XTTS verification perf runner (replaces the GNU-time shell version —
/usr/bin/time is not installed in this VM).

For each sentence: fresh xtts_clone.py process (the current production
architecture), HF_HUB_OFFLINE=1 to prove generation needs no network.
Reports per run: wall time, child CPU (user+sys from RUSAGE_CHILDREN),
child peak RSS, the generator's own load_s/gen_s split, and the produced
audio's duration.
"""
import subprocess, time, resource, json, os, sys

ROOT = os.path.expanduser("~/workspace/jarvis")
ENV = {**os.environ, "COQUI_TOS_AGREED": "1",
       "HF_HOME": f"{ROOT}/tools/hf-cache", "XDG_DATA_HOME": f"{ROOT}/tools/xdg-data",
       "HF_HUB_OFFLINE": "1"}
SENTENCES = [
    (1, "Hello. I am RIO. How can I help you today?"),
    (2, "Your project analysis is complete. I have identified three important issues."),
    (3, "Ananta. No beginning, no end."),
]

def duration(path):
    out = subprocess.run(["ffprobe", "-v", "error", "-show_entries", "format=duration",
                          "-of", "csv=p=0", path], capture_output=True, text=True).stdout.strip()
    return float(out) if out else None

for n, text in SENTENCES:
    out_path = f"{ROOT}/sandbox/voice-samples/verify/v{n}.wav"
    before = resource.getrusage(resource.RUSAGE_CHILDREN)
    t0 = time.time()
    p = subprocess.run([f"{ROOT}/tools/xtts-venv/bin/python", f"{ROOT}/tools/xtts_clone.py",
                        text, out_path], capture_output=True, text=True, env=ENV)
    wall = time.time() - t0
    after = resource.getrusage(resource.RUSAGE_CHILDREN)
    j = None
    for line in p.stdout.splitlines():
        if line.startswith("{"):
            j = json.loads(line)
    print(f"===== SENTENCE {n}: {text!r}")
    if j:
        print(f"  generator: load_s={j['load_s']} gen_s={j['gen_s']} bytes={j['bytes']}")
    else:
        print("  GENERATOR FAILED. stderr tail:", p.stderr[-400:])
    print(f"  wall_s={wall:.1f} child_cpu_s={(after.ru_utime - before.ru_utime) + (after.ru_stime - before.ru_stime):.1f} "
          f"child_peak_rss_mb={after.ru_maxrss / 1024:.0f} audio_duration_s={duration(out_path)}")
print("===== ALL DONE =====")

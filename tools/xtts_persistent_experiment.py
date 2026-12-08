#!/usr/bin/env python3
"""Experiment for the verification report: does keeping XTTS v2 loaded in
ONE persistent process remove the per-request model-load cost?

Loads the model once, generates two sentences in-process, and reports
load time, per-sentence generation time, and process RSS after load and
after each generation (psutil). Run with HF_HUB_OFFLINE=1 — fully local.
This is an experiment only; production still uses per-call processes.
"""
import time, json, os
import psutil

ROOT = os.path.expanduser("~/workspace/jarvis")
REF = f"{ROOT}/assets/voice-reference/jarvis-reference-clip20s.wav"
OUT = f"{ROOT}/sandbox/voice-samples/verify"
proc = psutil.Process()
def rss():
    return round(proc.memory_info().rss / 1024 / 1024)

t0 = time.time()
from TTS.api import TTS
tts = TTS("tts_models/multilingual/multi-dataset/xtts_v2", gpu=False)
print(json.dumps({"event": "loaded", "load_s": round(time.time() - t0, 1), "rss_mb_after_load": rss()}))
for i, text in enumerate(["Hello. I am RIO. How can I help you today?",
                          "Ananta. No beginning, no end."], 1):
    t1 = time.time()
    tts.tts_to_file(text=text, speaker_wav=REF, language="en", file_path=f"{OUT}/persist{i}.wav")
    print(json.dumps({"event": "generated", "n": i, "gen_s": round(time.time() - t1, 1),
                      "rss_mb": rss(), "bytes": os.path.getsize(f"{OUT}/persist{i}.wav")}))
print(json.dumps({"event": "done", "rss_mb_final": rss()}))

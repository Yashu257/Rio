#!/usr/bin/env python3
"""NOTE (2026-11-19, rename to RIO): the primary wake-word tool is now
tools/wakeword/rio_wakeword.py — config-driven (tools/wakeword/config.json),
default phrase "Hey RIO" (custom local classifier), with "Hey JARVIS" kept as
a legacy option. This file remains the original hey_jarvis file test.
"""Wake-word detector test (Phase B2): openWakeWord 'hey_jarvis' model,
fully local ONNX inference on WAV files (16 kHz mono int16).

Usage: wakeword_test.py <wav> [<wav> ...]
Prints per file: max hey_jarvis score and DETECTED (>0.5) or not.
This tests the detector pipeline on files; live microphone capture is a
Windows-agent function and remains hardware-pending.
"""
import sys, os
import numpy as np
from scipy.io import wavfile
from openwakeword.model import Model

MODEL = os.path.expanduser("~/workspace/jarvis/tools/xtts-venv/lib/python3.12/site-packages/openwakeword/resources/models/hey_jarvis_v0.1.onnx")

def score_file(path, model):
    sr, data = wavfile.read(path)
    if sr != 16000:
        raise SystemExit(f"{path}: sample rate {sr} != 16000 (convert first)")
    if data.dtype != np.int16:
        data = (data / np.max(np.abs(data)) * 32767).astype(np.int16)
    # 1.5 s of leading silence: in live mic streaming the model always has
    # prior context; a file that starts mid-phrase starves its features.
    data = np.concatenate([np.zeros(24000, dtype=np.int16), data])
    model.reset()
    best = 0.0
    frame = 1280  # 80 ms at 16 kHz
    for i in range(0, len(data) - frame, frame):
        pred = model.predict(data[i:i + frame])
        for k, v in pred.items():
            if k.startswith("hey_jarvis"):
                best = max(best, float(v))
    return best

if __name__ == "__main__":
    m = Model(wakeword_model_paths=[MODEL])
    for p in sys.argv[1:]:
        s = score_file(p, m)
        print(f"{os.path.basename(p)}: max hey_jarvis score = {s:.3f} -> {'DETECTED' if s > 0.5 else 'not detected'}")

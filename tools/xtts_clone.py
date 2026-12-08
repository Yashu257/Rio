#!/usr/bin/env python3
"""RIO local free voice cloning — XTTS v2 (Coqui) zero-shot cloning.

Generates speech in the voice of a reference clip, fully locally, no API,
no cost. Model: XTTS v2 (Coqui Public Model License — personal /
non-commercial use). Runs on CPU; first run downloads the model (~2 GB)
into the HuggingFace cache under tools/hf-cache.

Usage: xtts_clone.py "<text>" <output.wav> [reference.wav]
Defaults: reference = assets/voice-reference/jarvis-reference-clip20s.wav
Prints a single JSON status line on stdout at the end.
"""
import sys, os, json, time

ROOT = os.path.expanduser("~/workspace/jarvis")

def main():
    text = sys.argv[1]
    out = sys.argv[2]
    ref = sys.argv[3] if len(sys.argv) > 3 else os.path.join(ROOT, "assets/voice-reference/jarvis-reference-clip20s.wav")
    t0 = time.time()
    from TTS.api import TTS
    tts = TTS("tts_models/multilingual/multi-dataset/xtts_v2", gpu=False)
    load_s = time.time() - t0
    t1 = time.time()
    tts.tts_to_file(text=text, speaker_wav=ref, language="en", file_path=out)
    gen_s = time.time() - t1
    size = os.path.getsize(out) if os.path.exists(out) else 0
    print(json.dumps({"ok": size > 1000, "engine": "XTTS v2 (local, free)", "out": out,
                      "bytes": size, "load_s": round(load_s, 1), "gen_s": round(gen_s, 1),
                      "text": text, "reference": os.path.basename(ref)}))

if __name__ == "__main__":
    main()

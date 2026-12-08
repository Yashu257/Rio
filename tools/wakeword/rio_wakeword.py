#!/usr/bin/env python3
"""RIO wake-word detection (fully local, openWakeWord-based).

Configuration lives in config.json next to this file:
  - default phrase: "Hey RIO" — a custom logistic-regression classifier on
    top of openWakeWord's shared melspectrogram/embedding models, trained
    locally on synthetic speech (see train_hey_rio.py). No cloud streaming,
    no account, audio never leaves the device.
  - legacy phrase: "Hey JARVIS" — openWakeWord's bundled hey_jarvis model,
    kept working for backward compatibility.

Usage:
  python3 rio_wakeword.py <file.wav> [--phrase "Hey RIO"]
Prints one JSON line: {phrase, score, threshold, detected}.
Detection slides a 2.5 s window over the file (0.5 s hop) and reports the
maximum score, mirroring how a live microphone stream would be scored.
"""
import json, sys
from pathlib import Path

import numpy as np
from scipy.io import wavfile

HERE = Path(__file__).resolve().parent
SR = 16000
CLIP = 40000

def load_config():
    return json.loads((HERE / "config.json").read_text())

def load_wav_16k(path):
    sr, data = wavfile.read(path)
    if data.ndim > 1:
        data = data[:, 0]
    if sr != SR:
        n = int(len(data) * SR / sr)
        data = np.interp(np.linspace(0, len(data) - 1, n), np.arange(len(data)), data).astype(data.dtype)
    if data.dtype != np.int16:
        data = (np.clip(data, -1, 1) * 32767).astype(np.int16)
    return data

WIN = 20800  # 1.3 s analysis window the classifier was trained on

def score_hey_rio(samples: np.ndarray, weights_path: Path) -> tuple[float, float]:
    from openwakeword.utils import AudioFeatures
    w = np.load(weights_path)
    coef, intercept = w["coef"], float(w["intercept"][0])
    mean, scale, thr = w["scaler_mean"], w["scaler_scale"], float(w["threshold"][0])
    # windows: whole file if short, else 1.3 s windows with 0.25 s hop
    starts = [0] if len(samples) <= WIN else list(range(0, len(samples) - WIN + 1, 4000))
    if starts[-1] != max(0, len(samples) - WIN):
        starts.append(max(0, len(samples) - WIN))
    clips = []
    for st in starts:
        c = np.zeros(WIN, dtype=np.int16)
        seg = samples[st:st + WIN]
        c[:len(seg)] = seg
        clips.append(c)
    af = AudioFeatures()
    emb = af.embed_clips(np.stack(clips))
    feats = np.concatenate([emb.max(axis=1), emb.mean(axis=1)], axis=1).astype(np.float32)
    z = (feats - mean) / scale
    logits = z @ coef + intercept
    probs = 1 / (1 + np.exp(-logits))
    return float(probs.max()), thr

def score_hey_jarvis(samples: np.ndarray) -> tuple[float, float]:
    import openwakeword
    from openwakeword.model import Model
    m = Model(wakeword_model_paths=[str(Path(openwakeword.__file__).parent / "resources" / "models" / "hey_jarvis_v0.1.onnx")])
    best = 0.0
    pad = np.zeros(24000, dtype=np.int16)
    stream = np.concatenate([pad, samples])
    for i in range(0, len(stream) - 1280 + 1, 1280):
        pred = m.predict(stream[i:i + 1280])
        for v in pred.values():
            best = max(best, float(v))
    return best, 0.5

def main():
    if len(sys.argv) < 2:
        print(json.dumps({"error": "usage: rio_wakeword.py <file.wav> [--phrase \"Hey RIO\"]"}))
        return 1
    path = sys.argv[1]
    cfg = load_config()
    phrase = cfg.get("default_phrase", "Hey RIO")
    if "--phrase" in sys.argv:
        phrase = sys.argv[sys.argv.index("--phrase") + 1]
    entry = cfg["phrases"].get(phrase)
    if entry is None:
        print(json.dumps({"error": f"unknown phrase {phrase!r}; configured: {list(cfg['phrases'])}"}))
        return 1
    samples = load_wav_16k(path)
    if entry["type"] == "custom_lr":
        score, thr = score_hey_rio(samples, HERE / entry["weights"])
    else:
        score, thr = score_hey_jarvis(samples)
    print(json.dumps({"phrase": phrase, "score": round(score, 4), "threshold": thr, "detected": bool(score >= thr)}))
    return 0

if __name__ == "__main__":
    sys.exit(main())

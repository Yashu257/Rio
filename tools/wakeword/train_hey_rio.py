#!/usr/bin/env python3
"""Train the custom "Hey RIO" wake-word classifier (v2).

Fully local. Lessons from v1 (whole-clip pooling overfit the training
layout and missed unseen voices/phrases) applied here:
  - THREE different Piper voices (amy US female, ryan US male, alan GB male).
  - Features come from a short 1.3 s window aligned to the phrase, not the
    whole 2.5 s clip — matching how the runtime detector slides windows.
  - Validation is CROSS-VOICE: train on amy+ryan, validate on alan, so the
    number reported is an honest unseen-speaker estimate.
  - Independent tests: XTTS cloned-voice clips (never in training), an
    unseen phrase, and the hard negative "Hey Jarvis".

Features: openWakeWord melspectrogram+embedding models (embed_clips),
pooled [max, mean] over the window -> 192 dims; sklearn logistic regression.
Outputs: hey_rio_lr.npz, train_metrics.json in this directory.
"""
import json, subprocess
from pathlib import Path

import numpy as np
from scipy.io import wavfile

ROOT = Path(__file__).resolve().parents[2]
HERE = Path(__file__).resolve().parent
PIPER = ROOT / "tools" / "piper" / "piper" / "piper"
VOICES = {"amy": ROOT / "tools" / "piper" / "en_US-amy-low.onnx",
          "ryan": ROOT / "tools" / "piper" / "en_US-ryan-low.onnx",
          "alan": ROOT / "tools" / "piper" / "en_GB-alan-low.onnx"}
SR = 16000
CLIP = 40000          # 2.5 s canvas
WIN = 20800           # 1.3 s analysis window
rng = np.random.default_rng(20261119)

POS = ["Hey Rio.", "Hey Rio!", "Hey Rio, what time is it?", "Hey Rio, tell me a joke.",
       "Hey Rio, turn on the lights.", "Hey Rio, open YouTube.", "Hey Rio, how are you?"]
NEG = ["Hey Jarvis, what time is it?", "Hey Jarvis.", "Hey Siri, what time is it?",
       "Okay Google, play some music.", "Hello computer, open the file.",
       "What is the weather today?", "Tell me a joke please.",
       "Turn on the lights in the kitchen.", "Rio is a city in Brazil.",
       "Hey Leo, come here.", "Hey Mia, what time is it?",
       "The quick brown fox jumps over the lazy dog.", "Play some music please.",
       "What time is it?"]

_cache = {}
def piper_wav(voice: str, text: str) -> np.ndarray:
    key = (voice, text)
    if key in _cache:
        return _cache[key]
    out = Path("/tmp") / f"ww_{voice}_{abs(hash(text)) % 10**8}.wav"
    subprocess.run([str(PIPER), "--model", str(VOICES[voice]), "--output_file", str(out)],
                   input=text.encode(), check=True, capture_output=True)
    sr, data = wavfile.read(out)
    assert sr == SR, sr
    x = data.astype(np.float32) / 32768.0
    _cache[key] = x
    return x

def augment(x: np.ndarray):
    """Returns (2.5 s int16 clip, speech onset in samples)."""
    rate = float(rng.uniform(0.80, 1.25))
    n = max(1, int(len(x) / rate))
    x = np.interp(np.linspace(0, len(x) - 1, n), np.arange(len(x)), x).astype(np.float32)
    if rng.random() < 0.3:
        k = int(rng.integers(2, 5))
        x = np.convolve(x, np.ones(k) / k, mode="same").astype(np.float32)
    clip = np.zeros(CLIP, dtype=np.float32)
    off = int(rng.uniform(0.25, 0.6) * SR)
    end = min(CLIP, off + len(x))
    if end > off:
        clip[off:end] = x[:end - off]
    if rng.random() < 0.45:
        w = rng.standard_normal(CLIP).astype(np.float32)
        brown = np.cumsum(w); brown = brown / (np.abs(brown).max() + 1e-9)
        clip = clip + brown * float(rng.uniform(0.01, 0.05))
    clip = clip * float(rng.uniform(0.5, 1.0))
    peak = np.abs(clip).max()
    if peak > 0.99:
        clip = clip / peak * 0.99
    return (clip * 32767).astype(np.int16), off

def window(clip: np.ndarray, onset: int) -> np.ndarray:
    start = int(onset - 0.15 * SR + rng.uniform(-0.05, 0.05) * SR)
    out = np.zeros(WIN, dtype=np.int16)
    lo, hi = max(0, start), min(CLIP, start + WIN)
    if hi > lo:
        out[lo - start:hi - start] = clip[lo:hi]
    return out

def build(voice: str, phrases, per_phrase):
    wins = []
    for ph in phrases:
        base = piper_wav(voice, ph)
        for _ in range(per_phrase):
            clip, off = augment(base)
            wins.append(window(clip, off))
    # non-speech negatives handled by caller for the negative set
    return wins

def main():
    from openwakeword.utils import AudioFeatures
    from sklearn.linear_model import LogisticRegression
    from sklearn.preprocessing import StandardScaler

    print("generating clips (3 voices)…", flush=True)
    train_w, train_y, val_w, val_y = [], [], [], []
    for voice, is_val in (("amy", False), ("ryan", False), ("alan", True)):
        pw = build(voice, POS, 16)          # 112 per voice
        nw = build(voice, NEG, 8)           # 112 per voice
        # extra non-speech negatives: silence + noise windows
        for _ in range(24):
            noise = (rng.standard_normal(WIN) * rng.uniform(200, 3000)).astype(np.int16)
            nw.append(noise if rng.random() < 0.5 else np.zeros(WIN, dtype=np.int16))
        W = pw + nw
        Y = [1] * len(pw) + [0] * len(nw)
        (val_w, val_y) if is_val else (train_w, train_y)
        if is_val: val_w, val_y = W, Y
        else: train_w += W; train_y += Y
    Xtr = np.stack(train_w); ytr = np.array(train_y)
    Xva = np.stack(val_w); yva = np.array(val_y)

    af = AudioFeatures()
    def feats(clips):
        emb = af.embed_clips(clips)
        return np.concatenate([emb.max(axis=1), emb.mean(axis=1)], axis=1).astype(np.float32)
    print("extracting embeddings…", flush=True)
    Ftr, Fva = feats(Xtr), feats(Xva)
    sc = StandardScaler().fit(Ftr)
    clf = LogisticRegression(C=1.0, max_iter=3000).fit(sc.transform(Ftr), ytr)
    ptr = clf.predict_proba(sc.transform(Ftr))[:, 1]
    pva = clf.predict_proba(sc.transform(Fva))[:, 1]
    thr = 0.5
    metrics = {
        "method": "train voices amy+ryan; validation voice alan (cross-voice, unseen speaker)",
        "train_acc": float(((ptr > thr) == ytr).mean()),
        "val_acc_cross_voice": float(((pva > thr) == yva).mean()),
        "val_pos_score_min": float(pva[yva == 1].min()),
        "val_neg_score_max": float(pva[yva == 0].max()),
        "threshold": thr, "n_train": int(len(ytr)), "n_val": int(len(yva)),
    }

    def score_samples(samples_f32: np.ndarray) -> float:
        # slide 1.3 s windows, hop 0.25 s, take max — mirrors the runtime detector
        x = (np.clip(samples_f32, -1, 1) * 32767).astype(np.int16)
        starts = [0] if len(x) <= WIN else list(range(0, len(x) - WIN + 1, 4000))
        if starts[-1] != max(0, len(x) - WIN):
            starts.append(max(0, len(x) - WIN))
        clips = []
        for st in starts:
            c = np.zeros(WIN, dtype=np.int16); seg = x[st:st + WIN]; c[:len(seg)] = seg
            clips.append(c)
        fv = feats(np.stack(clips))
        return float(clf.predict_proba(sc.transform(fv))[:, 1].max())

    def score_file(path):
        sr, data = wavfile.read(path)
        if data.ndim > 1: data = data[:, 0]
        f = data.astype(np.float32) / (32768.0 if data.dtype == np.int16 else 1.0)
        if sr != SR:
            n = int(len(f) * SR / sr)
            f = np.interp(np.linspace(0, len(f) - 1, n), np.arange(len(f)), f).astype(np.float32)
        return score_samples(f)

    metrics["test_xtts_rio1_score"] = score_file(HERE / "data" / "test_xtts_rio1.wav")
    metrics["test_xtts_rio2_score"] = score_file(HERE / "data" / "test_xtts_rio2.wav")
    metrics["test_unseen_phrase_amy_score"] = score_samples(piper_wav("amy", "Hey Rio, what is the capital of France?"))
    metrics["test_unseen_phrase_alan_score"] = score_samples(piper_wav("alan", "Hey Rio, what is the capital of France?"))
    metrics["test_piper_hey_jarvis_score"] = score_file(ROOT / "sandbox" / "voice-samples" / "wakeword" / "positive-piper.wav")
    metrics["test_piper_control_score"] = score_file(ROOT / "sandbox" / "voice-samples" / "wakeword" / "negative-piper.wav")

    np.savez(HERE / "hey_rio_lr.npz", coef=clf.coef_[0], intercept=clf.intercept_,
             scaler_mean=sc.mean_, scaler_scale=sc.scale_, threshold=np.array([thr]))
    (HERE / "train_metrics.json").write_text(json.dumps(metrics, indent=2))
    print(json.dumps(metrics, indent=2))

if __name__ == "__main__":
    main()

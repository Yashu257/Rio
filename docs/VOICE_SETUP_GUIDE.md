# RIO — Voice Setup Guide (as built, 2026-11-19)

## Engines, in the order `auto` tries them
1. **ElevenLabs cloned voice** — only if ELEVENLABS_API_KEY *and*
   ELEVENLABS_VOICE_ID are set. Currently the voice ID does not exist:
   Karna's key lacks `voices_write` and the account is on the Free plan
   (provider-verified 2026-11-19). Optional upgrade path only.
2. **XTTS v2 local clone (the Ananta voice)** — free, offline, the default
   custom voice. Zero-shot clone of `assets/voice-reference/jarvis-reference.mp3`
   (conditioning clip: `jarvis-reference-clip20s.wav`, 20 s).
3. **Piper** (`en_US-amy-low`) — fast fixed voice, always-available fallback.

Speech recognition: **whisper.cpp** (ggml-tiny.en) via /api/voice/transcribe;
the dashboard also offers the browser's own recognizer and a local-mic mode.

## Persistent XTTS service (Phase B)
- Code: `tools/xtts_service.py` (Python, in `tools/xtts-venv`). Binds
  127.0.0.1:4191, token auth via `tools/.xtts_token` (0600, auto-created).
- Start/stop: `bash tools/xtts-service-start.sh` / `bash tools/xtts-service-stop.sh`
  (also started by `start-rio.sh`; skip with `--no-voice`).
- Behaviour: model (~1.8 GB) loads **once** at startup (~45–65 s); requests
  are queued (max `XTTS_MAX_QUEUE`, default 4; overflow -> HTTP 503 so the
  backend falls back instead of piling up); one generation at a time;
  text is split into sentences and **cancellation is honoured between
  sentences** (POST /cancel {id} or {all:true}); if process RSS exceeds
  `XTTS_RSS_LIMIT_MB` (default 5600) the model reloads once, then refuses
  with 503; `XTTS_IDLE_UNLOAD_S` > 0 unloads the model after that many idle
  seconds (0 = never; recommended 1800 on memory-tight machines).
- Backend path: /api/voice/speak tries the service, then the per-call
  process (`tools/xtts_clone.py`), then Piper (in `auto`). Emergency stop
  sends cancel-all to the service; the speak endpoint is also 409-latched
  while stopped. Client disconnect in the dashboard cancels the job.
- Status: GET /api/voice/service (backend) or GET :4191/health (direct).
- Measured on the dev VM (CPU-only): per-call path 90–123 s per sentence;
  service path 43–59 s per sentence after the one-time load; service RSS
  ~3.9–4.2 GB stable. On a GPU machine generation is far faster.

## Licence — read this before any commercial thought
XTTS v2 **model weights and outputs** are under the **Coqui Public Model
License 1.0.0: non-commercial use only** (personal/hobby use is explicitly
permitted — full text in the model cache, `tools/hf-cache/.../LICENSE.txt`).
The coqui-tts library code is MPL-2.0. RIO's use is personal, so it is
compliant; do not use this voice commercially. Piper and whisper.cpp have
their own (permissive) licences.

## Wake word ("Hey RIO") — configurable, default proven on files, mic pending
- Configuration: `tools/wakeword/config.json` — `default_phrase` is
  **"Hey RIO"**; listening is **off by default**, fully local, and no audio
  ever leaves the device. Runtime: `tools/wakeword/rio_wakeword.py`.
- **"Hey RIO" detector (default)**: openWakeWord ships no "hey rio" model,
  so a custom classifier was trained locally (2026-11-19,
  `tools/wakeword/train_hey_rio.py`): logistic regression over openWakeWord
  melspectrogram/embedding features, trained on synthetic speech from three
  Piper voices with augmentation. Honest measured results
  (`tools/wakeword/train_metrics.json`): cross-voice validation accuracy
  **97.6%** (trained on two voices, validated on a third, unseen voice);
  the XTTS cloned voice saying "Hey Rio…" scored **0.60 / 0.99** (detected,
  never trained on); an unseen phrase scored 0.71–1.00 (detected);
  "Hey Jarvis" speech scored 0.017 (correctly rejected). Human voices are
  NOT yet tested — no microphone exists in the dev environment; expect to
  validate (and possibly retrain with real samples) on the owner's PC.
- **"Hey JARVIS" (legacy option)**: openWakeWord's bundled `hey_jarvis`
  model, kept working for backward compatibility — verified 0.999 on a
  Piper "Hey Jarvis" sample and 0.0005 on a "Hey Rio" sample.
- Privacy design for the Windows agent integration (pending hardware
  phase): detection runs on-device only; nothing is recorded or sent
  anywhere before the wake word fires; the microphone is only opened while
  the owner has enabled listening.
- NOT yet wired into the Windows agent's microphone loop — that requires
  the Windows hardware session (VOICE_TEST_PLAN.md items remain PENDING).

# RIO — Voice Engine Evaluation (Phase 6)

## Implemented and code-verified
- Push-to-talk via the browser Web Speech API (`SpeechRecognition`, en-IN), with a visible recording state on the mic button.
- Text-to-speech via `speechSynthesis`; **Speak** and **Stop speaking** controls; starting a new recording or pressing Stop cancels current speech (interrupt).
- Voice transcripts go through the exact same cognitive pipeline as typed text — permissions, approvals and verification apply identically.
- Microphone permission is the browser's own prompt; nothing records until the user presses the mic button. No wake word (deliberately — optional, later, opt-in only).

## Local engine evaluation (Whisper / Piper)
| Option | Fit | Verdict |
|---|---|---|
| Browser Web Speech API (current) | Zero install, good en-IN recognition in Chrome/Edge; needs internet; browser-dependent | Keep as default for the web Command Center |
| whisper.cpp (local STT) | Private, offline, accurate; needs a native build + model download (~1-2 GB) in the Windows runtime | Recommended next step for the Windows agent phase |
| OpenAI Whisper API | Accurate, simple; per-minute cost, audio leaves the device | Optional provider, only with Karna's key |
| Piper TTS (local) | Fast, offline, decent voices; less natural than cloud TTS | Recommended local TTS for the Windows runtime |
| openWakeWord | Real wake-word, local | Later, opt-in only, after push-to-talk is proven on Karna's device |

## Pending
Real microphone/speaker test on Karna's device (blocked by hardware in this environment). Status: implemented, testing pending.


## Master Build verification (2026-11-18)
Piper (en_US-amy-low) and whisper.cpp (ggml-tiny.en, source-built after the pip route failed on PEP 668) are INSTALLED and wired as backend services: POST /api/voice/speak and /api/voice/transcribe. Round-trip evidence: Piper's WAV of "Open the pod bay doors please." transcribed back exactly; "Hello Karna. RIO local voice is working." transcribed as "A low karna, Rio local voice is working." — functional, with tiny-model word error disclosed. The Command Center's Speak button now prefers Piper and labels the engine. Microphone/speaker behaviour on Karna's Windows PC remains hardware-pending (VOICE_TEST_PLAN.md V1–V9).
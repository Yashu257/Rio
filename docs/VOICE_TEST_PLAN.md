# RIO — Voice Test Plan (Phase 2.2)

Status: **ALL ITEMS PENDING** — voice can only be tested on Karna's Windows PC with a real microphone and speakers. Nothing here is marked from Linux or code inspection. Engine evaluation lives in `docs/VOICE_EVALUATION.md` (browser Web Speech now; whisper.cpp recommended for local STT; Piper for local TTS; wake word opt-in only, not built).

Setup: backend + agent running, Command Center open in Chrome or Edge at http://localhost:4177, logged in.

| # | Test | Exact steps | Expected result | Status |
|---|---|---|---|---|
| V1 | Push-to-talk activation | Click the mic button once | Recording state visibly starts; no recording before the click | PENDING |
| V2 | Microphone permission | First click in a fresh browser profile | Browser shows its mic-permission prompt; denying it produces an honest error, not a hang | PENDING |
| V3 | Speech recognition | Say "What can you do?" and release | The transcript appears as text and matches what was said (en-IN) | PENDING |
| V4 | Recognized text reaches the Master Agent | Say "Remember that my voice test marker is MANGO-42", then ask "What is my voice test marker?" | Stored via the normal pipeline; recalled correctly | PENDING |
| V5 | Spoken AI responses | Ask any question with sound on | The answer is spoken aloud after the text appears | PENDING |
| V6 | Stop speaking | Press "Stop speaking" mid-response | Speech stops immediately | PENDING |
| V7 | Interrupting an active response | Start a long spoken answer, then click the mic and ask something else | Old speech cancels; new request is handled | PENDING |
| V8 | Voice-triggered desktop task | Say "Open Notepad" | Routed through the same approval/verification path as typed text; Notepad opens via the agent (Level-1, no approval needed) and the result is spoken | PENDING |
| V9 | Recording indicators | Observe the mic button during V1–V8 | A clear recording indicator is visible whenever the mic is live, and off otherwise | PENDING |

Notes for the session: Chrome/Edge required for Web Speech recognition; recognition audio goes to the browser vendor's service (that is the current engine's known trade-off — the local whisper.cpp path in VOICE_EVALUATION.md removes it, and is a separate build step, not part of this validation).

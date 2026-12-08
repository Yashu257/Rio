# RIO — Personal AI Agent

A context-aware personal AI assistant that thinks in steps, remembers, evaluates ideas honestly, and executes permitted tasks with verification — not just a chatbot.

## Run the MVP (no install needed, Node 18+)

```bash
cd rio
node backend/server.js
# Open http://localhost:4177
```

## What's live in this MVP (Phases 1–2 + web forms of 3/5)
- Cognitive pipeline: Understand → Plan → Permission check → Execute → Verify → Reflect, shown live in the UI
- Agents: Master, Browser, Desktop (intent-level), File, Research (KB), Project Intelligence, Communication (approval-gated)
- Tools with 3 permission levels; Level 2 queues for your approval, Level 3 requires strong confirmation
- Persistent memory (semantic / episodic / project) in `backend/data/` — editable & deletable in the UI
- Project Intelligence: structured feasibility analysis + persistent project records
- Multi-model collaboration workflow: provider adapters for OpenAI / Claude / Gemini / Ollama.
  Set `OPENAI_API_KEY` / `ANTHROPIC_API_KEY` / `GEMINI_API_KEY` for live providers.
  Without keys, collaboration returns clearly-labelled simulated viewpoints — never fake "real" outputs.
- Voice: push-to-talk (Web Speech API, Chrome/Edge) + spoken responses (TTS)
- Real verified tool: folder creation inside the approved `sandbox/` (checked on disk)
- Task states + full audit log; "Stop" cancels running tasks; failed tools are reported honestly

## Honest limits (not faked)
- Opening desktop apps / controlling windows needs the Windows local runtime (Phase 3, Python + UI Automation) installed on your PC — the web MVP records & verifies launch intent only.
- WhatsApp/email delivery needs Phase 6 official integrations connected to your accounts. Approved messages go to an outbox record, not a pretend "sent".
- Wake-word / always-listening is Phase 5 and only ever opt-in.

## Roadmap
Phase 3 Windows runtime (device pairing, app launcher, Playwright, file ops) → Phase 4 live multi-model routing → Phase 5 Whisper/Piper voice + openWakeWord → Phase 6 research/coding/communication integrations → Phase 7 Android (React Native) → Phase 8 hardening & deployment.

RIO is a brand-new, standalone project with no connection to any other project. See `docs/architecture/STAGE0_AUDIT_REPORT.md` and `docs/IMPLEMENTATION_CHECKLIST.md`.

## Prompt Pack update (2026-11-18)
The complete 16-prompt build pack has been incorporated: baseline audit verified against the live code, ranked context retrieval + structured execution plans, project continuation, 15 contract tools (incl. create_document, list_files), memory edit endpoint, API rate limiting + security headers, Command Center cards for device status / tools registry / integrations, and the full Prompt-15 acceptance suite executed (see `docs/TEST_REPORT.md`).

Docs: `docs/FINAL_ARCHITECTURE.md` · `docs/INSTALLATION_GUIDE.md` · `docs/WINDOWS_SETUP.md` · `docs/ANDROID_SETUP.md` · `docs/API_DOCUMENTATION.md` · `docs/SECURITY_DOCUMENTATION.md` · `docs/KNOWN_LIMITATIONS.md` · `docs/architecture/JARVIS_CURRENT_STATE.md` · `docs/security/SECURITY_GAP_REPORT.md`.

Status (2026-11-19, Final Completion): OpenAI + Anthropic live-verified with genuine multi-model collaboration; custom Ananta voice works locally for free (XTTS v2, persistent voice service) with Piper fallback; wake-word detector proven on files; PDF/DOCX/OCR ingestion, hybrid RAG, memory, emergency stop and fail-safe recovery all verified. Remaining blockers (exact): Gemini = GEMINI_API_KEY not yet provided · Windows + microphone/speaker verification = a session on your Windows PC · real WhatsApp/email delivery = your provider accounts + an authorized test recipient · Android on-device run = install the built APK on your phone · public production = a domain for TLS. Full status: docs/JARVIS_FINAL_ACCEPTANCE_REPORT.md.

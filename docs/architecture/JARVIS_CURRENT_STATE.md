# RIO — Current State (Baseline Audit, Prompt 2)

Verified against the actual code on 2026-11-18 (not from prior reports).
RIO is a standalone project with no dependency on any other application.

## Stack (actual)
- Backend: zero-dependency Node.js HTTP server, `backend/server.js`, port 4177. Plain JavaScript (declared deviation from the TypeScript preference — tool contracts are language-neutral JSON schemas).
- UI: single-page Command Center, `apps/web-dashboard/index.html` (vanilla JS, Web Speech API for voice).
- Local agent: Python stdlib HTTP server, `local-runtime/windows-agent/agent.py`, port 4180, binds 127.0.0.1 only.
- Persistence: JSON files in `backend/data/` (tasks, memory, projects, audit). No SQL database yet.
- Data at audit time: 16+ tasks, memory {semantic, episodic, projects, knowledge chunks}, 1+ project records, audit log — all intact.

## Endpoints (actual, from server.js)
`GET /` (UI) · `GET /api/health` · `GET /api/state` · `GET /api/tools` · `GET /api/device/status` · `POST /api/message` · `POST /api/approve` · `POST /api/memory` (delete) · `POST /api/memory/update` (edit) · `POST /api/ingest`

## Capability assessment (Prompt 1 §2 statuses)
| Capability | Status | Evidence |
|---|---|---|
| Cognitive pipeline (understand→plan→permission→execute→verify→reflect) | Fully implemented and tested | Task records carry plan + structured planObject + contextUsed; acceptance suite 2026-11-18 |
| Context retrieval (ranked, top-3, relevance+stored refs) | Fully implemented and tested | `retrieveContext()` in server.js; continuation test passed |
| Tool registry | Fully implemented and tested | 15 tools with schemas, levels, timeouts, error behaviour, verification — `GET /api/tools` |
| Permission engine (L1 auto / L2 approval / L3 refused-by-executor) | Fully implemented and tested | WhatsApp test: Awaiting Approval → approve → outbox; unknown app → Failed honestly |
| Persistent memory (semantic/episodic/project/knowledge) | Fully implemented and tested | Store → backend restart → recall test passed 2026-11-18; edit + delete endpoints work |
| Document ingestion (TXT/MD) | Fully implemented and tested | Chunked ingest + search with source names |
| Document ingestion (PDF/DOCX) | Not implemented | `/api/ingest` returns a declared limitation for other formats |
| Project intelligence | Fully implemented and tested | Full Prompt-7 output format (13 fields incl. targetUsers, stack, phases, MVP, unknowns); records persist; continuation works |
| Specialist agents | Partially implemented | Agents exist as routed roles in the cognitive engine with tool permissions; not separate processes |
| Multi-model collaboration | Mock implementation (honestly labelled) | Adapters detect real keys; with no keys the UI/API declare SIMULATED viewpoints. Blocked by credentials for live mode |
| Windows local agent | Implemented but not fully tested | Pairing token (401 without), approved-roots guard verified (`/etc` rejected), folder create verified on Linux VM. Real Windows app launch: Blocked by hardware |
| Voice (push-to-talk + TTS + stop-speaking) | Implemented but not fully tested | Browser Web Speech API; needs testing on Karna's device/browser |
| WhatsApp / Email sending | Partially implemented | Approval + outbox record only; real delivery needs official integration + account. Blocked by credentials |
| Android companion | Not implemented | Blocked by hardware for testing; scaffold is a future phase |
| API rate limiting + security headers | Fully implemented and tested | 180 req/min per IP → 429; nosniff/frame-deny headers on API responses |
| API authentication | Fully implemented and tested (Phase 2, 2026-11-18) | Install token + login sessions; 9/9 negative tests pass — see SECURITY_DOCUMENTATION.md |
| PDF/DOCX ingestion | Fully implemented and tested (Phase 2) | Zero-dependency extraction; real PDF (p.1/p.2 citations) + DOCX tests pass; scanned PDFs need OCR |
| Provider integrations | Implemented, live success blocked by credentials | Real calls proven via OpenAI 401 error surfacing; success needs Karna's real key |
| Coding Agent | Fully implemented and tested (Phase 2) | /api/agents registry; inspect_repo + run_tests verified |

## Weaknesses found
1. JSON-file persistence will not scale and has no concurrent-write safety — migrate to SQLite/PostgreSQL when RIO leaves single-user local use.
2. Intent understanding is rule-based, not LLM-based — by design until API keys are configured; it is honest about that in-chat.
3. Backend and agent run as background processes on this VM and stop when the environment restarts; they are restarted on demand. A real install needs a service wrapper (documented in INSTALLATION_GUIDE.md).
4. No API auth — acceptable only while bound to Karna's own machine/network.

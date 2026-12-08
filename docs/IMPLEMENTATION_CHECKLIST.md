# RIO — Persistent Implementation Checklist
Updated after every stage (Build Prompt §15). ✅ verified by test · 🔨 built, real-world test pending · ⬜ not started · ⚠️ limitation declared

## Stage 0 — Audit
- ✅ Corrected per Karna (2026-11-17): RIO is a brand-new standalone project with NO connection to any other project. Stage 0 = audit of the RIO workspace itself (greenfield — nothing pre-existed) → `docs/architecture/STAGE0_AUDIT_REPORT.md`. An earlier audit that wrongly treated an unrelated project as a predecessor was withdrawn and deleted.

## Stage 1 — Foundation
- ✅ Monorepo scaffold (spec §16 structure)
- ✅ Conversation API + Command Center UI shell
- ✅ Model provider abstraction (adapters; keys optional)
- ⚠️ Authentication: not yet on RIO API (local/single-user MVP) — Stage 9 hardening item, declared
- ⬜ TypeScript migration of backend (declared deviation)

## Stage 2 — Cognitive Engine
- ✅ Pipeline: Understand → Context → Plan → Permission → Tool select → Execute → Verify → Respond → Memory update
- ✅ Intent classes: conversation, technical explain, project, file ops, app control, communication, multi-step
- ✅ Task IDs, states, cancellation (Stop), audit history, approval workflow
- ✅ Tool registry with name/description/input+output schema/permission/timeout/error behaviour/verification strategy → `/api/tools`

## Stage 3 — Memory & Project Intelligence
- ✅ Persistent memory: semantic / episodic / project; inspect + delete in UI
- ✅ Relevance retrieval (keyword-scored, not dump-everything)
- ✅ Project records: overview, feasibility, architecture, risks, decisions
- ✅ Document ingestion TXT/MD with source references (PDF/DOCX: boundary declared, parser is next increment)
- ✅ Idea evaluation challenges weak ideas (data/regulatory risk flags)

## Stage 4 — Windows Local Execution
- 🔨 Python local agent built: pairing-token auth, localhost-only bind, tools: open_app (Notepad/Chrome/configured), open_website, create_folder, list_files, read_document, capture_screen (where Pillow available), stop
- ✅ Agent tested 2026-11-17 on this VM: health OK, missing token → 401, create_folder verified on disk, /etc path-traversal rejected, open_app on Linux returns honest "requires Windows" (Windows app-launch itself 🔨 pending Karna's real Windows PC)
- ✅ Backend `/api/device/status` reports the agent online/offline honestly (tested online)
- ⬜ Device pairing UI flow in Command Center (status endpoint live; pairing UX is next increment)

## Stage 5 — Multi-Model Collaboration
- ✅ Provider adapters (OpenAI/Claude/Gemini/Ollama), routing by task, max 3 rounds config
- ⚠️ Live provider calls require Karna's API keys — without them, collaboration returns clearly-labelled simulated viewpoints and Test 8 reports the limitation, per spec
- ✅ Comparison + disagreement detection + independent synthesis

## Stage 6 — Voice
- ✅ Push-to-talk (Web Speech API) + TTS responses + interrupt (Stop speaking via new input / stop button in browser)
- ⬜ Whisper/Piper local pipeline, openWakeWord (later, opt-in only)

## Stage 7 — Additional Integrations
- 🔨 Communication: approval-gated outbox (real WhatsApp needs official API + account — pending credentials)
- ✅ YouTube navigation/media search tool
- ⬜ Email sending integration, calendar

## Stage 8 — Android
- ⬜ React Native companion (not started — by design, after core proves out)

## Stage 9 — Hardening & Deployment
- ✅ Audit logging, permission levels, file-access boundary (sandbox), input validation on tools, execution timeouts in registry
- ⬜ Auth on API, rate limiting, security test pass, public deployment (Karna decides after all prompts are in)

## Prompt Pack (16 prompts) — incorporated 2026-11-18
- [x] P1 Master control: independence re-affirmed; capability assessment in JARVIS_CURRENT_STATE.md
- [x] P2 Baseline audit: code/endpoints/agents/data/pairing verified live; docs written (CURRENT_STATE, TARGET_ARCHITECTURE, BASELINE_TEST_REPORT, SECURITY_GAP_REPORT)
- [x] P3 Cognitive engine: ranked context retrieval, structured planObject, project continuation, full task lifecycle
- [x] P4 Specialist agents: roles + tool permissions enforced via registry (in-process; Coding Agent pending)
- [x] P5 Tools & permissions: 15 contract tools incl. create_document, list_files, continue_project; L1/L2/L3 verified
- [x] P6 Memory & knowledge: 4 categories, edit/delete endpoints, restart-persistence verified; PDF/DOCX + embeddings pending
- [x] P7 Project intelligence: 13-field evaluation format, persistent records, continuation verified
- [ ] P8 Multi-model live: BLOCKED BY CREDENTIALS (adapters ready; simulated mode honestly labelled)
- [ ] P9 Windows agent: built + Linux-verified; real Windows verification BLOCKED BY HARDWARE
- [x] P10 Voice: push-to-talk + TTS + stop-speaking (browser APIs; device test pending)
- [ ] P11 Integrations: WhatsApp/email approval-outbox only; real sending BLOCKED BY CREDENTIALS
- [ ] P12 Android: not started; BLOCKED BY HARDWARE for testing; needs API auth first
- [x] P13 Command Center UI: device status, tools registry, integrations status cards added; all controls wired to real endpoints
- [x] P14 Security: rate limiting + headers added; gaps documented; NOT production-ready for public deploy (declared)
- [x] P15 Final acceptance: 16-test suite executed — see docs/TEST_REPORT.md; all 10 final docs written
- [x] P16 Session continuation: this checklist + README kept current; next incomplete items = P8 keys, P9 Windows test, PDF/DOCX, API auth, P11, P12

## Phase 2 — Complete the Remaining Core Capabilities (2026-11-18)
- [x] Ph1 Security & Auth: install-token API auth (XjarvisToken) + login sessions (HttpOnly cookie, logout=revocation), CORS restricted to localhost origins, security headers, secret redaction in audit logs, rate limiting retained. Negative tests: 9/9 pass (no token 401, wrong token 401, login wrong 401, revoked session 401, evil Origin not reflected).
- [x] Ph2 Real multi-model: OpenAI/Anthropic/Gemini adapters with real HTTPS calls, timeout+retry, usage + cost tracking; Ollama availability + local chat. Proven real: invalid-key test got OpenAI's actual HTTP 401 and RIO reported ERROR mode, nothing faked. Live success test still needs Karna's real key.
- [x] Ph3 Documents: PDF text extraction (zero-dep, per-page), DOCX extraction (zero-dep zip/XML), code files, chunking with page metadata, TF-IDF vector + keyword retrieval, page citations, delete + re-index. Tested with real generated PDF (2 pages, correct p.1/p.2 citations) and DOCX; damaged PDF honestly rejected; scanned PDFs need OCR (declared).
- [x] Ph4 Windows agent: close_app, type_text, click (pyautogui, Windows-only, honest errors elsewhere), /heartbeat, install-windows.bat + start-agent.bat, docs/WINDOWS_TEST_CHECKLIST.md. Hardware verification still PENDING.
- [x] Ph5 Specialist agents: registry at /api/agents (8 agents with roles, tool permissions, contracts); Coding Agent live — inspect_repo (56 entries) + run_tests (fixed checks PASS).
- [x] Ph6 Voice: push-to-talk/TTS/stop/interrupt verified in code; Whisper/Piper evaluation in docs/VOICE_EVALUATION.md; device test pending.
- [x] Ph7 Verification: full regression + security + persistence (BETA-77 recalled after restart) all pass; docs updated.

## Phase 2.1 — Gap Closure & Independent Verification (2026-11-18)
- [x] Coding Agent COMPLETED: read_file + analyze_file + modify_file (Level-2 approval, proposal shown first, .bak backup, diff summary, read-back verification; traversal rejected; reject leaves file unchanged) — all tested live.
- [x] Security audit: endpoint-by-endpoint matrix tested with direct API calls (SECURITY_DOCUMENTATION.md); CSRF origin guard added + tested (403 cross-origin cookie POST); audit log hash chain added; device pairing revocation tested (token rotation → old 401 / new 200); static traversal on token file → 404.
- [x] Specialist agents individually verified live: Master, Research, Browser, Desktop, File, Project Intelligence, Communication (approval gate obeyed), Coding.
- [x] Embeddings VERIFIED LIVE: Ollama installed in this environment (tools/ollama, TMPDIR on large disk), nomic-embed-text pulled; 6/6 chunks carry persisted embeddings; hybrid retrieval proven genuinely semantic (zero-keyword-overlap query retrieved by meaning, TF-IDF = 0).
- [x] Multi-model live generation VERIFIED with local Ollama qwen2.5:0.5b (real text, 67/57 tokens, $0). Cloud generation remains BLOCKED BY CREDENTIALS (OPENAI_API_KEY, ANTHROPIC_API_KEY, GEMINI_API_KEY unset); a 401 test is NOT a generation test and is not counted as one.
- [ ] Windows + voice hardware tests: PENDING (procedures in docs/WINDOWS_TEST_CHECKLIST.md and docs/VOICE_EVALUATION.md; Linux results are not substituted).

## Phase 2.2.1 — Global Emergency Stop & Execution Safety (2026-11-18)
- [x] Global emergency stop: visible Command Center control + stopped-state banner with explicit Resume; backend-persisted latch (survives restart); audit-logged with actor; agent halt notification.
- [x] Backend enforcement: tool messages Blocked while stopped (verified nothing executes on disk); approvals return 409 while stopped; final-state guard on approvals.
- [x] Agent latch (v0.4.0): stop/resume tools; all state-changing tools refuse while halted; halt visible in heartbeat; latch never self-clears (Phase 2.2 consume-on-block semantics replaced, per this phase's requirement).
- [x] Task-specific cancellation: /api/cancel + per-task AbortController registry; checkpoints before tool execution and after provider calls (no synthesis from a cancelled run); concurrent-task isolation tested.
- [x] Chat "stop" intent rewired to signal real cancellation of running tasks (previously cosmetic); router false-positive on the word "cancel" inside message bodies found by tests and fixed.
- [x] Automated suite executed: 28 checks (27 + 1 bug found, fixed, re-verified) + restart-persistence + revocation regression + runner item 14 re-run.
- [ ] Voice-output stop and all Windows behaviour: manual/Windows confirmation PENDING (Phase 2.2 session).

## Phase 2.2.2 — Fail-Safe Recovery & Windows Readiness (2026-11-18)
- [x] Tasks persisted at registration; startup sweep marks stale Planning/Running tasks Interrupted (never resumed), audit-logged; verified by killing the backend during a live model call.
- [x] Agent halt latch persisted (.halted marker) + co-located backend-safety sync at agent startup; agent restarts during a stop come back halted (verified).
- [x] Backend startup safety re-sync with audit entry (verified).
- [x] All 8 fail-safe scenarios + task-state recovery (6 states across a restart) + audit hash-chain re-verification (74 entries, 0 mismatches) executed and passing.
- [x] Windows readiness: file inventory confirmed; install script consistent with agent v0.4.0 (deps pyautogui/Pillow documented + installed by the script); pairing/Ollama instructions verified against code; runner covers desktop tests 1–14, safety S1–S3, emergency latch (14) and optional backend checks (B1 cancel, B2 stop cycle); evidence output secret-scanned clean.
- [ ] Windows execution itself: still PENDING Karna's PC session. No Windows result is claimed anywhere.

## Master Build (2026-11-18)
- [x] Baseline re-audit + regression (auth 401 matrix, agents 8, tools 20, knowledge 9/9 embedded, project eval 13 fields, continuation).
- [x] Memory secret-storage guard + duplicate handling (tested).
- [x] OCR for scanned PDFs (pdftoppm + tesseract) with page citations; duplicate-document detection; retrieval evaluation suite (hit@1 6/7, hit@3 7/7).
- [x] Local voice services: Piper TTS + whisper.cpp STT endpoints with verified round-trips.
- [x] Streaming chat (SSE, Ollama) with task registration, usage reporting, and verified mid-stream cancellation.
- [x] Collaboration: verbatim recommendation-extraction added to disagreement analysis (fires only with ≥2 live providers; honestly silent with one).
- [x] Agent v0.5.0: list_apps + scroll + Playwright browse tool.
- [x] Companion pairing/session/revocation API (Phase J backend) with least-privilege rules (companions cannot approve or resume).
- [x] UI: providers card now renders live state; Speak prefers local Piper and labels the engine used; emergency stop also halts Piper playback.
- [ ] Native Android app: NOT built (no SDK/device here) — API contract ready.
- [ ] Cloud generation/streaming: pending Karna's API keys.
- [ ] Windows hardware validation: pending Karna's PC session (unchanged).

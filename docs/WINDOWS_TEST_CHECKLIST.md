# RIO — Windows Validation Checklist (Phase 2.2)

**No Windows result exists yet.** Every Windows item below is PENDING until the validation runner and the voice plan are executed on Karna's actual Windows PC. Linux results are never substituted — the runner itself refuses to present a non-Windows run as a Windows validation (it prints the real platform in the report header).

How to produce real results: follow `docs/WINDOWS_SETUP.md`, then run `python local-runtime\windows-agent\run-windows-validation.py` (desktop + safety tests, evidence written to `windows-validation-results.md` in the sandbox), then work through `docs/VOICE_TEST_PLAN.md`, then do the restart checks in section 4 below. Send the results file back and this checklist gets filled with actual PASS/FAIL.

## 1. Environment verification — VERIFIED BY INSPECTION (code/docs, 2026-11-18; not a Windows test)
| Item | Finding |
|---|---|
| Python | 3.10+ required; agent core is standard-library only; pyautogui + Pillow optional (typing/clicks/screenshots). `install-windows.bat` now enforces the version (previously only presence) |
| Backend config | Port 4177; install token auto-created at `backend\data\.api_token`; provider keys via env; `JARVIS_LOCAL_AGENT` defaults to the agent on 127.0.0.1:4180 |
| Agent config | Port 4180 (`JARVIS_AGENT_PORT`); approved roots via `JARVIS_SANDBOX` / `JARVIS_DESKTOP`, defaulting to `%USERPROFILE%\RioSandbox` + Desktop |
| Pairing | First agent run creates `.pairing_token` beside `agent.py` and prints it once; backend reads the same file on the same PC; every tool call requires it (401 tested) |
| Ollama | Windows installer runs at sign-in on :11434; pull `nomic-embed-text` + a chat model; backend detects it automatically (`OLLAMA_MODEL` selects the chat model) |
| Startup/shutdown | Ollama (auto) → `start-agent.bat` → `node backend\server.js`; shutdown = Ctrl+C in both consoles; nothing installs as a service |

## 2. Desktop automation tests (runner items 1–14) — ALL PENDING on Windows
1 Launch Notepad · 2 Type text · 3 Save file in approved dir · 4 Read saved file · 5 List directory · 6 Create folder · 7 Open browser · 8 Navigate to website · 9 Screenshot · 10 Mouse click · 11 Close application · 12 Reject unauthorized directory · 13 Reject unauthorized application · 14 Cancel an active task.
Runner smoke-tested on Linux 2026-11-18: file/safety items PASS there, Windows-only items FAIL honestly with platform reasons — the harness works; the Windows verdicts do not exist yet.

## 3. Voice tests — ALL PENDING (docs/VOICE_TEST_PLAN.md, items V1–V9)

## 4. Local AI verification on Windows — ALL PENDING
| Check | Procedure | Status |
|---|---|---|
| Ollama starts via documented procedure | Sign in; confirm tray app + `http://localhost:11434/api/tags` responds | PENDING |
| Chat model responds | Ask RIO to compare two options; result mode must say LIVE with the Ollama model named | PENDING |
| Embedding model responds | Ingest a document; `/api/knowledge/status` shows the Ollama embedding provider and embedded chunks | PENDING |
| Retrieval after restart | Restart backend; search the ingested document; correct chunk + citation returned | PENDING |
| Memory after restart | Store a marker, restart backend, recall it | PENDING (backend mechanics verified on Linux in Phase 2/2.1 — the Windows run is still required by this phase) |

## 4b. Fail-safe recovery — verified on Linux (Phase 2.2.2), Windows re-confirmation PENDING
Backend killed mid-task → task Interrupted, never resumed · agent restart during stop → returns halted · backend restart during stop → stop persists + agent re-notified · revoked device with pending work → old token 401, pending approval unaffected · all task states survive restart; pending tasks never auto-execute · audit hash chain re-verified (74 entries, 0 mismatches).

## 5. Safety verification
| Check | Where tested | Status |
|---|---|---|
| Unauthorized file access rejected | Runner items 12, S3 | PENDING on Windows (PASS on Linux smoke run) |
| Sensitive operations require approval | Backend (send_message / modify_file stop at Awaiting Approval) | Verified at backend level in Phase 2.1; re-confirm during the Windows session — PENDING |
| Rejected approvals do not execute | Backend approval flow | Verified Phase 2.1 (file unchanged, message unsent); Windows re-confirm — PENDING |
| Revoked device cannot reconnect | Runner item S2 covers wrong-token rejection; full rotation test: regenerate `.pairing_token`, restart agent, old token must get 401 | PENDING |
| Task cancellation stops execution | Runner item 14 (agent emergency-stop LATCH: actions refuse until explicit resume — semantics replaced in agent v0.6.0 per Phase 2.2.1) + backend per-task /api/cancel with checkpoints | PENDING on Windows |
| Emergency stop prevents further tool execution | IMPLEMENTED in Phase 2.2.1: Command Center Emergency Stop button + backend-persisted latch + agent v0.6.0 halt latch; backend/agent behaviour fully tested on Linux (see TEST_REPORT). Windows confirmation via runner item 14 + backend checks during the session | PENDING on Windows |


## Master Build additions (2026-11-18) — to verify in the same Windows session
- Agent is now v0.5.0: list_apps (process-verified), scroll, and a Playwright browse tool (navigate + extract + optional screenshot). On the PC: `pip install playwright` + `python -m playwright install chromium` are required for browse; other tools are unaffected if skipped.
- OCR ingestion needs pdftoppm (poppler) + tesseract installed on the PC for scanned PDFs; without them the ingest error says so honestly.
- Backend voice services (Piper/whisper.cpp) run wherever the backend runs; on the PC they need the tools/ binaries copied with the project (Piper Windows build differs from the Linux one verified here — treat Windows voice services as PENDING until the session proves them).
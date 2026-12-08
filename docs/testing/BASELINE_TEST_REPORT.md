# RIO — Baseline Test Report (Prompt 2)

Date: 2026-11-18 · Environment: this Linux VM (backend :4177, local agent :4180) · Method: live HTTP calls against the running system; disk verification for file operations.

| # | Test | Result |
|---|---|---|
| 1 | Backend health `GET /api/health` | PASS — ok:true |
| 2 | Tool registry `GET /api/tools` | PASS — 15 tools with full contracts |
| 3 | Conversation (general question) | PASS — Completed, sensible delegation guidance |
| 4 | Technical explanation (RAG) | PASS — grounded KB answer |
| 5 | Folder creation + disk verify | PASS — `sandbox/PackTest` exists |
| 6 | Document creation + verify | PASS — `sandbox/pack-report.md`, 196 bytes |
| 7 | List files (sandbox) | PASS — entries returned |
| 8 | Project evaluation (full Prompt-7 format) | PASS — 13 analysis fields, project record persisted |
| 9 | Project continuation | PASS — latest project retrieved with verdict + next step |
| 10 | Memory store → edit → restart backend → recall | PASS — edited marker ALPHA-42 recalled after restart |
| 11 | Approval flow (WhatsApp to Teja) | PASS — Awaiting Approval → approve → Completed (outbox, honestly not fake-delivered) |
| 12 | Stop command | PASS — Completed, honest "nothing running" |
| 13 | Failure honesty (open unknown app "Blender") | PASS — status Failed with permitted list |
| 14 | Document search with sources | PASS — 1 hit with source name |
| 15 | Multi-model collaboration | PASS (honesty) — mode declared SIMULATED, no keys configured; live test BLOCKED BY CREDENTIALS |
| 16 | Local agent: no token | PASS — 401 |
| 17 | Local agent: path outside approved roots (`/etc`) | PASS — rejected "Path is outside approved roots" |
| 18 | Local agent: list approved root | PASS — sandbox entries returned |
| 19 | Device status via backend | PASS — agent online reported truthfully |
| 20 | Windows real app launch | NOT RUN — BLOCKED BY HARDWARE (needs Karna's Windows PC) |
| 21 | Voice on user device | NOT RUN — implemented via browser APIs; needs Karna's browser/device |
| 22 | Android pairing/chat | NOT RUN — not implemented; BLOCKED BY HARDWARE |

Pre-existing data preserved through all tests: tasks, memories, project records and audit log intact (counts grew only by the tests' own entries).

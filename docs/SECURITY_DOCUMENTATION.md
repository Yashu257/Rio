# RIO — Security Documentation

Updated 2026-11-18 (Phase 2). Full gap analysis: `docs/security/SECURITY_GAP_REPORT.md`.

**Enforced and test-verified today:**
- **API authentication**: every `/api/*` endpoint except `/api/health` and `/api/auth/login` requires the install token (`XjarvisToken` header) or a login session. Token generated per install, stored at `backend/data/.api_token` (mode 0600), never logged in full (hint only), overridable via `JARVIS_API_TOKEN`.
- **Sessions**: login issues an HttpOnly, SameSite=Strict cookie (12h expiry); logout revokes the session immediately (verified: revoked session → 401).
- **Negative tests 9/9 pass**: no token → 401; wrong token → 401; POST endpoints gated; wrong login → 401; CORS does not reflect untrusted origins.
- **CORS**: only `http://localhost:4177` / `http://127.0.0.1:4177` origins are allowed.
- **Headers**: nosniff, X-Frame-Options DENY, Referrer-Policy no-referrer on API responses.
- **Rate limiting**: 180 req/min per IP → 429.
- **Secret redaction**: audit-log entries pass through a redactor (API-key/token patterns masked); provider error bodies are redacted before being shown.
- **Permissions**: 3-level engine; Level 2 requires UI approval (audit-logged); Level 3 refused by the executor; approvals/rejections recorded.
- **Local agent**: pairing token on every tool call (401 without), localhost-only binding, approved-roots file guard (verified `/etc` rejection), app allowlist, no arbitrary shell anywhere in the system.
- **Tools**: fixed registry with validated arguments; Coding Agent runs only two fixed check commands; documents/web content treated as untrusted data, never instructions.

**Remaining gaps (declared, not hidden):** no TLS (local HTTP — use a private tunnel for any remote access); JSON file store (no encryption at rest / write locking — SQLite migration planned); no multi-user account system (single-owner token by design for now); rate limiter is per-process in-memory. RIO is safe for single-user local use and is **not** yet declared production-ready for public internet deployment.

## Endpoint-by-endpoint security matrix (Phase 2.1 audit, 2026-11-18 — direct API calls, not via frontend)
| Endpoint | Auth required | No-token result | With-token result |
|---|---|---|---|
| GET /api/health | No (by design) | 200 | 200 |
| POST /api/auth/login | Token in body | wrong token → 401 | session cookie issued |
| POST /api/auth/logout | Session | — | session revoked; reuse → 401 |
| GET /api/auth/status | Yes | 401 | 200 |
| GET /api/state | Yes | 401 | 200 |
| GET /api/tools | Yes | 401 | 200 |
| GET /api/agents | Yes | 401 | 200 |
| GET /api/device/status | Yes | 401 | 200 |
| GET /api/knowledge/status | Yes | 401 | 200 |
| POST /api/message | Yes | 401 | 200 |
| POST /api/approve | Yes | 401 | executes only for real task ids (404 otherwise) |
| POST /api/memory | Yes | 401 | 200 |
| POST /api/memory/update | Yes | 401 | validation enforced (400 on bad body) |
| POST /api/ingest | Yes | 401 | 200 |
| POST /api/knowledge/delete | Yes | 401 | 200 |

Additional verified protections: CSRF — cookie-authenticated POST with an untrusted Origin → 403, with the app origin → 200 (SameSite=Strict cookie + origin check). Static-file traversal (`/../backend/data/.api_token`, encoded variants) → 404; the token file is never served. Tool-level authorization: Level-2 tools (send_message, modify_file) cannot execute without an approved task; Level-3 delete_data has no executor. Audit log: entries are hash-chained (sha256 over previous hash) from Phase 2.1 onward — tampering with a stored entry breaks the chain. Device revocation: regenerating the agent pairing token immediately invalidates the old one (old → 401, new → 200, tested). Path traversal in Coding Agent file tools: rejected (tested with ../MEMORY.md). Rate limiting: 180/min/IP → 429.

Still missing (declared): TLS, encryption at rest, multi-user accounts, per-process in-memory rate limiter, session store is in-memory (sessions do not survive backend restart — users simply log in again).

## Emergency stop & cancellation (Phase 2.2.1)
- `POST /api/emergency-stop`, `POST /api/emergency-resume`, `POST /api/cancel`, `GET /api/safety` — all behind the standard auth gate (401 unauthenticated, tested) and the CSRF origin guard for cookie sessions.
- The stop state is enforced **in the backend** (`processMessage` refuses tool execution with a Blocked task; `/api/approve` returns 409 while stopped) — hiding frontend buttons plays no part. The state persists in `backend/data/safety.json`, so a restart cannot silently clear it; only an explicit authenticated resume can.
- Every engage/resume/cancel is written to the hash-chained audit log with the actor (`owner:token` / `owner:session`) and timestamp. No secret values are logged (the actor is the auth *method*, never the token).
- The desktop agent has its own latch: while halted it refuses all state-changing tools at the API level, independent of the backend. Read-only tools (list/read) remain available for inspection.
- Per-task cancellation uses a per-task registry + AbortController: cancellation of one task cannot clear or trigger another task's state, and the global latch is a separate flag from any task's cancellation.
- Approvals are final-state guarded: only Awaiting Approval tasks can be approved/rejected; approving a Cancelled/Completed task returns 409 and executes nothing.

## Fail-closed recovery (Phase 2.2.2)
- Tasks are persisted at registration. On startup, any task left in Planning/Running by a dead process is marked **Interrupted** and never resumed — a repeated action is considered worse than a lost one. The sweep is audit-logged.
- The emergency-stop latch is persisted on BOTH sides: backend `safety.json` and the agent's `.halted` marker. Either process restarting during a stop comes back stopped. A co-located agent additionally reads the backend's safety file at startup, so a stop engaged while the agent was down is honoured when it returns.
- A backend that restarts in the stopped state re-notifies the agent halt and logs whether delivery succeeded; if the agent is unreachable, the backend latch alone continues to refuse all backend execution, and the failure to notify is recorded, not hidden.
- Revocation is effective immediately and survives pending work: the backend reads the agent's current pairing token from file on every call, so a rotation takes effect for backend→agent calls at once while the old token gets 401 everywhere.

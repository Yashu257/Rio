# RIO — Security Gap Report (Prompts 2 & 14)

Date: 2026-11-18. Scope: backend API, local agent, memory/document handling.

## In place and verified
- **Local agent pairing token**: every `/tool` call requires `XjarvisToken`; missing/wrong token → 401 (tested).
- **Localhost-only agent**: binds 127.0.0.1; never exposed to the public internet.
- **Approved file roots**: agent and backend file tools reject paths outside approved roots (tested: `/etc` rejected). Backend folder/document tools are confined to the sandbox and single-segment names (no traversal).
- **Permission levels enforced centrally**: Level 2 stops at Awaiting Approval; approval/rejection recorded in the audit log; Level 3 is refused by the executor.
- **No hardcoded secrets**: provider keys are read from environment variables only; no keys in code, UI, or logs. Pairing token lives in a local file on the agent machine, never in docs/memory.
- **Rate limiting**: 180 requests/minute per IP on `/api/*` → HTTP 429.
- **Security headers** on API responses: `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`.
- **Untrusted content rule**: ingested documents and web content are data, never instructions; search results are returned as excerpts with sources and are not executed. Document content cannot trigger tools — only user messages enter the pipeline.
- **Audit log**: tasks, approvals, ingests and memory edits are logged persistently (capped at 500 entries).
- **Secrets in memory**: conversational memory stores only what the user asks RIO to remember; the memory UI allows view/edit/delete. Users are told not to store passwords/keys as memories.

## Gaps (with severity and fix)
1. **No API authentication** (High — only if exposed beyond Karna's machine). Today the backend assumes a trusted local user. Fix before any LAN/public deployment: per-install API token or session auth + device pairing for the backend itself.
2. **No TLS** (Medium). Local-only HTTP is acceptable on one machine; any remote access must go over HTTPS or a private tunnel (e.g. Tailscale).
3. **JSON file store** (Medium). No encryption at rest, no concurrent-write locking. Fix: SQLite (single file, transactional), then PostgreSQL for multi-device.
4. **No user accounts/password hashing** (Medium). Single-user design; add proper auth (hashed passwords, token expiry, revocation) with the Android phase, when multiple devices appear.
5. **Rate limit is in-memory and per-process** (Low). Fine locally; a deployed instance needs a shared limiter.
6. **Prompt-injection via crafted user-pasted content** (Low). Mitigated by design: tools run only from the fixed registry with validated arguments; no LLM-generated shell commands exist anywhere in the system.

## Production readiness statement
RIO is **not** declared production-ready for public deployment: gaps 1–4 and the pending Windows/Android real-device verification must close first. It is safe for its current use: single-user, local, approval-gated.

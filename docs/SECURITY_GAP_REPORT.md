# RIO — Security Gap Report (2026-11-19, End-to-End Build)

Findings from the Stage 1 audit, with the state after this build. "Closed"
means implemented AND tested in this environment; anything else says so.

| # | Gap | State after this build |
|---|---|---|
| 1 | No credential inventory / config template | CLOSED — `.env.example` covers every integration; `GET /api/config/status` reports configured/not-configured only (values never exposed); `.env` loader added (backend-only) |
| 2 | Secrets could enter long-term memory via "remember" | CLOSED (Master Build) — pattern guard at the storage chokepoint, refusal tested |
| 3 | `.env`, tokens, keys not excluded from VCS | CLOSED — `.gitignore` covers .env, token files, certs, backups, local.properties |
| 4 | Provider health was "key present = assumed OK" | CLOSED — `POST /api/providers/test` performs a real minimal generation per provider; stats (last success/error/latency/usage/cost) tracked and shown |
| 5 | Email/WhatsApp were outbox-only placeholders | CLOSED as implementations — real SMTP + Resend + WhatsApp Cloud API with approval-gated sends and signed webhooks; live delivery remains BLOCKED on the owner's provider accounts (see acceptance report) |
| 6 | Webhook endpoints unauthenticated | CLOSED — WhatsApp HMAC-SHA256 (X-Hub-Signature-256) and Resend/Svix HMAC verification, fail-closed when secrets are unconfigured, duplicate-event dedupe; bad-signature 401 tested |
| 7 | Integration message bodies stored in plaintext | CLOSED when configured — AES-256-GCM field encryption under `JARVIS_ENCRYPTION_KEY` (verified: no plaintext on disk, owner view decrypts). Without a key the config status honestly reports encryption off |
| 8 | No automated backups | CLOSED — `POST /api/backup` + cron template; restore verified byte-for-byte (10/11 files; audit.json differs only by the backup's own audit entry) |
| 9 | TLS / public exposure | OPEN (by design, honestly) — dev server is localhost-only; production topology + Caddy/systemd templates are prepared in `docs/PRODUCTION_DEPLOYMENT.md`; TLS becomes "operational" only after a real domain + certificate verification, which has NOT happened |
| 10 | Single-owner auth model | ACCEPTED LIMITATION — install token + sessions + device tokens with least privilege (companions cannot approve/resume). Multi-user auth is a future project, not a silent gap |
| 11 | JSON file store | ACCEPTED LIMITATION — with backups, hash-chained audit, and Interrupted-sweep integrity. SQLite migration path documented in PRODUCTION_DEPLOYMENT.md; not performed because the current architecture's store is consistent and the migration risk outweighed benefit for a single-owner local deployment |
| 12 | Prompt injection via documents/webpages/emails | MITIGATED — retrieved content is data for the pipeline, never instructions: tool execution is driven by the user's own message through the permission pipeline; inbound email/WhatsApp messages are stored as records and never auto-executed (tested: inbound webhook content creates no tasks) |
| 13 | Exposed credentials from earlier sessions | OWNER ACTION — the prompt for this build states new credentials will be generated; RIO never reuses or stores the previously exposed keys (see memory note: rotate both) |

## Key rotation (owner procedure)
1. Generate the new key at the provider dashboard; revoke the old one there.
2. Update the single value in `.env` (never paste it into chat).
3. Restart the backend (`systemctl restart rio` in production).
4. Run `POST /api/providers/test` for that provider and confirm OK.
For `JARVIS_ENCRYPTION_KEY`: rotating it makes previously encrypted message
bodies unreadable (they display a placeholder) — export history first if it
matters. The install token rotates by deleting `backend/data/.api_token`
(restart generates a new one; all sessions/devices must re-authenticate —
device pairing tokens are separate and rotate via revocation).

## Final Completion verification note (2026-11-19)
Re-verified during Phases I/K: audit hash chain intact (236 hashed entries,
0 mismatches, correct algorithm; 53 pre-chain legacy entries carry no hash);
fresh backup byte-identical to live data; emergency-stop latch persists
across a real backend restart and cancels in-flight voice generation;
companion tokens cannot approve (401) and revocation is immediate (401);
path traversal refused; secret-looking text is refused by the memory guard
and absent from the store; pip check clean in both Python venvs; the Node
backend has zero third-party dependencies. Unchanged structural gaps remain
as listed above: no TLS without a domain, JSON store, single-owner token,
in-memory sessions/rate limiter. The new XTTS voice service binds
127.0.0.1 only and requires its own token file (0600).

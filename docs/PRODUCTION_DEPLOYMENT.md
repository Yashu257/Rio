# RIO — Production Deployment Guide

Status: PREPARED, NOT YET DEPLOYED. TLS is **not** operational until a real
domain + certificate exist and are tested (per project rules, nothing here
claims otherwise). The current setup is a local development deployment.

## Topology
Internet → Caddy (TLS, reverse proxy, deploy/Caddyfile.example) → Node
backend on 127.0.0.1:4177 → local agent on 127.0.0.1:4180 (never exposed) →
Ollama on 127.0.0.1:11434 (never exposed).

## Steps
1. Provision a host; install Node.js LTS, create user `rio`.
2. Copy the project to /opt/jarvis (exclude tools/, node_modules not needed —
   the backend is zero-dependency).
3. Create /opt/jarvis/.env from .env.example: set provider keys you use,
   JARVIS_ENCRYPTION_KEY (64 hex chars — generate with
   `openssl rand -hex 32`), JARVIS_PUBLIC_URL=https://your-domain,
   JARVIS_ALLOWED_ORIGINS=https://your-domain. chmod 600 .env.
4. Install deploy/jarvis.service.example as /etc/systemd/system/jarvis.service;
   `systemctl enable --now rio`.
5. Install Caddy; adapt deploy/Caddyfile.example with your domain; Caddy
   obtains the Let's Encrypt certificate automatically on first request.
6. Verify: `curl https://your-domain/api/health` → 200 over TLS; confirm the
   certificate chain with `curl -vI https://your-domain` and only THEN record
   TLS as operational.
7. Webhooks: point Meta/Resend webhook URLs at https://your-domain/api/webhooks/…
8. Backups: install deploy/backup-cron.example. Restore test (do it once
   before trusting it): stop the service, extract a backup tarball into a
   scratch copy of backend/data, start, confirm /api/state matches.

## Rollback
Keep the previous release directory; rollback = point the systemd
WorkingDirectory back, restore the matching data backup, restart. Data files
are version-tolerant JSON; the audit hash chain verifies integrity after
restore (recompute chain; see SECURITY_DOCUMENTATION.md).

## What production still needs beyond this guide
- A real domain + the verification in step 6.
- Multi-user auth if anyone besides the owner will use it (current model is
  single-owner token + device tokens — by design, see SECURITY_GAP_REPORT.md).

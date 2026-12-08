# RIO — Master Architecture (as built, 2026-11-19)

This document describes the system as it actually exists. Aspirational items
are labelled PENDING/BLOCKED wherever they appear.

## Shape: modular monolith + two local services

```
Browser UI (apps/web-dashboard/index.html)
        |  HTTP + SSE, XjarvisToken / session cookie
        v
Backend (backend/server.js, Node.js, ZERO dependencies, port 4177)
  - Cognitive pipeline: understand -> retrieve -> plan -> permission check
    -> execute -> verify -> respond (processMessage)
  - Tool registry (20 tools, each with schema, permission level, timeout,
    error behaviour, verification condition)
  - Agent registry (8 specialist agents, see below)
  - Provider layer: rawGenerate/callJSON (timeout + 1 retry + cancellation)
    for OpenAI, Anthropic, Google Gemini, Ollama; intelligent routing
    (routeProvider) for streamed chat; collaboration engine
    (collaborateLive) with structured claim-level analysis
  - Memory: JSON store (semantic/episodic/projects/knowledge) with secret
    guard, dedupe, hybrid retrieval (keyword + TF-IDF + Ollama embeddings)
  - Safety: persisted emergency-stop latch, per-task cancellation,
    hash-chained audit log, rate limiting, CSRF guard, localhost CORS
  - Integrations: email (raw SMTP + Resend, approval-gated, Svix webhooks),
    WhatsApp Cloud API (approval-gated, HMAC webhooks, dedupe)
  - Voice endpoints: /api/voice/speak (ElevenLabs -> XTTS -> Piper),
    /api/voice/transcribe (whisper.cpp), /api/voice/clone (ElevenLabs IVC),
    /api/voice/service (persistent-service status)
        |
        +--> Local agent (local-runtime/windows-agent/agent.py, port 4180,
        |    127.0.0.1 only, pairing token, 20 tools: files, apps, windows,
        |    keyboard/mouse, screenshot, Playwright browse; emergency-stop
        |    latch file; halt sync with backend)
        |
        +--> XTTS voice service (tools/xtts_service.py, port 4191,
        |    127.0.0.1 only, service token; model loaded once; single
        |    worker + bounded queue; sentence-level cancellation; RSS
        |    guard; optional idle unload)
        |
        +--> Ollama (127.0.0.1:11434; qwen2.5:0.5b generation,
             nomic-embed-text embeddings)
```

## Specialist agents (registry in backend/server.js)
Master, Research (knowledge base + ingested documents with citations),
Browser, Desktop, Coding (proposal-first edits with backup + diff),
File (sandbox-bounded), Project Intelligence (13-field evaluations +
collaboration), Communication (draft -> approval -> send).

## Data
`backend/data/*.json` (tasks, memory, projects, audit, safety, companions,
provider-stats, emails, whatsapp, webhook dedupe sets). Optional AES-256-GCM
field encryption when JARVIS_ENCRYPTION_KEY is set. Backups: POST
/api/backup (tar.gz of the data dir) — see BACKUP_AND_RECOVERY.md.

## Trust boundaries
- The backend is the only component that holds provider keys (.env, 0600).
- The local agent executes desktop/file actions only inside approved roots
  and only for allowlisted apps; destructive actions need Level-2 approval.
- The Android companion holds a revocable device token (Keystore-encrypted);
  companions can emergency-stop but can never approve or resume.
- Website/document content is treated as data, never instructions.

## Known structural limits (honest)
JSON file store (fine for single-user personal scale; see Phase I note in
TEST_REPORT.md), no TLS without a domain, single-owner token auth, sessions
in memory. Full list: KNOWN_LIMITATIONS.md and SECURITY_GAP_REPORT.md.

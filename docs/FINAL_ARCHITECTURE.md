# RIO — Final Architecture (as built)

See `docs/architecture/JARVIS_TARGET_ARCHITECTURE.md` for the full target design and `docs/architecture/JARVIS_CURRENT_STATE.md` for verified status per module.

As built today: a modular monolith —
- **Backend** (`backend/server.js`, Node.js, zero dependencies, port 4177): cognitive pipeline, 15-tool registry, 3-level permission engine, persistent memory (semantic/episodic/project/knowledge), project intelligence, provider-adapter collaboration layer, document ingestion (TXT/MD), rate limiting, audit log. JSON-file persistence in `backend/data/`.
- **Command Center UI** (`apps/web-dashboard/index.html`): conversation with live pipeline visualisation, tasks & approvals, agents, permissions, memory (view/delete), projects, providers, connected-device status, tools registry, integrations status, audit log, push-to-talk voice + speak + stop-speaking.
- **Windows local agent** (`local-runtime/windows-agent/agent.py`, Python stdlib, port 4180, localhost-only): pairing-token auth, approved-roots file guard, tools: open_app, open_website, create_folder, list_files, read_document, capture_screen, stop.

Data flow: User → UI → `/api/message` → understand → context retrieval → structured plan → permission check → specialist agent/tool (backend or local agent) → verification → response → episodic memory + audit.

# RIO — Target Architecture

Modular monolith (per Prompt 1 §4 — smallest reliable stack, no premature microservices).

## Logical modules and their current/planned form
1. **User interface** — Command Center web UI (live). Future: Electron shell for desktop, React Native for Android.
2. **Authentication and API** — Node HTTP API (live, unauthenticated local mode). Target: token auth + device pairing sessions before any network exposure.
3. **Cognitive intelligence engine** — `processMessage()` pipeline in `backend/server.js` (live): intent → context retrieval → structured plan → permission → agent/tool → verify → reflect/report → memory update.
4. **Agent orchestration** — Master Agent routes to specialist roles (live as in-process roles with per-agent tool permissions).
5. **Specialist agents** — Master, Research, Browser, Desktop, File, Project Intelligence, Communication (live); Coding Agent (planned).
6. **Tool registry and execution** — 15 contract-defined tools (live), executed via backend or the local agent.
7. **Permission and approval engine** — 3 levels (live); approvals in UI + audit log.
8. **Persistent memory** — JSON store today (live); target SQLite → PostgreSQL + pgvector when semantic embeddings are added.
9. **Document knowledge and RAG** — TXT/MD chunking + keyword retrieval with sources (live); target: PDF/DOCX extraction + embeddings + vector index.
10. **Project intelligence** — Full evaluation format + persistent records + continuation (live).
11. **Multi-model collaboration** — Provider adapters for OpenAI/Anthropic/Gemini/Ollama (live detection; live calls blocked by credentials). Max 3 rounds, independent synthesis.
12. **Research and web intelligence** — Offline KB today; target: live web research with source links via the Research Agent.
13. **Voice processing** — Browser speech recognition + TTS (live); target: local Whisper/Piper in the Windows runtime.
14. **Windows local execution** — Python agent, pairing token, approved roots (live on Linux VM; Windows verification pending hardware).
15. **Android companion** — Planned (React Native + TypeScript), same backend, pairing + approvals + notifications.
16. **Integrations** — WhatsApp Business Platform / email via official APIs only, approval-gated (planned; blocked by credentials).
17. **Monitoring and audit** — Persistent audit log + health endpoints (live).

## Data contracts
- Task: `{id, ts, input, intent, agent, tool, permissionLevel, status, plan[], planObject, contextUsed[], result}` — statuses: Pending, Planning, Awaiting Approval, Running, Completed, Partially Completed, Failed, Cancelled.
- Tool contract: `{name, level, agent, desc, inputSchema, outputSchema, timeoutMs, errorBehavior, verification}`.
- Agent output contract: `{agent, taskId, objective, output, evidence, errors, status}` (result + audit entries).
- Project record: `{id, name, overview, analysis{13-field evaluation}, decisions[], ts}`.

## Implementation order for remaining phases
1. Karna's API keys → live multi-model collaboration test (Prompt 8 acceptance).
2. Windows PC session → install agent, verify real app launching (Prompt 9 acceptance).
3. PDF/DOCX extraction + embeddings (Prompt 6 completion).
4. API token auth + SQLite migration (Prompt 14 hardening) before any non-local deployment.
5. Official WhatsApp/email integration with Karna's accounts (Prompt 11).
6. Android companion (Prompt 12) once the backend is auth-hardened.
7. Public deployment decision — Karna's call, after all prompts are in.

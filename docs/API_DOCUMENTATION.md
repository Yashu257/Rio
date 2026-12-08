# RIO — API Documentation

Base: `http://localhost:4177` · JSON everywhere · Rate limit: 180 req/min per IP (429 beyond).

| Endpoint | Method | Purpose | Body / Response |
|---|---|---|---|
| `/api/health` | GET | Liveness | `{ok, name, version, phases}` |
| `/api/state` | GET | Full UI state | `{tasks[], memory{}, projects[], audit[], tools{}, sandbox}` |
| `/api/tools` | GET | Tool registry with contracts | `{tools: [{name, level, agent, desc, inputSchema, outputSchema, timeoutMs, errorBehavior, verification}]}` |
| `/api/device/status` | GET | Local agent reachability | `{online: true, agent: {...}}` or `{online: false, detail}` |
| `/api/message` | POST | Send a user request through the cognitive pipeline | Body `{text}` → full Task object |
| `/api/approve` | POST | Approve/reject an Awaiting Approval task | Body `{taskId, approve}` → updated Task |
| `/api/memory` | POST | Delete one memory by id | Body `{id}` → `{ok}` |
| `/api/memory/update` | POST | Edit one memory's text | Body `{id, text}` → `{ok, memory}` |
| `/api/ingest` | POST | Ingest a TXT/MD document into knowledge | Body `{name, content}` → `{ok, source, chunks}`; other formats return a declared-limitation 400 |

Task object: `{id, ts, input, intent, agent, tool, permissionLevel, status, plan[], planObject?, contextUsed[], result{verified, detail, ...}}`.
Statuses: Pending · Planning · Awaiting Approval · Running · Completed · Partially Completed · Failed · Cancelled.

Local agent API (on the controlled machine, `http://127.0.0.1:4180`): `GET /health` (open), `POST /tool` with header `XjarvisToken: <pairing token>`, body `{tool, args}`. Tools: open_app, open_website, create_folder, list_files, read_document, capture_screen, stop. File tools enforce approved roots.

## Companion session voice (added 2026-11-19, Android completion)
Device-authenticated (X-Jarvis-Device header), same least-privilege model:
- `POST /api/companion/session/transcribe` {audioBase64} → proxies to the owner
  whisper.cpp transcription pipeline; returns {ok, engine, text}.
- `POST /api/companion/session/speak` {text, engine?} → proxies to the owner
  voice pipeline (XTTS persistent service → per-call → Piper; emergency-stop
  latch applies); returns {ok, engine, audioBase64, genSeconds?}.
Companions never receive the owner token; the proxy is loopback-only inside
the backend process. Companion emergency stop also cancels voice generation.

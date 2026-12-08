# RIO — AI Provider Configuration (as built, 2026-11-19)

All credentials live ONLY in `~/workspace/jarvis/.env` (mode 0600, gitignored).
No endpoint, log, or document ever prints a key value; GET /api/config/status
returns booleans only.

## Providers
| Provider | Env vars | Default model | Status 2026-11-19 |
|---|---|---|---|
| OpenAI | OPENAI_API_KEY, OPENAI_MODEL, OPENAI_BASE_URL (optional override) | gpt-4o-mini | LIVE-VERIFIED (generation + streaming + collaboration) |
| Anthropic Claude | ANTHROPIC_API_KEY, ANTHROPIC_MODEL, ANTHROPIC_BASE_URL | claude-haiku-4-5 | LIVE-VERIFIED (same) |
| Google Gemini | GEMINI_API_KEY, GEMINI_MODEL, GEMINI_BASE_URL | gemini-2.0-flash | NOT CONFIGURED — add GEMINI_API_KEY to .env and restart; the adapter, streaming parser and collaboration slot already exist and will be exercised by /api/providers/test |
| Ollama (local) | OLLAMA_URL, OLLAMA_MODEL, OLLAMA_EMBED_MODEL | qwen2.5:0.5b / nomic-embed-text | LIVE-VERIFIED (generation + embeddings). Start with TMPDIR=$HOME/ollama-tmp on this VM (see TROUBLESHOOTING.md) |
| ElevenLabs (voice only) | ELEVENLABS_API_KEY, ELEVENLABS_VOICE_ID | eleven_multilingual_v2 | Key present but scope-restricted + Free plan; local XTTS clone is the working custom voice (VOICE_SETUP_GUIDE.md) |

## Testing a provider for real
POST /api/providers/test performs a **real minimal generation** per provider
and reports model, latency, token usage and the provider request id.
Unconfigured providers return "not configured — no request was made".

## Reliability behaviour (callJSON)
Every provider call has a timeout (20 s default; generation calls 60–120 s),
**one** automatic retry after 800 ms for transient failures, and honours the
task's AbortSignal (per-task cancellation and emergency stop abort in-flight
calls). Usage and estimated cost accumulate in backend/data/provider-stats.json
(GET /api/providers via providerStatus).

## Intelligent routing (Phase C)
GET /api/routing?text=... shows the decision; /api/chat/stream applies it
when no explicit provider is chosen and announces it in the first SSE event
(`routedTo`, `routeCategory`, `routeReason`):
- privacy-sensitive content -> Ollama (local only)
- coding -> Anthropic, else OpenAI, else Ollama
- complex/research/long -> configured cloud provider with the best recorded
  latency, else Ollama
- routine -> Ollama (local-first); if local has only failures on record,
  OpenAI instead
An explicit `provider` in the request always wins. Collaboration
(/api/collaborate) takes its own provider list/mode and does claim-level
analysis over the real returned views — it never invents disagreement.

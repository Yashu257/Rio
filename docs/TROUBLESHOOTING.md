# RIO — Troubleshooting (from real incidents in this project)

## Everything is down after the machine/VM restarted
The four services are plain processes; they do not auto-start.
Run `bash start-rio.sh` (Linux) or `start-rio.bat` (Windows). It is
idempotent — healthy services are skipped. Check logs: /tmp/rio-*.log.

## Backend answers 401
Requests need the install token (backend/data/.api_token) as the
XjarvisToken header, or a login session. The dashboard handles this after
login. The token value is never printed in full anywhere — read the file.

## Speak is slow (~1.5–2 min per sentence)
The persistent voice service is not running, so each request pays the
~45–70 s model load in a fresh process. Start it:
`bash tools/xtts-service-start.sh`, wait ~1 min, check GET /api/voice/service.
If it IS running and still slow: this VM is CPU-only; on Karna's PC (and
especially with a GPU) generation is much faster. Piper is the fast option
in the dashboard's Voice selector.

## Speak returns 501 (XTTS not installed) or Piper speaks in `auto`
501 means the venv/script/reference clip is missing (exact item is named in
the error). Piper speaking in `auto` means the XTTS attempt failed and the
fallback fired — the audit log (backend/data/audit.json, event voice_tts)
records the failure reason. No cloud TTS is ever substituted silently.

## Speak returns 409
Either the emergency stop is latched (resume explicitly from the dashboard
or POST /api/emergency-resume) or that generation was cancelled
(Stop speaking, emergency stop, or a service /cancel).

## Ollama calls fail or hang on this VM
/tmp is a 512 MB tmpfs here; Ollama must run with
`TMPDIR=$HOME/ollama-tmp` (start-rio.sh does this). Also confirm a model
exists: `curl 127.0.0.1:11434/api/tags`.

## The local agent's browse tool fails on external sites from this VM
Known sandbox property: the egress proxy refuses Chromium's CONNECT tunnel
(curl works, Chromium does not). The tool reports this honestly. On a normal
network (Karna's PC) the same code connects directly. Local pages work here.

## Collaboration says "SIMULATED provider viewpoints"
No provider was reachable/configured for that run — the response is labelled
simulated by design and must not be quoted as model output. Configure keys
(.env) or start Ollama, then re-run; live runs say "LIVE — N real provider
response(s)".

## Email/WhatsApp sends fail with "not configured"
Expected until Karna's accounts are configured — see EMAIL_WHATSAPP_SETUP.md
for the exact variables. The failure is the honest state, not a bug.

## Gradle/Android build fails in this sandbox
The Gradle daemon is killed by this environment; use the manual pipelines:
apps/android/build-apk.sh (debug) and build-release.sh (unsigned release).
On a normal dev machine `gradle assembleDebug` works too.

## Emergency stop seems "stuck on"
The latch persists in backend/data/safety.json across restarts by design.
Only an explicit owner resume clears it. Companions cannot resume.

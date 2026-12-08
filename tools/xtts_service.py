#!/usr/bin/env python3
"""RIO persistent XTTS v2 voice service (Phase B, Final Completion).

Loads the XTTS v2 model ONCE and serves cloned-voice generation over a
localhost HTTP API, replacing per-request model loads (~42-69 s each).

Design (deliberately conservative):
- Binds 127.0.0.1 only. Optional shared-token auth via XTTS_SERVICE_TOKEN
  env or a token file at tools/.xtts_token (created 0600 on first start).
- ONE worker thread, one generation at a time (the model is single-copy);
  a bounded queue (XTTS_MAX_QUEUE, default 4) — a full queue returns 503
  so the backend can fall back to Piper instead of piling up RAM/CPU.
- Text is split into sentences; generation proceeds sentence by sentence
  and checks a per-request cancel flag between sentences — cancellation
  granularity is one sentence, stated honestly.
- Memory guard: before each job, if process RSS exceeds
  XTTS_RSS_LIMIT_MB (default 5600), the model is reloaded once; if RSS is
  still over, the job is refused with 503.
- Idle unload: if XTTS_IDLE_UNLOAD_S > 0, a watchdog unloads the model
  after that many idle seconds (freed RAM return to the OS is best-effort
  — Python/torch may retain arenas; the next request reloads the model).
- Model errors mark the model unhealthy; the next request reloads it.
- Fully local: no network calls after the one-time model download;
  HF_HUB_OFFLINE is respected from the environment.

Endpoints (JSON unless noted):
  GET  /health     -> {ok, loaded, loading, rss_mb, queue, jobs_done, jobs_failed, last_error}
  POST /generate   {id, text} -> 200 audio/wav bytes (headers X-Gen-Seconds, X-Sentences)
                      409 {error:"cancelled"} | 503 {error} | 500 {error}
  POST /cancel     {id} or {all:true} -> {ok, cancelled:[ids]}
  POST /shutdown   -> {ok} then the process exits (token-gated like all POSTs)

Run: tools/xtts-venv/bin/python tools/xtts_service.py
Env: XTTS_PORT (4191), XTTS_MAX_QUEUE, XTTS_RSS_LIMIT_MB, XTTS_IDLE_UNLOAD_S,
     HF_HOME / XDG_DATA_HOME / COQUI_TOS_AGREED as in xtts_clone.py.
"""
import os, sys, re, io, json, time, wave, queue, signal, threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

ROOT = os.path.expanduser("~/workspace/jarvis")
REF = os.path.join(ROOT, "assets/voice-reference/jarvis-reference-clip20s.wav")
PORT = int(os.environ.get("XTTS_PORT", "4191"))
MAX_QUEUE = int(os.environ.get("XTTS_MAX_QUEUE", "4"))
RSS_LIMIT_MB = int(os.environ.get("XTTS_RSS_LIMIT_MB", "5600"))
IDLE_UNLOAD_S = int(os.environ.get("XTTS_IDLE_UNLOAD_S", "0"))
TOKEN_FILE = os.path.join(ROOT, "tools", ".xtts_token")

def service_token():
    tok = os.environ.get("XTTS_SERVICE_TOKEN")
    if tok:
        return tok
    if os.path.exists(TOKEN_FILE):
        return open(TOKEN_FILE).read().strip()
    import secrets
    tok = secrets.token_hex(24)
    with open(TOKEN_FILE, "w") as f:
        f.write(tok)
    os.chmod(TOKEN_FILE, 0o600)
    return tok

TOKEN = service_token()

try:
    import psutil
    PROC = psutil.Process()
    def rss_mb():
        return round(PROC.memory_info().rss / 1024 / 1024)
except Exception:
    def rss_mb():
        return -1

state = {"tts": None, "loading": False, "loaded_at": None, "last_used": time.time(),
         "jobs_done": 0, "jobs_failed": 0, "last_error": None, "current": None}
lock = threading.Lock()
jobs = queue.Queue(maxsize=MAX_QUEUE)
cancels = set()

def load_model():
    with lock:
        if state["tts"] is not None or state["loading"]:
            return
        state["loading"] = True
    try:
        from TTS.api import TTS
        tts = TTS("tts_models/multilingual/multi-dataset/xtts_v2", gpu=False)
        with lock:
            state["tts"] = tts
            state["loaded_at"] = time.time()
            state["last_error"] = None
        print(f"[xtts-service] model loaded, rss={rss_mb()} MB", flush=True)
    except Exception as e:
        with lock:
            state["last_error"] = f"model load failed: {e}"
            state["jobs_failed"] += 1
        print(f"[xtts-service] LOAD FAILED: {e}", flush=True)
    finally:
        with lock:
            state["loading"] = False

def unload_model(reason):
    with lock:
        state["tts"] = None
        state["loaded_at"] = None
    import gc
    gc.collect()
    print(f"[xtts-service] model unloaded ({reason}), rss={rss_mb()} MB", flush=True)

def split_sentences(text):
    parts = [p.strip() for p in re.split(r"(?<=[.!?])\s+", text.strip()) if p.strip()]
    merged = []
    for p in parts:
        if merged and len(p) < 12:
            merged[-1] += " " + p
        else:
            merged.append(p)
    return merged or [text.strip()]

def concat_wavs(paths):
    out = io.BytesIO()
    with wave.open(paths[0], "rb") as w0:
        params = w0.getparams()
    with wave.open(out, "wb") as wo:
        wo.setparams(params)
        for p in paths:
            with wave.open(p, "rb") as wi:
                wo.writeframes(wi.readframes(wi.getnframes()))
    return out.getvalue()

def worker():
    while True:
        job = jobs.get()
        if job is None:
            return
        jid, text, result = job
        try:
            if jid in cancels:
                result.put((409, {"error": "cancelled before start"}))
                continue
            if state["tts"] is None:
                load_model()
            if state["tts"] is None:
                result.put((503, {"error": state["last_error"] or "model unavailable"}))
                with lock:
                    state["jobs_failed"] += 1
                continue
            if rss_mb() > RSS_LIMIT_MB:
                unload_model("rss guard")
                load_model()
                if state["tts"] is None or rss_mb() > RSS_LIMIT_MB:
                    result.put((503, {"error": f"memory guard: RSS {rss_mb()} MB over limit {RSS_LIMIT_MB} MB"}))
                    with lock:
                        state["jobs_failed"] += 1
                    continue
            with lock:
                state["current"] = jid
            t0 = time.time()
            tmp = []
            sentences = split_sentences(text[:500])
            cancelled = False
            for i, s in enumerate(sentences):
                if jid in cancels:
                    cancelled = True
                    break
                p = f"/tmp/xtts-svc-{jid}-{i}.wav"
                state["tts"].tts_to_file(text=s, speaker_wav=REF, language="en", file_path=p)
                tmp.append(p)
            if cancelled:
                result.put((409, {"error": "cancelled during generation"}))
            else:
                audio = concat_wavs(tmp)
                result.put((200, audio, {"gen_s": round(time.time() - t0, 1), "sentences": len(sentences)}))
                with lock:
                    state["jobs_done"] += 1
            for p in tmp:
                try:
                    os.unlink(p)
                except OSError:
                    pass
        except Exception as e:
            with lock:
                state["jobs_failed"] += 1
                state["last_error"] = str(e)[:200]
            unload_model("generation error — will reload on next request")
            try:
                result.put((500, {"error": f"generation failed: {str(e)[:200]}"}))
            except Exception:
                pass
        finally:
            with lock:
                state["current"] = None
                state["last_used"] = time.time()
            cancels.discard(jid)
            jobs.task_done()

def watchdog():
    while True:
        time.sleep(15)
        if IDLE_UNLOAD_S > 0 and state["tts"] is not None and state["current"] is None:
            if time.time() - state["last_used"] > IDLE_UNLOAD_S:
                unload_model(f"idle > {IDLE_UNLOAD_S}s")

class Handler(BaseHTTPRequestHandler):
    def log_message(self, *a):
        pass
    def _json(self, code, obj):
        body = json.dumps(obj).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)
    def _authed(self):
        return self.headers.get("X-Jarvis-Service-Token") == TOKEN
    def do_GET(self):
        if self.path == "/health":
            self._json(200, {"ok": True, "service": "rio-xtts", "loaded": state["tts"] is not None,
                             "loading": state["loading"], "rss_mb": rss_mb(), "queue": jobs.qsize(),
                             "max_queue": MAX_QUEUE, "current": state["current"],
                             "jobs_done": state["jobs_done"], "jobs_failed": state["jobs_failed"],
                             "last_error": state["last_error"], "reference": os.path.basename(REF)})
        else:
            self._json(404, {"error": "not found"})
    def do_POST(self):
        if not self._authed():
            return self._json(401, {"error": "bad or missing service token"})
        try:
            n = int(self.headers.get("Content-Length") or 0)
            body = json.loads(self.rfile.read(n) or b"{}")
        except Exception:
            return self._json(400, {"error": "invalid JSON"})
        if self.path == "/cancel":
            if body.get("all"):
                ids = list(cancels)
                if state["current"]:
                    cancels.add(state["current"])
                    ids.append(state["current"])
                # drop queued jobs
                dropped = []
                while True:
                    try:
                        j = jobs.get_nowait()
                        dropped.append(j[0])
                        j[2].put((409, {"error": "cancelled (emergency stop)"}))
                        jobs.task_done()
                    except queue.Empty:
                        break
                return self._json(200, {"ok": True, "cancelled": ids, "dropped_queued": dropped})
            jid = str(body.get("id") or "")
            if jid:
                cancels.add(jid)
            return self._json(200, {"ok": True, "cancelled": [jid] if jid else []})
        if self.path == "/shutdown":
            self._json(200, {"ok": True, "shutting_down": True})
            threading.Thread(target=lambda: (time.sleep(0.3), os._exit(0)), daemon=True).start()
            return
        if self.path == "/generate":
            text = str(body.get("text") or "").strip()
            if not text:
                return self._json(400, {"error": "text required"})
            jid = str(body.get("id") or f"j{int(time.time()*1000)}")
            result = queue.Queue(maxsize=1)
            try:
                jobs.put_nowait((jid, text, result))
            except queue.Full:
                return self._json(503, {"error": f"voice queue full ({MAX_QUEUE}) — try again shortly"})
            try:
                out = result.get(timeout=1200)
            except queue.Empty:
                cancels.add(jid)
                return self._json(504, {"error": "generation timed out (1200 s) and was cancelled"})
            if out[0] == 200:
                _, audio, meta = out
                self.send_response(200)
                self.send_header("Content-Type", "audio/wav")
                self.send_header("Content-Length", str(len(audio)))
                self.send_header("X-Gen-Seconds", str(meta["gen_s"]))
                self.send_header("X-Sentences", str(meta["sentences"]))
                self.end_headers()
                self.wfile.write(audio)
                return
            return self._json(out[0], out[1])
        return self._json(404, {"error": "not found"})

def main():
    if not os.path.exists(REF):
        print(f"[xtts-service] FATAL: reference clip missing: {REF}", flush=True)
        sys.exit(1)
    threading.Thread(target=worker, daemon=True).start()
    threading.Thread(target=watchdog, daemon=True).start()
    threading.Thread(target=load_model, daemon=True).start()
    srv = ThreadingHTTPServer(("127.0.0.1", PORT), Handler)
    print(f"[xtts-service] listening on 127.0.0.1:{PORT} (queue {MAX_QUEUE}, rss limit {RSS_LIMIT_MB} MB, idle unload {IDLE_UNLOAD_S}s)", flush=True)
    signal.signal(signal.SIGTERM, lambda *a: sys.exit(0))
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        pass

if __name__ == "__main__":
    main()

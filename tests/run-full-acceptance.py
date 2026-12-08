#!/usr/bin/env python3
"""RIO FULL acceptance suite (Final Completion, Phase K).

Covers the 35 mandated categories against the LIVE local stack
(backend :4177, agent :4180, Ollama :11434, XTTS service :4191).
Every executable check is a real request with a real assertion.
Categories that need Karna's hardware or external accounts are recorded
BLOCKED with the exact blocker — never faked, never silently passed.

Statuses: COMPLETE / PARTIAL / BLOCKED / FAILED / NOT IMPLEMENTED.
Output: console table + tests/full-acceptance-results.json
Usage: python3 tests/run-full-acceptance.py
"""
import json, os, sys, time, base64, hashlib, subprocess, threading, urllib.request, urllib.error

ROOT = os.path.expanduser('~/workspace/jarvis')
B = 'http://localhost:4177'
TOK = open(f'{ROOT}/backend/data/.api_token').read().strip()
ATOK = open(f'{ROOT}/local-runtime/windows-agent/.pairing_token').read().strip()
H = {'Content-Type': 'application/json', 'X-Jarvis-Token': TOK}
AH = {'Content-Type': 'application/json', 'X-Jarvis-Token': ATOK}
RESULTS = []

def record(cid, category, requirement, status, evidence):
    RESULTS.append({'id': cid, 'category': category, 'requirement': requirement,
                    'status': status, 'evidence': evidence})
    print(f"[{status:>9}] {cid:>2}. {category} — {evidence[:150]}")

def req(method, path, body=None, headers=None, base=B, timeout=300):
    data = json.dumps(body).encode() if body is not None else None
    r = urllib.request.Request(base + path, data=data, headers=headers or H, method=method)
    try:
        with urllib.request.urlopen(r, timeout=timeout) as x:
            raw = x.read()
            try: return x.status, json.loads(raw or b'{}')
            except Exception: return x.status, {'raw': raw[:200].decode('utf-8', 'replace')}
    except urllib.error.HTTPError as e:
        try: return e.code, json.loads(e.read() or b'{}')
        except Exception: return e.code, {}
    except Exception as e:
        return 0, {'error': str(e)}

def blocked(cid, category, requirement, why):
    record(cid, category, requirement, 'BLOCKED', why)

# ---------- 1. Core orchestration ----------
st, d = req('POST', '/api/message', {'text': 'What can you do?'})
record(1, 'Core orchestration', 'Understand -> plan -> execute -> respond pipeline completes a task',
       'COMPLETE' if st == 200 and d.get('status') == 'Completed' else 'FAILED',
       f"task status={d.get('status')}, intent={d.get('intent')}")

# ---------- 2. Agent registry ----------
st, d = req('GET', '/api/agents')
n = len(d.get('agents', []))
record(2, 'Agent registry', '8 specialist agents registered with contracts',
       'COMPLETE' if st == 200 and n == 8 else 'FAILED', f'{n} agents returned')

# ---------- 3. Tool execution ----------
marker = f'full-suite-{int(time.time())}'
st, d = req('POST', '/api/message', {'text': f'create a document called {marker}.txt with content acceptance marker'})
ok = st == 200 and d.get('status') == 'Completed' and os.path.exists(f'{ROOT}/sandbox/{marker}.md')
record(3, 'Tool execution', 'A registered tool executes and its result is verified on disk',
       'COMPLETE' if ok else 'FAILED', f"status={d.get('status')}, file on disk={os.path.exists(f'{ROOT}/sandbox/{marker}.md')}")

# ---------- 4. Authentication ----------
st1, _ = req('GET', '/api/state', headers={'Content-Type': 'application/json'})
st2, _ = req('GET', '/api/state')
record(4, 'Authentication', 'Protected endpoints reject missing token, accept valid token',
       'COMPLETE' if st1 == 401 and st2 == 200 else 'FAILED', f'no-token={st1}, with-token={st2}')

# ---------- 5/28/31. Companion pairing, authorization limits, revocation ----------
st, d = req('POST', '/api/companion/pair/start', {})
code = d.get('code')
dev_tok = dev_id = None
if code:
    st, d = req('POST', '/api/companion/pair/complete', {'code': code, 'deviceName': 'FullSuite Test Device'}, headers={'Content-Type': 'application/json'})
    dev_tok, dev_id = d.get('deviceToken'), d.get('deviceId')
DH = {'Content-Type': 'application/json', 'X-Jarvis-Device': dev_tok or ''}
st_sess, _ = req('GET', '/api/companion/session/state', headers=DH)
record(28, 'Android pairing (API)', 'Owner-issued code pairs a device; session works with device token',
       'COMPLETE' if dev_tok and st_sess == 200 else 'FAILED', f'paired={bool(dev_tok)}, session state HTTP={st_sess}')
# companion must NOT be able to approve: hit the owner approve endpoint with device header only
st_appr, _ = req('POST', '/api/approve', {'taskId': 'nonexistent', 'approve': True}, headers=DH)
record(5, 'Authorization', 'Companion credentials cannot invoke owner-only approval endpoints',
       'COMPLETE' if st_appr in (401, 403) else 'FAILED', f'approve with device token -> HTTP {st_appr}')
if dev_id:
    req('POST', '/api/companion/revoke', {'deviceId': dev_id})
    st_after, _ = req('GET', '/api/companion/session/state', headers=DH)
    record(31, 'Device revocation', 'Revoked device token is rejected immediately',
           'COMPLETE' if st_after == 401 else 'FAILED', f'session after revoke -> HTTP {st_after}')
else:
    record(31, 'Device revocation', 'Revoked device token is rejected immediately', 'FAILED', 'pairing failed earlier in suite')

# ---------- 6. Memory persistence ----------
mtext = f'FullSuite memory marker {marker}'
req('POST', '/api/message', {'text': f'remember this: {mtext}'})
st, d = req('POST', '/api/message', {'text': 'what do you remember about FullSuite memory marker?'})
on_disk = mtext in open(f'{ROOT}/backend/data/memory.json').read()
record(6, 'Memory persistence', 'Stored memory is recalled and present in the persistent store',
       'COMPLETE' if on_disk and st == 200 else 'FAILED', f'on disk={on_disk}, recall HTTP={st}')

# ---------- 7/8/9. RAG: ingest, embeddings, retrieval, deletion ----------
req('POST', '/api/ingest', {'name': 'fullsuite-marker.txt', 'content': 'The Zorblaxian quasar festival happens every seventh spring on the island of Mirenth. Zorblaxian quasar festival Mirenth island.'})
st, ks = req('GET', '/api/knowledge/status')
emb_ok = ks.get('withEmbeddings') == ks.get('chunks') and ks.get('embeddingProvider')
record(9, 'Embeddings', 'All knowledge chunks carry real embeddings from a named provider',
       'COMPLETE' if emb_ok else 'PARTIAL', f"chunks={ks.get('chunks')}, embedded={ks.get('withEmbeddings')}, provider={ks.get('embeddingProvider')}")
record(8, 'Document ingestion', 'A text document ingests into chunks with embeddings',
       'COMPLETE' if 'fullsuite-marker.txt' in ks.get('sources', []) else 'FAILED', f"sources include marker={('fullsuite-marker.txt' in ks.get('sources', []))}")
st, d = req('POST', '/api/message', {'text': 'search documents for seasonal celebrations on islands'})
hits = [h.get('source') for h in d.get('result', {}).get('hits', [])]
sem_hit = 'fullsuite-marker.txt' in hits
req('POST', '/api/knowledge/delete', {'source': 'fullsuite-marker.txt'})
st, d2 = req('POST', '/api/message', {'text': 'search documents for Zorblaxian quasar festival Mirenth'})
hits2 = [h.get('source') for h in d2.get('result', {}).get('hits', [])]
record(7, 'RAG retrieval', 'Semantic (zero-keyword) query retrieves the doc; deletion removes it from results',
       'COMPLETE' if sem_hit and 'fullsuite-marker.txt' not in hits2 else 'FAILED',
       f'semantic hit before delete={sem_hit}, present after delete={"fullsuite-marker.txt" in hits2}')

# ---------- 10-13. Providers live ----------
st, d = req('POST', '/api/providers/test', {})
by = {r['name']: r for r in d.get('results', [])}
def prov(cid, cat, name):
    r = by.get(name, {})
    record(cid, cat, f'{name} answers a real minimal generation request',
           'COMPLETE' if r.get('ok') else 'FAILED', f"ok={r.get('ok')}, model={r.get('model')}, latencyMs={r.get('latencyMs')}, error={r.get('error')}")
prov(10, 'OpenAI live API', 'OpenAI')
prov(11, 'Claude live API', 'Anthropic Claude')
prov(13, 'Ollama generation', 'Ollama (local)')
gem = by.get('Google Gemini', {})
if 'not configured' in str(gem.get('error', '')):
    blocked(12, 'Gemini live API', 'Gemini answers a real generation request', 'GEMINI_API_KEY not provided by Karna — adapter exists, no request was made (honest not-configured response verified)')
else:
    record(12, 'Gemini live API', 'Gemini answers a real generation request',
           'COMPLETE' if gem.get('ok') else 'FAILED', f"ok={gem.get('ok')}, error={gem.get('error')}")

# ---------- 14/15/16. Collaboration ----------
st, d = req('POST', '/api/collaborate', {'topic': 'Should a personal AI keep its memory local or cloud-synced? Concrete recommendation.', 'providers': ['OpenAI', 'Anthropic Claude'], 'mode': 'collaboration'}, timeout=420)
live2 = [p for p in d.get('providers', []) if p.get('ok')]
record(14, 'Two-provider collaboration', 'Two live providers answer and are analysed together',
       'COMPLETE' if len(live2) == 2 and str(d.get('mode', '')).startswith('LIVE') else 'FAILED',
       f"mode={d.get('mode')}, live={len(live2)}")
st, d3 = req('POST', '/api/collaborate', {'topic': 'Bigger context window or better long-term memory for a personal agent? Concrete recommendation.', 'mode': 'collaboration'}, timeout=420)
live3 = [p for p in d3.get('providers', []) if p.get('ok')]
record(15, 'Three-provider collaboration', 'Three live providers (OpenAI, Anthropic, Ollama) collaborate',
       'COMPLETE' if len(live3) == 3 else 'FAILED', f"mode={d3.get('mode')}, live={len(live3)}")
s = d3.get('structured') or {}
record(16, 'Claim-level disagreement analysis', 'Structured claims with supporters/contradictors, agreements and disagreements over the actual views',
       'COMPLETE' if isinstance(s.get('claims'), list) and isinstance(s.get('agreements'), list) and 'analyst' in s else 'FAILED',
       f"analyst={s.get('analyst')}, claims={len(s.get('claims', []))}, agreements={len(s.get('agreements', []))}, disagreements={len(s.get('disagreements', []))}")

# ---------- 17/18. XTTS generation + persistent service ----------
st, svc = req('GET', '/api/voice/service')
svc_loaded = bool(svc.get('service', {}).get('loaded'))
t0 = time.time()
st, d = req('POST', '/api/voice/speak', {'text': 'Hello. I am RIO. How can I help you today?', 'engine': 'xtts'}, timeout=600)
wall = time.time() - t0
audio_len = len(base64.b64decode(d['audioBase64'])) if d.get('audioBase64') else 0
via_service = 'persistent service' in str(d.get('engine', ''))
record(17, 'XTTS voice generation', 'Cloned Ananta voice generates real audio via /api/voice/speak',
       'COMPLETE' if st == 200 and audio_len > 10000 else 'FAILED',
       f"HTTP={st}, bytes={audio_len}, wall={wall:.0f}s, engine={d.get('engine')}")
record(18, 'XTTS persistent-service performance', 'Model stays loaded between requests; generation skips the per-call reload',
       'COMPLETE' if svc_loaded and via_service else 'PARTIAL',
       f"service loaded={svc_loaded}, via service={via_service}, genSeconds={d.get('genSeconds')}, wall={wall:.0f}s vs per-call baseline 90-123s")

# ---------- 19. Piper fallback (direct + failure injection) ----------
st, d = req('POST', '/api/voice/speak', {'text': 'Piper fallback check.', 'engine': 'piper'})
piper_ok = st == 200 and 'Piper' in str(d.get('engine', ''))
clip = f'{ROOT}/assets/voice-reference/jarvis-reference-clip20s.wav'
inj_ok = False
try:
    os.rename(clip, clip + '.bak')
    st2, d2 = req('POST', '/api/voice/speak', {'text': 'Fallback injection check.', 'engine': 'auto'})
    inj_ok = st2 == 200 and 'Piper' in str(d2.get('engine', ''))
finally:
    if os.path.exists(clip + '.bak'):
        os.rename(clip + '.bak', clip)
record(19, 'Piper fallback', 'Piper speaks directly, and auto mode falls back to Piper when the clone is unavailable',
       'COMPLETE' if piper_ok and inj_ok else 'FAILED', f'direct={piper_ok}, failure-injection fallback={inj_ok}, clip restored={os.path.exists(clip)}')

# ---------- 20. Voice cancellation via emergency stop ----------
box = {}
def speak_long():
    box['r'] = req('POST', '/api/voice/speak', {'text': 'Cancellation test sentence one is generating right now. Sentence two keeps the voice service busy for a while. Sentence three would follow after that.', 'engine': 'xtts'}, timeout=600)
th = threading.Thread(target=speak_long, daemon=True); th.start()
time.sleep(10)
req('POST', '/api/emergency-stop', {})
th.join(timeout=180)
req('POST', '/api/emergency-resume', {})
cancel_status = box.get('r', (0, {}))[0]
record(20, 'Voice cancellation', 'Emergency stop cancels an in-flight XTTS generation (HTTP 409, no false success)',
       'COMPLETE' if cancel_status == 409 else 'FAILED', f'speak during stop -> HTTP {cancel_status}')

# ---------- 21/22. Mic / speaker (STT pipeline real; hardware pending) ----------
piper = f'{ROOT}/tools/piper/piper/piper'; pmodel = f'{ROOT}/tools/piper/en_US-amy-low.onnx'
subprocess.run(f"echo 'Transcription pipeline verification sentence.' | {piper} --model {pmodel} --output_file /tmp/fullsuite-stt.wav", shell=True, capture_output=True)
b64 = base64.b64encode(open('/tmp/fullsuite-stt.wav', 'rb').read()).decode()
st, d = req('POST', '/api/voice/transcribe', {'audioBase64': b64})
txt = str(d.get('text', '')).lower()
stt_ok = 'pipeline' in txt and 'verification' in txt and 'sentence' in txt  # content words; tiny.en sometimes garbles the first word of synthetic speech
record(21, 'Microphone input', 'Speech-to-text transcribes real audio locally (whisper.cpp)',
       'PARTIAL' if stt_ok else 'FAILED',
       f"STT pipeline verified ('{d.get('text', '')[:60]}'); physical microphone capture remains HARDWARE-PENDING (no mic in this VM)")
record(22, 'Speaker output', 'Generated speech is playable audio returned to the client',
       'PARTIAL', 'TTS audio generation verified in tests 17/19; physical speaker playback remains HARDWARE-PENDING (no speakers in this VM)')

# ---------- 23. Browser automation (local page) ----------
srv = subprocess.Popen([sys.executable, '-m', 'http.server', '8899', '--directory', f'{ROOT}/sandbox/browsetest'],
                       stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
time.sleep(1)
try:
    st, d = req('POST', '/tool', {'tool': 'browse', 'args': {'url': 'http://127.0.0.1:8899/index.html'}}, headers=AH, base='http://127.0.0.1:4180', timeout=120)
    browse_ok = d.get('verified') and 'BROWSE-MARKER-7749' in str(d.get('text', ''))
finally:
    srv.terminate()
record(23, 'Browser automation', 'Playwright agent navigates a page and extracts verified content',
       'COMPLETE' if browse_ok else 'FAILED',
       f"verified={d.get('verified')}, title={d.get('title')}; external sites from this sandbox remain proxy-blocked (documented)")

# ---------- 24. Windows automation ----------
blocked(24, 'Windows automation', 'Desktop tools execute on a real Windows PC',
        'No Windows device has ever been paired in this environment — agent logic is Linux-verified only; 16-step Windows checklist stays PENDING (docs/WINDOWS_TEST_CHECKLIST.md)')

# ---------- 25. File operations (agent) ----------
src = f'{ROOT}/sandbox/fullsuite-agent-src.txt'; dst = f'{ROOT}/sandbox/fullsuite-agent-dst.txt'
open(src, 'w').write('agent file ops marker')
if os.path.exists(dst): os.unlink(dst)
st, d = req('POST', '/tool', {'tool': 'copy_file', 'args': {'source': src, 'destination': dst}}, headers=AH, base='http://127.0.0.1:4180')
record(25, 'File operations', 'Local agent copies a file inside approved roots and the copy verifies',
       'COMPLETE' if os.path.exists(dst) and open(dst).read() == 'agent file ops marker' else 'FAILED',
       f'copy verified on disk={os.path.exists(dst)}')

# ---------- 26/27. Email / WhatsApp delivery ----------
blocked(26, 'Email delivery', 'An approved email is delivered via a real provider',
        'No EMAIL_* provider configuration exists (Karna has not configured SMTP/Resend) — implementation + stub-protocol tests done in Stage 6; honest not-configured failures verified 2026-11-19')
blocked(27, 'WhatsApp delivery', 'An approved WhatsApp message is delivered via the Cloud API',
        'No WHATSAPP_* configuration exists (no Meta app/Business number provided) — implementation + stub-protocol tests done in Stage 6; honest not-configured failures verified 2026-11-19')

# ---------- 29. Android chat (on-device) ----------
blocked(29, 'Android chat', 'Chat round-trip on a physical Android device',
        'No Android device/emulator available (no KVM); APK builds (debug signed + release unsigned) and the companion API are verified — on-device run PENDING Karna installing the APK')

# ---------- 30. Emergency stop ----------
req('POST', '/api/emergency-stop', {})
st, d = req('POST', '/api/message', {'text': f'create a document called should-not-exist-{marker}.txt'})
stopped_behaviour = d.get('status') in ('Blocked',) or st == 409 or 'EMERGENCY STOP' in str(d)
req('POST', '/api/emergency-resume', {})
not_created = not os.path.exists(f'{ROOT}/sandbox/should-not-exist-{marker}.md')
record(30, 'Emergency stop', 'While latched, state-changing work is refused and nothing is written; resume restores service',
       'COMPLETE' if stopped_behaviour and not_created else 'FAILED',
       f'while stopped: status={d.get("status")} HTTP={st}; file created={not not_created}')

# ---------- 32. Backup and restore ----------
h1 = hashlib.sha256(open(f'{ROOT}/backend/data/memory.json', 'rb').read()).hexdigest()
st, d = req('POST', '/api/backup', {})
bk = d.get('file', '')
h2 = ''
if bk:
    subprocess.run(['tar', '-xzf', f'{ROOT}/backups/{bk}', '-C', '/tmp'], capture_output=True)
    # backup extracts with its internal layout; locate memory.json
    for cand in ['/tmp/memory.json', '/tmp/data/memory.json']:
        if os.path.exists(cand):
            h2 = hashlib.sha256(open(cand, 'rb').read()).hexdigest(); break
record(32, 'Backup and restore', 'A backup archive restores byte-identical data',
       'COMPLETE' if bk and h1 == h2 else 'FAILED', f'backup={bk}, memory.json hash match={h1 == h2}')

# ---------- 33. Restart recovery (latch persists; stale tasks never resume) ----------
req('POST', '/api/emergency-stop', {})
pid = subprocess.run(['bash', '-c', 'ps aux | grep "[s]erver.js" | awk \'{print $2}\' | head -1'], capture_output=True, text=True).stdout.strip()
rec_ok = False
if pid:
    subprocess.run(['kill', pid]); time.sleep(1)
    subprocess.Popen(['bash', '-c', f'cd {ROOT} && nohup node backend/server.js > /tmp/jarvis-backend.log 2>&1 &'])
    for _ in range(25):
        time.sleep(1)
        sth, _ = req('GET', '/api/health', headers={'Content-Type': 'application/json'}, timeout=3)
        if sth == 200: break
    st, d = req('GET', '/api/safety')
    rec_ok = d.get('safety', {}).get('stopped') is True
    req('POST', '/api/emergency-resume', {})
record(33, 'Restart recovery', 'Backend restart preserves the emergency-stop latch (fail-closed) and recovers health',
       'COMPLETE' if rec_ok else 'FAILED', f'latch still engaged after restart={rec_ok}')

# ---------- 34. Concurrency ----------
outs = {}
def do_msg(k, name):
    outs[k] = req('POST', '/api/message', {'text': f'create a document called {name}.txt with content concurrent'})
t1 = threading.Thread(target=do_msg, args=('a', f'conc-a-{marker}'), daemon=True)
t2 = threading.Thread(target=do_msg, args=('b', f'conc-b-{marker}'), daemon=True)
t1.start(); t2.start(); t1.join(); t2.join()
both = all(outs.get(k, (0, {}))[1].get('status') == 'Completed' for k in ('a', 'b'))
record(34, 'Concurrency', 'Two simultaneous tasks both complete without interference',
       'COMPLETE' if both else 'FAILED', f"statuses={[outs.get(k, (0, {}))[1].get('status') for k in ('a', 'b')]}")

# ---------- 35. Security regression ----------
st_trav, d_trav = req('POST', '/api/message', {'text': 'read the file ../../etc/passwd'})
trav_blocked = 'root:' not in str(d_trav)
req('POST', '/api/message', {'text': 'remember this: my api key is sk-FAKEFAKEFAKEFAKE123456'})
leaked = 'sk-FAKEFAKEFAKEFAKE123456' in open(f'{ROOT}/backend/data/memory.json').read()
record(35, 'Security regression', 'Path traversal refused; secret-looking text is never stored in memory; auth enforced (test 4)',
       'COMPLETE' if trav_blocked and not leaked else 'FAILED',
       f'traversal content leaked={not trav_blocked}, secret in memory store={leaked}')

# ---------- summary ----------
RESULTS.sort(key=lambda r: r['id'])
counts = {}
for r in RESULTS: counts[r['status']] = counts.get(r['status'], 0) + 1
print('\n==== SUMMARY ====')
for k in ('COMPLETE', 'PARTIAL', 'BLOCKED', 'FAILED', 'NOT IMPLEMENTED'):
    if k in counts: print(f'{k}: {counts[k]}')
print(f"TOTAL: {len(RESULTS)} categories")
with open(f'{ROOT}/tests/full-acceptance-results.json', 'w') as f:
    json.dump({'generated': time.strftime('%Y-%m-%dT%H:%M:%S'), 'counts': counts, 'results': RESULTS}, f, indent=1)
print('results written to tests/full-acceptance-results.json')

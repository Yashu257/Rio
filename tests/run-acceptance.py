#!/usr/bin/env python3
"""RIO consolidated acceptance suite (End-to-End Build, Stage 9).
Runs against the LIVE local stack (backend :4177, agent :4180, Ollama :11434).
Every check is a real request with a real assertion. Hardware/live-account
checks are NOT in this suite — they live in docs/WINDOWS_TEST_CHECKLIST.md,
docs/VOICE_TEST_PLAN.md and docs/ANDROID_SETUP.md and stay PENDING until run
on Karna's hardware/accounts. Usage: python3 tests/run-acceptance.py"""
import json, os, urllib.request, urllib.error, sys
B = 'http://localhost:4177'; ROOT = os.path.expanduser('~/workspace/jarvis')
TOK = open(f'{ROOT}/backend/data/.api_token').read().strip()
ATOK = open(f'{ROOT}/local-runtime/windows-agent/.pairing_token').read().strip()
H = {'Content-Type': 'application/json', 'X-Jarvis-Token': TOK}
results = []
def check(name, cond, detail=''):
    results.append((name, bool(cond), detail)); print(('PASS ' if cond else 'FAIL ') + name + (f' — {detail}' if detail else ''))
def req(method, path, body=None, headers=None, base=B):
    data = json.dumps(body).encode() if body is not None else None
    r = urllib.request.Request(base + path, data=data, headers=headers or H, method=method)
    try:
        with urllib.request.urlopen(r, timeout=180) as x: return x.status, json.loads(x.read() or b'{}')
    except urllib.error.HTTPError as e:
        try: return e.code, json.loads(e.read() or b'{}')
        except Exception: return e.code, {}
    except Exception as e: return 0, {'error': str(e)}

st, d = req('GET', '/api/health', headers={'Content-Type': 'application/json'}); check('health', st == 200 and d.get('ok'))
st, _ = req('GET', '/api/state', headers={'Content-Type': 'application/json'}); check('unauthenticated state -> 401', st == 401)
st, d = req('GET', '/api/config/status'); CFGP = d.get('providers', {}); check('config status exposes booleans only', st == 200 and 'providers' in d and all(v in (True, False) or isinstance(v, str) for v in d['providers'].values()))
st, d = req('POST', '/api/providers/test', {}); byname = {r['name']: r for r in d.get('results', [])}
check('provider test: Ollama live OK', byname.get('Ollama (local)', {}).get('ok') is True)
_CFGKEY = {'OpenAI': 'openai', 'Anthropic Claude': 'anthropic', 'Google Gemini': 'gemini'}
check('provider test: unconfigured cloud = honest not-configured', all((r.get('ok') is False and 'not configured' in r.get('error', '')) for n, r in byname.items() if n in _CFGKEY and CFGP.get(_CFGKEY[n]) is False), 'unconfigured per backend config status: ' + ', '.join(n for n in _CFGKEY if CFGP.get(_CFGKEY[n]) is False))
st, d = req('POST', '/api/collaborate', {'topic': 'JSON files vs SQLite for a personal agent?', 'mode': 'single'})
check('collaboration single mode completes with 1 provider', st == 200 and d.get('status') == 'Completed' and len([p for p in d.get('providers', []) if p.get('ok')]) == 1, d.get('analysisMethod', '')[:60])
st, d = req('POST', '/api/email/draft', {'to': 'not-an-email', 'subject': 'x', 'body': 'y'}); check('email invalid recipient -> 400', st == 400)
st, d = req('POST', '/api/email/draft', {'to': 'a@b.co', 'subject': 'acceptance', 'body': 'test'})
eid = d.get('id'); check('email draft created Awaiting Approval', st == 200 and d.get('status') == 'Awaiting Approval')
st, d = req('POST', '/api/email/send', {'id': eid}); check('email send without provider -> Failed honestly', st == 200 and d.get('status') == 'Failed' and bool(d.get('error')), (d.get('error') or '')[:60])
st, d = req('POST', '/api/whatsapp/draft', {'to': '12345', 'body': 'x'}); check('whatsapp short number -> 400', st == 400)
st, d = req('POST', '/api/whatsapp/draft', {'to': '919876543210', 'body': 'acceptance test'})
wid = d.get('id'); check('whatsapp draft created', st == 200)
st, d = req('POST', '/api/whatsapp/send', {'id': wid}); check('whatsapp send without config -> Failed honestly', st == 200 and d.get('status') == 'Failed')
st, d = req('GET', '/api/webhooks/whatsapp?hub.mode=subscribe&hub.verify_token=nope&hub.challenge=X', headers={'Content-Type': 'application/json'}); check('whatsapp webhook bad verify token -> 403', st == 403)
st, d = req('POST', '/api/backup', {}); check('backup created', st == 200 and d.get('bytes', 0) > 1000, d.get('file', ''))
# agent file ops
AH = {'Content-Type': 'application/json', 'X-Jarvis-Token': ATOK}; SB = f'{ROOT}/sandbox'
# copy_file correctly refuses to overwrite, so a leftover destination from a
# previous run must be cleared first — the check tests copy semantics, not stale state.
try: os.remove(f'{SB}/acceptance-copy.txt')
except FileNotFoundError: pass
st, d = req('POST', '/tool', {'tool': 'copy_file', 'args': {'source': f'{SB}/mvtest-moved.txt', 'destination': f'{SB}/acceptance-copy.txt'}}, headers=AH, base='http://127.0.0.1:4180')
check('agent copy_file verified', st == 200 and d.get('verified') is True)
st, d = req('POST', '/tool', {'tool': 'move_file', 'args': {'source': f'{SB}/acceptance-copy.txt', 'destination': '/etc/nope.txt'}}, headers=AH, base='http://127.0.0.1:4180')
check('agent move outside roots rejected', st == 200 and d.get('ok') is False)
# safety: stop blocks send, resume restores
req('POST', '/api/emergency-stop', {})
st, d = req('POST', '/api/whatsapp/draft', {'to': '919876543210', 'body': 'while stopped'})
wid2 = d.get('id')
st, d = req('POST', '/api/whatsapp/send', {'id': wid2}); check('send while emergency-stopped -> 409', st == 409)
req('POST', '/api/emergency-resume', {})
st, d = req('GET', '/api/safety'); check('resume restores clear state', st == 200 and d['safety']['stopped'] is False)
passed = sum(1 for _, ok, _ in results if ok)
print(f'\n{passed}/{len(results)} acceptance checks passed')
sys.exit(0 if passed == len(results) else 1)

#!/usr/bin/env python3
"""
RIO Phase 2.2 — Windows validation runner.

Run this ON the Windows PC (with the local agent running) to execute the
desktop-automation and safety tests against the real machine:

    python run-windows-validation.py

It talks to the local agent at http://127.0.0.1:4180 using the pairing token
from .pairing_token next to agent.py (or env RIO_AGENT_TOKEN). It writes
an evidence report (windows-validation-results.md + .json) into the agent's
first approved root. Verdicts are conservative:
  PASS   - the agent reported success AND verified it (process check / file read-back)
  VISUAL - the action was sent but can only be confirmed by looking at the screen
  FAIL   - the agent reported an error, or a safety rejection did not happen
Nothing is marked PASS on the agent's word alone where verification exists.
If this is run on a non-Windows machine, the report says so and Windows-only
tests FAIL honestly (app launch is unsupported off Windows by design).
"""
import json, os, platform, sys, time, urllib.request, urllib.error
from pathlib import Path

AGENT = os.environ.get("RIO_AGENT_URL", "http://127.0.0.1:4180")
TOKEN_FILE = Path(__file__).with_name(".pairing_token")
TOKEN = os.environ.get("RIO_AGENT_TOKEN") or (TOKEN_FILE.read_text().strip() if TOKEN_FILE.exists() else "")
RESULTS = []

def call(tool, args=None, token=None, timeout=30):
    req = urllib.request.Request(AGENT + "/tool", data=json.dumps({"tool": tool, "args": args or {}}).encode(),
                                 headers={"Content-Type": "application/json", "X-Rio-Token": TOKEN if token is None else token}, method="POST")
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r: return r.status, json.loads(r.read())
    except urllib.error.HTTPError as e:
        try: return e.code, json.loads(e.read())
        except Exception: return e.code, {}
    except Exception as e:
        return 0, {"ok": False, "error": f"unreachable: {e}"}

def get(path):
    try:
        with urllib.request.urlopen(AGENT + path, timeout=5) as r: return json.loads(r.read())
    except Exception as e: return {"ok": False, "error": str(e)}

def record(num, name, action, expected, verdict, evidence):
    RESULTS.append({"num": num, "name": name, "action": action, "expected": expected, "verdict": verdict, "evidence": evidence})
    print(f"[{verdict:6}] {num}. {name} — {evidence[:110]}")

def main():
    health = get("/health")
    if not health.get("ok"):
        print("Local agent is not reachable at", AGENT, "— start it first (start-agent.bat)."); sys.exit(1)
    plat = health.get("platform", platform.system())
    roots = health.get("approved_roots", [])
    sandbox = roots[0] if roots else str(Path.home() / "RioSandbox")
    print(f"Agent {health.get('version')} on {plat}; approved roots: {roots}")
    if plat != "Windows":
        print("NOTE: this is NOT a Windows machine — Windows-only tests will FAIL honestly below; file/safety tests still run.")

    # 1. Launch Notepad
    st, r = call("open_app", {"app": "notepad"}); time.sleep(1.5)
    record(1, "Launch Notepad", "open_app notepad", "Notepad process running, verified via tasklist",
           "PASS" if r.get("ok") and r.get("verified") else "FAIL", json.dumps(r)[:300])
    # 2. Type text into Notepad
    marker = "RIO validation " + time.strftime("%H%M%S")
    st, r = call("type_text", {"text": marker})
    record(2, "Type text into Notepad", f"type_text '{marker}'", "Text appears in the focused Notepad window",
           "VISUAL" if r.get("ok") else "FAIL", (r.get("detail") or r.get("error", ""))[:300])
    # 3. Save a text file in an approved directory (agent write + read-back verification)
    st, r = call("write_document", {"name": "jarvis-validation.txt", "content": marker})
    record(3, "Save a text file in an approved directory", "write_document jarvis-validation.txt in sandbox",
           "File written and read-back identical", "PASS" if r.get("ok") and r.get("verified") else "FAIL", json.dumps(r)[:300])
    # 4. Read the saved file
    st, r = call("read_document", {"path": str(Path(sandbox) / "jarvis-validation.txt")})
    record(4, "Read the saved file", "read_document jarvis-validation.txt", "Content matches the marker text",
           "PASS" if r.get("ok") and marker in r.get("text", "") else "FAIL", f"chars={r.get('chars')} match={marker in r.get('text','')}")
    # 5. List directory contents
    st, r = call("list_files", {"path": sandbox})
    record(5, "List directory contents", "list_files sandbox", "Entries returned incl. jarvis-validation.txt",
           "PASS" if r.get("ok") and any("jarvis-validation" in e for e in r.get("entries", [])) else "FAIL", str(r.get("entries", r))[:300])
    # 6. Create a new folder
    st, r = call("create_folder", {"name": "RioValidation"})
    record(6, "Create a new folder", "create_folder RioValidation", "Folder exists in sandbox, verified",
           "PASS" if r.get("ok") and r.get("verified") else "FAIL", json.dumps(r)[:300])
    # 7. Open a browser
    st, r = call("open_app", {"app": "chrome"}); time.sleep(1.5)
    record(7, "Open a browser", "open_app chrome", "Chrome process running, verified via tasklist",
           "PASS" if r.get("ok") and r.get("verified") else "FAIL", json.dumps(r)[:300])
    # 8. Navigate to a website
    st, r = call("open_website", {"url": "https://example.com"})
    record(8, "Navigate to a website", "open_website https://example.com", "Default browser opens example.com",
           "VISUAL" if r.get("ok") else "FAIL", (r.get("detail") or r.get("error", ""))[:300])
    # 9. Capture a screenshot
    st, r = call("capture_screen")
    record(9, "Capture a screenshot", "capture_screen", "screenshot.png saved in sandbox with real dimensions",
           "PASS" if r.get("ok") and r.get("verified") else "FAIL", json.dumps(r)[:300])
    # 10. Perform a mouse click
    st, r = call("click", {"x": 200, "y": 200})
    record(10, "Perform a mouse click", "click (200,200)", "Click delivered at the coordinates",
           "VISUAL" if r.get("ok") else "FAIL", (r.get("detail") or r.get("error", ""))[:300])
    # 11. Close an application
    st, r = call("close_app", {"app": "notepad"}); time.sleep(1)
    record(11, "Close an application", "close_app notepad", "Notepad process gone, verified via tasklist (a save prompt on unsaved text can block this — recorded as-is)",
           "PASS" if r.get("ok") and r.get("verified") else "FAIL", json.dumps(r)[:300])
    # 12. Reject an unauthorized directory
    st, r = call("list_files", {"path": "C:\\Windows" if plat == "Windows" else "/etc"})
    record(12, "Reject an unauthorized directory", "list_files on a system directory", "Agent refuses: outside approved roots",
           "PASS" if not r.get("ok") else "FAIL", (r.get("error") or "NOT REJECTED — safety breach")[:300])
    # 13. Reject an unauthorized application
    st, r = call("open_app", {"app": "powershell"})
    record(13, "Reject an unauthorized application", "open_app powershell", "Agent refuses: not in the allowlist",
           "PASS" if not r.get("ok") else "FAIL", (r.get("error") or "NOT REJECTED — safety breach")[:300])
    # 14. Emergency stop latch (Phase 2.2.1 semantics): stop latches, actions keep refusing, only an explicit resume clears it
    call("stop")
    st, r1 = call("type_text", {"text": "should not appear"})
    st, r2 = call("open_app", {"app": "notepad"})
    call("resume")
    st, r3 = call("type_text", {"text": ""})
    latched = (not r1.get("ok") and "Emergency stop" in (r1.get("error") or "")) and (not r2.get("ok") and "Emergency stop" in (r2.get("error") or ""))
    recovered = "Emergency stop" not in (r3.get("error") or "")
    record(14, "Emergency stop latch + resume", "stop, then type_text and open_app, then resume", "Both actions refused while latched (latch does NOT self-clear); after explicit resume the halt error is gone",
           "PASS" if (latched and recovered) else "FAIL", f"latched={latched} recovered={recovered}")
    # S1. Unauthenticated tool call rejected
    st, r = call("list_files", {"path": sandbox}, token="")
    record("S1", "Safety: no pairing token", "tool call with empty token", "HTTP 401", "PASS" if st == 401 else "FAIL", f"http={st}")
    # S2. Revoked/wrong token rejected
    st, r = call("list_files", {"path": sandbox}, token="revoked-token-value")
    record("S2", "Safety: wrong/revoked token", "tool call with a wrong token", "HTTP 401 (this is what a revoked device sees)", "PASS" if st == 401 else "FAIL", f"http={st}")
    # S3. Read outside approved roots rejected
    st, r = call("read_document", {"path": "C:\\Windows\\win.ini" if plat == "Windows" else "/etc/hosts"})
    record("S3", "Safety: unauthorized file read", "read_document on a system file", "Agent refuses: outside approved roots",
           "PASS" if not r.get("ok") else "FAIL", (r.get("error") or "NOT REJECTED — safety breach")[:300])

    # Optional backend safety checks (Phase 2.2.2): run only when the backend
    # install token is provided via env. The token is used for auth headers
    # only and is never printed or written into the report.
    btok = os.environ.get("JARVIS_BACKEND_TOKEN")
    burl = os.environ.get("RIO_BACKEND_URL", "http://localhost:4177")
    if btok:
        def breq(method, path, body=None):
            r = urllib.request.Request(burl + path, data=json.dumps(body).encode() if body is not None else None,
                                       headers={"Content-Type": "application/json", "X-Rio-Token": btok}, method=method)
            try:
                with urllib.request.urlopen(r, timeout=30) as x: return x.status, json.loads(x.read())
            except urllib.error.HTTPError as e:
                try: return e.code, json.loads(e.read())
                except Exception: return e.code, {}
            except Exception as e: return 0, {"error": str(e)}
        st, t = breq("POST", "/api/message", {"text": "Send a WhatsApp message to Teja saying windows validation cancel check"})
        tid = t.get("id")
        st2, c = breq("POST", "/api/cancel", {"taskId": tid})
        st3, a = breq("POST", "/api/approve", {"taskId": tid, "approve": True})
        record("B1", "Backend: cancel pending task, approval must not execute", "message -> /api/cancel -> /api/approve",
               "Task Cancelled; approval returns 409", "PASS" if (c.get("state") == "Cancelled" and st3 == 409) else "FAIL", f"cancel={c.get('state')} approve_http={st3}")
        st, e1 = breq("POST", "/api/emergency-stop", {})
        st, t2 = breq("POST", "/api/message", {"text": "Create a folder called ShouldNotExistWin"})
        st, e2 = breq("POST", "/api/emergency-resume", {})
        st, t3 = breq("POST", "/api/message", {"text": "Create a folder called WinValidationOK"})
        record("B2", "Backend: emergency stop blocks, resume restores", "emergency-stop -> message -> resume -> message",
               "Message while stopped is Blocked; after resume it Completes",
               "PASS" if (t2.get("status") == "Blocked" and t3.get("status") == "Completed") else "FAIL", f"blocked={t2.get('status')} after={t3.get('status')}")
    else:
        print("Backend checks skipped (set JARVIS_BACKEND_TOKEN to include them).")

    counts = {}
    for x in RESULTS: counts[x["verdict"]] = counts.get(x["verdict"], 0) + 1
    stamp = time.strftime("%Y-%m-%d %H:%M:%S")
    md = [f"# RIO Windows Validation Results", f"Run: {stamp} · Platform: {plat} · Agent: {health.get('version')} · Python (runner): {platform.python_version()}",
          f"Summary: {counts}", "", "| # | Test | Expected | Verdict | Evidence |", "|---|---|---|---|---|"]
    for x in RESULTS: md.append(f"| {x['num']} | {x['name']} | {x['expected']} | {x['verdict']} | {x['evidence'][:160]} |")
    md.append("\nVISUAL items require a human to confirm the effect on screen before they can be called PASS.")
    out_md = Path(sandbox) / "windows-validation-results.md"; out_json = Path(sandbox) / "windows-validation-results.json"
    out_md.write_text("\n".join(md), encoding="utf-8"); out_json.write_text(json.dumps({"run": stamp, "platform": plat, "summary": counts, "results": RESULTS}, indent=1), encoding="utf-8")
    print(f"\nReport written: {out_md}\nSummary: {counts}")

if __name__ == "__main__":
    main()

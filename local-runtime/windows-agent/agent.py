#!/usr/bin/env python3
"""
RIO Local Agent (Stage 4) — runs on the user's own machine.
Security model:
- Binds to 127.0.0.1 ONLY. Never exposed to the internet or LAN.
- Every tool call (except /health) requires the pairing token in header X-Jarvis-Token.
  Generate one on first run; it is printed once and stored next to this file in .pairing_token (user's machine only).
- File operations are restricted to APPROVED_ROOTS (default: ~/JarvisSandbox and Desktop).
- No arbitrary shell execution. Only allowlisted applications can be launched.
On Windows it launches real apps and verifies via process listing (tasklist).
On other OSes (dev/test) app launch returns a clear "unsupported platform" result — never a fake success.
"""
import json, os, platform, secrets, subprocess, sys, time, webbrowser
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path

STARTED = time.time()

PORT = int(os.environ.get("JARVIS_AGENT_PORT", "4180"))
TOKEN_FILE = Path(__file__).with_name(".pairing_token")
if TOKEN_FILE.exists():
    TOKEN = TOKEN_FILE.read_text().strip()
else:
    TOKEN = secrets.token_urlsafe(24)
    TOKEN_FILE.write_text(TOKEN)
    print(f"[RIO] New pairing token generated. Pair your Command Center with: {TOKEN}")

HOME = Path.home()
APPROVED_ROOTS = [Path(os.environ.get("JARVIS_SANDBOX", HOME / "JarvisSandbox")),
                  Path(os.environ.get("JARVIS_DESKTOP", HOME / "Desktop"))]
for r in APPROVED_ROOTS: r.mkdir(parents=True, exist_ok=True)

APP_ALLOWLIST = {  # name -> windows command
    "notepad": "notepad.exe", "chrome": "chrome.exe", "google chrome": "chrome.exe",
    "calculator": "calc.exe", "explorer": "explorer.exe", "file explorer": "explorer.exe",
    "visual studio code": "Code.exe", "vscode": "Code.exe",
}
IS_WINDOWS = platform.system() == "Windows"
_halted = {"flag": False}  # emergency-stop latch: once set, state-changing tools refuse until an explicit resume
# Fail-closed persistence (Phase 2.2.2): the latch survives an agent restart via a
# .halted marker file, and at startup the agent also honours the backend's
# persisted safety state when both run on the same machine — an agent that
# restarts during an emergency stop comes back HALTED, never silently live.
HALT_FILE = Path(__file__).with_name(".halted")
if HALT_FILE.exists():
    _halted["flag"] = True
else:
    try:
        _safety = json.loads((Path(__file__).resolve().parents[2] / "backend" / "data" / "safety.json").read_text())
        if _safety.get("stopped"): _halted["flag"] = True
    except Exception:
        pass

def in_approved(p: Path) -> bool:
    rp = p.resolve()
    return any(str(rp).startswith(str(r.resolve())) for r in APPROVED_ROOTS)

def verify_process(exe: str) -> bool:
    if not IS_WINDOWS: return False
    try:
        out = subprocess.run(["tasklist", "/FI", f"IMAGENAME eq {exe}"], capture_output=True, text=True, timeout=8).stdout
        return exe.lower() in out.lower()
    except Exception:
        return False

def tool_open_app(args):
    h = _halt_check()
    if h: return h
    name = (args.get("app") or "").lower().strip()
    exe = APP_ALLOWLIST.get(name)
    if not exe: return {"ok": False, "error": f"'{name}' is not in the allowlist: {sorted(APP_ALLOWLIST)}"}
    if not IS_WINDOWS: return {"ok": False, "error": f"App launch requires Windows; this agent is running on {platform.system()}. File tools work cross-platform; app launch is honestly unsupported here."}
    subprocess.Popen([exe])
    return {"ok": True, "verified": verify_process(exe), "detail": f"Launched {exe}; process verification via tasklist."}

def tool_open_website(args):
    h = _halt_check()
    if h: return h
    url = args.get("url", "")
    if not url.startswith("https://"): return {"ok": False, "error": "Only https:// URLs are allowed."}
    webbrowser.open(url)
    return {"ok": True, "verified": False, "detail": f"Asked the default browser to open {url}. Page-load confirmation arrives with the Playwright browser agent increment."}

def tool_create_folder(args):
    h = _halt_check()
    if h: return h
    name = Path(args.get("name", "")).name  # strip any path traversal
    if not name: return {"ok": False, "error": "Folder name required."}
    dest = APPROVED_ROOTS[0] / name
    dest.mkdir(parents=True, exist_ok=True)
    return {"ok": True, "verified": dest.exists(), "path": str(dest)}

def tool_list_files(args):
    p = Path(args.get("path", str(APPROVED_ROOTS[0])))
    if not in_approved(p): return {"ok": False, "error": "Path is outside approved roots."}
    if not p.exists(): return {"ok": False, "error": "Path does not exist."}
    return {"ok": True, "entries": sorted(e.name + ("/" if e.is_dir() else "") for e in p.iterdir())[:200]}

def tool_read_document(args):
    p = Path(args.get("path", ""))
    if not in_approved(p): return {"ok": False, "error": "Path is outside approved roots."}
    if p.suffix.lower() not in (".txt", ".md"): return {"ok": False, "error": "MVP reads .txt/.md; PDF/DOCX parsing is the next increment."}
    text = p.read_text(errors="replace")
    return {"ok": True, "chars": len(text), "text": text[:20000]}

def tool_capture_screen(args):
    h = _halt_check()
    if h: return h
    try:
        from PIL import ImageGrab
        img = ImageGrab.grab()
        out = APPROVED_ROOTS[0] / "screenshot.png"; img.save(out)
        return {"ok": True, "verified": out.exists(), "path": str(out), "size": list(img.size)}
    except Exception as e:
        return {"ok": False, "error": f"Screenshot unavailable on this machine: {e}. Install Pillow and ensure a desktop session."}

def tool_stop(args):
    _halted["flag"] = True
    try: HALT_FILE.write_text("halted")
    except Exception: pass
    return {"ok": True, "detail": "EMERGENCY STOP latched on this agent (persisted — it survives an agent restart). All state-changing and automation tools now refuse to run until a resume call. The latch does NOT clear itself."}

def tool_resume(args):
    _halted["flag"] = False
    try: HALT_FILE.unlink(missing_ok=True)
    except Exception: pass
    return {"ok": True, "detail": "Emergency stop cleared on this agent by an explicit resume call."}

def _halt_check():
    """None when running normally; an error dict while the emergency-stop latch is set."""
    if _halted["flag"]:
        return {"ok": False, "error": "Emergency stop is active on this agent — tool execution is halted until an explicit resume."}
    return None

def tool_write_document(args):
    h = _halt_check()
    if h: return h
    name = Path(args.get("name", "")).name  # strip any path traversal
    if not name: return {"ok": False, "error": "File name required."}
    if Path(name).suffix.lower() not in (".txt", ".md"): return {"ok": False, "error": "write_document writes .txt/.md files only."}
    dest = APPROVED_ROOTS[0] / name
    dest.write_text(str(args.get("content", "")), encoding="utf-8")
    back = dest.read_text(encoding="utf-8")
    return {"ok": True, "verified": back == str(args.get("content", "")), "path": str(dest), "chars": len(back)}

def tool_hotkey(args):
    h = _halt_check()
    if h: return h
    if not IS_WINDOWS: return {"ok": False, "error": f"Keyboard automation requires Windows; this agent is on {platform.system()} — honestly unsupported here."}
    pg = _pyautogui()
    if pg is None: return {"ok": False, "error": "pyautogui is not installed on this machine. Run install-windows.bat first."}
    keys = [str(k).lower() for k in (args.get("keys") or [])][:4]
    if not keys: return {"ok": False, "error": "keys list required, e.g. ['ctrl','s']."}
    pg.hotkey(*keys)
    return {"ok": True, "verified": False, "detail": f"Sent hotkey {'+'.join(keys)} to the focused window. Verify visually."}

def tool_close_app(args):
    h = _halt_check()
    if h: return h
    name = (args.get("app") or "").lower().strip()
    exe = APP_ALLOWLIST.get(name)
    if not exe: return {"ok": False, "error": f"'{name}' is not in the allowlist: {sorted(APP_ALLOWLIST)}"}
    if not IS_WINDOWS: return {"ok": False, "error": f"App closing requires Windows; this agent is running on {platform.system()} — honestly unsupported here."}
    subprocess.run(["taskkill", "/IM", exe], capture_output=True, text=True, timeout=8)
    return {"ok": True, "verified": not verify_process(exe), "detail": f"Sent close to {exe}; process absence verified via tasklist."}

def _pyautogui():
    try:
        import pyautogui  # optional dependency, Windows desktop sessions
        pyautogui.FAILSAFE = True
        return pyautogui
    except Exception as e:
        return None

def tool_type_text(args):
    h = _halt_check()
    if h: return h
    if not IS_WINDOWS: return {"ok": False, "error": f"Keyboard automation requires Windows; this agent is on {platform.system()} — honestly unsupported here."}
    pg = _pyautogui()
    if pg is None: return {"ok": False, "error": "pyautogui is not installed on this machine. Run install-windows.bat first."}
    text = str(args.get("text", ""))[:2000]
    pg.typewrite(text, interval=0.01)
    return {"ok": True, "verified": False, "detail": f"Typed {len(text)} characters into the focused window. Verify visually — keystroke delivery cannot be read back reliably."}

def tool_click(args):
    h = _halt_check()
    if h: return h
    if not IS_WINDOWS: return {"ok": False, "error": f"Mouse automation requires Windows; this agent is on {platform.system()} — honestly unsupported here."}
    pg = _pyautogui()
    if pg is None: return {"ok": False, "error": "pyautogui is not installed on this machine. Run install-windows.bat first."}
    try: x, y = int(args["x"]), int(args["y"])
    except Exception: return {"ok": False, "error": "Integer x and y are required."}
    pg.click(x, y)
    return {"ok": True, "verified": False, "detail": f"Clicked at ({x},{y}). Prefer accessible-element/browser selectors over coordinates where possible."}

def tool_list_apps(args):
    # Read-only (like list_files): reports which allowlisted applications are
    # actually running, verified against the OS process list.
    running = {}
    try:
        if IS_WINDOWS:
            out = subprocess.run(["tasklist", "/FO", "CSV", "/NH"], capture_output=True, text=True, timeout=8).stdout.lower()
            for name, exe in APP_ALLOWLIST.items(): running[name] = exe.lower() in out
        else:
            for name, exe in APP_ALLOWLIST.items():
                r = subprocess.run(["pgrep", "-fc", exe.split(".")[0]], capture_output=True, text=True, timeout=5)
                running[name] = (r.stdout.strip().isdigit() and int(r.stdout.strip()) > 0)
    except Exception as e:
        return {"ok": False, "error": f"Process listing failed: {e}"}
    return {"ok": True, "verified": True, "apps": running, "detail": "Running state verified against the OS process list for allowlisted applications only."}

def tool_scroll(args):
    h = _halt_check()
    if h: return h
    if not IS_WINDOWS: return {"ok": False, "error": f"Mouse automation requires Windows; this agent is on {platform.system()} — honestly unsupported here."}
    pg = _pyautogui()
    if pg is None: return {"ok": False, "error": "pyautogui is not installed on this machine. Run install-windows.bat first."}
    try: clicks = int(args.get("clicks", -3))
    except Exception: return {"ok": False, "error": "clicks must be an integer (negative scrolls down)."}
    clicks = max(-50, min(50, clicks))
    if args.get("x") is not None and args.get("y") is not None:
        try: pg.moveTo(int(args["x"]), int(args["y"]))
        except Exception: return {"ok": False, "error": "Integer x and y are required for positioning."}
    pg.scroll(clicks)
    return {"ok": True, "verified": False, "detail": f"Scrolled {clicks} clicks at the current pointer position. Verify visually."}

def _approved_pair(args):
    src = Path(args.get("source", "")); dst = Path(args.get("destination", ""))
    if not in_approved(src): return None, None, {"ok": False, "error": "Source is outside approved roots — rejected."}
    if not in_approved(dst): return None, None, {"ok": False, "error": "Destination is outside approved roots — rejected."}
    return src, dst, None

def tool_move_file(args):
    h = _halt_check()
    if h: return h
    src, dst, err = _approved_pair(args)
    if err: return err
    if not src.exists(): return {"ok": False, "error": "Source does not exist."}
    if dst.exists(): return {"ok": False, "error": "Destination already exists — refusing to overwrite."}
    import shutil; shutil.move(str(src), str(dst))
    return {"ok": True, "verified": dst.exists() and not src.exists(), "detail": f"Moved {src} -> {dst}. NOTE: a move cannot be undone automatically; the original path no longer exists."}

def tool_copy_file(args):
    h = _halt_check()
    if h: return h
    src, dst, err = _approved_pair(args)
    if err: return err
    if not src.is_file(): return {"ok": False, "error": "Source file does not exist."}
    if dst.exists(): return {"ok": False, "error": "Destination already exists — refusing to overwrite."}
    import shutil; shutil.copy2(str(src), str(dst))
    same = src.stat().st_size == dst.stat().st_size
    return {"ok": True, "verified": same, "detail": f"Copied {src} -> {dst} ({dst.stat().st_size} bytes, size match: {same})."}

def tool_open_document(args):
    h = _halt_check()
    if h: return h
    p = Path(args.get("path", ""))
    if not in_approved(p): return {"ok": False, "error": "Path is outside approved roots — rejected."}
    if not p.is_file(): return {"ok": False, "error": "File does not exist."}
    if not IS_WINDOWS: return {"ok": False, "error": f"Opening documents in their native app requires Windows; this agent is on {platform.system()} — honestly unsupported here."}
    os.startfile(str(p))  # noqa: S606 — path is inside an approved root and exists
    return {"ok": True, "verified": False, "detail": f"Asked Windows to open {p} in its default application. Verify visually."}

def tool_switch_window(args):
    h = _halt_check()
    if h: return h
    if not IS_WINDOWS: return {"ok": False, "error": f"Window switching requires Windows; this agent is on {platform.system()} — honestly unsupported here."}
    pg = _pyautogui()
    if pg is None: return {"ok": False, "error": "pyautogui is not installed on this machine. Run install-windows.bat first."}
    pg.hotkey("alt", "tab")
    return {"ok": True, "verified": False, "detail": "Sent Alt+Tab to switch to the previous window. Verify visually — the agent cannot read window focus reliably without UI Automation."}

def tool_browse(args):
    """Real browser automation via Playwright (Master Build Phase E): navigates
    to an http(s) URL in a bundled Chromium, verifies the final URL and title,
    extracts visible text, and can save a screenshot into the sandbox.
    Read/extract only — no form filling, no credential entry, no downloads,
    and no bypassing of CAPTCHA/MFA (a page that presents one is reported)."""
    h = _halt_check()
    if h: return h
    url = str(args.get("url") or "")
    if not (url.startswith("http://") or url.startswith("https://")):
        return {"ok": False, "error": "Only http:// and https:// URLs are allowed."}
    try:
        from playwright.sync_api import sync_playwright
    except Exception:
        return {"ok": False, "error": "Playwright is not installed for this agent. Install: pip install playwright && python -m playwright install chromium."}
    headless = bool(args.get("headless", True))
    launch_kw = {"headless": headless}
    # Honour a system proxy from the environment when one is configured
    # (corporate/sandbox networks). Credentials are read from env at runtime
    # only — never hardcoded, never logged, never returned.
    proxy_url = os.environ.get("HTTPS_PROXY") or os.environ.get("https_proxy") or os.environ.get("ALL_PROXY") or os.environ.get("all_proxy")
    if proxy_url:
        try:
            from urllib.parse import urlparse, unquote
            u = urlparse(proxy_url)
            if u.hostname:
                px = {"server": f"{u.scheme}://{u.hostname}:{u.port or 3128}"}
                if u.username: px["username"] = unquote(u.username)
                if u.password: px["password"] = unquote(u.password)
                bypass = os.environ.get("NO_PROXY") or os.environ.get("no_proxy")
                if bypass: px["bypass"] = bypass
                launch_kw["proxy"] = px
        except Exception:
            pass
    try:
        with sync_playwright() as pw:
            browser = pw.chromium.launch(**launch_kw)
            page = browser.new_page()
            page.goto(url, timeout=30000, wait_until="domcontentloaded")
            page.wait_for_timeout(800)
            title = page.title()
            final_url = page.url
            text = ""
            try: text = page.inner_text("body")[:3000]
            except Exception: pass
            shot = None
            if args.get("screenshot"):
                shot = str(APPROVED_ROOTS[0] / "browse-screenshot.png")
                page.screenshot(path=shot)
            browser.close()
        captcha = any(k in (text or "").lower() for k in ("captcha", "verify you are human", "two-factor", "two factor authentication"))
        return {"ok": True, "verified": True, "title": title, "url": final_url, "text": text, "screenshot": shot,
                "detail": f"Navigated and verified: final URL {final_url}, title '{title}'. Extracted {len(text)} chars of visible text." + (" WARNING: the page appears to present a CAPTCHA/MFA challenge — RIO does not bypass these; a human must complete it." if captcha else "")}
    except Exception as e:
        return {"ok": False, "error": f"Browsing failed honestly: {e}"}

TOOLS = {"open_app": tool_open_app, "close_app": tool_close_app, "open_website": tool_open_website, "create_folder": tool_create_folder,
         "list_files": tool_list_files, "read_document": tool_read_document, "capture_screen": tool_capture_screen,
         "type_text": tool_type_text, "click": tool_click, "stop": tool_stop, "write_document": tool_write_document, "hotkey": tool_hotkey, "resume": tool_resume,
         "list_apps": tool_list_apps, "scroll": tool_scroll, "browse": tool_browse,
         "move_file": tool_move_file, "copy_file": tool_copy_file, "open_document": tool_open_document, "switch_window": tool_switch_window}

class H(BaseHTTPRequestHandler):
    def _send(self, code, obj):
        body = json.dumps(obj).encode()
        self.send_response(code); self.send_header("Content-Type", "application/json"); self.send_header("Content-Length", str(len(body))); self.end_headers(); self.wfile.write(body)
    def do_GET(self):
        if self.path == "/health": return self._send(200, {"ok": True, "agent": "rio-local", "version": "0.6.0", "platform": platform.system(), "approved_roots": [str(r) for r in APPROVED_ROOTS], "tools": sorted(TOOLS)})
        if self.path == "/heartbeat": return self._send(200, {"ok": True, "ts": time.time(), "uptime_s": int(time.time() - STARTED), "platform": platform.system(), "halted": _halted["flag"]})
        return self._send(404, {"error": "not found"})
    def do_POST(self):
        if self.path != "/tool": return self._send(404, {"error": "not found"})
        if self.headers.get("X-Jarvis-Token") != TOKEN: return self._send(401, {"error": "Invalid or missing pairing token."})
        try:
            req = json.loads(self.rfile.read(int(self.headers.get("Content-Length", 0))))
            fn = TOOLS.get(req.get("tool", ""))
            if not fn: return self._send(400, {"error": f"Unknown tool. Available: {sorted(TOOLS)}"})
            return self._send(200, fn(req.get("args", {})))
        except Exception as e:
            return self._send(500, {"ok": False, "error": str(e)})
    def log_message(self, *a): pass

if __name__ == "__main__":
    print(f"[RIO] Local agent on http://127.0.0.1:{PORT} (localhost only) · platform={platform.system()} · approved roots: {[str(r) for r in APPROVED_ROOTS]} · halted={_halted['flag']}")
    HTTPServer(("127.0.0.1", PORT), H).serve_forever()

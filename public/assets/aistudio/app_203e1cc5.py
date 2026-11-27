#!/usr/bin/env python3
"""Shabeer AI Video Maker — DESKTOP APP (apni window, Chrome tab nahi).
Chalane ke liye: 'Shabeer AI Video Maker' desktop shortcut  (ya run.bat).
Pehle pywebview (Windows WebView2) — na mile to Edge/Chrome ki '--app' window (bina address bar).
"""
import os, sys, shutil, socket, subprocess, threading, time, ctypes
from pathlib import Path

APP_DIR = Path(__file__).resolve().parent
os.chdir(APP_DIR)
TITLE = "Shabeer AI Video Maker"
ICON_ICO = APP_DIR / "assets" / "icon.ico"

# pythonw (bina console) par print/log crash na kare + debugging ke liye app.log
try:
    _log = open(APP_DIR / "app.log", "a", encoding="utf-8", buffering=1)
    sys.stdout = sys.stderr = _log
except Exception:
    pass

if os.name == "nt":
    # ffmpeg/tts ke subprocess par kala console window na chamke
    _orig_init = subprocess.Popen.__init__
    def _init(self, *a, **k):
        k["creationflags"] = k.get("creationflags", 0) | 0x08000000
        _orig_init(self, *a, **k)
    subprocess.Popen.__init__ = _init
    try:  # taskbar par apna alag icon/group
        ctypes.windll.shell32.SetCurrentProcessExplicitAppUserModelID("Shabeer.AIVideoMaker.1")
    except Exception:
        pass

import server  # noqa: E402

def single_instance():
    """Dobara kholne par doosri copy na chale (wahi window use karein)."""
    s = socket.socket()
    try:
        s.bind(("127.0.0.1", 48765)); s.listen(1)
        return s
    except OSError:
        return None

def set_window_icon():
    """Window + taskbar par logo B (python.exe ka icon nahi)."""
    if os.name != "nt" or not ICON_ICO.exists():
        return
    try:
        u = ctypes.windll.user32
        for _ in range(40):
            hwnd = u.FindWindowW(None, TITLE)
            if hwnd:
                big = u.LoadImageW(0, str(ICON_ICO), 1, 48, 48, 0x10)
                small = u.LoadImageW(0, str(ICON_ICO), 1, 16, 16, 0x10)
                u.SendMessageW(hwnd, 0x80, 1, big); u.SendMessageW(hwnd, 0x80, 0, small)
                return
            time.sleep(0.25)
    except Exception:
        pass

class Api:
    """index.html se window.pywebview.api.* ke zariye bulaye jate hain."""
    def __init__(self): self.window = None
    def open_folder(self):
        try: os.startfile(str(server.OUT_DIR))
        except Exception as e: return {"error": str(e)}
    def save_file(self, name):
        import webview
        src = server.OUT_DIR / Path(name).name
        if not src.exists(): return {"error": "Video file nahi mili"}
        dest = self.window.create_file_dialog(webview.SAVE_DIALOG, save_filename=src.name)
        if dest:
            dest = dest if isinstance(dest, str) else dest[0]
            shutil.copy2(src, dest)
            return {"saved": str(dest)}

def run_webview(url):
    import webview
    api = Api()
    win = webview.create_window(TITLE, url, width=1380, height=880, min_size=(1100, 700), js_api=api)
    api.window = win
    def on_closing():
        with server.jobs_lock:
            busy = server.active_count()
        if busy:
            return win.create_confirmation_dialog(TITLE, f"{busy} video abhi ban rahi hai. Band karne se wo rukk jayegi. Band karein?")
        return True
    win.events.closing += on_closing
    webview.settings["ALLOW_DOWNLOADS"] = True
    threading.Thread(target=set_window_icon, daemon=True).start()
    webview.start()

def find_chromium():
    cands = []
    for env in ("PROGRAMFILES(X86)", "PROGRAMFILES", "LOCALAPPDATA"):
        base = os.environ.get(env)
        if base:
            cands += [Path(base) / "Microsoft/Edge/Application/msedge.exe", Path(base) / "Google/Chrome/Application/chrome.exe"]
    cands += [shutil.which("msedge"), shutil.which("chrome")]
    return next((str(c) for c in cands if c and Path(c).exists()), None)

def run_edge_app(url):
    exe = find_chromium()
    if not exe:
        import webbrowser; webbrowser.open(url)
        while True: time.sleep(3600)
    profile = APP_DIR / "browser_profile"
    subprocess.Popen([exe, f"--app={url}", f"--user-data-dir={profile}", "--window-size=1380,880"]).wait()

def main():
    lock = single_instance()
    if lock is None:
        return  # pehle se khuli hai
    httpd, port = server.start_server(0)
    url = f"http://127.0.0.1:{port}/"
    print("Server:", url, flush=True)
    try:
        run_webview(url)
    except Exception as e:
        print("pywebview nahi chala, Edge app-window par ja raha hoon:", e, flush=True)
        run_edge_app(url)
    httpd.shutdown()

if __name__ == "__main__":
    main()

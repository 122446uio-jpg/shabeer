#!/usr/bin/env python3
"""
Shabeer AI Video Maker — engine helpers.
Sirf wohi cheezein jo is tool ko chahiye: ffmpeg dhoondna, media ki lambai,
character cutout (rembg), captions ke liye Whisper transcription, aur stock
videos (Pixabay/Pexels) ki keys + search/download.
Purane tools ka koi data is file mein nahi hai.
"""
import hashlib
import io
import json
import os

# Windows par HuggingFace ki symlink warning band — model load se pehle set.
os.environ.setdefault("HF_HUB_DISABLE_SYMLINKS_WARNING", "1")

import subprocess
from pathlib import Path

APP_DIR = Path(__file__).resolve().parent
CACHE_DIR = APP_DIR / "cache"
OUT_DIR = APP_DIR / "Output"
CACHE_DIR.mkdir(exist_ok=True)
OUT_DIR.mkdir(exist_ok=True)

# ---------------------------------------------------------------- utilities

def _find_tool(name):
    """Program pehle TOOL FOLDER ke andar dhoondo, phir system PATH mein.
    ffmpeg.exe ab tool ke saath hi aata hai, is liye laptop par alag se
    install ho ya na ho - tool apna wala hi istemal karega."""
    import shutil
    for cand in (APP_DIR / f"{name}.exe", APP_DIR / name):
        if cand.exists():
            return str(cand)
    return shutil.which(name)

FFMPEG = _find_tool("ffmpeg")
FFPROBE = _find_tool("ffprobe")

def run(cmd, **kw):
    p = subprocess.run(cmd, capture_output=True, text=True, **kw)
    return p.returncode, (p.stdout or "") + (p.stderr or "")

def media_duration(path):
    """Voice ki lambai - pehle ffmpeg se (har machine par hota hai),
    phir ffprobe se. Kuch na mile to 0.0 (caller phrases se andaza lagata hai).
    v3.1: ffprobe par nirbhar nahi - kuch Windows installs mein sirf
    ffmpeg.exe hota hai, ffprobe.exe nahi (wahi [WinError 2] tha)."""
    import re
    if FFMPEG:
        try:
            p = subprocess.run([FFMPEG, "-i", str(path)], capture_output=True, text=True)
            m = re.search(r"Duration:\s*(\d+):(\d+):([\d.]+)", p.stderr or "")
            if m:
                return int(m.group(1)) * 3600 + int(m.group(2)) * 60 + float(m.group(3))
        except Exception:
            pass
    if FFPROBE:
        try:
            rc, out = run([FFPROBE, "-v", "error", "-show_entries", "format=duration",
                           "-of", "json", str(path)])
            if rc == 0:
                return float(json.loads(out)["format"]["duration"])
        except Exception:
            pass
    return 0.0

def friendly_error(e):
    """Missing program (jaise ffmpeg/ffprobe) ka raw Windows error nahi,
    saaf Hindi message dikhao."""
    if isinstance(e, FileNotFoundError):
        prog = getattr(e, "filename", "") or "zaroori program"
        return (f"'{prog}' nahi mila.\n\n"
                "ffmpeg.exe tool ke folder ke andar honi chahiye.\n"
                "Poora zip extract karke SAARI files ek hi folder mein rakhein -\n"
                "sirf app.py akeli copy na karein.\n"
                "Phir tool band karke dobara kholein.")
    return str(e)

def md5_of(path):
    h = hashlib.md5()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()[:12]

# ---------------------------------------------------------------- cutout

_rembg_session = None

def make_cutout(char_path, log):
    key = md5_of(char_path)
    cached = CACHE_DIR / f"char_{key}.png"
    if cached.exists():
        log("Character cutout cache se mila.")
        return cached
    log("Character ka background hata raha hoon (rembg)...")
    global _rembg_session
    from rembg import new_session, remove
    from PIL import Image
    if _rembg_session is None:
        _rembg_session = new_session("u2net")
    out = remove(Path(char_path).read_bytes(), session=_rembg_session)
    img = Image.open(io.BytesIO(out)).convert("RGBA")
    bbox = img.getchannel("A").getbbox()
    if bbox:
        pad = 8
        img = img.crop((max(0, bbox[0] - pad), max(0, bbox[1] - pad),
                        min(img.width, bbox[2] + pad), min(img.height, bbox[3] + pad)))
    img.save(cached)
    log(f"Cutout tayyar: {cached.name} ({img.width}x{img.height})")
    return cached

# ---------------------------------------------------------------- captions (Whisper)

_whisper_model = None
LAST_LANG = "en"

def _load_whisper(model_size, log):
    global _whisper_model
    from faster_whisper import WhisperModel
    if _whisper_model is None:
        log(f"Whisper model '{model_size}' load ho raha hai...")
        _whisper_model = WhisperModel(model_size, device="cpu", compute_type="int8")
    return _whisper_model

def _decode_audio(voice_path):
    import numpy as np
    p = subprocess.run([FFMPEG, "-v", "error", "-i", str(voice_path),
                        "-f", "f32le", "-ac", "1", "-ar", "16000", "-"], capture_output=True)
    if p.returncode != 0 or not p.stdout:
        raise RuntimeError("Voice file decode nahi hui - file check karein.")
    return np.frombuffer(p.stdout, dtype=np.float32)

def translate_segments(voice_path, model_size, log):
    """Free + local: Whisper 'translate' mode — Hindi/Urdu audio ka angrezi text
    (segment-wise, time ke saath). Stock search ke keywords isi se bante hain."""
    model = _load_whisper(model_size, log)
    segs, _ = model.transcribe(_decode_audio(voice_path), task="translate",
                               vad_filter=True, beam_size=1)
    out = [(s.start, s.end, s.text.strip()) for s in segs]
    log(f"Angrezi scene-text tayyar: {len(out)} segments")
    return out

def transcribe(voice_path, model_size, language, log):
    global LAST_LANG
    _load_whisper(model_size, log)
    audio = _decode_audio(voice_path)
    lang = None if language == "Auto" else language
    segments, info = _whisper_model.transcribe(audio, language=lang,
                                               word_timestamps=True, vad_filter=True)
    words = []
    for seg in segments:
        for w in (seg.words or []):
            words.append({"word": w.word.strip(), "start": w.start, "end": w.end})
    LAST_LANG = info.language or "en"
    log(f"Captions bane: {len(words)} words, language = {info.language}")
    return words

# ---------------------------------------------------------------- stock

STOCK_DIR = APP_DIR / "StockVideos"
STOCK_DIR.mkdir(exist_ok=True)
KEYS_FILE = APP_DIR / "stock_keys.json"

def load_keys():
    try:
        return json.loads(KEYS_FILE.read_text(encoding="utf-8"))
    except Exception:
        return {}

def save_keys(keys):
    try:
        KEYS_FILE.write_text(json.dumps(keys), encoding="utf-8")
    except Exception:
        pass

BROWSER_UA = {"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
                            "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36"}

def _http_json(url, headers=None):
    import urllib.request
    h = dict(BROWSER_UA)
    h.update(headers or {})
    req = urllib.request.Request(url, headers=h)
    with urllib.request.urlopen(req, timeout=30) as r:
        return json.loads(r.read().decode("utf-8"))

def _http_download(url, dest, headers=None):
    import urllib.request
    h = dict(BROWSER_UA)
    h.update(headers or {})
    req = urllib.request.Request(url, headers=h)
    with urllib.request.urlopen(req, timeout=120) as r, open(dest, "wb") as f:
        while True:
            chunk = r.read(1 << 18)
            if not chunk:
                break
            f.write(chunk)
    return dest

def stock_search(provider, key, query):
    """Pexels / Pixabay se background videos ki list. Har item:
    {title, duration, w, h, url}. Galat key par saaf error."""
    import urllib.parse
    q = urllib.parse.quote(query.strip())
    items = []
    if provider == "Pexels":
        data = _http_json(f"https://api.pexels.com/videos/search?query={q}&per_page=15",
                          {"Authorization": key, "User-Agent": "StoryVideoMaker"})
        for v in data.get("videos", []):
            files = [f for f in v.get("video_files", [])
                     if "mp4" in (f.get("file_type") or "") and (f.get("width") or 0) <= 1920]
            if not files:
                continue
            best = max(files, key=lambda f: f.get("width") or 0)
            items.append({"title": f"Pexels video {v.get('id')} - {v.get('user', {}).get('name', '')}",
                          "duration": v.get("duration", 0), "w": best.get("width", 0),
                          "h": best.get("height", 0), "url": best["link"]})
    else:
        data = _http_json(f"https://pixabay.com/api/videos/?key={key}&q={q}&per_page=15")
        for v in data.get("hits", []):
            vs = v.get("videos", {})
            pick = vs.get("large") or vs.get("medium") or vs.get("small") or {}
            if not pick.get("url"):
                continue
            items.append({"title": (v.get("tags", "") or "Pixabay video")[:60],
                          "duration": v.get("duration", 0), "w": pick.get("width", 0),
                          "h": pick.get("height", 0), "url": pick["url"]})
    return items

def stock_download(item, provider):
    """Chosen stock video ko StockVideos folder mein download karke path do."""
    import re
    name = re.sub(r"[^A-Za-z0-9]+", "_", item["title"])[:48].strip("_") or "stock"
    dest = STOCK_DIR / f"{provider.lower()}_{name}_{item['w']}x{item['h']}.mp4"
    if dest.exists() and dest.stat().st_size > 100_000:
        return dest
    _http_download(item["url"], dest, {"User-Agent": "StoryVideoMaker"})
    if dest.stat().st_size < 50_000:
        dest.unlink(missing_ok=True)
        raise RuntimeError("Download adhoora raha - internet check karke dobara try karein.")
    return dest

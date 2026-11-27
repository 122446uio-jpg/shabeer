#!/usr/bin/env python3
"""Shabeer AI Video Maker — naya tool (Porcelain Light).
13 styles (Revenge Stories) + 63 caption templates + 5 voice bar templates — sab decoupled.
Chalane ke liye: python server.py  (browser khud khul jayega: http://127.0.0.1:8765)"""
import base64, json, re, subprocess, sys, threading, time, urllib.parse, urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

APP_DIR = Path(__file__).resolve().parent
sys.path.insert(0, str(APP_DIR))
import engine
import render_core

PORT = 8765
OUT_DIR = APP_DIR / "Output"; OUT_DIR.mkdir(exist_ok=True)
STOCK_DIR = APP_DIR / "StockVideos"; STOCK_DIR.mkdir(exist_ok=True)
CHAR_DIR = APP_DIR / "Characters"; CHAR_DIR.mkdir(exist_ok=True)
JOBS_DIR = APP_DIR / "jobs"; JOBS_DIR.mkdir(exist_ok=True)
PREVIEWS_DIR = APP_DIR / "voice_previews"; PREVIEWS_DIR.mkdir(exist_ok=True)
AI_KEYS_FILE = APP_DIR / "ai_keys.json"

DEFAULT_VOICE = "hi-IN-MadhurNeural"
EDGE_VOICES = [  # Microsoft Edge ki muft neural voices (edge-tts, internet chahiye, key nahi)
    {"id": "hi-IN-MadhurNeural", "label": "Hindi - Madhur (male)"},
    {"id": "hi-IN-SwaraNeural", "label": "Hindi - Swara (female)"},
    {"id": "ur-PK-AsadNeural", "label": "Urdu PK - Asad (male)"},
    {"id": "ur-PK-UzmaNeural", "label": "Urdu PK - Uzma (female)"},
    {"id": "ur-IN-SalmanNeural", "label": "Urdu IN - Salman (male)"},
    {"id": "ur-IN-GulNeural", "label": "Urdu IN - Gul (female)"},
    {"id": "en-US-GuyNeural", "label": "English US - Guy (male)"},
    {"id": "en-US-ChristopherNeural", "label": "English US - Christopher (male)"},
    {"id": "en-US-EricNeural", "label": "English US - Eric (male)"},
    {"id": "en-US-AriaNeural", "label": "English US - Aria (female)"},
    {"id": "en-US-JennyNeural", "label": "English US - Jenny (female)"},
    {"id": "en-GB-RyanNeural", "label": "English UK - Ryan (male)"},
    {"id": "en-GB-SoniaNeural", "label": "English UK - Sonia (female)"},
    {"id": "en-IN-PrabhatNeural", "label": "English IN - Prabhat (male)"},
    {"id": "en-IN-NeerjaNeural", "label": "English IN - Neerja (female)"},
    {"id": "en-AU-WilliamNeural", "label": "English AU - William (male)"},
]
SAMPLES = {"hi": "\u0928\u092e\u0938\u094d\u0924\u0947, \u092f\u0939 \u0906\u092a\u0915\u0940 \u0915\u0939\u093e\u0928\u0940 \u0915\u0940 \u0906\u0935\u093e\u091c\u093c \u0939\u0948\u0964 \u0938\u0941\u0928\u093f\u090f, \u092f\u0939 \u0915\u0948\u0938\u0940 \u0932\u0917\u0924\u0940 \u0939\u0948\u0964",
           "ur": "\u0627\u0644\u0633\u0644\u0627\u0645 \u0639\u0644\u06cc\u06a9\u0645\u060c \u06cc\u06c1 \u0622\u067e \u06a9\u06cc \u06a9\u06c1\u0627\u0646\u06cc \u06a9\u06cc \u0622\u0648\u0627\u0632 \u06c1\u06d2\u06d4",
           "en": "Welcome to our story channel. This is how your narration will sound."}
MAX_ACTIVE = 3
CAP_MSG = "Abhi 3 videos ban rahi hain — jab ye mukammal ho jayein tab agli 3 shuru karein."
HIST_FILE = JOBS_DIR / "history.json"
STYLE_NAMES = {1: "Center Stage Narrator", 2: "Photo Card Backdrop", 3: "Aquarium Corner",
               4: "Gameplay Band", 5: "Split Screen Wave", 6: "Big Narrator Black Box",
               7: "Driving Narrator Plate", 8: "Side Panel Karaoke", 9: "Left Narrator Gold Edge",
               10: "Top Portrait Caption Card", 11: "Panel Narrator Wave",
               12: "Faceless Scenic Green", 13: "Faceless Scenic Blue"}
CUTOUT_STYLES = {1, 3, 4, 6, 7, 9, 10}
IMAGE_STYLES = {1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11}  # 12, 13 faceless

jobs = {}
jobs_lock = threading.Lock()
render_sem = threading.Semaphore(3)  # ek saath 3 videos tak
cutout_lock = threading.Lock()
job_counter = [0]

def ai_keys():
    try:
        return json.loads(AI_KEYS_FILE.read_text(encoding="utf-8"))
    except Exception:
        return {}

def save_ai_keys(k):
    AI_KEYS_FILE.write_text(json.dumps(k), encoding="utf-8")

def jlog(job, msg):
    job["log"].append(msg)
    print(f"[{job['id']}]", msg, flush=True)

def active_count():
    """Kitni videos abhi line mein / ban rahi hain (jobs_lock ke andar bulayein)."""
    return sum(1 for j in jobs.values() if j.get("state") in ("queued", "working", "preparing"))

def _summary(j):
    return {k: j.get(k) for k in ("id", "title", "style", "state", "progress", "output", "error", "created")}

def persist_history():
    with jobs_lock:
        items = [_summary(j) for j in jobs.values() if j.get("kind") != "preview"]
    items.sort(key=lambda j: j.get("created") or 0)
    HIST_FILE.write_text(json.dumps(items[-200:], ensure_ascii=False), encoding="utf-8")

def load_history():
    """History disk se wapas: app band-khul hone par bhi videos ki list rahe."""
    try:
        items = json.loads(HIST_FILE.read_text(encoding="utf-8"))
    except Exception:
        items = []
    for it in items:
        if it.get("state") not in ("done", "error"):
            it["state"] = "error"; it["error"] = "App beech mein band ho gayi thi — dobara banayein"
        if it["state"] == "done" and not (OUT_DIR / (it.get("output") or "x")).exists():
            continue
        it["log"] = []; jobs[it["id"]] = it
    nums = [int(re.sub(r"\D", "", k) or 0) for k in jobs]
    nums += [int(re.sub(r"\D", "", d.name) or 0) for d in JOBS_DIR.glob("job*")]
    job_counter[0] = max(nums, default=0)

def _persist_loop():
    while True:
        time.sleep(2)
        try: persist_history()
        except Exception: pass

def make_voice(job, jdir, spec):
    """Script -> muft Edge neural voice (tts_worker.py, provider 'edge')."""
    tf = jdir / "script.txt"; tf.write_text(spec["script"], encoding="utf-8")
    voice = jdir / "voice_tts.mp3"
    cmd = [sys.executable, str(APP_DIR / "tts_worker.py"), str(tf), "edge",
           spec.get("voice") or DEFAULT_VOICE, "+0%", str(AI_KEYS_FILE), str(voice)]
    p = subprocess.run(cmd, capture_output=True, text=True, timeout=1800)
    if p.returncode == 2:
        raise RuntimeError("edge-tts install nahi hai — install.bat dobara chalayein")
    if p.returncode != 0 or not voice.exists():
        raise RuntimeError("Voiceover fail: " + (p.stderr or "")[-240:])
    return voice

def safe_name(s, fallback="video"):
    s = re.sub(r"[^A-Za-z0-9 _-]+", "", s or "").strip().replace(" ", "_")
    return s or fallback

# ---------------- stock: coverr / wikimedia / archive ----------------
UA = {"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36"}

def http_json(url, headers=None):
    h = dict(UA); h.update(headers or {})
    req = urllib.request.Request(url, headers=h)
    with urllib.request.urlopen(req, timeout=30) as r:
        return json.loads(r.read().decode("utf-8"))

def search_coverr(key, query):
    if not key:
        raise RuntimeError("Coverr ki API key nahi lagi — KEYS section mein add karein")
    data = http_json("https://api.coverr.co/videos?" + urllib.parse.urlencode(
        {"query": query, "page": 1, "per_page": 20}),
        {"Authorization": f"Bearer {key}"})
    items = []
    for v in data.get("hits", data.get("videos", [])):
        urls = v.get("urls", {}) or {}
        url = urls.get("mp4") or urls.get("mp4_preview") or v.get("download")
        poster = (v.get("poster") or v.get("thumbnail") or "")
        if url:
            items.append({"title": v.get("title", "Coverr video"), "duration": v.get("duration", 0),
                          "w": 0, "h": 0, "url": url, "poster": poster})
    return items

def search_wikimedia(query):
    data = http_json("https://commons.wikimedia.org/w/api.php?" + urllib.parse.urlencode({
        "action": "query", "format": "json", "generator": "search",
        "gsrsearch": f"filetype:video {query}", "gsrnamespace": 6, "gsrlimit": 20,
        "prop": "videoinfo", "viprop": "derivatives", "viurlwidth": 640}))
    items = []
    for p in (data.get("query", {}).get("pages", {}) or {}).values():
        vi = (p.get("videoinfo") or [{}])[0]
        ders = vi.get("derivatives", []) or []
        mp4s = [x for x in ders if x.get("src", "").endswith(".mp4")]
        mp4s.sort(key=lambda x: abs((x.get("width") or 0) - 640))
        if mp4s:
            items.append({"title": p.get("title", "Wikimedia video"), "duration": 0,
                          "w": mp4s[0].get("width", 0), "h": mp4s[0].get("height", 0),
                          "url": mp4s[0]["src"], "poster": ""})
    return items

def search_archive(query):
    data = http_json("https://archive.org/advancedsearch.php?" + urllib.parse.urlencode({
        "q": f"mediatype:movies AND ({query})", "fl[]": "identifier,title", "rows": 20,
        "output": "json"}, doseq=True))
    items = []
    for doc in data.get("response", {}).get("docs", []):
        ident = doc.get("identifier")
        if not ident:
            continue
        try:
            meta = http_json(f"https://archive.org/metadata/{ident}")
        except Exception:
            continue
        for f in meta.get("files", []):
            if f.get("name", "").endswith(".mp4") and (f.get("size") or 0) and int(f.get("size", 0)) < 400_000_000:
                items.append({"title": doc.get("title", ident), "duration": 0, "w": 0, "h": 0,
                              "url": f"https://archive.org/download/{ident}/{urllib.parse.quote(f['name'])}",
                              "poster": f"https://archive.org/services/img/{ident}"})
                break
        if len(items) >= 12:
            break
    return items


def search_pinterest(query):
    """Pinterest par search — official download API koi nahi hoti, is liye ye
    Pinterest ki apni website wala tareeqa hai: pehle guest session, phir usi
    ki search. Sirf VIDEO pins wapas aate hain, seedha mp4 link ke saath."""
    import http.cookiejar
    cj = http.cookiejar.CookieJar()
    op = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(cj))
    H = {"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
                       "(KHTML, like Gecko) Chrome/120.0 Safari/537.36"}
    op.open(urllib.request.Request("https://www.pinterest.com/", headers=H), timeout=30).read()
    csrf = next((c.value for c in cj if c.name == "csrftoken"), "")
    data = {"options": {"query": query, "scope": "pins", "bookmarks": ["-end-"]}, "context": {}}
    url = ("https://www.pinterest.com/resource/BaseSearchResource/get/?source_url="
           + urllib.parse.quote(f"/search/pins/?q={urllib.parse.quote(query)}")
           + "&data=" + urllib.parse.quote(json.dumps(data)) + "&_=1234567890")
    h2 = dict(H)
    h2.update({"X-Requested-With": "XMLHttpRequest", "X-CSRFToken": csrf,
               "Referer": f"https://www.pinterest.com/search/pins/?q={urllib.parse.quote(query)}"})
    with op.open(urllib.request.Request(url, headers=h2), timeout=45) as r:
        d = json.loads(r.read().decode("utf-8"))
    pins = d.get("resource_response", {}).get("data", {}).get("results", [])
    items = []
    for p in pins:
        vids = (p.get("videos") or {}).get("video_list") or {}
        best = None
        for v in vids.values():
            if v.get("url") and (best is None or (v.get("width") or 0) > (best.get("width") or 0)):
                best = v
        if not best:
            continue
        img = ((p.get("images") or {}).get("orig") or {}).get("url", "")
        items.append({"title": (p.get("title") or p.get("description") or "Pinterest video")[:60],
                      "duration": 0, "w": best.get("width", 0), "h": best.get("height", 0),
                      "url": best["url"], "poster": img})
        if len(items) >= 15:
            break
    return items



# ---------------- used stock registry (ek video dobara kabhi nahi) ----------------
USED_FILE = APP_DIR / "used_stock.json"
used_lock = threading.Lock()
def load_used():
    try:
        return set(json.loads(USED_FILE.read_text(encoding="utf-8")))
    except Exception:
        return set()
USED_SET = load_used()
def mark_used(url):
    with used_lock:
        USED_SET.add(url)
        try:
            USED_FILE.write_text(json.dumps(sorted(USED_SET)), encoding="utf-8")
        except Exception:
            pass

def search_source(src, q, sk):
    if src == "Pixabay":
        return engine.stock_search("Pixabay", sk.get("pixabay", ""), q)
    if src == "Pinterest":
        return search_pinterest(q)
    if src == "Coverr":
        return search_coverr(sk.get("coverr", ""), q)
    return []

GENERIC_Q = ["dark city night", "rain window", "old house", "road night drive", "crowd walking city", "sunset sky clouds"]
STOPWORDS = set(("the a an and or but of to in on at for with was is are were it its this that she he her his "
                 "their they them then than so as by from had has have not no yes you your we our i me my him who "
                 "what when where which while into over under again once just very can could would should there "
                 "here been being will shall may might do does did done went come one two three four five").split())

def build_auto_bg(job, jdir, voice, spec, preview_mode=False):
    """Create scene-by-scene stock backgrounds. In preview mode keep each scene
    clip available for user review and do not permanently consume stock URLs."""
    jlog(job, "AUTO BACKGROUND: voice ko scenes mein divide karke stock clips dhoond raha hoon...")
    with render_core._transcribe_lock:
        words = engine.transcribe(str(voice), "small", "Auto", lambda m: jlog(job, m))
        src_lang = engine.LAST_LANG
    if not words:
        raise RuntimeError("Voice mein alfaaz nahi mile — auto background nahi bann sakta")
    dur = engine.media_duration(str(voice)) or words[-1]["end"]
    win = min(60.0, max(5.0, float(spec.get("scene_seconds") or 20)))  # har scene ~20s
    scenes, cur = [], []
    t0 = words[0]["start"]
    for wd in words:
        if wd["start"] - t0 >= win and cur:
            scenes.append((t0, wd["start"], cur)); cur = []; t0 = wd["start"]
        cur.append(wd)
    if cur:
        scenes.append((t0, dur, cur))
    sk = engine.load_keys()
    theme = (spec.get("bg_theme") or "").strip()
    en_segs = []
    if src_lang != "en":
        try:
            with render_core._transcribe_lock:
                en_segs = engine.translate_segments(str(voice), "small", lambda m: jlog(job, m))
        except Exception as e:
            jlog(job, "Angrezi translate fallback: " + str(e)[:90])
    W, H = (1920, 1080) if spec.get("quality") == "final" else (1280, 720)
    used, segs, manifest = set(), [], []
    sdir = jdir / "scenes"; sdir.mkdir(exist_ok=True)
    last_clip = None
    for i, (st, en, ws) in enumerate(scenes):
        sdur = max(1.0, en - st)
        freq = {}
        en_text = " ".join(x for (a, b, x) in en_segs if b > st and a < en)
        src_tokens = en_text.split() if en_text else [wd["word"] for wd in ws]
        for tok in src_tokens:
            t = re.sub(r"[^a-z']", "", tok.lower())
            if len(t) >= 4 and t not in STOPWORDS: freq[t] = freq.get(t, 0) + 1
        top = [t for t, _ in sorted(freq.items(), key=lambda kv: -kv[1])[:3]]
        queries = []
        if theme and top: queries.append(theme + " " + " ".join(top))
        if top: queries.append(" ".join(top))
        if theme: queries.append(theme)
        if not top and not theme:
            queries.append(GENERIC_Q[i % len(GENERIC_Q)])
        queries.append("cinematic nature landscape")
        clip, chosen_q, chosen_src = None, "", ""
        for q in dict.fromkeys(queries):
            for src in ("Pixabay", "Pinterest", "Coverr"):
                try: items = search_source(src, q, sk)
                except Exception as e:
                    jlog(job, f"{src} search fallback: {str(e)[:65]}"); items = []
                # Prefer HD/landscape candidates, while retaining provider order as a tie-break.
                items = sorted(items, key=lambda it: (
                    1 if (it.get("w", 0) >= 1280 and it.get("h", 0) >= 720) else 0,
                    1 if (it.get("w", 0) >= it.get("h", 1)) else 0,
                    min(int(it.get("duration") or 999), 999) if it.get("duration") else 999), reverse=True)
                for it in items:
                    url = it.get("url", "")
                    if url and url not in used and url not in USED_SET:
                        used.add(url); clip = it; chosen_q = q; chosen_src = src; break
                if clip: break
            if clip: break
        seg = sdir / f"scene_{i+1:03d}.mp4"
        made, fallback = False, False
        if clip:
            raw = sdir / f"raw_{i+1:03d}.mp4"
            try:
                engine._http_download(clip["url"], raw)
                zexpr = "min(1.04+0.00035*on,1.14)" if i % 2 == 0 else "max(1.14-0.00035*on,1.04)"
                vf = (f"scale={W*2}:{H*2}:force_original_aspect_ratio=increase,crop={W*2}:{H*2},"
                      f"zoompan=z='{zexpr}':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=1:s={W}x{H}:fps=30")
                r = subprocess.run([engine.FFMPEG, "-y", "-v", "error", "-stream_loop", "-1", "-i", str(raw),
                                    "-t", f"{sdur:.2f}", "-vf", vf, "-an", "-c:v", "libx264",
                                    "-preset", "veryfast", "-crf", "20", "-pix_fmt", "yuv420p", str(seg)],
                                   capture_output=True, text=True)
                made = r.returncode == 0 and seg.exists() and seg.stat().st_size > 1000
                if made:
                    last_clip = seg
                    jlog(job, f"Scene {i+1}/{len(scenes)}: {chosen_src} se clip tayyar — {chosen_q}")
            except Exception as e:
                jlog(job, f"Scene {i+1}: download/encode fail ({str(e)[:90]})")
        if not made:
            fallback = True
            if last_clip is not None:
                r = subprocess.run([engine.FFMPEG, "-y", "-v", "error", "-stream_loop", "-1", "-i", str(last_clip),
                                    "-t", f"{sdur:.2f}", "-an", "-c:v", "libx264", "-preset", "veryfast",
                                    "-crf", "20", "-pix_fmt", "yuv420p", str(seg)], capture_output=True, text=True)
                made = r.returncode == 0 and seg.exists()
            if not made:
                subprocess.run([engine.FFMPEG, "-y", "-v", "error", "-f", "lavfi", "-i",
                                f"color=c=0x0a1428:s={W}x{H}:r=30", "-t", f"{sdur:.2f}",
                                "-c:v", "libx264", "-pix_fmt", "yuv420p", str(seg)], capture_output=True, text=True)
            jlog(job, f"Scene {i+1}/{len(scenes)}: {'fallback clip' if last_clip else 'default background'}")
        segs.append(seg)
        manifest.append({"number": i+1, "start": round(st,2), "end": round(en,2),
                         "duration": round(sdur,2), "text": " ".join(w["word"] for w in ws),
                         "query": chosen_q or "fallback",
                         "provider": chosen_src or "Fallback", "title": (clip or {}).get("title", "Fallback background"),
                         "width": (clip or {}).get("w", 0), "height": (clip or {}).get("h", 0),
                         "fallback": fallback, "file": seg.name})
        job["progress"] = int(80 * (i+1) / max(1, len(scenes)))
    lst = sdir / "concat.txt"
    lst.write_text("".join(f"file '{x.as_posix()}'\n" for x in segs), encoding="utf-8")
    bg_out = jdir / "auto_bg.mp4"
    r = subprocess.run([engine.FFMPEG, "-y", "-v", "error", "-f", "concat", "-safe", "0", "-i", str(lst),
                        "-c", "copy", str(bg_out)], capture_output=True, text=True)
    if r.returncode != 0 or not bg_out.exists():
        raise RuntimeError("Auto background jodne mein masla: " + (r.stderr or "")[-220:])
    urls = []
    # URLs are held only in-memory for the preview approval lifecycle.
    for item in manifest:
        pass
    jlog(job, f"AUTO BACKGROUND tayyar: {len(scenes)} scenes; ab har clip ka preview available hai")
    return str(bg_out), words, manifest, list(used)


def prepare_auto_preview(preview_id, spec):
    job = jobs[preview_id]
    try:
        job["state"] = "preparing"; job["progress"] = 1
        jdir = JOBS_DIR / preview_id; jdir.mkdir(exist_ok=True)
        if spec.get("script"):
            jlog(job, "Muft voice (Edge) se voiceover tayyar ho raha hai...")
            voice = make_voice(job, jdir, spec)
        elif spec.get("audio_b64"):
            voice = jdir / ("voice_in" + spec.get("audio_ext", ".mp3"))
            voice.write_bytes(base64.b64decode(spec["audio_b64"]))
        else: raise RuntimeError("Script ya audio file zaroor dein")
        if spec.get("image_b64"):
            ip = jdir / ("image_in" + spec.get("image_ext", ".png"))
            ip.write_bytes(base64.b64decode(spec["image_b64"]))
            spec["_prepared_image"] = str(ip)
        if spec.get("bg_b64"):
            bp = jdir / ("bg_in" + spec.get("bg_ext", ".mp4"))
            bp.write_bytes(base64.b64decode(spec["bg_b64"]))
            spec["_prepared_bg_upload"] = str(bp)
        spec.pop("image_b64", None); spec.pop("audio_b64", None); spec.pop("bg_b64", None)
        bg, words, scenes, urls = build_auto_bg(job, jdir, voice, spec, preview_mode=True)
        spec["_prepared_voice"] = str(voice)
        spec["_prepared_bg"] = bg
        spec["_prepared_words"] = words
        spec["_prepared_stock_urls"] = urls
        (jdir / "preview_spec.json").write_text(json.dumps(spec, ensure_ascii=False), encoding="utf-8")
        job["scenes"] = scenes; job["state"] = "preview_ready"; job["progress"] = 100
        jlog(job, "Scene previews tayyar hain. Har clip review karein, phir Approve & Render dabayein.")
    except Exception as e:
        job["state"] = "error"; job["error"] = str(e)[:400]
        jlog(job, "PREVIEW ERROR: " + str(e)[:300])

# ---------------- job runner ----------------
def run_job(job_id, spec):
    job = jobs[job_id]
    with render_sem:
        try:
            job["state"] = "working"
            job["progress"] = 1
            jdir = JOBS_DIR / job_id; jdir.mkdir(exist_ok=True)
            # --- voice (reuse the exact audio used for scene preview when approved) ---
            if spec.get("_prepared_voice") and Path(spec["_prepared_voice"]).exists():
                voice = spec["_prepared_voice"]
                jlog(job, "Approved preview ka wahi voiceover reuse ho raha hai...")
            elif spec.get("script"):
                jlog(job, "Muft voice (Edge) se voiceover bann raha hai...")
                voice = make_voice(job, jdir, spec)
            elif spec.get("audio_b64"):
                voice = jdir / ("voice_in" + spec.get("audio_ext", ".mp3"))
                voice.write_bytes(base64.b64decode(spec["audio_b64"]))
            else:
                raise RuntimeError("Script ya audio — dono mein se ek zaroor dein")
            # --- image ---
            image_path = None; cutout_path = None
            if spec.get("_prepared_image") and Path(spec["_prepared_image"]).exists():
                image_path = spec["_prepared_image"]
            if spec.get("character_name"):
                cp = CHAR_DIR / spec["character_name"]
                if cp.exists(): image_path = str(cp)
            if spec.get("image_b64"):
                image_path = str(jdir / ("image_in" + spec.get("image_ext", ".png")))
                Path(image_path).write_bytes(base64.b64decode(spec["image_b64"]))
            style_id = int(spec["style"])
            if image_path and style_id in CUTOUT_STYLES:
                jlog(job, "Character ka background remove ho raha hai...")
                with cutout_lock:
                    cutout_path = engine.make_cutout(image_path, lambda m: jlog(job, m))
            # --- background ---
            bg_path = None
            words_pre = None
            auto_bg = bool(spec.get("bg_auto"))
            if auto_bg and spec.get("_prepared_bg") and Path(spec["_prepared_bg"]).exists():
                bg_path = spec["_prepared_bg"]
                words_pre = spec.get("_prepared_words")
                for stock_url in spec.get("_prepared_stock_urls", []): mark_used(stock_url)
                jlog(job, "Approved scene previews se final render ban raha hai — dobara stock search nahi hogi")
            elif auto_bg:
                bg_path, words_pre, _scenes, _urls = build_auto_bg(job, jdir, voice, spec)
                for stock_url in _urls: mark_used(stock_url)
            elif spec.get("bg_file"):
                bp = STOCK_DIR / spec["bg_file"]
                if bp.exists():
                    bg_path = str(bp)
            if spec.get("bg_b64"):
                bg_path = str(jdir / ("bg_in" + spec.get("bg_ext", ".mp4")))
                Path(bg_path).write_bytes(base64.b64decode(spec["bg_b64"]))
            # --- render ---
            title = safe_name(spec.get("title", ""), "video")
            out = OUT_DIR / f"{title}_style{style_id:02d}_{'final1080' if spec.get('quality') == 'final' else 'test720'}.mp4"
            # caption_mode: "template" = style ki apni caption; "custom" = user ki chuni hui
            cap_id = None if spec.get("caption_mode") == "template" else (spec.get("caption_id") or None)
            rjob = dict(voice=str(voice), bg=bg_path, style=style_id,
                        caption_id=cap_id,
                        voicebar=str(spec.get("voicebar", "style")),
                        mode=spec.get("quality", "test"),
                        image=image_path, image_cutout=cutout_path,
                        channel_name=spec.get("channel_name", ""),
                        workdir=str(jdir / "render"), out=str(out), words=words_pre)
            if auto_bg:
                _prog = lambda p: job.__setitem__("progress", 20 + int(0.8 * int(p)))
            else:
                _prog = lambda p: job.__setitem__("progress", int(p))
            render_core.render(rjob, str(APP_DIR), log=lambda m: jlog(job, m), prog=_prog)
            job["output"] = out.name
            job["state"] = "done"
            jlog(job, "Video tayyar: " + out.name)
        except Exception as e:
            job["state"] = "error"
            job["error"] = str(e)[:400]
            jlog(job, "ERROR: " + str(e)[:300])

# ---------------- HTTP ----------------
class H(BaseHTTPRequestHandler):
    def log_message(self, *a):
        pass

    def _json(self, obj, code=200):
        body = json.dumps(obj, ensure_ascii=False).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def _file(self, path, ctype):
        p = Path(path)
        if not p.exists():
            self.send_response(404); self.end_headers(); return
        data = p.read_bytes()
        self.send_response(200)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self):
        u = urllib.parse.urlparse(self.path)
        path = u.path
        if path == "/" or path == "/index.html":
            self._file(APP_DIR / "index.html", "text/html; charset=utf-8")
        elif path == "/api/status":
            caps = render_core.load_captions(str(APP_DIR))
            sk = engine.load_keys(); ak = ai_keys()
            self._json({
                "styles": [{"id": i, "name": STYLE_NAMES[i],
                            "poster": f"/styles/style_{i:02d}/poster.png",
                            "preview": f"/styles/style_{i:02d}/preview_10s.mp4",
                            "default_caption": render_core.SPECS[i]["cap"],
                            "faceless": i not in IMAGE_STYLES} for i in range(1, 14)],
                "captions": [{"id": c["id"], "name": c["name"], "still": f"/caption-stills/{c['id']}.png"}
                             for c in caps.values()],
                "voices": EDGE_VOICES,
                "keys": {"pixabay": bool(sk.get("pixabay")),
                         "coverr": bool(sk.get("coverr")),
                         "pinterest": bool(ak.get("pinterest_id"))},
                "characters": sorted(p.name for p in CHAR_DIR.glob("*") if p.suffix.lower() in (".png", ".jpg", ".jpeg", ".webp")),
                "stock_files": sorted(p.name for p in STOCK_DIR.glob("*.mp4")),
                "outputs": sorted(p.name for p in OUT_DIR.glob("*.mp4")),
            })
        elif path == "/api/history":
            with jobs_lock:
                items = [j for j in jobs.values() if not j.get("approved")]
            items.sort(key=lambda j: j.get("created", 0), reverse=True)
            self._json({"active": sum(1 for j in items if j.get("state") in ("queued", "working", "preparing")),
                        "max": MAX_ACTIVE,
                        "jobs": [{**_summary(j), "kind": j.get("kind", "video")} for j in items]})
        elif path.startswith("/api/preview-media/"):
            parts = path.strip("/").split("/")
            if len(parts) == 3 and re.fullmatch(r"job\d+", parts[1]) and re.fullmatch(r"scene_\d+\.mp4", parts[2]):
                target = JOBS_DIR / parts[1] / "scenes" / parts[2]
                self._file(target, "video/mp4")
            else:
                self.send_response(404); self.end_headers()
        elif path.startswith("/api/preview/"):
            pid = path.split("/")[-1]
            with jobs_lock: preview = jobs.get(pid)
            if preview and preview.get("kind") == "preview":
                self._json({k: preview.get(k) for k in ("id", "state", "error", "log", "progress", "scenes")})
            else: self._json({"error": "preview nahi mila"}, 404)
        elif path.startswith("/api/job/"):
            jid = path.split("/")[-1]
            with jobs_lock:
                job = jobs.get(jid)
            if job:
                self._json({k: job.get(k) for k in ("id", "state", "error", "output", "log", "progress")})
            else:
                self._json({"error": "job nahi mila"}, 404)
        elif path.startswith(("/styles/", "/caption-stills/", "/waveform-designs/", "/assets/")):
            rel = path.lstrip("/")
            target = (APP_DIR / rel).resolve()
            if APP_DIR in target.parents and target.exists():
                ct = {".png": "image/png", ".ico": "image/x-icon", ".svg": "image/svg+xml"}.get(target.suffix, "video/mp4")
                self._file(target, ct)
            else:
                self.send_response(404); self.end_headers()
        elif path.startswith("/voice_previews/"):
            target = PREVIEWS_DIR / Path(path).name
            self._file(target, "audio/mpeg")
        elif path.startswith("/outputs/"):
            target = OUT_DIR / Path(path).name
            self._file(target, "video/mp4")
        elif path.startswith("/stockdl/"):
            target = STOCK_DIR / Path(path).name
            self._file(target, "video/mp4")
        else:
            self.send_response(404); self.end_headers()

    def do_POST(self):
        u = urllib.parse.urlparse(self.path)
        n = int(self.headers.get("Content-Length", 0))
        try:
            data = json.loads(self.rfile.read(n).decode("utf-8")) if n else {}
        except Exception:
            data = {}
        try:
            if u.path == "/api/voice_preview":
                vid = re.sub(r"[^A-Za-z0-9-]", "", data.get("voice", DEFAULT_VOICE)) or DEFAULT_VOICE
                out_mp3 = PREVIEWS_DIR / f"{vid}.mp3"
                if not out_mp3.exists():
                    sf = PREVIEWS_DIR / f"sample_{vid}.txt"
                    sf.write_text(SAMPLES.get(vid[:2], SAMPLES["en"]), encoding="utf-8")
                    p = subprocess.run([sys.executable, str(APP_DIR / "tts_worker.py"), str(sf), "edge",
                                        vid, "+0%", str(AI_KEYS_FILE), str(out_mp3)],
                                       capture_output=True, text=True, timeout=300)
                    if p.returncode == 2:
                        self._json({"error": "edge-tts install nahi hai — install.bat dobara chalayein"}); return
                    if p.returncode != 0 or not out_mp3.exists():
                        self._json({"error": "Voice nahi bani: " + (p.stderr or "")[-200:]}); return
                self._json({"file": out_mp3.name})
            elif u.path == "/api/auto-preview":
                with jobs_lock:
                    if active_count() >= MAX_ACTIVE: raise RuntimeError(CAP_MSG)
                    job_counter[0] += 1
                    pid = f"job{job_counter[0]:03d}"
                    jobs[pid] = {"id": pid, "kind": "preview", "state": "queued", "error": None,
                                 "output": None, "log": [], "progress": 0, "title": data.get("title", "video"),
                                 "style": data.get("style"), "created": time.time(), "scenes": []}
                threading.Thread(target=prepare_auto_preview, args=(pid, data), daemon=True).start()
                self._json({"preview_id": pid})
            elif u.path == "/api/approve-preview":
                pid = data.get("preview_id", "")
                pdir = JOBS_DIR / pid
                if not re.fullmatch(r"job\d+", pid) or not (pdir / "preview_spec.json").exists():
                    self._json({"error": "Preview tayyar nahi ya expire ho gaya"}, 400); return
                with jobs_lock:
                    preview = jobs.get(pid)
                    if not preview or preview.get("state") != "preview_ready":
                        self._json({"error": "Pehle tamam scene previews tayyar hone dein"}, 400); return
                    if active_count() >= MAX_ACTIVE: raise RuntimeError(CAP_MSG)
                    preview["approved"] = True
                    job_counter[0] += 1
                    jid = f"job{job_counter[0]:03d}"
                    spec = json.loads((pdir / "preview_spec.json").read_text(encoding="utf-8"))
                    jobs[jid] = {"id": jid, "state": "queued", "error": None, "output": None, "log": [],
                                 "progress": 0, "title": spec.get("title", "video"), "style": spec.get("style"),
                                 "created": time.time()}
                threading.Thread(target=run_job, args=(jid, spec), daemon=True).start()
                self._json({"job_id": jid})
            elif u.path == "/api/discard-preview":
                with jobs_lock:
                    pv = jobs.get(data.get("preview_id", ""))
                    if pv and pv.get("kind") == "preview": pv["approved"] = True
                self._json({"ok": True})
            elif u.path == "/api/generate":
                with jobs_lock:
                    if active_count() >= MAX_ACTIVE: raise RuntimeError(CAP_MSG)
                    job_counter[0] += 1
                    jid = f"job{job_counter[0]:03d}"
                    jobs[jid] = {"id": jid, "state": "queued", "error": None, "output": None, "log": [],
                                 "progress": 0, "title": data.get("title", "video"),
                                 "style": data.get("style"), "created": time.time()}
                threading.Thread(target=run_job, args=(jid, data), daemon=True).start()
                self._json({"job_id": jid})
            elif u.path == "/api/keys":
                sk = engine.load_keys()
                for k in ("pixabay", "coverr"):
                    if data.get(k):
                        sk[k] = data[k].strip()
                engine.save_keys(sk)
                ak = ai_keys()
                if data.get("pinterest"):
                    ak["pinterest_id"] = data["pinterest"].strip()
                    save_ai_keys(ak)
                self._json({"ok": True})
            elif u.path == "/api/stock/search":
                prov = data.get("provider", "Pixabay")
                q = data.get("query", "")
                sk = engine.load_keys()
                err = None
                if prov == "Pixabay":
                    items = engine.stock_search(prov, sk.get(prov.lower(), ""), q)
                elif prov == "Pinterest":
                    try:
                        items = search_pinterest(q)
                    except Exception as e:
                        items = []
                        err = "Pinterest search nahi ho saka: " + str(e)[:140]
                elif prov == "Coverr":
                    items = search_coverr(sk.get("coverr", ""), q)
                elif prov == "Wikimedia":
                    items = search_wikimedia(q)
                elif prov == "Archive.org":
                    items = search_archive(q)
                else:
                    items = []
                self._json({"items": items, **({"error": err} if err else {})})
            elif u.path == "/api/stock/download":
                url = data.get("url", "")
                name = safe_name(data.get("title", "stock"), "stock")[:60] + ".mp4"
                dest = STOCK_DIR / name
                engine._http_download(url, str(dest))
                self._json({"file": name})
            elif u.path == "/api/pinterest":
                url = data.get("url", "")
                if "pinterest." not in url:
                    raise RuntimeError("Ye Pinterest ka link nahi lagta — sahi video link paste karein")
                cmd = ["yt-dlp", "--no-check-certificates", "--no-playlist", "-f", "mp4/best",
                       "-o", str(STOCK_DIR / "pinterest_%(id)s.%(ext)s"), url]
                p = subprocess.run(cmd, capture_output=True, text=True, timeout=600)
                if p.returncode != 0:
                    raise RuntimeError("Pinterest se download nahi hua — link check karein (kuch pins private hote hain)")
                files = sorted(STOCK_DIR.glob("pinterest_*.mp4"), key=lambda x: x.stat().st_mtime)
                self._json({"file": files[-1].name if files else ""})
            elif u.path == "/api/characters/save":
                name = safe_name(data.get("name", "character"), "character")
                ext = data.get("ext", ".png")
                (CHAR_DIR / (name + ext)).write_bytes(base64.b64decode(data["image_b64"]))
                self._json({"ok": True, "name": name + ext})
            elif u.path == "/api/rembg":
                tmp = JOBS_DIR / "rembg_in.png"
                tmp.write_bytes(base64.b64decode(data["image_b64"]))
                with cutout_lock:
                    cut = engine.make_cutout(str(tmp), print)
                b64 = base64.b64encode(Path(cut).read_bytes()).decode()
                self._json({"cutout_b64": b64})
            else:
                self._json({"error": "unknown endpoint"}, 404)
        except Exception as e:
            self._json({"error": str(e)[:300]}, 400)

def start_server(port=0):
    """Server background thread mein shuru karo; (httpd, port) wapas. port=0 => khali port khud."""
    load_history()
    httpd = ThreadingHTTPServer(("127.0.0.1", port), H)
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    threading.Thread(target=_persist_loop, daemon=True).start()
    return httpd, httpd.server_address[1]

if __name__ == "__main__":  # purana tareeqa: Chrome tab mein (app.py desktop window deta hai)
    _h, _p = start_server(PORT)
    print(f"Shabeer AI Video Maker chal raha hai: http://127.0.0.1:{_p}")
    import webbrowser
    webbrowser.open(f"http://127.0.0.1:{_p}")
    while True: time.sleep(3600)

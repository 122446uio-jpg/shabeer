#!/usr/bin/env python3
"""render_core.py — Shabeer AI Video Maker ka naya render engine.
13 styles (Revenge Stories) x 63 caption templates x 5 voice-bar designs — sab DECOUPLED.
Har style ka layout ek SPEC se chalta hai; caption aur voice bar user ki choice se lagte hain.
render(job) -> output mp4 path. job keys:
  voice, image (character/scene), bg, style (1-13), caption_id, voicebar ("style"|"off"|"1".."5"),
  channel_name, mode ("test"|"final"), out, workdir
"""
import json, math, struct, subprocess, sys, wave as wavmod
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont, ImageFilter

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import engine  # transcribe, media_duration
import threading as _threading
_transcribe_lock = _threading.Lock()

FONTS_DIR = HERE / "fonts"
def _font(name, size):
    p = FONTS_DIR / name
    if p.exists():
        return ImageFont.truetype(str(p), size)
    return ImageFont.truetype("/usr/share/fonts/truetype/dejavu/" + name, size)
def _custom(name, size):
    p = FONTS_DIR / name
    return ImageFont.truetype(str(p), size) if p.exists() else None
# Hindi/Urdu captions ke liye: fonts/caption_bold.ttf (aur caption_regular.ttf) rakh dein —
# jaise NotoSansDevanagari / NotoNaskhArabic. Na hon to DejaVu chalta hai.
def FB(size): return _custom("caption_bold.ttf", size) or _font("DejaVuSans-Bold.ttf", size)
def FR(size): return _custom("caption_regular.ttf", size) or _font("DejaVuSans.ttf", size)

FF = engine.FFMPEG if hasattr(engine, "FFMPEG") else "ffmpeg"

# ---------------- style specs (1280x720 coordinates) ----------------
# char: ("cutout", h, x, y, fade) x = right-edge | ("center", h, y, fade) | ("left", h, x, y, fade)
# panel: (x, y, w, h) photo panel | card: style 02
SPECS = {
    1:  dict(char=("center", 600, 120, 150), bg="dark", wave=None, cap="cap_blue_pill_karaoke"),
    2:  dict(card=(90, 36, 1100, 484), pills=True, wave=(860, 452, 300, 44, "classic"), cap="cap_blue_box_karaoke"),
    3:  dict(char=("right", 420, 1000, 205, 95), wave=(345, 473, 300, 54, "classic"), cap="cap_pink_glow_sentence"),
    4:  dict(char=("right", 430, 1245, 290, 110), wave=(1115, 650, 140, 52, "dark"), cap="cap_band_sentence"),
    5:  dict(panel=(870, 0, 410, 720), wave=(856, 0, 28, 720, "vertical"), cap="cap_soft_box_sentence"),
    6:  dict(char=("right", 705, 1265, 8, 0), subbar=True, wave=(0, 690, 1280, 30, "classic"), cap="cap_black_box_sentence"),
    7:  dict(char=("right", 452, 1252, 0, 0), plate=True, wave=None, cap="cap_outline_sentence"),
    8:  dict(panel=(0, 0, 360, 720), subbar=True, wave=(8, 652, 380, 56, "gradient"), cap="cap_yellow_karaoke_pop"),
    9:  dict(char=("left", 700, 15, 10, 0), wave=(660, 400, 210, 40, "dotted"), cap="cap_gold_edge_box"),
    10: dict(char=("center", 330, 0, 70), wave=(0, 338, 1280, 26, "line"), cap="cap_big_card_bold"),
    11: dict(panel=(790, 0, 490, 720), wave=(90, 250, 330, 110, "classic"), cap="cap_slim_band_sentence"),
    12: dict(wave=(30, 520, 210, 44, "classic"), cap="cap_lime_sentence"),
    13: dict(wave=None, cap="cap_blue_outline_sentence"),
}
VB_COLORS = {"classic": (255, 255, 255), "dark": (25, 25, 25), "dotted": (255, 255, 255)}

# ---------------- caption templates ----------------
def load_captions(tool_root):
    reg = json.load(open(Path(tool_root) / "registry.json"))
    caps = {}
    for c in reg["caption_templates"]:
        doc = json.load(open(Path(tool_root) / c["file"]))
        caps[doc["id"]] = doc
    return caps

def chunk_words(words, r):
    mode = r.get("mode", "plain")
    n = r.get("chunk_words") or (4 if mode in ("pill", "box", "word", "underline") else 9)
    phrases = []
    for i in range(0, len(words), n):
        phrases.append(words[i:i + n])
    return phrases

def wrap_lines(d, words, font, max_w):
    lines, cur = [], ""
    for w in words:
        t = (cur + " " + w).strip()
        if d.textlength(t, font=font) <= max_w or not cur:
            cur = t
        else:
            lines.append(cur); cur = w
    if cur:
        lines.append(cur)
    return lines[:2]

def draw_caption(canvas, phrase, active_idx, r, S):
    """phrase: list of word strings; active_idx: karaoke active word ya -1."""
    d = ImageDraw.Draw(canvas)
    Wpx, Hpx = canvas.size
    mode = r.get("mode", "plain")
    tc = tuple(r.get("text_color") or (255, 255, 255))
    hl = tuple(r["highlight_color"]) if r.get("highlight_color") else None
    atc = tuple(r["active_text_color"]) if r.get("active_text_color") else None
    case = r.get("case", "sentence")
    pos = r.get("position", "bottom-center")
    words = [w.upper() for w in phrase] if case == "upper" else list(phrase)
    fs = int(46 * S)
    font = FB(fs)
    two = r.get("two_line", mode in ("band", "phrasebox", "plain", "glowband"))
    max_w = int((1150 if pos in ("bottom-center", "top-center") else 720) * S)
    if two:
        lines = wrap_lines(d, words, font, max_w)
    else:
        lines = [" ".join(words)]
    # word -> (line_idx, x_offset) mapping for karaoke
    line_words = [ln.split(" ") for ln in lines]
    lh = int(58 * S)
    block_h = lh * len(lines)
    if pos == "bottom-center":
        x0, y0, align = Wpx // 2, int(688 * S) - block_h, "c"
    elif pos == "bottom-left":
        x0, y0, align = int(40 * S), int(688 * S) - block_h, "l"
    elif pos == "bottom-right":
        x0, y0, align = Wpx - int(40 * S), int(688 * S) - block_h, "r"
    elif pos == "left-middle":
        x0, y0, align = int(45 * S), int(300 * S), "l"
    elif pos == "center-right":
        x0, y0, align = int(840 * S), int(320 * S), "c"
    elif pos == "top-center":
        x0, y0, align = Wpx // 2, int(46 * S), "c"
    else:
        x0, y0, align = Wpx // 2, int(688 * S) - block_h, "c"

    def line_x(ln, i):
        w = d.textlength(ln, font=font)
        if align == "c": return x0 - w / 2
        if align == "r": return x0 - w
        return x0

    # backgrounds
    if mode == "band" and hl:
        by0 = y0 - int(14 * S); by1 = y0 + block_h + int(12 * S)
        alpha = 235 if sum(hl) < 400 else 255
        lay = Image.new("RGBA", canvas.size, (0, 0, 0, 0))
        ImageDraw.Draw(lay).rectangle([0, by0, Wpx, by1], fill=hl + (alpha,))
        canvas.alpha_composite(lay); d = ImageDraw.Draw(canvas)
    elif mode == "glowband":
        lay = Image.new("RGBA", canvas.size, (0, 0, 0, 0))
        ld = ImageDraw.Draw(lay)
        gy = int(560 * S)
        for yy in range(gy, Hpx):
            f = (yy - gy) / max(1, Hpx - gy)
            ld.line([(0, yy), (Wpx, yy)], fill=(int(140 - 70 * f), 10, int(80 - 30 * f), int(200 * f + 40)))
        canvas.alpha_composite(lay); d = ImageDraw.Draw(canvas)
    elif mode == "phrasebox" and hl:
        pad_x, pad_y = int(22 * S), int(12 * S)
        widths = [d.textlength(ln, font=font) for ln in lines]
        bx0 = min(line_x(lines[i], i) for i in range(len(lines))) - pad_x
        bx1 = max(line_x(lines[i], i) + widths[i] for i in range(len(lines))) + pad_x
        if r.get("big_card"):
            bx0, bx1 = int(30 * S), Wpx - int(30 * S)
            by0, by1 = int(392 * S), int(705 * S)
        else:
            by0, by1 = y0 - pad_y, y0 + block_h + pad_y
        lay = Image.new("RGBA", canvas.size, (0, 0, 0, 0))
        ImageDraw.Draw(lay).rounded_rectangle([bx0, by0, bx1, by1], radius=int(14 * S), fill=hl + (232,))
        canvas.alpha_composite(lay); d = ImageDraw.Draw(canvas)
        if r.get("gold_edge"):
            d.rectangle([bx0, by0, bx0 + int(5 * S), by1], fill=(212, 160, 32))

    # karaoke active-word background
    flat = [w for ln in line_words for w in ln]
    if mode in ("pill", "box") and hl and 0 <= active_idx < len(flat):
        k = 0
        for li, lnw in enumerate(line_words):
            for wi, w_ in enumerate(lnw):
                if k == active_idx:
                    wx = line_x(lines[li], li)
                    for prev in lnw[:wi]:
                        wx += d.textlength(prev + " ", font=font)
                    ww = d.textlength(w_, font=font)
                    lay = Image.new("RGBA", canvas.size, (0, 0, 0, 0))
                    ImageDraw.Draw(lay).rounded_rectangle(
                        [wx - int(9 * S), y0 + li * lh - int(6 * S), wx + ww + int(9 * S), y0 + li * lh + int(50 * S)],
                        radius=int(16 * S) if mode == "pill" else int(5 * S), fill=hl + (255,))
                    canvas.alpha_composite(lay); d = ImageDraw.Draw(canvas)
                k += 1

    # glow for plain+hl
    if mode == "plain" and hl:
        lay = Image.new("RGBA", canvas.size, (0, 0, 0, 0))
        ld = ImageDraw.Draw(lay)
        for li, ln in enumerate(lines):
            ld.text((line_x(ln, li), y0 + li * lh), ln, font=font, fill=hl + (255,),
                    stroke_width=int(6 * S), stroke_fill=hl + (255,))
        canvas.alpha_composite(lay.filter(ImageFilter.GaussianBlur(int(7 * S))))
        d = ImageDraw.Draw(canvas)

    dark_text = tc == (20, 20, 20)
    stroke_c = tuple(r["stroke_color"]) if r.get("stroke_color") else (0, 0, 0)
    k = 0
    for li, lnw in enumerate(line_words):
        wx = line_x(lines[li], li)
        for wi, w_ in enumerate(lnw):
            col, sw = tc, (0 if dark_text else int(4 * S))
            if mode == "word" and k == active_idx and hl:
                col = hl
            if k == active_idx and atc and mode in ("pill", "box"):
                col, sw = atc, 0
            d.text((wx, y0 + li * lh), w_, font=font, fill=col, stroke_width=sw, stroke_fill=stroke_c)
            wx += d.textlength(w_ + " ", font=font)
            if mode == "underline" and k == active_idx and hl:
                ww = d.textlength(w_, font=font)
                d.rounded_rectangle([wx - ww - d.textlength(" ", font=font), y0 + li * lh + int(52 * S),
                                     wx - d.textlength(" ", font=font), y0 + li * lh + int(58 * S)],
                                    radius=int(3 * S), fill=hl)
            k += 1
    return canvas

# ---------------- voice bar ----------------
def envelope_frames(pcm, sr, n, dur, nb=36):
    """har 0.1s ke liye smoothed RMS bar heights (0..1)."""
    step = sr // 100  # 10ms buckets
    buckets = []
    for i in range(0, n, step):
        seg = pcm[i:i + step]
        if seg:
            buckets.append(math.sqrt(sum(v * v for v in seg) / len(seg)) / 32768.0)
    frames = []
    prev = [0.0] * nb
    total = max(1, int(dur * 10))
    for f in range(total):
        t = f / 10.0
        c = int(t * 100)
        raw = []
        for b in range(nb):
            lo = c - 60 + int(b * 120 / nb); hi = c - 60 + int((b + 1) * 120 / nb)
            vals = [buckets[j] for j in range(max(0, lo), min(len(buckets), hi))]
            raw.append(sum(vals) / len(vals) if vals else 0.0)
        sm = [(raw[max(0, b - 1)] + 2 * raw[b] + raw[min(nb - 1, b + 1)]) / 4 for b in range(nb)]
        cur = [0.55 * sm[b] + 0.45 * prev[b] for b in range(nb)]
        prev = cur
        mx = max(cur) if max(cur) > 0 else 1
        frames.append([min(1.0, v / (mx + 1e-9) * 0.92 + v * 0.35) for v in cur])
    # normalize globally instead: scale by 90th percentile
    allv = sorted(v for fr in frames for v in fr)
    p90 = allv[int(len(allv) * 0.9)] if allv else 1
    if p90 > 0:
        frames = [[min(1.0, v / p90) for v in fr] for fr in frames]
    return frames

def draw_wave(design, heights, w, h):
    img = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    nb = len(heights)
    if design == "line":
        pts = [(i * w / (nb * 3 - 1), h / 2 - heights[i // 3] * h * 0.46) for i in range(nb * 3)]
        d.line(pts, fill=(255, 255, 255, 255), width=max(2, h // 10))
        return img
    if design == "vertical":
        n = max(10, h // 8)
        cx = w / 2
        d.line([(cx, 0), (cx, h)], fill=(255, 255, 255, 170), width=2)
        for i in range(n):
            v = heights[int(i * nb / n)]
            ln = max(1, v * (w / 2 - 1))
            y = i * h / n + h / (2 * n)
            d.line([(cx - ln, y), (cx + ln, y)], fill=(255, 255, 255, 255), width=max(2, h // 240))
        return img
    col = VB_COLORS.get(design, (255, 255, 255))
    bw = w / nb
    for b, v in enumerate(heights):
        bh = max(1.5, v * h * 0.48)
        x = b * bw + bw * 0.22
        c = col
        if design == "gradient":
            f = b / max(1, nb - 1)
            c = (int(255 * (1 - f)), int(215 + 25 * f), int(255 * f))
        if design == "dotted":
            bh = max(1.5, v * h * 0.30)
        d.rounded_rectangle([x, h / 2 - bh, x + bw * 0.56, h / 2 + bh], radius=max(1, int(bw * 0.28)), fill=c + (245,))
    if design == "classic":
        glow = img.filter(ImageFilter.GaussianBlur(3))
        base = Image.new("RGBA", (w, h), (0, 0, 0, 0))
        base.alpha_composite(glow); base.alpha_composite(img)
        return base
    return img
#!/usr/bin/env python3
"""render_core.py ka hissa 2 — furniture, character prep, render()."""
import json, math, struct, subprocess, wave as wavmod
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont, ImageFilter

# ---------------- furniture (static full-frame elements) ----------------
def cover_fit(img, tw, th):
    s = max(tw / img.width, th / img.height)
    img = img.resize((int(img.width * s) + 1, int(img.height * s) + 1), Image.LANCZOS)
    x = (img.width - tw) // 2; y = (img.height - th) // 2
    return img.crop((x, y, x + tw, y + th))

def draw_pills(d, S):
    labels = ["Subscribe", "Like", "Share"]
    y = int(18 * S)
    for lab in labels:
        w = int((118 if lab == "Subscribe" else 86) * S)
        d.rounded_rectangle([int(16 * S), y, int(16 * S) + w, y + int(40 * S)], radius=int(20 * S), fill=(225, 30, 40))
        d.text((int(16 * S) + w // 2, y + int(20 * S)), lab, font=FB(int(19 * S)), fill=(255, 255, 255), anchor="mm")
        y += int(50 * S)

def draw_subbar(d, x, y, S):
    w, h = int(300 * S), int(52 * S)
    d.rounded_rectangle([x, y, x + w, y + h], radius=int(10 * S), fill=(245, 245, 245))
    d.rounded_rectangle([x + int(10 * S), y + int(8 * S), x + int(196 * S), y + h - int(8 * S)], radius=int(6 * S), fill=(220, 30, 40))
    d.text((x + int(103 * S), y + h // 2), "SUBSCRIBE", font=FB(int(19 * S)), fill=(255, 255, 255), anchor="mm")
    d.ellipse([x + int(222 * S), y + int(10 * S), x + int(254 * S), y + int(42 * S)], fill=(60, 60, 66))

def build_furniture(spec, image_path, channel_name, Wpx, Hpx, S, work):
    """Static full-frame RGBA: panels, card, pills, subbar, plate. None agar kuch na ho."""
    need = spec.get("panel") or spec.get("card") or spec.get("pills") or spec.get("subbar") or spec.get("plate")
    if not need:
        return None
    furn = Image.new("RGBA", (Wpx, Hpx), (0, 0, 0, 0))
    d = ImageDraw.Draw(furn)
    if spec.get("panel") and image_path:
        x, y, w, h = [int(v * S) for v in spec["panel"]]
        im = Image.open(image_path).convert("RGB")
        furn.paste(cover_fit(im, w, h), (x, y))
        d = ImageDraw.Draw(furn)
    if spec.get("card") and image_path:
        x, y, w, h = [int(v * S) for v in spec["card"]]
        sh = Image.new("RGBA", (Wpx, Hpx), (0, 0, 0, 0))
        ImageDraw.Draw(sh).rounded_rectangle([x + 8, y + 12, x + w + 8, y + h + 12], radius=int(10 * S), fill=(0, 0, 0, 130))
        furn.alpha_composite(sh.filter(ImageFilter.GaussianBlur(int(10 * S))))
        d = ImageDraw.Draw(furn)
        d.rounded_rectangle([x, y, x + w, y + h], radius=int(8 * S), fill=(255, 255, 255))
        b = int(14 * S)
        im = Image.open(image_path).convert("RGB")
        furn.paste(cover_fit(im, w - 2 * b, h - 2 * b), (x + b, y + b))
        d = ImageDraw.Draw(furn)
    if spec.get("pills"):
        draw_pills(d, S)
    if spec.get("subbar"):
        if "panel" in spec and spec["panel"][0] == 0:  # style 08: top-right
            draw_subbar(d, Wpx - int(316 * S), int(16 * S), S)
        else:  # style 06: top-left
            draw_subbar(d, int(16 * S), int(16 * S), S)
    if spec.get("plate"):
        px, py, pw, ph = int(868 * S), int(430 * S), int(380 * S), int(62 * S)
        d.rounded_rectangle([px, py, px + pw, py + ph], radius=int(12 * S), fill=(122, 82, 56))
        d.text((px + pw // 2, py + ph // 2), channel_name or "Channel Name", font=FR(int(30 * S)), fill=(255, 255, 255), anchor="mm")
    p = Path(work) / "furniture.png"
    furn.save(p)
    return p

def prep_character(spec, cutout_path, S, work):
    """Cutout ko spec ke size par + bottom fade. (png_path, x, y) ya None."""
    if not spec.get("char") or not cutout_path:
        return None
    c = spec["char"]
    img = Image.open(cutout_path).convert("RGBA")
    if c[0] == "center":
        _, h, y, fade = c
        hh = int(h * S)
        img = img.resize((int(img.width * hh / img.height), hh), Image.LANCZOS)
        x = (int(1280 * S) - img.width) // 2
        yy = int(y * S)
    elif c[0] == "right":
        _, h, redge, y, fade = c
        hh = int(h * S)
        img = img.resize((int(img.width * hh / img.height), hh), Image.LANCZOS)
        x = int(redge * S) - img.width
        yy = int(y * S)
    else:  # left
        _, h, x0, y, fade = c
        hh = int(h * S)
        img = img.resize((int(img.width * hh / img.height), hh), Image.LANCZOS)
        x = int(x0 * S); yy = int(y * S)
    if fade:
        fpx = int(fade * S)
        px = img.load()
        Hh, Ww = img.height, img.width
        for j in range(max(0, Hh - fpx), Hh):
            a = int(255 * (1 - (j - (Hh - fpx)) / fpx) ** 1.2)
            for i in range(Ww):
                r, g, b, al = px[i, j]
                if al > a:
                    px[i, j] = (r, g, b, a)
    p = Path(work) / "char_final.png"
    img.save(p)
    return p, x, yy

# ---------------- main render ----------------
def probe_dur(path):
    # engine.media_duration ffmpeg se hi lambai nikaalta hai — ffprobe zaroori nahi
    # (kuch Windows installs mein sirf ffmpeg.exe hota hai; wahi purana [WinError 2] tha)
    try:
        d = engine.media_duration(path)
        if d and float(d) > 0:
            return float(d)
    except Exception:
        pass
    out = subprocess.run([engine.FFPROBE, "-v", "error", "-show_entries", "format=duration",
                          "-of", "csv=p=0", str(path)], capture_output=True, text=True).stdout.strip()
    return float(out)

def render(job, tool_root, log=print, prog=None):
    style_id = int(job["style"])
    spec = SPECS[style_id]
    caps = load_captions(tool_root)
    cap_id = job.get("caption_id") or spec["cap"]
    cap = caps[cap_id]
    r = dict(cap.get("render") or {})
    if not r:  # purane 13 ke render params style folder se
        r = dict(cap["render"])
    mode = job.get("mode", "test")
    Hpx = 720 if mode == "test" else 1080
    Wpx = int(Hpx * 16 / 9)
    S = Hpx / 720.0
    work = Path(job["workdir"]); work.mkdir(parents=True, exist_ok=True)
    voice = job["voice"]
    dur = probe_dur(voice)
    log(f"Style {style_id} | caption {cap_id} | duration {dur:.1f}s | {Wpx}x{Hpx}")
    if prog:
        prog(5)

    words = job.get("words")
    if not words:
        with _transcribe_lock:
            words = engine.transcribe(str(voice), "small", "Auto", log)
    if prog:
        prog(45)
    if not words:
        raise RuntimeError("Voice mein koi alfaaz nahi mile — captions nahi ban sakte.")

    # --- caption segments ---
    phrases = chunk_words(words, r)
    karaoke = r.get("mode") in ("pill", "box", "word", "underline")
    segments = []  # (start, end, phrase_texts, active_idx)
    for ph in phrases:
        texts = [w["word"] for w in ph]
        if karaoke:
            for k, w in enumerate(ph):
                end = ph[k + 1]["start"] if k + 1 < len(ph) else w["end"] + 0.25
                segments.append((w["start"], end, texts, k))
        else:
            segments.append((ph[0]["start"], ph[-1]["end"] + 0.3, texts, -1))
    cap_dir = work / "caps"; cap_dir.mkdir(exist_ok=True)
    blank = Image.new("RGBA", (Wpx, Hpx), (0, 0, 0, 0))
    blank.save(cap_dir / "blank.png")
    entries = []  # (png, duration)
    cur = 0.0
    for (st, en, texts, act) in segments:
        if st > cur + 0.05:
            entries.append((cap_dir / "blank.png", st - cur))
        im = Image.new("RGBA", (Wpx, Hpx), (0, 0, 0, 0))
        draw_caption(im, texts, act, r, S)
        p = cap_dir / f"c{len(entries):04d}.png"
        im.save(p)
        entries.append((p, max(0.05, en - st)))
        cur = en
    if cur < dur:
        entries.append((cap_dir / "blank.png", dur - cur))
    cap_list = work / "caps.txt"
    cap_list.write_text("".join(f"file '{p.as_posix()}'\nduration {dd:.3f}\n" for p, dd in entries)
                        + f"file '{entries[-1][0].as_posix()}'\n")

    # --- waveform ---
    wave_list = None; wave_xy = None
    vb = str(job.get("voicebar", "style"))
    slot = spec.get("wave")
    if slot and vb != "off":
        sx, sy, sw, sh, sdesign = slot
        design = sdesign if vb == "style" else {1: "classic", 2: "gradient", 3: "line", 4: "vertical", 5: "dotted"}[int(vb)]
        wavp = work / "voice.wav"
        subprocess.run([engine.FFMPEG, "-y", "-v", "error", "-i", str(voice), "-ar", "22050", "-ac", "1", str(wavp)])
        wf = wavmod.open(str(wavp)); n = wf.getnframes()
        pcm = struct.unpack(f"<{n}h", wf.readframes(n))
        frames = envelope_frames(pcm, 22050, n, dur)
        wdir = work / "wave"; wdir.mkdir(exist_ok=True)
        wentries = []
        for i, fr in enumerate(frames):
            p = wdir / f"w{i:04d}.png"
            draw_wave(design, fr, int(sw * S), int(sh * S)).save(p)
            wentries.append((p, 0.1))
        wave_list = work / "wave.txt"
        wave_list.write_text("".join(f"file '{p.as_posix()}'\nduration {dd:.3f}\n" for p, dd in wentries)
                             + f"file '{wentries[-1][0].as_posix()}'\n")
        wave_xy = (int(sx * S), int(sy * S))

    # --- furniture + character ---
    furn = build_furniture(spec, job.get("image"), job.get("channel_name", ""), Wpx, Hpx, S, work)
    charp = prep_character(spec, job.get("image_cutout"), S, work)

    if prog:
        prog(55)
    # --- ffmpeg compose ---
    inputs = []
    bg = job.get("bg")
    if bg:
        inputs += ["-stream_loop", "-1", "-i", str(bg)]
    else:
        inputs += ["-f", "lavfi", "-i", f"color=c=0x10203a:s={Wpx}x{Hpx}:r=30"]
    idx = 1
    furn_idx = char_idx = None
    if furn:
        inputs += ["-loop", "1", "-framerate", "30", "-i", str(furn)]; furn_idx = idx; idx += 1
    if charp:
        inputs += ["-loop", "1", "-framerate", "30", "-i", str(charp[0])]; char_idx = idx; idx += 1
    inputs += ["-f", "concat", "-safe", "0", "-i", str(cap_list)]; cap_idx = idx; idx += 1
    wave_idx = None
    if wave_list:
        inputs += ["-f", "concat", "-safe", "0", "-i", str(wave_list)]; wave_idx = idx; idx += 1
    inputs += ["-i", str(voice)]

    bgf = f"[0:v]scale={Wpx}:{Hpx}:force_original_aspect_ratio=increase,crop={Wpx}:{Hpx},setsar=1"
    if spec.get("bg") == "dark":
        bgf += ",eq=brightness=-0.30:saturation=0.85,vignette=PI/5"
    fc = [bgf + "[v0]"]
    cur_label = "v0"; _n = 0
    def _ov(inp, x, y):
        nonlocal _n
        _n += 1
        fc.append(f"[{cur_label}][{inp}:v]overlay={x}:{y}[v{_n}]")
        return f"v{_n}"
    if furn_idx is not None:
        cur_label = _ov(furn_idx, 0, 0)
    if char_idx is not None:
        cur_label = _ov(char_idx, charp[1], charp[2])
    cur_label = _ov(cap_idx, 0, 0)
    if wave_idx is not None:
        cur_label = _ov(wave_idx, wave_xy[0], wave_xy[1])
    out = job["out"]
    preset = "veryfast" if mode == "test" else "medium"
    crf = "20" if mode == "test" else "18"
    cmd = [engine.FFMPEG, "-y", "-v", "error"] + inputs + [
        "-filter_complex", ";".join(fc), "-map", f"[{cur_label}]", "-map", f"{idx}:a",
        "-t", f"{dur:.2f}", "-c:v", "libx264", "-preset", preset, "-crf", crf,
        "-pix_fmt", "yuv420p", "-movflags", "+faststart", "-c:a", "aac", "-b:a", "160k",
        "-shortest", str(out)]
    log("ffmpeg render shuru...")
    err_path = work / "ffmpeg_err.txt"
    with open(err_path, "w") as errf:
        proc = subprocess.Popen(cmd + ["-progress", "pipe:1", "-nostats"],
                                stdout=subprocess.PIPE, stderr=errf, text=True)
        for line in proc.stdout:
            if prog and line.startswith("out_time_ms="):
                try:
                    t = int(line.split("=", 1)[1]) / 1e6
                    prog(min(98, 55 + int(43 * t / max(dur, 0.1))))
                except Exception:
                    pass
        proc.wait()
    if proc.returncode != 0:
        tail = err_path.read_text(errors="ignore")[-800:] if err_path.exists() else ""
        raise RuntimeError("ffmpeg render fail: " + tail)
    if prog:
        prog(100)
    log(f"TAYYAR: {out}")
    return out

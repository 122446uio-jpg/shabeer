#!/usr/bin/env python3
"""Script -> AI voiceover. Teen providers:
  edge       — Microsoft Edge ki free neural voices (edge-tts, internet chahiye)
  gemini     — Google Gemini TTS (AI Studio ki key chahiye; ai_keys.json mein)
  elevenlabs — ElevenLabs TTS (unki key chahiye; ai_keys.json mein)
Server isay subprocess mein chalata hai:
  python tts_worker.py <script.txt> <provider> <voice> <rate> <keys.json> <out.mp3>
Exit codes: 0 ok, 2 = edge-tts installed nahi, 3 = key missing, 1 = koi aur error.
Lambi script jumlon par chunks mein boli jati hai, phir ffmpeg se jorti hai."""
import sys, os, re, json, base64, asyncio, subprocess, time, urllib.request, urllib.error
from pathlib import Path

UA = {"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36"}

def split_chunks(text, limit=900):
    text = re.sub(r"\s+", " ", text).strip()
    sents = re.split(r"(?<=[.!?])\s+", text)
    chunks, cur = [], ""
    for s in sents:
        if len(cur) + len(s) + 1 <= limit:
            cur = (cur + " " + s).strip()
        else:
            if cur:
                chunks.append(cur)
            while len(s) > limit:
                chunks.append(s[:limit])
                s = s[limit:]
            cur = s
    if cur:
        chunks.append(cur)
    return chunks

def find_ffmpeg():
    here = Path(__file__).resolve().parent
    for cand in (here / "ffmpeg.exe", here / "ffmpeg"):
        if cand.exists():
            return str(cand)
    return "ffmpeg"

def to_mp3(src, dest):
    r = subprocess.run([find_ffmpeg(), "-y", "-i", str(src), "-c:a", "libmp3lame", "-q:a", "2", str(dest)],
                       capture_output=True, text=True)
    if r.returncode != 0:
        raise RuntimeError("audio convert fail: " + r.stderr[-200:])

# ---------------------------------------------------------------- providers
async def edge_part(edge_tts, text, voice, rate, out_mp3):
    comm = edge_tts.Communicate(text, voice, rate=rate)
    await comm.save(str(out_mp3))

def gemini_part(text, voice, key, out_mp3, tmp):
    body = {"contents": [{"parts": [{"text": text}]}],
            "generationConfig": {"responseModalities": ["AUDIO"],
                                 "speechConfig": {"voiceConfig": {"prebuiltVoiceConfig": {"voiceName": voice}}}}}
    data = None
    for attempt in range(4):
        req = urllib.request.Request(
            "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash-preview-tts:generateContent",
            data=json.dumps(body).encode(),
            headers={"Content-Type": "application/json", "x-goog-api-key": key, **UA})
        try:
            with urllib.request.urlopen(req, timeout=180) as r:
                data = json.loads(r.read().decode())
            break
        except urllib.error.HTTPError as e:
            msg = ""
            try:
                msg = json.loads(e.read().decode()).get("error", {}).get("message", "")
            except Exception:
                pass
            if e.code in (429, 500, 503) and attempt < 3:
                wait = 15 * (attempt + 1)
                print(f"Gemini busy hai ({e.code}) - {wait}s ruk kar dobara koshish...", flush=True)
                time.sleep(wait)
                continue
            raise RuntimeError(f"Gemini error {e.code}: {msg or e.reason}")
        except Exception as e:
            if attempt < 3:
                time.sleep(10)
                continue
            raise RuntimeError("Gemini se rabta nahi hua: " + str(e)[:160])
    b64 = None
    for part in data["candidates"][0]["content"]["parts"]:
        if "inlineData" in part:
            b64 = part["inlineData"]["data"]
            break
    if not b64:
        raise RuntimeError("Gemini ne audio nahi diya")
    raw = Path(tmp) / "gemini_raw.pcm"
    raw.write_bytes(base64.b64decode(b64))  # PCM 16-bit, 24kHz mono
    r = subprocess.run([find_ffmpeg(), "-y", "-f", "s16le", "-ar", "24000", "-ac", "1", "-i", str(raw),
                        "-c:a", "libmp3lame", "-q:a", "2", str(out_mp3)], capture_output=True, text=True)
    if r.returncode != 0:
        raise RuntimeError("Gemini audio convert fail: " + r.stderr[-200:])

def eleven_part(text, voice_id, key, out_mp3):
    body = {"text": text, "model_id": "eleven_multilingual_v2",
            "voice_settings": {"stability": 0.5, "similarity_boost": 0.75}}
    req = urllib.request.Request(
        f"https://api.elevenlabs.io/v1/text-to-speech/{voice_id}",
        data=json.dumps(body).encode(),
        headers={"Content-Type": "application/json", "xi-api-key": key, "Accept": "audio/mpeg", **UA})
    with urllib.request.urlopen(req, timeout=180) as r, open(out_mp3, "wb") as f:
        while True:
            chunk = r.read(1 << 18)
            if not chunk:
                break
            f.write(chunk)

def main():
    script_file, provider, voice, rate = sys.argv[1], sys.argv[2], sys.argv[3], sys.argv[4]
    keys_file, out = sys.argv[5], Path(sys.argv[6])
    keys = {}
    try:
        keys = json.loads(Path(keys_file).read_text(encoding="utf-8"))
    except Exception:
        pass
    text = Path(script_file).read_text(encoding="utf-8")
    chunks = split_chunks(text, 800 if provider == "elevenlabs" else 900)
    if not chunks:
        print("script khaali hai", file=sys.stderr)
        return 1
    tmp = out.parent / "tts_parts"
    tmp.mkdir(exist_ok=True)
    parts = []
    for i, ch in enumerate(chunks):
        p = tmp / f"part{i:03d}.mp3"
        if provider == "edge":
            try:
                import edge_tts
            except ImportError:
                print("edge-tts installed nahi hai", file=sys.stderr)
                return 2
            asyncio.run(edge_part(edge_tts, ch, voice, rate, p))
        elif provider == "gemini":
            key = keys.get("gemini", "")
            if not key:
                print("Gemini key missing hai", file=sys.stderr)
                return 3
            gemini_part(ch, voice, key, p, tmp)
        elif provider == "elevenlabs":
            key = keys.get("elevenlabs", "")
            if not key:
                print("ElevenLabs key missing hai", file=sys.stderr)
                return 3
            eleven_part(ch, voice, key, p)
        else:
            print("unknown provider", file=sys.stderr)
            return 1
        parts.append(p)
        print(f"chunk {i + 1}/{len(chunks)} done", flush=True)
    if len(parts) == 1:
        parts[0].replace(out)
    else:
        lst = tmp / "list.txt"
        lst.write_text("".join(f"file '{x.as_posix()}'\n" for x in parts), encoding="utf-8")
        r = subprocess.run([find_ffmpeg(), "-y", "-f", "concat", "-safe", "0", "-i", str(lst),
                            "-c:a", "libmp3lame", "-q:a", "2", str(out)], capture_output=True, text=True)
        if r.returncode != 0:
            print("concat fail: " + r.stderr[-300:], file=sys.stderr)
            return 1
    print("OK", out)
    return 0

if __name__ == "__main__":
    sys.exit(main())

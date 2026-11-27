import fs from "fs";
import path from "path";
import { execFile, spawn } from "child_process";
import { promisify } from "util";
import {
  DEFAULT_CAPTION_OVERLAY,
  DEFAULT_VOICE_BAR,
  getCaptionById,
  getStyleById,
  getSubscribeTemplateById,
  type AspectRatio,
  type CaptionOverlayConfig,
  type CaptionTemplateSpec,
  type SceneItem,
  type VideoQuality,
  type VoiceBarConfig,
  type WaveformDesign,
} from "../src/shared/catalog.js";

const execFileAsync = promisify(execFile);

const FALLBACK_BACKDROPS = [
  "src/assets/images/studio_backdrop_rain_city_1795776837401.jpg",
  "src/assets/images/studio_backdrop_office_drama_1795776840040.jpg",
  "src/assets/images/studio_backdrop_scenic_mist_1795776839257.jpg",
];

export function getDimensions(aspectRatio: AspectRatio, quality: VideoQuality): { w: number; h: number } {
  if (aspectRatio === "9:16") {
    return quality === "final" ? { w: 1080, h: 1920 } : { w: 720, h: 1280 };
  }
  return quality === "final" ? { w: 1920, h: 1080 } : { w: 1280, h: 720 };
}

export interface SpeechInterval {
  startSec: number;
  endSec: number;
}

export interface TimedCaptionSegment {
  startSec: number;
  endSec: number;
  text: string;
}

export async function probeMediaDuration(filePath: string): Promise<number> {
  try {
    const { stdout } = await execFileAsync(
      "ffprobe",
      [
        "-v",
        "error",
        "-show_entries",
        "format=duration",
        "-of",
        "csv=p=0",
        filePath,
      ],
      { timeout: 10000 }
    );
    const val = parseFloat(stdout.trim());
    if (Number.isFinite(val) && val > 0) return val;
  } catch {
    // Fallback below
  }
  return 0;
}

async function runSilenceDetect(
  audioPath: string,
  noiseDb: number,
  minDurSec: number,
  ssSec?: number,
  toSec?: number
): Promise<Array<{ start: number; end: number }>> {
  const args = ["-v", "info"];
  if (ssSec !== undefined && ssSec > 0) args.push("-ss", ssSec.toFixed(3));
  if (toSec !== undefined && toSec > 0) args.push("-to", toSec.toFixed(3));
  args.push(
    "-i",
    audioPath,
    "-af",
    `silencedetect=noise=${noiseDb}dB:d=${minDurSec}`,
    "-f",
    "null",
    "-"
  );
  const { stderr } = await execFileAsync("ffmpeg", args, {
    timeout: 30000,
    maxBuffer: 4 * 1024 * 1024,
  }).catch((err: { stderr?: string }) => ({ stderr: err?.stderr || "" }));

  const silences: Array<{ start: number; end: number }> = [];
  const offset = ssSec ?? 0;
  let pendingStart: number | null = null;
  for (const line of (stderr || "").split(/\r?\n/)) {
    const mStart = /silence_start:\s*([\d.]+)/.exec(line);
    if (mStart) {
      const val = parseFloat(mStart[1]);
      if (Number.isFinite(val)) pendingStart = offset + val;
      continue;
    }
    const mEnd = /silence_end:\s*([\d.]+)/.exec(line);
    if (mEnd) {
      const val = parseFloat(mEnd[1]);
      if (Number.isFinite(val)) {
        const endVal = offset + val;
        const startVal = pendingStart !== null ? pendingStart : Math.max(offset, endVal - minDurSec);
        silences.push({ start: startVal, end: endVal });
        pendingStart = null;
      }
    }
  }
  if (pendingStart !== null) {
    silences.push({ start: pendingStart, end: toSec ?? Number.POSITIVE_INFINITY });
  }
  return silences;
}

function invertSilencesToSpeech(
  silences: Array<{ start: number; end: number }>,
  rangeStart: number,
  rangeEnd: number
): SpeechInterval[] {
  const sorted = silences
    .map((s) => ({
      start: Math.max(rangeStart, Math.min(rangeEnd, s.start)),
      end: Math.max(rangeStart, Math.min(rangeEnd, s.end)),
    }))
    .filter((s) => s.end > s.start + 0.04)
    .sort((a, b) => a.start - b.start);

  const raw: SpeechInterval[] = [];
  let cursor = rangeStart;
  for (const s of sorted) {
    if (s.start > cursor + 0.14) {
      raw.push({ startSec: Number(cursor.toFixed(3)), endSec: Number(s.start.toFixed(3)) });
    }
    cursor = Math.max(cursor, s.end);
  }
  if (rangeEnd > cursor + 0.14) {
    raw.push({ startSec: Number(cursor.toFixed(3)), endSec: Number(rangeEnd.toFixed(3)) });
  }

  const merged: SpeechInterval[] = [];
  for (const seg of raw) {
    const prev = merged[merged.length - 1];
    if (prev && seg.startSec - prev.endSec < 0.14) {
      prev.endSec = seg.endSec;
    } else {
      merged.push({ ...seg });
    }
  }
  return merged;
}

export async function detectSpeechSegments(
  audioPath: string,
  totalDuration: number
): Promise<SpeechInterval[]> {
  if (!fs.existsSync(audioPath) || totalDuration <= 0) {
    return [{ startSec: 0, endSec: Math.max(1, totalDuration) }];
  }

  try {
    const silences = await runSilenceDetect(audioPath, -34, 0.22);
    let segments = invertSilencesToSpeech(silences, 0, totalDuration);

    if (segments.length <= 1 && totalDuration > 10) {
      const louderSilences = await runSilenceDetect(audioPath, -28, 0.2);
      const louderSegs = invertSilencesToSpeech(louderSilences, 0, totalDuration);
      if (louderSegs.length > segments.length) {
        segments = louderSegs;
      }
    }

    const refined: SpeechInterval[] = [];
    for (const seg of segments) {
      if (seg.endSec - seg.startSec > 8.5) {
        const innerSilences = await runSilenceDetect(audioPath, -29, 0.12, seg.startSec, seg.endSec);
        const sub = invertSilencesToSpeech(innerSilences, seg.startSec, seg.endSec);
        if (sub.length > 1) {
          refined.push(...sub);
          continue;
        }
      }
      refined.push(seg);
    }

    if (refined.length > 0) return refined;
  } catch {
    // Fall back to full range
  }

  return [{ startSec: 0, endSec: Number(totalDuration.toFixed(3)) }];
}

export function wordSpeakWeight(word: string): number {
  const clean = word.replace(/[^\p{L}\p{N}]/gu, "");
  let w = 0.65 + Math.pow(Math.max(1, clean.length), 0.78) * 0.42;
  if (/[.!؟۔]$/.test(word)) w += 1.35;
  else if (/[,،;:—-]$/.test(word)) w += 0.65;
  return w;
}

export function distributeTextAcrossSpeechSegments(
  text: string,
  speechSegments: SpeechInterval[]
): TimedCaptionSegment[] {
  const words = text.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0 || speechSegments.length === 0) return [];

  const totalSpeechSec = speechSegments.reduce(
    (acc, s) => acc + Math.max(0.15, s.endSec - s.startSec),
    0
  );
  const weights = words.map(wordSpeakWeight);
  const totalWeight = weights.reduce((a, b) => a + b, 0) || 1;

  const buckets: string[][] = speechSegments.map(() => []);
  let cumWeight = 0;
  for (let wi = 0; wi < words.length; wi++) {
    const midFrac = (cumWeight + weights[wi] * 0.5) / totalWeight;
    const targetSpeechTime = midFrac * totalSpeechSec;
    cumWeight += weights[wi];

    let accSpeech = 0;
    let chosenIdx = speechSegments.length - 1;
    for (let si = 0; si < speechSegments.length; si++) {
      const segDur = Math.max(0.15, speechSegments[si].endSec - speechSegments[si].startSec);
      if (targetSpeechTime <= accSpeech + segDur || si === speechSegments.length - 1) {
        chosenIdx = si;
        break;
      }
      accSpeech += segDur;
    }
    buckets[chosenIdx].push(words[wi]);
  }

  const out: TimedCaptionSegment[] = [];
  for (let si = 0; si < speechSegments.length; si++) {
    const phrase = buckets[si].join(" ").trim();
    if (!phrase) continue;
    out.push({
      startSec: speechSegments[si].startSec,
      endSec: speechSegments[si].endSec,
      text: phrase,
    });
  }
  return out;
}

function runFfmpeg(args: string[], onTimeSec?: (sec: number) => void): Promise<void> {
  return new Promise((resolve, reject) => {
    const proc = spawn("ffmpeg", args, { stdio: ["ignore", "pipe", "pipe"] });
    let stderrBuf = "";
    proc.stdout.on("data", (chunk: Buffer) => {
      if (!onTimeSec) return;
      const lines = chunk.toString("utf-8").split(/\r?\n/);
      for (const ln of lines) {
        if (ln.startsWith("out_time_ms=")) {
          const us = parseInt(ln.slice(12), 10);
          if (Number.isFinite(us) && us >= 0) onTimeSec(us / 1_000_000);
        }
      }
    });
    proc.stderr.on("data", (chunk: Buffer) => {
      stderrBuf += chunk.toString("utf-8");
      if (stderrBuf.length > 4000) stderrBuf = stderrBuf.slice(-4000);
    });
    proc.on("error", (err) => reject(err));
    proc.on("close", (code) => {
      if (code === 0) resolve();
      else reject(new Error(`FFmpeg failed (code ${code}): ${stderrBuf.slice(-450)}`));
    });
  });
}

export function resolveFallbackBackdrop(rootDir: string, sceneIndex: number, mood?: string): string {
  const m = (mood || "").toLowerCase();
  let rel = FALLBACK_BACKDROPS[sceneIndex % FALLBACK_BACKDROPS.length];
  if (/nature|calm|forest|mountain|peace|morning|dawn|green|ocean|navy|sea/.test(m)) {
    rel = FALLBACK_BACKDROPS[2];
  } else if (/office|court|room|house|family|dinner|corporate|drama|news/.test(m)) {
    rel = FALLBACK_BACKDROPS[1];
  } else if (/night|rain|dark|city|street|revenge|sad|suspense|military|tactical/.test(m)) {
    rel = FALLBACK_BACKDROPS[0];
  }
  return path.resolve(rootDir, rel);
}

export type ImageMotionEffect = "zoom_in" | "zoom_out" | "auto_zoom" | "none";

export async function renderSceneClip(opts: {
  sourceVideoPath?: string;
  sourceImagePath?: string;
  imageEffect?: ImageMotionEffect;
  rootDir: string;
  sceneIndex: number;
  mood?: string;
  durationSec: number;
  width: number;
  height: number;
  outputPath: string;
}): Promise<void> {
  const dur = Math.max(1.5, Math.min(90, opts.durationSec));
  const { width: W, height: H } = opts;

  // Real stock videos: ALWAYS clean steady playback with ZERO zoom, pan, or vibrate effects
  if (opts.sourceVideoPath && fs.existsSync(opts.sourceVideoPath)) {
    const vf = `scale=${W}:${H}:force_original_aspect_ratio=increase,crop=${W}:${H},setsar=1,fps=30,format=yuv420p`;
    await runFfmpeg([
      "-y",
      "-v",
      "error",
      "-stream_loop",
      "-1",
      "-i",
      opts.sourceVideoPath,
      "-t",
      dur.toFixed(2),
      "-vf",
      vf,
      "-an",
      "-c:v",
      "libx264",
      "-preset",
      "veryfast",
      "-crf",
      "21",
      "-pix_fmt",
      "yuv420p",
      "-movflags",
      "+faststart",
      opts.outputPath,
    ]);
    return;
  }

  const imgPath =
    opts.sourceImagePath && fs.existsSync(opts.sourceImagePath)
      ? opts.sourceImagePath
      : resolveFallbackBackdrop(opts.rootDir, opts.sceneIndex, opts.mood);

  if (fs.existsSync(imgPath)) {
    const effect = opts.imageEffect || "auto_zoom";

    // Completely steady static frame (used for Matchstock Video fallbacks so there is zero zoom/shake)
    if (effect === "none") {
      const vf = `scale=${W}:${H}:force_original_aspect_ratio=increase:flags=lanczos,crop=${W}:${H},setsar=1,fps=30,format=yuv420p`;
      await runFfmpeg([
        "-y",
        "-v",
        "error",
        "-loop",
        "1",
        "-framerate",
        "30",
        "-i",
        imgPath,
        "-t",
        dur.toFixed(2),
        "-vf",
        vf,
        "-an",
        "-c:v",
        "libx264",
        "-preset",
        "veryfast",
        "-crf",
        "21",
        "-pix_fmt",
        "yuv420p",
        "-movflags",
        "+faststart",
        opts.outputPath,
      ]);
      return;
    }

    // Silky-smooth centered Zoom In / Zoom Out for 10s Image Slideshow mode.
    // Supersampling to 3x resolution (capped at 3840px long edge, exact W:H aspect) prevents
    // FFmpeg zoompan's integer-pixel rounding from causing vertical up-and-down bounce/vibration.
    const frames = Math.max(45, Math.round(dur * 30));
    const isZoomOut =
      effect === "zoom_out" || (effect === "auto_zoom" && opts.sceneIndex % 2 === 1);
    const zoomExpr = isZoomOut
      ? `max(1.12-0.12*on/${frames},1.0)`
      : `min(1.0+0.12*on/${frames},1.12)`;

    const maxLongEdge = 3840;
    const rawScale = Math.min(3, maxLongEdge / Math.max(W, H));
    const sw = Math.max(W * 2, Math.round((W * rawScale) / 2) * 2);
    const sh = Math.max(H * 2, Math.round((H * rawScale) / 2) * 2);

    const vf = [
      `scale=${sw}:${sh}:force_original_aspect_ratio=increase:flags=lanczos`,
      `crop=${sw}:${sh}`,
      "setsar=1",
      `zoompan=z='${zoomExpr}':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=${frames}:s=${W}x${H}:fps=30`,
      "format=yuv420p",
    ].join(",");

    await runFfmpeg([
      "-y",
      "-v",
      "error",
      "-i",
      imgPath,
      "-t",
      dur.toFixed(2),
      "-vf",
      vf,
      "-an",
      "-c:v",
      "libx264",
      "-preset",
      "veryfast",
      "-crf",
      "21",
      "-pix_fmt",
      "yuv420p",
      "-movflags",
      "+faststart",
      opts.outputPath,
    ]);
    return;
  }

  await runFfmpeg([
    "-y",
    "-v",
    "error",
    "-f",
    "lavfi",
    "-i",
    `color=c=0x0f172a:s=${W}x${H}:r=30`,
    "-t",
    dur.toFixed(2),
    "-c:v",
    "libx264",
    "-preset",
    "veryfast",
    "-pix_fmt",
    "yuv420p",
    opts.outputPath,
  ]);
}

function hexToAssColor(hex: string, alphaHex = "00"): string {
  const clean = (hex || "#FFFFFF").replace("#", "").trim();
  const r = clean.slice(0, 2) || "FF";
  const g = clean.slice(2, 4) || "FF";
  const b = clean.slice(4, 6) || "FF";
  return `&H${alphaHex}${b}${g}${r}`.toUpperCase();
}

function hexToFfmpegColor(hex: string, alpha = 0.9): string {
  const clean = (hex || "#FFFFFF").replace("#", "").trim().slice(0, 6);
  const safe = /^[0-9a-fA-F]{6}$/.test(clean) ? clean : "FFFFFF";
  const a = Math.max(0.05, Math.min(1, alpha)).toFixed(2);
  return `0x${safe}@${a}`;
}

function formatAssTime(sec: number): string {
  const s = Math.max(0, sec);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const rem = s % 60;
  const whole = Math.floor(rem);
  const cs = Math.min(99, Math.floor((rem - whole) * 100));
  return `${h}:${String(m).padStart(2, "0")}:${String(whole).padStart(2, "0")}.${String(cs).padStart(2, "0")}`;
}

function escapeAssText(s: string): string {
  return s.replace(/\\/g, "\\\\").replace(/\{/g, "\\{").replace(/\}/g, "\\}").replace(/\r?\n/g, " ");
}

function splitCaptionChunks(text: string, wordsPerChunk: number): string[] {
  const words = text.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  if (words.length <= wordsPerChunk) return [words.join(" ")];

  const targetCount = Math.ceil(words.length / wordsPerChunk);
  const balancedLimit = Math.ceil(words.length / targetCount);
  const chunks: string[] = [];
  let cur: string[] = [];

  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    cur.push(w);
    const remaining = words.length - i - 1;
    const endsClause = /[.!؟۔,;:\u060C]$/.test(w);
    const shouldSplit =
      cur.length >= balancedLimit ||
      (endsClause && cur.length >= Math.max(2, balancedLimit - 2) && remaining >= 2);
    if (shouldSplit && remaining > 0) {
      chunks.push(cur.join(" "));
      cur = [];
    }
  }
  if (cur.length > 0) {
    if (cur.length === 1 && chunks.length > 0) {
      const prevWords = chunks[chunks.length - 1].split(/\s+/);
      if (prevWords.length >= 3) {
        const moved = prevWords.pop()!;
        chunks[chunks.length - 1] = prevWords.join(" ");
        chunks.push(`${moved} ${cur[0]}`);
      } else {
        chunks[chunks.length - 1] += " " + cur[0];
      }
    } else {
      chunks.push(cur.join(" "));
    }
  }
  return chunks;
}

export function buildAssSubtitleFile(
  scenes: SceneItem[],
  caption: CaptionTemplateSpec,
  width: number,
  height: number,
  outAssPath: string,
  timedCaptions?: TimedCaptionSegment[],
  captionConfig?: CaptionOverlayConfig
): { assPath: string; cueCount: number } {
  const cfg = { ...DEFAULT_CAPTION_OVERLAY, ...(captionConfig || {}) };
  const isVertical = height > width;
  const fontScale = Math.max(0.7, Math.min(1.6, Number(cfg.fontScale) || 1.05));
  const baseFontSize = isVertical ? width * 0.062 : height * 0.068;
  const fontSize = Math.round(baseFontSize * fontScale);

  const isKaraoke =
    caption.mode === "word" ||
    caption.mode === "pill" ||
    caption.mode === "box" ||
    caption.mode === "underline";

  const wordsPerChunk = isKaraoke
    ? isVertical
      ? 4
      : 5
    : isVertical
    ? 6
    : 8;

  let alignment = 2; // bottom-center
  const marginVPct = Math.max(3, Math.min(45, Number(cfg.marginVPct) || (isVertical ? 14 : 8)));
  let marginV = Math.round(height * (marginVPct / 100));
  let marginL = Math.round(width * 0.06);
  let marginR = Math.round(width * 0.06);

  if (caption.position === "top-center") {
    alignment = 8;
    marginV = Math.round(height * Math.max(0.06, marginVPct / 100));
  } else if (caption.position === "bottom-left" && !isVertical) {
    alignment = 1;
    marginR = Math.round(width * 0.32);
  } else if (caption.position === "bottom-right" && !isVertical) {
    alignment = 3;
    marginL = Math.round(width * 0.32);
  } else if (caption.position === "left-middle" && !isVertical) {
    alignment = 4;
    marginR = Math.round(width * 0.34);
  } else if (caption.position === "center-right" && !isVertical) {
    alignment = 6;
    marginL = Math.round(width * 0.32);
  }

  // CRITICAL CONTRAST FIX:
  // For pill/box karaoke, use a dark translucent backing box (#09090B) so BOTH white text AND
  // the vibrant highlightColor active word pop crisply with zero same-color collision!
  const isSolidBand =
    caption.mode === "band" ||
    caption.mode === "phrasebox" ||
    caption.mode === "glowband";
  const isBoxedKaraoke = caption.mode === "pill" || caption.mode === "box";
  const boxed = isSolidBand || isBoxedKaraoke || (cfg.boldBox && caption.mode === "plain");

  const primaryCol = hexToAssColor(caption.textColor || "#FFFFFF", "00");
  const secondaryCol = hexToAssColor(caption.highlightColor || "#FACC15", "00");
  const outlineCol = isSolidBand
    ? hexToAssColor(caption.highlightColor || "#0F172A", "18")
    : isBoxedKaraoke || boxed
    ? hexToAssColor("#09090B", "28")
    : hexToAssColor(caption.strokeColor || "#000000", "00");
  const backCol = hexToAssColor("#000000", "45");
  const borderStyle = boxed ? 3 : 1;
  const outlineSize = boxed
    ? Math.max(10, Math.round(fontSize * 0.24))
    : Math.max(4, Math.round(fontSize * 0.1));
  const shadowSize = boxed ? 0 : 3;

  const sourceSegments: TimedCaptionSegment[] =
    timedCaptions && timedCaptions.length > 0
      ? timedCaptions
      : scenes
          .filter((s) => (s.narration || "").trim().length > 0)
          .map((s) => ({
            startSec: s.startSec,
            endSec: s.endSec,
            text: (s.narration || "").trim(),
          }));

  const hasArabicOrUrdu = sourceSegments.some((s) => /[\u0600-\u06FF\u0750-\u077F]/.test(s.text || ""));
  const fontName = hasArabicOrUrdu ? "Noto Naskh Arabic" : "DejaVu Sans";

  const header = `[Script Info]
ScriptType: v4.00+
PlayResX: ${width}
PlayResY: ${height}
ScaledBorderAndShadow: yes
WrapStyle: 2

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Default,${fontName},${fontSize},${primaryCol},${secondaryCol},${outlineCol},${backCol},-1,0,0,0,100,100,0,0,${borderStyle},${outlineSize},${shadowSize},${alignment},${marginL},${marginR},${marginV},1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
`;

  const lines: string[] = [];
  const highlightTag = hexToAssColor(caption.highlightColor || "#FACC15", "00");
  const LEAD_SEC = 0.06;
  let lastEventEnd = 0;

  if (cfg.enabled) {
    for (const seg of sourceSegments) {
      const rawText = (seg.text || "").trim();
      if (!rawText) continue;
      const segStart = Math.max(lastEventEnd, Math.max(0, seg.startSec - LEAD_SEC));
      const segEnd = Math.max(segStart + 0.14, seg.endSec - LEAD_SEC * 0.35);
      const segDur = segEnd - segStart;

      const displayBase = caption.uppercase ? rawText.toUpperCase() : rawText;
      const chunks = splitCaptionChunks(displayBase, wordsPerChunk);
      if (chunks.length === 0) continue;

      const chunkWordLists = chunks.map((c) => c.split(/\s+/).filter(Boolean));
      const chunkWeights = chunkWordLists.map((ws) => ws.reduce((sum, w) => sum + wordSpeakWeight(w), 0));
      const totalSegWeight = chunkWeights.reduce((a, b) => a + b, 0) || 1;

      let cumChunkW = 0;
      for (let ci = 0; ci < chunks.length; ci++) {
        const cWords = chunkWordLists[ci];
        const cStart = segStart + (cumChunkW / totalSegWeight) * segDur;
        cumChunkW += chunkWeights[ci];
        const cEnd = ci === chunks.length - 1 ? segEnd : segStart + (cumChunkW / totalSegWeight) * segDur;
        const cDur = Math.max(0.08, cEnd - cStart);

        if (isKaraoke && cWords.length > 1) {
          const wWeights = cWords.map(wordSpeakWeight);
          const wTotal = wWeights.reduce((a, b) => a + b, 0) || 1;
          let cumW = 0;
          for (let wi = 0; wi < cWords.length; wi++) {
            const wStart = cStart + (cumW / wTotal) * cDur;
            cumW += wWeights[wi];
            const wEnd = wi === cWords.length - 1 ? cEnd : cStart + (cumW / wTotal) * cDur;
            const styledLine = cWords
              .map((w, idx) => {
                const safeW = escapeAssText(w);
                if (idx === wi) {
                  if (caption.mode === "underline") {
                    return `{\\u1\\c${highlightTag}\\b1}${safeW}{\\r}`;
                  }
                  return `{\\c${highlightTag}\\b1\\fscx106\\fscy106}${safeW}{\\r}`;
                }
                return safeW;
              })
              .join(" ");
            lines.push(
              `Dialogue: 0,${formatAssTime(wStart)},${formatAssTime(Math.max(wStart + 0.04, wEnd))},Default,,0,0,0,,${styledLine}`
            );
          }
        } else {
          lines.push(
            `Dialogue: 0,${formatAssTime(cStart)},${formatAssTime(Math.max(cStart + 0.06, cEnd))},Default,,0,0,0,,${escapeAssText(chunks[ci])}`
          );
        }

        lastEventEnd = Math.max(lastEventEnd, cEnd);
      }
    }
  }

  fs.writeFileSync(outAssPath, header + lines.join("\n") + "\n", "utf-8");
  return { assPath: outAssPath, cueCount: lines.length };
}

function escapeFilterPath(p: string): string {
  return p.replace(/\\/g, "/").replace(/:/g, "\\:").replace(/'/g, "\\'");
}

function escapeDrawtext(s: string): string {
  return s
    .replace(/[;\[\],'"\\]/g, "")
    .replace(/:/g, "\\:")
    .replace(/%/g, "\\%")
    .trim();
}

async function mergeSceneClips(
  sceneFiles: string[],
  scenes: SceneItem[],
  workDir: string,
  useCrossfade: boolean
): Promise<string> {
  const mergedBg = path.join(workDir, "merged_bg.mp4");

  // Smooth 0.55s xfade transitions for Nano Banana Pro 10s image stories (up to 20 scenes)
  if (useCrossfade && sceneFiles.length >= 2 && sceneFiles.length <= 20) {
    const fadeDur = 0.55;
    const args: string[] = ["-y", "-v", "error"];
    for (const f of sceneFiles) {
      args.push("-i", f);
    }
    const filterParts: string[] = [];
    let offset = Math.max(0.5, (scenes[0]?.durationSec || 10) - fadeDur);
    let prevLabel = "0:v";
    for (let i = 1; i < sceneFiles.length; i++) {
      const outLabel = i === sceneFiles.length - 1 ? "vxf" : `xf${i}`;
      filterParts.push(
        `[${prevLabel}][${i}:v]xfade=transition=fade:duration=${fadeDur}:offset=${offset.toFixed(2)}[${outLabel}]`
      );
      prevLabel = outLabel;
      const dur = Math.max(1.5, scenes[i]?.durationSec || 10);
      offset += Math.max(0.5, dur - fadeDur);
    }
    try {
      await runFfmpeg([
        ...args,
        "-filter_complex",
        filterParts.join(";"),
        "-map",
        `[${prevLabel}]`,
        "-an",
        "-c:v",
        "libx264",
        "-preset",
        "veryfast",
        "-crf",
        "21",
        "-pix_fmt",
        "yuv420p",
        "-movflags",
        "+faststart",
        mergedBg,
      ]);
      return mergedBg;
    } catch {
      // Fall back safely to fast concat below
    }
  }

  const concatListPath = path.join(workDir, "concat.txt");
  const listContent = sceneFiles
    .map((f) => `file '${f.replace(/\\/g, "/").replace(/'/g, "'\\''")}'`)
    .join("\n");
  fs.writeFileSync(concatListPath, listContent + "\n", "utf-8");

  await runFfmpeg([
    "-y",
    "-v",
    "error",
    "-f",
    "concat",
    "-safe",
    "0",
    "-i",
    concatListPath,
    "-c",
    "copy",
    mergedBg,
  ]);
  return mergedBg;
}

export async function renderFinalComposition(opts: {
  sceneFiles: string[];
  scenes: SceneItem[];
  timedCaptions?: TimedCaptionSegment[];
  captionConfig?: CaptionOverlayConfig;
  audioPath: string;
  totalDuration: number;
  styleId: number;
  captionId: string;
  waveform: WaveformDesign;
  voiceBar?: VoiceBarConfig;
  subscribeTemplateId?: string;
  subscribeCustomText?: string;
  useCrossfade?: boolean;
  aspectRatio: AspectRatio;
  quality: VideoQuality;
  characterPath?: string | null;
  channelName?: string;
  workDir: string;
  outputPath: string;
  onLog: (msg: string) => void;
  onProgress: (pct: number) => void;
}): Promise<void> {
  const { w: W, h: H } = getDimensions(opts.aspectRatio, opts.quality);
  const style = getStyleById(opts.styleId);
  const caption = getCaptionById(opts.captionId);
  const isVertical = H > W;

  opts.onLog(
    `${opts.useCrossfade ? "Blending" : "Concatenating"} ${opts.sceneFiles.length} verified scene clips (${W}x${H})...`
  );
  const mergedBg = await mergeSceneClips(
    opts.sceneFiles,
    opts.scenes,
    opts.workDir,
    Boolean(opts.useCrossfade)
  );
  opts.onProgress(22);

  // Build voice-locked ASS captions
  const assPath = path.join(opts.workDir, "captions.ass");
  const capRes = buildAssSubtitleFile(
    opts.scenes,
    caption,
    W,
    H,
    assPath,
    opts.timedCaptions,
    opts.captionConfig
  );
  opts.onLog(
    `Voice-synced captions prepared (${caption.name} · ${capRes.cueCount} dialogue cues burned into video).`
  );

  // Compose FFmpeg inputs & filter_complex
  const inputs: string[] = ["-stream_loop", "-1", "-i", mergedBg, "-i", opts.audioPath];
  const hasChar = Boolean(!style.faceless && opts.characterPath && fs.existsSync(opts.characterPath));
  let charInputIdx = -1;
  if (hasChar && opts.characterPath) {
    charInputIdx = 2;
    inputs.push("-loop", "1", "-framerate", "30", "-i", opts.characterPath);
  }

  const filters: string[] = [];
  let baseFilter = `[0:v]scale=${W}:${H}:force_original_aspect_ratio=increase,crop=${W}:${H},setsar=1`;
  if (style.darkBg) {
    baseFilter += ",eq=brightness=-0.20:saturation=0.90,vignette=PI/5";
  } else {
    baseFilter += ",eq=brightness=-0.06:contrast=1.04";
  }
  filters.push(`${baseFilter}[v0]`);

  let cur = "v0";
  let step = 0;

  // Niche visual framing (Newsroom top bar / Tactical Navy-Military header strip)
  if (style.hasNewsBanner) {
    const bh = Math.round(H * 0.055);
    const label = escapeDrawtext((opts.channelName || "BREAKING STORY REPORT").toUpperCase().slice(0, 38));
    step++;
    filters.push(
      `[${cur}]drawbox=x=0:y=0:w=${W}:h=${bh}:color=0x991B1B@0.92:t=fill,drawtext=font='DejaVu Sans':text='${label}':fontcolor=white:fontsize=${Math.round(
        bh * 0.54
      )}:x=${Math.round(W * 0.03)}:y=(${bh}-text_h)/2[v${step}]`
    );
    cur = `v${step}`;
  } else if (style.hasTacticalHud) {
    const bh = Math.round(H * 0.008);
    step++;
    filters.push(
      `[${cur}]drawbox=x=0:y=0:w=${W}:h=${bh}:color=0x0EA5E9@0.75:t=fill[v${step}]`
    );
    cur = `v${step}`;
  }

  // Character overlay positioning across 16:9 and 9:16 layouts
  if (hasChar && charInputIdx >= 0) {
    let cw = Math.round(W * 0.28);
    let ch = Math.round(H * 0.56);
    let ox = Math.round((W - cw) / 2);
    let oy = Math.round(H * 0.14);

    if (isVertical) {
      cw = Math.round(W * 0.44);
      ch = Math.round(H * 0.28);
      ox = Math.round((W - cw) / 2);
      oy = Math.round(H * 0.08);
    } else if (style.layoutType === "photo-card") {
      cw = Math.round(W * 0.64);
      ch = Math.round(H * 0.58);
      ox = Math.round((W - cw) / 2);
      oy = Math.round(H * 0.08);
    } else if (style.layoutType === "split-right") {
      cw = Math.round(W * 0.34);
      ch = H;
      ox = W - cw;
      oy = 0;
    } else if (style.layoutType === "split-left") {
      cw = Math.round(W * 0.3);
      ch = H;
      ox = 0;
      oy = 0;
    } else if (style.layoutType === "right-narrator") {
      cw = Math.round(W * 0.28);
      ch = Math.round(H * 0.62);
      ox = W - cw - Math.round(W * 0.03);
      oy = Math.round(H * 0.12);
    } else if (style.layoutType === "left-narrator") {
      cw = Math.round(W * 0.28);
      ch = Math.round(H * 0.62);
      ox = Math.round(W * 0.03);
      oy = Math.round(H * 0.14);
    } else if (style.layoutType === "top-portrait") {
      cw = Math.round(W * 0.26);
      ch = Math.round(H * 0.44);
      ox = Math.round((W - cw) / 2);
      oy = Math.round(H * 0.04);
    }

    filters.push(
      `[${charInputIdx}:v]scale=${cw}:${ch}:force_original_aspect_ratio=increase,crop=${cw}:${ch},format=rgba[char_img]`
    );
    step++;
    filters.push(`[${cur}][char_img]overlay=${ox}:${oy}[v${step}]`);
    cur = `v${step}`;
  }

  // Adjustable Voiceover Bar / Waveform Overlay
  const vb: VoiceBarConfig = {
    ...DEFAULT_VOICE_BAR,
    ...(opts.voiceBar || {}),
    design: opts.voiceBar?.design || opts.waveform || "style",
  };
  const resolvedWave = vb.design === "style" ? style.defaultWave : vb.design;
  if (resolvedWave !== "off") {
    const ww = Math.max(120, Math.round((W * Math.max(15, Math.min(92, vb.widthPct || 28))) / 100));
    const wh = Math.max(24, Math.round((H * Math.max(4, Math.min(18, vb.heightPct || 8))) / 100));
    let wx = Math.round((W * Math.max(0, Math.min(90, vb.xPct || 4))) / 100);
    let wy = Math.round((H * Math.max(0, Math.min(90, vb.yPct || 72))) / 100);

    if (vb.position === "bottom-left") {
      wx = Math.round(W * 0.04);
      wy = Math.round(H * 0.72);
    } else if (vb.position === "bottom-center") {
      wx = Math.round((W - ww) / 2);
      wy = Math.round(H * 0.73);
    } else if (vb.position === "bottom-right") {
      wx = Math.max(0, W - ww - Math.round(W * 0.04));
      wy = Math.round(H * 0.72);
    } else if (vb.position === "top-left") {
      wx = Math.round(W * 0.04);
      wy = Math.round(H * 0.12);
    } else if (vb.position === "top-center") {
      wx = Math.round((W - ww) / 2);
      wy = Math.round(H * 0.1);
    } else if (vb.position === "top-right") {
      wx = Math.max(0, W - ww - Math.round(W * 0.04));
      wy = Math.round(H * 0.12);
    }
    wx = Math.max(0, Math.min(W - ww, wx));
    wy = Math.max(0, Math.min(H - wh, wy));

    const waveHex =
      vb.color && /^#[0-9a-fA-F]{6}$/.test(vb.color)
        ? vb.color
        : resolvedWave === "gradient"
        ? "#38BDF8"
        : resolvedWave === "dotted"
        ? "#FACC15"
        : "#FFFFFF";
    const waveColor = hexToFfmpegColor(waveHex, vb.opacity || 0.9);
    const waveMode =
      resolvedWave === "line" ? "line" : resolvedWave === "dotted" ? "point" : "cline";

    if (vb.bgEnabled) {
      const pad = 8;
      const bx = Math.max(0, wx - pad);
      const by = Math.max(0, wy - pad);
      const bw = Math.min(W - bx, ww + pad * 2);
      const bh = Math.min(H - by, wh + pad * 2);
      step++;
      filters.push(
        `[${cur}]drawbox=x=${bx}:y=${by}:w=${bw}:h=${bh}:color=0x09090B@0.58:t=fill[v${step}]`
      );
      cur = `v${step}`;
    }

    filters.push(
      `[1:a]showwaves=s=${ww}x${wh}:mode=${waveMode}:rate=30:colors=${waveColor},format=rgba[wave]`
    );
    step++;
    filters.push(`[${cur}][wave]overlay=${wx}:${wy}[v${step}]`);
    cur = `v${step}`;
  }

  // Subscribe Overlay Template (14 Templates)
  const resolvedSubId =
    opts.subscribeTemplateId && opts.subscribeTemplateId !== "style"
      ? opts.subscribeTemplateId
      : style.defaultSubscribeId || "none";
  const subTpl = getSubscribeTemplateById(resolvedSubId);
  if (subTpl && subTpl.id !== "none") {
    const mainText = escapeDrawtext(
      (opts.subscribeCustomText?.trim() || subTpl.label || "SUBSCRIBE").slice(0, 40)
    );
    const subText = escapeDrawtext((subTpl.subLabel || opts.channelName || "").slice(0, 28));
    const fullText = subText && !subTpl.isTicker ? `${mainText}  |  ${subText}` : mainText;
    const fontSz = Math.max(16, Math.round((isVertical ? W : H) * (subTpl.isTicker ? 0.028 : 0.03)));
    const boxH = Math.round(fontSz * 2.15);
    const boxW = subTpl.isTicker
      ? W
      : Math.min(Math.round(W * 0.72), Math.max(Math.round(W * 0.24), Math.round(fullText.length * fontSz * 0.62 + 48)));

    const padX = Math.round(W * 0.03);
    const padY = Math.round(H * (style.hasNewsBanner ? 0.075 : 0.035));
    let sx = padX;
    let sy = padY;
    if (subTpl.isTicker) {
      sx = 0;
      sy = style.hasNewsBanner ? Math.round(H * 0.056) : 0;
    } else if (subTpl.position === "top-right") {
      sx = W - boxW - padX;
      sy = padY;
    } else if (subTpl.position === "top-center") {
      sx = Math.round((W - boxW) / 2);
      sy = padY;
    } else if (subTpl.position === "bottom-left") {
      sx = padX;
      sy = H - boxH - Math.round(H * 0.16);
    } else if (subTpl.position === "bottom-right") {
      sx = W - boxW - padX;
      sy = H - boxH - Math.round(H * 0.16);
    } else if (subTpl.position === "bottom-center") {
      sx = Math.round((W - boxW) / 2);
      sy = H - boxH - Math.round(H * 0.16);
    }

    const bgCol = hexToFfmpegColor(subTpl.bgHex, 0.92);
    const accCol = hexToFfmpegColor(subTpl.accentHex, 1.0);
    const txtCol = hexToFfmpegColor(subTpl.textHex, 1.0);
    const stripeW = subTpl.isTicker ? 0 : Math.max(6, Math.round(boxH * 0.16));

    step++;
    const drawParts = [
      `drawbox=x=${sx}:y=${sy}:w=${boxW}:h=${boxH}:color=${bgCol}:t=fill`,
    ];
    if (stripeW > 0) {
      drawParts.push(`drawbox=x=${sx}:y=${sy}:w=${stripeW}:h=${boxH}:color=${accCol}:t=fill`);
    }
    drawParts.push(
      `drawtext=font='DejaVu Sans':text='${fullText}':fontcolor=${txtCol}:fontsize=${fontSz}:x=${sx}+(${boxW}-text_w)/2+${Math.round(
        stripeW / 2
      )}:y=${sy}+(${boxH}-text_h)/2`
    );
    filters.push(`[${cur}]${drawParts.join(",")}[v${step}]`);
    cur = `v${step}`;
  }

  // Optional channel plate for Style 7
  if (style.hasChannelPlate && opts.channelName?.trim()) {
    const safePlate = escapeDrawtext(opts.channelName.trim().slice(0, 32));
    const px = isVertical ? Math.round(W * 0.15) : Math.round(W * 0.66);
    const py = isVertical ? Math.round(H * 0.39) : Math.round(H * 0.62);
    const pw = isVertical ? Math.round(W * 0.7) : Math.round(W * 0.3);
    const ph = Math.round(H * 0.075);
    step++;
    filters.push(
      `[${cur}]drawbox=x=${px}:y=${py}:w=${pw}:h=${ph}:color=0x1e293b@0.88:t=fill,drawtext=font='DejaVu Sans':text='${safePlate}':fontcolor=white:fontsize=${Math.round(
        ph * 0.48
      )}:x=${px}+(${pw}-text_w)/2:y=${py}+(${ph}-text_h)/2[v${step}]`
    );
    cur = `v${step}`;
  }

  // Burn in voice-locked ASS subtitles on top of every visual layer
  if (capRes.cueCount > 0) {
    step++;
    filters.push(`[${cur}]ass=filename='${escapeFilterPath(assPath)}'[v${step}]`);
    cur = `v${step}`;
  }

  const preset = opts.quality === "final" ? "medium" : "veryfast";
  const crf = opts.quality === "final" ? "18" : "21";

  opts.onLog(`Rendering final MP4 (${W}x${H}, ${opts.quality === "final" ? "1080p High" : "720p Fast"})...`);

  await runFfmpeg(
    [
      "-y",
      "-v",
      "error",
      ...inputs,
      "-filter_complex",
      filters.join(";"),
      "-map",
      `[${cur}]`,
      "-map",
      "1:a",
      "-t",
      opts.totalDuration.toFixed(2),
      "-c:v",
      "libx264",
      "-preset",
      preset,
      "-crf",
      crf,
      "-pix_fmt",
      "yuv420p",
      "-movflags",
      "+faststart",
      "-c:a",
      "aac",
      "-b:a",
      "192k",
      "-progress",
      "pipe:1",
      opts.outputPath,
    ],
    (sec) => {
      const pct = Math.min(98, 24 + Math.round((sec / Math.max(1, opts.totalDuration)) * 74));
      opts.onProgress(pct);
    }
  );
  opts.onProgress(100);
  opts.onLog("Render complete — MP4 ready for streaming and download.");
}

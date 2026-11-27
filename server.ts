import "dotenv/config";
import express from "express";
import fs from "fs";
import os from "os";
import path from "path";
import crypto from "crypto";
import multer from "multer";
import { createServer as createViteServer } from "vite";
import {
  CAPTION_TEMPLATES,
  DEFAULT_CAPTION_OVERLAY,
  DEFAULT_ELEVEN_VOICES,
  DEFAULT_VOICE_BAR,
  SUBSCRIBE_TEMPLATES,
  VIDEO_STYLES,
  WAVEFORM_OPTIONS,
  getStyleById,
  type AspectRatio,
  type BackgroundMode,
  type CaptionMode,
  type CaptionOverlayConfig,
  type DownloadMetricRecord,
  type PremiumStockSource,
  type RenderJob,
  type SceneItem,
  type StockCandidate,
  type VideoBlueprint,
  type VideoQuality,
  type VoiceBarConfig,
  type WaveformDesign,
} from "./src/shared/catalog.js";
import {
  alignCaptionsToAudio,
  chatWithDirector,
  planScenesFromScript,
  sanitizeVisualQuery,
  transcribeAudioFile,
} from "./server/geminiService.js";
import {
  UsedStockRegistry,
  downloadAndVerifyVideo,
  downloadImageToFile,
  getAvailableProviders,
  getPinterestConfigPublic,
  importPinterestPinUrl,
  initPinterestConfig,
  searchStockImages,
  searchStockVideos,
  updatePinterestConfig,
} from "./server/stockService.js";
import { ElevenOfficialPoolService } from "./server/elevenOfficialService.js";
import {
  detectSpeechSegments,
  distributeTextAcrossSpeechSegments,
  getDimensions,
  probeMediaDuration,
  renderFinalComposition,
  renderSceneClip,
  type TimedCaptionSegment,
} from "./server/renderService.js";

const ROOT_DIR = process.cwd();
const WORKSPACE_DIR = path.resolve(ROOT_DIR, "workspace_data");
// Store heavy runtime video/audio files in os.tmpdir() so the app directory stays < 250 MB for publishing
const RUNTIME_MEDIA_DIR = path.join(os.tmpdir(), "shabeer_studio_media");
const OUTPUTS_DIR = path.join(RUNTIME_MEDIA_DIR, "outputs");
const STOCK_DIR = path.join(RUNTIME_MEDIA_DIR, "stock");
const CHARS_DIR = path.join(WORKSPACE_DIR, "characters");
const VOICES_DIR = path.join(RUNTIME_MEDIA_DIR, "voices");
const UPLOADS_DIR = path.join(RUNTIME_MEDIA_DIR, "uploads");
const JOBS_DIR = path.join(RUNTIME_MEDIA_DIR, "jobs");
const JOBS_INDEX_FILE = path.join(RUNTIME_MEDIA_DIR, "jobs.json");
const DOWNLOAD_METRICS_FILE = path.join(WORKSPACE_DIR, "download_metrics.json");
const ADMIN_PASSWORD = (process.env.STUDIO_ADMIN_PASSWORD || "SHABEER2026").trim();

for (const dir of [
  WORKSPACE_DIR,
  RUNTIME_MEDIA_DIR,
  OUTPUTS_DIR,
  STOCK_DIR,
  CHARS_DIR,
  VOICES_DIR,
  UPLOADS_DIR,
  JOBS_DIR,
]) {
  fs.mkdirSync(dir, { recursive: true });
}

initPinterestConfig(WORKSPACE_DIR);
const usedRegistry = new UsedStockRegistry(WORKSPACE_DIR);
const elevenPool = new ElevenOfficialPoolService(WORKSPACE_DIR);
const MAX_CONCURRENT = 5;
const MAX_TOTAL_QUEUE = 15;

interface InternalJob extends RenderJob {
  _audioPath?: string;
  _characterPath?: string | null;
  _bgMode?: BackgroundMode;
  _selectedStockPath?: string | null;
  _sceneFiles?: string[];
  _pendingStockUrls?: string[];
  _script?: string;
  _autoTheme?: string;
  _sceneSeconds?: number;
  _autoRender?: boolean;
  _prioritizePinterest?: boolean;
  _premiumStockSources?: PremiumStockSource[];
  _personalElevenToken?: string;
  _preplannedScenes?: VideoBlueprint["scenes"];
  _timedCaptions?: TimedCaptionSegment[];
}

const jobs = new Map<string, InternalJob>();
let activeWorkers = 0;
const pendingQueue: Array<() => Promise<void>> = [];

function loadPersistedJobs() {
  try {
    if (!fs.existsSync(JOBS_INDEX_FILE)) return;
    const raw = JSON.parse(fs.readFileSync(JOBS_INDEX_FILE, "utf-8")) as InternalJob[];
    for (const item of raw) {
      if (item.state === "preparing" || item.state === "rendering" || item.state === "queued") {
        item.state = "error";
        item.error = "Server restarted while this job was running. Please start again.";
      }
      if (item.state === "done" && item.outputFile && !fs.existsSync(path.join(OUTPUTS_DIR, item.outputFile))) {
        continue;
      }
      jobs.set(item.id, item);
    }
  } catch {
    // ignore corrupt history file
  }
}

function persistJobs() {
  try {
    const list = [...jobs.values()]
      .sort((a, b) => b.createdAt - a.createdAt)
      .slice(0, 100)
      .map((j) => {
        const clone: Record<string, unknown> = { ...j };
        delete clone._preplannedScenes;
        return clone;
      });
    fs.writeFileSync(JOBS_INDEX_FILE, JSON.stringify(list, null, 2), "utf-8");
  } catch {
    // non-fatal
  }
}

let downloadMetrics: DownloadMetricRecord[] = [];

function loadDownloadMetrics() {
  try {
    if (!fs.existsSync(DOWNLOAD_METRICS_FILE)) return;
    const parsed = JSON.parse(fs.readFileSync(DOWNLOAD_METRICS_FILE, "utf-8"));
    if (Array.isArray(parsed)) {
      downloadMetrics = parsed.slice(0, 500);
    }
  } catch {
    downloadMetrics = [];
  }
}

function persistDownloadMetrics() {
  try {
    fs.writeFileSync(
      DOWNLOAD_METRICS_FILE,
      JSON.stringify(downloadMetrics.slice(0, 500), null, 2),
      "utf-8"
    );
  } catch {
    // non-fatal
  }
}

loadPersistedJobs();
loadDownloadMetrics();

function publicJob(j: InternalJob): RenderJob {
  return {
    id: j.id,
    title: j.title,
    kind: j.kind,
    state: j.state,
    progress: j.progress,
    stage: j.stage,
    aspectRatio: j.aspectRatio,
    quality: j.quality,
    styleId: j.styleId,
    captionId: j.captionId,
    captionMode: j.captionMode,
    captionConfig: j.captionConfig || DEFAULT_CAPTION_OVERLAY,
    waveform: j.waveform,
    voiceBar: j.voiceBar || { ...DEFAULT_VOICE_BAR, design: j.waveform || "style" },
    subscribeTemplateId: j.subscribeTemplateId || "none",
    subscribeCustomText: j.subscribeCustomText || "",
    bgMode: j._bgMode || "auto",
    voiceEngine: "eleven_official",
    elevenVoiceId: j.elevenVoiceId || DEFAULT_ELEVEN_VOICES[0].voiceId,
    channelName: j.channelName,
    audioFile: j.audioFile,
    outputFile: j.outputFile,
    error: j.error,
    logs: j.logs.slice(-60),
    scenes: j.scenes,
    timedCaptions: j._timedCaptions || [],
    createdAt: j.createdAt,
    updatedAt: j.updatedAt,
    approved: j.approved,
    prepDurationSec: j.prepDurationSec,
    renderDurationSec: j.renderDurationSec,
    totalRenderDurationSec: j.totalRenderDurationSec,
    outputSizeBytes: j.outputSizeBytes,
  };
}

function addJobLog(job: InternalJob, msg: string) {
  const ts = new Date().toLocaleTimeString("en-US", { hour12: false });
  job.logs.push(`[${ts}] ${msg}`);
  job.updatedAt = Date.now();
}

function countActiveJobs(): number {
  let c = 0;
  for (const j of jobs.values()) {
    if (j.state === "queued" || j.state === "preparing" || j.state === "rendering") c++;
  }
  return c;
}

function enqueueTask(fn: () => Promise<void>) {
  pendingQueue.push(fn);
  pumpQueue();
}

function pumpQueue() {
  while (activeWorkers < MAX_CONCURRENT && pendingQueue.length > 0) {
    const task = pendingQueue.shift();
    if (!task) break;
    activeWorkers++;
    task()
      .catch(() => {})
      .finally(() => {
        activeWorkers--;
        persistJobs();
        pumpQueue();
      });
  }
}

function sanitizeFilename(raw: string, fallback = "video"): string {
  const cleaned = (raw || "")
    .replace(/[^a-zA-Z0-9_-]+/g, "_")
    .replace(/_+/g, "_")
    .replace(/^_|_$/g, "")
    .slice(0, 56);
  return cleaned || fallback;
}

function resolveInDir(baseDir: string, fileName: string): string | null {
  if (!fileName || fileName.includes("/") || fileName.includes("\\") || fileName.includes("..")) {
    return null;
  }
  const resolved = path.resolve(baseDir, fileName);
  if (!resolved.startsWith(baseDir + path.sep)) return null;
  return resolved;
}

function listAssets(dir: string, urlPrefix: string, exts: string[]) {
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .filter((f) => exts.some((ext) => f.toLowerCase().endsWith(ext)))
    .map((name) => {
      const stat = fs.statSync(path.join(dir, name));
      return {
        name,
        url: `${urlPrefix}/${encodeURIComponent(name)}`,
        sizeBytes: stat.size,
        createdAt: stat.mtimeMs,
      };
    })
    .sort((a, b) => b.createdAt - a.createdAt);
}

const checksumCache = new Map<string, { mtimeMs: number; sizeBytes: number; sha256: string }>();

async function getFileMetaWithSha256(filePath: string): Promise<{
  fileName: string;
  sizeBytes: number;
  sha256: string;
  etag: string;
  acceptRanges: boolean;
}> {
  const stat = fs.statSync(filePath);
  const cached = checksumCache.get(filePath);
  let sha256 = "";
  if (cached && cached.mtimeMs === stat.mtimeMs && cached.sizeBytes === stat.size) {
    sha256 = cached.sha256;
  } else {
    sha256 = await new Promise<string>((resolve, reject) => {
      const hash = crypto.createHash("sha256");
      const rs = fs.createReadStream(filePath);
      rs.on("data", (chunk) => hash.update(chunk));
      rs.on("end", () => resolve(hash.digest("hex")));
      rs.on("error", reject);
    });
    if (checksumCache.size > 200) {
      const firstKey = checksumCache.keys().next().value;
      if (firstKey) checksumCache.delete(firstKey);
    }
    checksumCache.set(filePath, { mtimeMs: stat.mtimeMs, sizeBytes: stat.size, sha256 });
  }
  return {
    fileName: path.basename(filePath),
    sizeBytes: stat.size,
    sha256,
    etag: `"${sha256.slice(0, 24)}"`,
    acceptRanges: true,
  };
}

function streamMediaFile(
  req: express.Request,
  res: express.Response,
  filePath: string,
  mimeType: string,
  forceDownloadName?: string
) {
  if (!fs.existsSync(filePath)) {
    res.status(404).json({ error: "Media file not found." });
    return;
  }
  const stat = fs.statSync(filePath);
  const total = stat.size;
  const etag = `W/"${stat.size}-${Math.floor(stat.mtimeMs)}"`;

  if (forceDownloadName) {
    res.setHeader(
      "Content-Disposition",
      `attachment; filename="${sanitizeFilename(forceDownloadName, "video")}${path.extname(filePath)}"`
    );
  }
  res.setHeader("Accept-Ranges", "bytes");
  res.setHeader("Cache-Control", "no-transform");
  res.setHeader("ETag", etag);
  res.setHeader("Content-Type", mimeType);
  res.setHeader("Access-Control-Expose-Headers", "Content-Length, Content-Range, Accept-Ranges, ETag");

  const pipeStreamSafely = (stream: fs.ReadStream) => {
    req.on("close", () => {
      if (!stream.destroyed) stream.destroy();
    });
    stream.on("error", () => {
      if (!res.headersSent) {
        res.status(500).json({ error: "Error reading media file." });
      } else {
        res.end();
      }
    });
    stream.pipe(res);
  };

  const range = req.headers.range;
  if (range) {
    const match = /bytes=(\d+)-(\d*)/.exec(range);
    if (match) {
      const start = parseInt(match[1], 10);
      const end = match[2] ? Math.min(total - 1, parseInt(match[2], 10)) : total - 1;
      if (start >= total || start > end) {
        res.status(416).setHeader("Content-Range", `bytes */${total}`).end();
        return;
      }
      res.status(206);
      res.setHeader("Content-Range", `bytes ${start}-${end}/${total}`);
      res.setHeader("Content-Length", String(end - start + 1));
      pipeStreamSafely(fs.createReadStream(filePath, { start, end }));
      return;
    }
  }

  res.status(200);
  res.setHeader("Content-Length", String(total));
  pipeStreamSafely(fs.createReadStream(filePath));
}

async function prepareScenesForJob(job: InternalJob) {
  const prepStartedAt = Date.now();
  const jobDir = path.join(JOBS_DIR, job.id);
  const scenesDir = path.join(jobDir, "scenes");
  fs.mkdirSync(scenesDir, { recursive: true });

  job.state = "preparing";
  job.stage = "Preparing audio";
  job.progress = 4;
  persistJobs();

  // Step 1: Resolve Audio + Exact Voice-Synced Captions
  let scriptText = (job._script || "").trim();
  let audioPath = job._audioPath;
  const usedUploadedAudio = Boolean(audioPath && fs.existsSync(audioPath));

  if (usedUploadedAudio) {
    // Never mix stale script textbox content into an uploaded narration audio
    scriptText = "";
    addJobLog(job, "Using uploaded voiceover audio. Detecting speech & syncing captions...");
    job.stage = "Syncing captions to voice";
    job.progress = 12;
  } else {
    if (!scriptText) {
      throw new Error("Please enter a script or upload an audio file.");
    }
    const targetVoiceId = job.elevenVoiceId || DEFAULT_ELEVEN_VOICES[0].voiceId;
    audioPath = path.join(jobDir, "voiceover.mp3");
    const customToken = (job._personalElevenToken || "").trim();
    addJobLog(
      job,
      customToken
        ? `Generating voiceover via your Personal ElevenLabsOfficial Account (Voice ID: ${targetVoiceId})...`
        : `Generating voiceover via ElevenLabsOfficial Pool (Voice ID: ${targetVoiceId})...`
    );
    job.stage = "Generating ElevenLabsOfficial voiceover";
    const res = await elevenPool.generateSpeechMp3({
      text: scriptText,
      voiceId: targetVoiceId,
      outPath: audioPath,
      customAccountToken: customToken || undefined,
      onLog: (m) => addJobLog(job, m),
      onProgress: (cur, tot) => {
        job.progress = 5 + Math.round((cur / Math.max(1, tot)) * 16);
      },
    });
    addJobLog(job, `Voiceover generated successfully via "${res.accountUsed}".`);
  }

  job._audioPath = audioPath;
  job.audioFile = `/api/media/previews/${job.id}/${encodeURIComponent(path.basename(audioPath!))}`;
  const totalDur = (await probeMediaDuration(audioPath!)) || Math.max(10, scriptText.split(/\s+/).length / 2.3);
  addJobLog(job, `Audio duration verified: ${totalDur.toFixed(1)}s.`);

  // Step 1B: Waveform speech-interval detection + exact acoustic caption locking
  job.stage = "Syncing captions to voice waveform";
  job.progress = 20;
  const speechSegments = await detectSpeechSegments(audioPath!, totalDur);
  addJobLog(job, `Detected ${speechSegments.length} spoken waveform segments in audio.`);

  let timedCaptions: TimedCaptionSegment[] = [];
  if (!usedUploadedAudio && scriptText) {
    // Script mode: we already have the 100% exact spoken script — lock it directly onto real speech intervals!
    timedCaptions = distributeTextAcrossSpeechSegments(scriptText, speechSegments);
    addJobLog(job, `Locked ${timedCaptions.length} exact script caption cues to spoken audio waveform.`);
  } else {
    timedCaptions = await alignCaptionsToAudio({
      audioPath: audioPath!,
      speechSegments,
      workDir: jobDir,
      onProgress: (done, total) => {
        job.progress = 20 + Math.round((done / Math.max(1, total)) * 10);
        job.stage = `Syncing captions (${done}/${total} blocks)`;
        job.updatedAt = Date.now();
      },
    });

    if (timedCaptions.length > 0) {
      scriptText = timedCaptions.map((c) => c.text).join(" ").trim();
      addJobLog(job, `Aligned & transcribed ${scriptText.split(/\s+/).length} words directly to audio waveform.`);
    } else {
      const ext = path.extname(audioPath!).toLowerCase();
      const mime =
        ext === ".wav" ? "audio/wav" : ext === ".webm" ? "audio/webm" : ext === ".m4a" ? "audio/mp4" : "audio/mpeg";
      try {
        scriptText = await transcribeAudioFile(audioPath!, mime);
      } catch (err) {
        addJobLog(
          job,
          `Transcription warning: ${err instanceof Error ? err.message.slice(0, 120) : "retry"}`
        );
        scriptText = "";
      }
      if (scriptText) {
        timedCaptions = distributeTextAcrossSpeechSegments(scriptText, speechSegments);
        addJobLog(job, `Transcribed ${scriptText.split(/\s+/).length} words and mapped onto spoken waveform intervals.`);
      } else {
        scriptText = job.title || job._autoTheme || "Cinematic story narration";
        timedCaptions = distributeTextAcrossSpeechSegments(scriptText, speechSegments);
        addJobLog(job, "No clear speech detected in audio; using title cue until edited in Pro Editor.");
      }
    }
  }

  job._script = scriptText;
  job._timedCaptions = timedCaptions;
  job.progress = 31;

  // Step 2: Plan Scenes with Gemini AI (Matchstock Media Videos OR 10s HD Image Slideshow)
  const styleSpec = getStyleById(job.styleId);
  const isImagesMode = job._bgMode === "images_10s";
  const targetSec = job._sceneSeconds || 10;
  job.stage = isImagesMode ? "Planning 10s HD image scenes" : "Planning word-matched video scenes";
  let planned = job._preplannedScenes && job._preplannedScenes.length > 0 ? job._preplannedScenes : null;
  if (!planned) {
    addJobLog(
      job,
      isImagesMode
        ? `Planning ${targetSec}s HD Image Slideshow beats (Zoom In / Zoom Out) with Gemini AI...`
        : `Planning word-locked Matchstock Video scenes (${styleSpec.category}) with Gemini AI...`
    );
    planned = await planScenesFromScript(
      scriptText,
      targetSec,
      job._autoTheme || styleSpec.defaultThemeHint,
      totalDur,
      styleSpec.category
    );
  } else {
    addJobLog(job, `Using ${planned.length} AI Director blueprint scenes.`);
  }

  // Normalize scene timestamps proportionally (for 10s Image Slideshow, lock evenly to exact ~10s intervals)
  const boundaries: number[] = [0];
  if (isImagesMode && planned.length > 1) {
    const exactStep = totalDur / planned.length;
    for (let i = 1; i < planned.length; i++) {
      boundaries.push(Number((exactStep * i).toFixed(2)));
    }
  } else {
    const weights = planned.map((s) => Math.max(1, s.narration.trim().length || s.durationSec * 12));
    const sumWeights = weights.reduce((a, b) => a + b, 0) || 1;
    let cumW = 0;
    for (let i = 0; i < planned.length - 1; i++) {
      cumW += weights[i];
      let idealCut = (cumW / sumWeights) * totalDur;
      if (timedCaptions.length > 1) {
        let bestSnap = idealCut;
        let bestDist = 1.25;
        for (const tc of timedCaptions) {
          const d = Math.abs(tc.endSec - idealCut);
          if (d < bestDist && tc.endSec > boundaries[boundaries.length - 1] + 1.5 && tc.endSec < totalDur - 1.5) {
            bestDist = d;
            bestSnap = tc.endSec;
          }
        }
        idealCut = bestSnap;
      }
      const minCut = boundaries[boundaries.length - 1] + 1.5;
      const maxCut = totalDur - 1.5 * (planned.length - 1 - i);
      boundaries.push(Number(Math.max(minCut, Math.min(maxCut, idealCut)).toFixed(2)));
    }
  }
  boundaries.push(Number(totalDur.toFixed(2)));

  const timedPlans = planned.map((sc, idx) => {
    const st = boundaries[idx];
    const en = boundaries[idx + 1];
    return { ...sc, startSec: st, endSec: en, durationSec: Number(Math.max(1.5, en - st).toFixed(2)) };
  });

  // Step 3: Render 10s HD Image Slideshow (Zoom In/Out) OR Fetch Matchstock Videos (Steady, Zero Effects)
  const { w, h } = getDimensions(job.aspectRatio, job.quality);
  const sceneItems: SceneItem[] = [];
  const sceneFiles: string[] = [];
  const sessionUsed = new Set<string>();

  for (let i = 0; i < timedPlans.length; i++) {
    const tp = timedPlans[i];
    job.stage = isImagesMode
      ? `Matching HD image ${i + 1} of ${timedPlans.length} (Zoom ${i % 2 === 0 ? "In" : "Out"})`
      : `Matching video scene ${i + 1} of ${timedPlans.length}`;
    job.progress = 33 + Math.round(((i + 0.5) / timedPlans.length) * 61);

    const segName = `scene_${String(i + 1).padStart(3, "0")}.mp4`;
    const segPath = path.join(scenesDir, segName);
    let chosenCandidate: StockCandidate | null = null;
    let candidates: StockCandidate[] = [];
    let isFallback = false;
    let isAiImage = false;

    // Mode A: Single Saved/Uploaded Clip
    if (
      (job._bgMode === "stock" || job._bgMode === "uploaded") &&
      job._selectedStockPath &&
      fs.existsSync(job._selectedStockPath)
    ) {
      await renderSceneClip({
        sourceVideoPath: job._selectedStockPath,
        rootDir: ROOT_DIR,
        sceneIndex: i,
        mood: tp.mood,
        durationSec: tp.durationSec,
        width: w,
        height: h,
        outputPath: segPath,
      });
      sceneItems.push({
        index: i,
        startSec: tp.startSec,
        endSec: tp.endSec,
        durationSec: tp.durationSec,
        narration: tp.narration,
        primaryQuery: tp.primaryQuery,
        backupQuery: tp.backupQuery,
        imagePrompt: tp.imagePrompt,
        mood: tp.mood,
        provider: "Library",
        clipTitle: path.basename(job._selectedStockPath),
        clipUrl: "",
        previewFile: `/api/media/previews/${job.id}/scenes/${segName}?v=${Date.now()}`,
        width: w,
        height: h,
        isFallback: false,
        candidates: [],
      });
      sceneFiles.push(segPath);
      continue;
    }

    // Mode B: 100% Free 10-Second HD Image Slideshow (Pinterest + Pixabay HD Photos + Smooth Zoom In / Zoom Out)
    if (isImagesMode) {
      const prioritizePin = job._prioritizePinterest !== false;
      const zoomEffect = i % 2 === 0 ? "zoom_in" : "zoom_out";
      const shortPrimary = tp.primaryQuery.split(/\s+/).slice(0, 2).join(" ");
      const queriesToTry = Array.from(
        new Set(
          [
            tp.primaryQuery,
            tp.backupQuery,
            shortPrimary,
            job._autoTheme || styleSpec.defaultThemeHint || "cinematic moody scene",
          ].filter(Boolean)
        )
      );

      let imgCandidates: StockCandidate[] = [];
      let renderedImg = false;

      for (const q of queriesToTry) {
        if (renderedImg) break;
        const imgSearch = await searchStockImages(q, prioritizePin, job.aspectRatio);
        if (imgSearch.items.length === 0) continue;
        if (imgCandidates.length === 0) imgCandidates = imgSearch.items.slice(0, 12);

        for (const cand of imgSearch.items.slice(0, 10)) {
          if (sessionUsed.has(cand.url) || usedRegistry.has(cand.url)) continue;
          const imgPath = path.join(scenesDir, `slide_${String(i + 1).padStart(3, "0")}.img`);
          try {
            await downloadImageToFile(cand.url, imgPath);
            await renderSceneClip({
              sourceImagePath: imgPath,
              imageEffect: zoomEffect,
              rootDir: ROOT_DIR,
              sceneIndex: i,
              mood: tp.mood,
              durationSec: tp.durationSec,
              width: w,
              height: h,
              outputPath: segPath,
            });
            fs.rmSync(imgPath, { force: true });
            sessionUsed.add(cand.url);
            chosenCandidate = cand;
            renderedImg = true;
            addJobLog(
              job,
              `Scene ${i + 1}/${timedPlans.length} (${tp.durationSec.toFixed(1)}s): Matched HD photo from ${cand.provider} (Smooth ${zoomEffect === "zoom_in" ? "Zoom In" : "Zoom Out"}) — "${q}"`
            );
            break;
          } catch {
            fs.rmSync(imgPath, { force: true });
          }
        }
      }

      if (!renderedImg) {
        isFallback = true;
        await renderSceneClip({
          imageEffect: zoomEffect,
          rootDir: ROOT_DIR,
          sceneIndex: i,
          mood: tp.mood,
          durationSec: tp.durationSec,
          width: w,
          height: h,
          outputPath: segPath,
        });
        addJobLog(
          job,
          `Scene ${i + 1}/${timedPlans.length} (${tp.durationSec.toFixed(1)}s): Rendered studio backdrop with Smooth ${zoomEffect === "zoom_in" ? "Zoom In" : "Zoom Out"}.`
        );
      }

      sceneItems.push({
        index: i,
        startSec: tp.startSec,
        endSec: tp.endSec,
        durationSec: tp.durationSec,
        narration: tp.narration,
        primaryQuery: tp.primaryQuery,
        backupQuery: tp.backupQuery,
        imagePrompt: tp.imagePrompt,
        mood: tp.mood,
        provider: chosenCandidate?.provider || "Studio Backdrop",
        clipTitle: chosenCandidate?.title || `HD Image #${i + 1} (${zoomEffect === "zoom_in" ? "Zoom In" : "Zoom Out"})`,
        clipUrl: chosenCandidate?.url || "",
        previewFile: `/api/media/previews/${job.id}/scenes/${segName}?v=${Date.now()}`,
        width: chosenCandidate?.width || w,
        height: chosenCandidate?.height || h,
        isFallback,
        isAiImage: false,
        candidates: imgCandidates,
      });
      sceneFiles.push(segPath);
      continue;
    }

    // Mode C: Matchstock Media (Real Steady Videos ONLY — Pinterest Videos + Premium Stock + Pixabay + Wikimedia, ZERO zoom/shake)
    let renderedFromStock = false;
    const queriesToTry = [tp.primaryQuery, tp.backupQuery].filter(Boolean);
    const prioritizePin = job._prioritizePinterest !== false;
    const premiumSources = job._premiumStockSources || [];

    // Step 3A: If Pinterest priority is enabled, search live Pinterest REAL VIDEOS ONLY (videosOnly = true)
    if (prioritizePin) {
      for (const q of queriesToTry) {
        const pinSearch = await searchStockVideos(q, "Pinterest", true, true);
        if (pinSearch.items.length > 0) {
          candidates = pinSearch.items.slice(0, 10);
          break;
        }
      }
      for (const cand of candidates) {
        if (sessionUsed.has(cand.url) || usedRegistry.has(cand.url)) continue;
        const rawPath = path.join(scenesDir, `raw_pin_${String(i + 1).padStart(3, "0")}.mp4`);
        try {
          await downloadAndVerifyVideo(cand.url, rawPath);
          await renderSceneClip({
            sourceVideoPath: rawPath,
            rootDir: ROOT_DIR,
            sceneIndex: i,
            mood: tp.mood,
            durationSec: tp.durationSec,
            width: w,
            height: h,
            outputPath: segPath,
          });
          fs.rmSync(rawPath, { force: true });
          sessionUsed.add(cand.url);
          chosenCandidate = cand;
          renderedFromStock = true;
          addJobLog(
            job,
            `Scene ${i + 1}/${timedPlans.length}: Matched steady video from Pinterest — "${tp.primaryQuery}"`
          );
          break;
        } catch {
          fs.rmSync(rawPath, { force: true });
        }
      }
    }

    // Step 3B: Auto-open & crawl selected premium stock sites (Mixkit, Artgrid, Artlist, Storyblocks)
    if (!renderedFromStock && premiumSources.length > 0) {
      const skipUrls = new Set<string>(sessionUsed);
      for (const q of queriesToTry) {
        const rawPath = path.join(scenesDir, `raw_prem_${String(i + 1).padStart(3, "0")}.mp4`);
        try {
          const crawled = await elevenPool.crawlSingleSceneClip({
            sources: premiumSources,
            query: q,
            destPath: rawPath,
            tempStockDir: STOCK_DIR,
            skipUrls,
          });
          if (crawled && fs.existsSync(rawPath)) {
            if (usedRegistry.has(crawled.clipUrl)) {
              fs.rmSync(rawPath, { force: true });
              skipUrls.add(crawled.clipUrl);
              continue;
            }
            await renderSceneClip({
              sourceVideoPath: rawPath,
              rootDir: ROOT_DIR,
              sceneIndex: i,
              mood: tp.mood,
              durationSec: tp.durationSec,
              width: w,
              height: h,
              outputPath: segPath,
            });
            fs.rmSync(rawPath, { force: true });
            sessionUsed.add(crawled.clipUrl);
            chosenCandidate = {
              id: `prem_${i}_${Date.now()}`,
              title: crawled.title,
              provider: crawled.provider,
              url: crawled.clipUrl,
              mediaType: "video",
              duration: Math.round(tp.durationSec),
              width: crawled.width,
              height: crawled.height,
            };
            renderedFromStock = true;
            addJobLog(
              job,
              `Scene ${i + 1}/${timedPlans.length}: Matched steady video from ${crawled.provider} — "${q}"`
            );
            break;
          }
        } catch {
          fs.rmSync(rawPath, { force: true });
        }
      }
    }

    // Step 3C: Multi-tier Matchstock video search (Pinterest Videos, Pixabay Videos, Wikimedia, Archive.org — videosOnly = true)
    if (!renderedFromStock) {
      for (const q of queriesToTry) {
        const searchRes = await searchStockVideos(q, "All", prioritizePin, true);
        if (searchRes.items.length > 0) {
          candidates = searchRes.items.slice(0, 10);
          break;
        }
      }

      for (const cand of candidates) {
        if (sessionUsed.has(cand.url) || usedRegistry.has(cand.url)) continue;
        const rawPath = path.join(scenesDir, `raw_${String(i + 1).padStart(3, "0")}.mp4`);
        try {
          await downloadAndVerifyVideo(cand.url, rawPath);
          await renderSceneClip({
            sourceVideoPath: rawPath,
            rootDir: ROOT_DIR,
            sceneIndex: i,
            mood: tp.mood,
            durationSec: tp.durationSec,
            width: w,
            height: h,
            outputPath: segPath,
          });
          fs.rmSync(rawPath, { force: true });
          sessionUsed.add(cand.url);
          chosenCandidate = cand;
          renderedFromStock = true;
          addJobLog(job, `Scene ${i + 1}/${timedPlans.length}: Matched steady video from ${cand.provider} — "${tp.primaryQuery}"`);
          break;
        } catch (err) {
          fs.rmSync(rawPath, { force: true });
          addJobLog(
            job,
            `Scene ${i + 1}: Skipped broken clip from ${cand.provider} (${
              err instanceof Error ? err.message.slice(0, 60) : "retry"
            })`
          );
        }
      }
    }

    if (!renderedFromStock) {
      isFallback = true;
      await renderSceneClip({
        imageEffect: "none",
        rootDir: ROOT_DIR,
        sceneIndex: i,
        mood: tp.mood,
        durationSec: tp.durationSec,
        width: w,
        height: h,
        outputPath: segPath,
      });
      addJobLog(job, `Scene ${i + 1}/${timedPlans.length}: Rendered steady studio backdrop (${tp.mood}, no zoom/shake).`);
    }

    sceneItems.push({
      index: i,
      startSec: tp.startSec,
      endSec: tp.endSec,
      durationSec: tp.durationSec,
      narration: tp.narration,
      primaryQuery: tp.primaryQuery,
      backupQuery: tp.backupQuery,
      imagePrompt: tp.imagePrompt,
      mood: tp.mood,
      provider: chosenCandidate?.provider || "Studio Backdrop",
      clipTitle: chosenCandidate?.title || `Cinematic ${tp.mood} Motion`,
      clipUrl: chosenCandidate?.url || "",
      previewFile: `/api/media/previews/${job.id}/scenes/${segName}?v=${Date.now()}`,
      width: chosenCandidate?.width || w,
      height: chosenCandidate?.height || h,
      isFallback,
      isAiImage,
      candidates,
    });
    sceneFiles.push(segPath);
  }

  const prepDurSec = Number(((Date.now() - prepStartedAt) / 1000).toFixed(1));
  job.prepDurationSec = prepDurSec;
  job.totalRenderDurationSec = Number(((job.prepDurationSec || 0) + (job.renderDurationSec || 0)).toFixed(1));
  job.scenes = sceneItems;
  job._sceneFiles = sceneFiles;
  job._pendingStockUrls = [...sessionUsed];

  if (job._autoRender) {
    job.progress = 96;
    job.stage = "Scenes ready — launching auto MP4 render";
    addJobLog(
      job,
      `All ${sceneItems.length} scenes prepared in ${prepDurSec}s. Automatically starting final MP4 video render...`
    );
  } else {
    job.progress = 100;
    job.stage = "Ready for review";
    job.state = "preview_ready";
    addJobLog(
      job,
      `All ${sceneItems.length} scenes prepared in ${prepDurSec}s. Review in Storyboard or Pro Editor, then Render Final MP4.`
    );
  }
  persistJobs();
}

async function runFinalRenderForJob(job: InternalJob) {
  const renderStartedAt = Date.now();
  const jobDir = path.join(JOBS_DIR, job.id);
  const workDir = path.join(jobDir, "render");
  fs.mkdirSync(workDir, { recursive: true });

  job.kind = "video";
  job.state = "rendering";
  job.stage = "Compositing final MP4";
  job.progress = 5;
  persistJobs();

  if (!job._audioPath || !fs.existsSync(job._audioPath)) {
    throw new Error("Audio file missing for render.");
  }
  if (!job._sceneFiles || job._sceneFiles.length === 0) {
    throw new Error("Scene clips missing for render.");
  }

  const totalDur = (await probeMediaDuration(job._audioPath)) || job.scenes.reduce((a, s) => a + s.durationSec, 0);
  const style = getStyleById(job.styleId);
  const resolvedCaptionId = job.captionMode === "template" ? style.defaultCaptionId : job.captionId || style.defaultCaptionId;
  const outName = `${sanitizeFilename(job.title, "story")}_s${String(job.styleId).padStart(2, "0")}_${
    job.aspectRatio === "9:16" ? "shorts" : "yt"
  }_${job.quality === "final" ? "1080p" : "720p"}_${job.id}.mp4`;
  const outPath = path.join(OUTPUTS_DIR, outName);

  let timedCaptions = job._timedCaptions;
  if (!timedCaptions || timedCaptions.length === 0) {
    const fallbackText =
      (job._script || "").trim() ||
      job.scenes.map((s) => s.narration).filter(Boolean).join(" ").trim();
    if (fallbackText) {
      const segs = await detectSpeechSegments(job._audioPath, totalDur);
      timedCaptions = distributeTextAcrossSpeechSegments(fallbackText, segs);
      job._timedCaptions = timedCaptions;
    }
  }

  await renderFinalComposition({
    sceneFiles: job._sceneFiles,
    scenes: job.scenes,
    timedCaptions,
    captionConfig: job.captionConfig,
    audioPath: job._audioPath,
    totalDuration: totalDur,
    styleId: job.styleId,
    captionId: resolvedCaptionId,
    waveform: job.waveform,
    voiceBar: job.voiceBar,
    subscribeTemplateId: job.subscribeTemplateId,
    subscribeCustomText: job.subscribeCustomText,
    useCrossfade: job._bgMode === "images_10s",
    aspectRatio: job.aspectRatio,
    quality: job.quality,
    characterPath: job._characterPath,
    channelName: job.channelName,
    workDir,
    outputPath: outPath,
    onLog: (m) => addJobLog(job, m),
    onProgress: (p) => {
      job.progress = p;
      job.updatedAt = Date.now();
    },
  });

  if (job._pendingStockUrls?.length) {
    usedRegistry.markUsed(job._pendingStockUrls);
  }
  try {
    fs.rmSync(workDir, { recursive: true, force: true });
  } catch {
    // ignore cleanup error
  }

  const renderDurSec = Number(((Date.now() - renderStartedAt) / 1000).toFixed(1));
  job.renderDurationSec = renderDurSec;
  job.totalRenderDurationSec = Number(((job.prepDurationSec || 0) + renderDurSec).toFixed(1));
  try {
    job.outputSizeBytes = fs.statSync(outPath).size;
  } catch {
    // ignore
  }
  job.outputFile = outName;
  job.state = "done";
  job.stage = "Completed";
  job.progress = 100;
  addJobLog(job, `Final MP4 render completed in ${renderDurSec}s (total pipeline: ${job.totalRenderDurationSec}s).`);
  persistJobs();
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: "25mb" }));

  const upload = multer({
    storage: multer.diskStorage({
      destination: (_req, _file, cb) => cb(null, UPLOADS_DIR),
      filename: (_req, file, cb) => {
        const ext = path.extname(file.originalname || "").toLowerCase().replace(/[^a-z0-9.]/g, "") || ".bin";
        const base = sanitizeFilename(path.basename(file.originalname || "file", ext), "upload");
        cb(null, `${Date.now()}_${base}${ext}`);
      },
    }),
    limits: { fileSize: 100 * 1024 * 1024 },
  });

  // ---- Admin Lock Verification ----
  app.post("/api/admin/verify", (req, res) => {
    const pwd = String(req.body?.password || "").trim();
    if (!pwd || pwd !== ADMIN_PASSWORD) {
      res.status(401).json({ error: "Invalid Admin Password." });
      return;
    }
    res.json({ ok: true, adminToken: ADMIN_PASSWORD });
  });

  // ---- Bootstrap ----
  app.get("/api/bootstrap", (_req, res) => {
    const jobList = [...jobs.values()]
      .sort((a, b) => b.createdAt - a.createdAt)
      .map(publicJob);

    res.json({
      styles: VIDEO_STYLES,
      captions: CAPTION_TEMPLATES,
      subscribeTemplates: SUBSCRIBE_TEMPLATES,
      elevenVoices: elevenPool.getKnownVoices(),
      elevenPool: elevenPool.getSummary(),
      pinterestConfig: getPinterestConfigPublic(),
      waveforms: WAVEFORM_OPTIONS,
      providers: getAvailableProviders(),
      stockFiles: listAssets(STOCK_DIR, "/api/media/stock", [".mp4", ".webm"]),
      characters: listAssets(CHARS_DIR, "/api/media/characters", [".png", ".jpg", ".jpeg", ".webp"]),
      jobs: jobList,
      downloadMetrics: downloadMetrics.slice(0, 200),
      activeSlots: countActiveJobs(),
      maxSlots: MAX_CONCURRENT,
    });
  });

  // ---- Pinterest 100% Live Config ----
  app.get("/api/pinterest/config", (_req, res) => {
    res.json({ pinterestConfig: getPinterestConfigPublic() });
  });

  app.post("/api/pinterest/config", (req, res) => {
    try {
      const b = req.body || {};
      const next = updatePinterestConfig({
        accessToken: typeof b.accessToken === "string" ? b.accessToken : undefined,
        sessionCookie: typeof b.sessionCookie === "string" ? b.sessionCookie : undefined,
        defaultBoardUrl: typeof b.defaultBoardUrl === "string" ? b.defaultBoardUrl : undefined,
        prioritizePinterest: typeof b.prioritizePinterest === "boolean" ? b.prioritizePinterest : undefined,
        clearCredentials: Boolean(b.clearCredentials),
      });
      res.json({ pinterestConfig: next });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : "Could not save Pinterest config." });
    }
  });

  // ---- Analytics & Download Telemetry ----
  app.get("/api/analytics", (_req, res) => {
    const jobList = [...jobs.values()]
      .sort((a, b) => b.createdAt - a.createdAt)
      .map(publicJob);
    res.json({
      jobs: jobList,
      downloadMetrics: downloadMetrics.slice(0, 200),
    });
  });

  app.post("/api/analytics/download-event", (req, res) => {
    const b = req.body || {};
    const outcome = b.outcome;
    if (outcome !== "completed" && outcome !== "failed" && outcome !== "cancelled") {
      res.status(400).json({ error: "Invalid download outcome." });
      return;
    }
    const source = b.source === "stock" ? "stock" : "output";
    const record: DownloadMetricRecord = {
      id: `dl_${Date.now().toString(36)}_${crypto.randomBytes(2).toString("hex")}`,
      jobId: typeof b.jobId === "string" && b.jobId.trim() ? b.jobId.trim().slice(0, 80) : undefined,
      title: String(b.title || "Untitled Video").trim().slice(0, 100) || "Untitled Video",
      fileName: String(b.fileName || "video.mp4").trim().slice(0, 140),
      source,
      outcome,
      bytesDownloaded: Math.max(0, Math.round(Number(b.bytesDownloaded) || 0)),
      totalBytes: Math.max(0, Math.round(Number(b.totalBytes) || 0)),
      retriesCount: Math.max(0, Math.min(100, Math.round(Number(b.retriesCount) || 0))),
      durationMs: Math.max(0, Math.round(Number(b.durationMs) || 0)),
      avgSpeedBps: Math.max(0, Math.round(Number(b.avgSpeedBps) || 0)),
      verifiedSha256: Boolean(b.verifiedSha256),
      error: typeof b.error === "string" && b.error.trim() ? b.error.trim().slice(0, 200) : undefined,
      timestamp: Date.now(),
    };
    downloadMetrics.unshift(record);
    if (downloadMetrics.length > 500) {
      downloadMetrics = downloadMetrics.slice(0, 500);
    }
    persistDownloadMetrics();
    res.json({ record, downloadMetrics: downloadMetrics.slice(0, 200) });
  });

  app.delete("/api/analytics/download-events", (_req, res) => {
    downloadMetrics = [];
    persistDownloadMetrics();
    res.json({ downloadMetrics: [] });
  });

  // ---- ElevenLabsOfficial Multi-Account Pool (50-60+ accounts) ----
  app.get("/api/eleven-pool", (_req, res) => {
    res.json({ pool: elevenPool.getSummary() });
  });

  app.post("/api/eleven-pool/bulk-import", (req, res) => {
    try {
      const rawText = String(req.body?.rawText || "");
      const defaultCredits = Math.max(
        1000,
        Math.min(50_000_000, Number(req.body?.defaultCredits) || 800_000)
      );
      if (!rawText.trim()) {
        res.status(400).json({ error: "Please paste at least one ElevenLabsOfficial API key." });
        return;
      }
      const result = elevenPool.bulkImport(rawText, defaultCredits);
      res.json({ ...result, pool: elevenPool.getSummary() });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : "Bulk import failed." });
    }
  });

  app.post("/api/eleven-pool/config", (req, res) => {
    try {
      const pool = elevenPool.updateConfig(req.body?.baseUrl, req.body?.stockEndpointPath);
      res.json({ pool });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : "Invalid endpoint config." });
    }
  });

  app.post("/api/eleven-pool/sync", async (req, res) => {
    try {
      const accountId = req.body?.accountId ? String(req.body.accountId) : undefined;
      const pool = await elevenPool.syncAccountCredits(accountId);
      res.json({ pool });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : "Credit sync failed." });
    }
  });

  app.post("/api/eleven-pool/accounts/:id/reset", (req, res) => {
    const ok = elevenPool.resetAccount(String(req.params.id));
    if (!ok) {
      res.status(404).json({ error: "Account not found." });
      return;
    }
    res.json({ pool: elevenPool.getSummary() });
  });

  app.delete("/api/eleven-pool/accounts/:id", (req, res) => {
    const ok = elevenPool.removeAccount(String(req.params.id));
    if (!ok) {
      res.status(404).json({ error: "Account not found." });
      return;
    }
    res.json({ pool: elevenPool.getSummary() });
  });

  app.delete("/api/eleven-pool/exhausted", (_req, res) => {
    const removed = elevenPool.clearExhausted();
    res.json({ removed, pool: elevenPool.getSummary() });
  });

  app.get("/api/eleven-pool/voices", async (req, res) => {
    try {
      const force = req.query.refresh === "1";
      const voices = await elevenPool.fetchVoices(force);
      res.json({ voices });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : "Could not load voices." });
    }
  });

  app.post("/api/eleven-pool/voices/clone", upload.array("files", 5), async (req, res) => {
    const uploadedFiles = (req.files as Express.Multer.File[]) || [];
    try {
      const name = String(req.body?.name || "").trim();
      const description = String(req.body?.description || "").trim();
      const accent = String(req.body?.accent || "").trim();
      const audioUrl = String(req.body?.audioUrl || "").trim();

      if (!name) {
        res.status(400).json({ error: "Please provide a name for the cloned voice." });
        return;
      }
      if (uploadedFiles.length === 0 && !/^https?:\/\//i.test(audioUrl)) {
        res.status(400).json({ error: "Please upload an audio sample (MP3, WAV, M4A) or paste a direct audio URL." });
        return;
      }

      const appOrigin = (process.env.APP_URL || "").trim().replace(/\/+$/, "");
      const reqHost = req.get("host") || "";
      const reqProto = (req.get("x-forwarded-proto") || req.protocol || "https").split(",")[0].trim();
      const publicOrigin =
        appOrigin && /^https:\/\//i.test(appOrigin)
          ? appOrigin
          : reqHost && !/^(localhost|127\.0\.0\.1)/i.test(reqHost)
          ? `${reqProto}://${reqHost}`
          : "";

      const validExts = new Set([".mp3", ".wav", ".m4a", ".ogg", ".webm", ".aac"]);
      const preparedFiles: Array<{ filePath: string; originalName: string; mimeType: string; publicUrl?: string }> = [];
      for (const f of uploadedFiles) {
        const ext = path.extname(f.originalname || f.filename).toLowerCase();
        if (!validExts.has(ext)) {
          res.status(400).json({ error: `Unsupported audio file type: ${f.originalname}` });
          return;
        }
        preparedFiles.push({
          filePath: f.path,
          originalName: f.originalname || f.filename,
          mimeType: f.mimetype || "audio/mpeg",
          publicUrl: publicOrigin
            ? `${publicOrigin}/api/media/uploads/${encodeURIComponent(path.basename(f.path))}`
            : undefined,
        });
      }

      const result = await elevenPool.cloneVoice({
        name,
        description,
        accent,
        audioUrl: audioUrl || undefined,
        files: preparedFiles,
      });

      res.json({ ...result, pool: elevenPool.getSummary() });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : "Voice cloning failed." });
    } finally {
      for (const f of uploadedFiles) {
        fs.rmSync(f.path, { force: true });
      }
    }
  });

  app.delete("/api/eleven-pool/voices/:voiceId", async (req, res) => {
    try {
      const voices = await elevenPool.deleteVoice(String(req.params.voiceId || ""));
      res.json({ voices });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : "Could not delete voice." });
    }
  });

  app.post("/api/eleven-pool/stock-download", async (req, res) => {
    try {
      const source = String(req.body?.source || "").toLowerCase();
      if (!["artgrid", "artlist", "mixkit", "storyblocks"].includes(source)) {
        res.status(400).json({ error: "Unsupported stock source." });
        return;
      }
      const urls: string[] = Array.isArray(req.body?.urls)
        ? req.body.urls.map((u: unknown) => String(u || "").trim()).filter(Boolean)
        : String(req.body?.urlsText || "")
            .split(/\r?\n/)
            .map((u) => u.trim())
            .filter(Boolean);

      if (urls.length === 0) {
        res.status(400).json({ error: "Please enter at least one video URL." });
        return;
      }

      const result = await elevenPool.downloadStockFromSource({
        source: source as PremiumStockSource,
        urls,
        stockDir: STOCK_DIR,
      });
      res.json({ ...result, pool: elevenPool.getSummary() });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : "Stock download failed." });
    }
  });

  app.post("/api/eleven-pool/stock-crawl", async (req, res) => {
    try {
      const source = String(req.body?.source || "").toLowerCase();
      if (!["artgrid", "artlist", "mixkit", "storyblocks"].includes(source)) {
        res.status(400).json({ error: "Unsupported stock source." });
        return;
      }
      const query = String(req.body?.query || "").trim();
      if (!query) {
        res.status(400).json({ error: "Please enter a topic or visual keyword to scan." });
        return;
      }
      const limit = Math.max(1, Math.min(5, Number(req.body?.limit) || 2));
      const result = await elevenPool.crawlAndDownloadStock({
        source: source as PremiumStockSource,
        query,
        limit,
        stockDir: STOCK_DIR,
      });
      res.json({ ...result, pool: elevenPool.getSummary() });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : "Auto-scan failed." });
    }
  });

  // ---- AI Video Bot Chat ----
  app.post("/api/bot/chat", async (req, res) => {
    try {
      const messages = Array.isArray(req.body?.messages) ? req.body.messages : [];
      if (messages.length === 0) {
        res.status(400).json({ error: "Message history is required." });
        return;
      }
      const result = await chatWithDirector(messages, req.body?.context);
      res.json(result);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "AI Director request failed.";
      res.status(500).json({ error: msg });
    }
  });

  // ---- Voice Sample Preview (ElevenLabsOfficial Only — Same-Origin Cached Audio) ----
  app.post("/api/voice/preview", async (req, res) => {
    try {
      const elevenVoiceId = String(req.body?.elevenVoiceId || DEFAULT_ELEVEN_VOICES[0].voiceId).trim();
      let known = elevenPool.getKnownVoices().find((v) => v.voiceId === elevenVoiceId);
      if (!known) {
        const synced = await elevenPool.fetchVoices(false).catch(() => []);
        known = synced.find((v) => v.voiceId === elevenVoiceId);
      }

      const safeId = sanitizeFilename(elevenVoiceId, "eleven_voice");

      // Fast zero-credit path: proxy & cache official preview_url locally for instant same-origin playback
      if (known?.previewUrl && /^https:\/\//i.test(known.previewUrl) && !req.body?.forceSynth) {
        const previewFileName = `preview_${safeId}.mp3`;
        const previewOutPath = path.join(VOICES_DIR, previewFileName);
        try {
          if (!fs.existsSync(previewOutPath) || fs.statSync(previewOutPath).size < 500) {
            await elevenPool.downloadAudioToFile(known.previewUrl, previewOutPath);
          }
          res.json({
            url: `/api/media/voices/${encodeURIComponent(previewFileName)}`,
            voiceId: elevenVoiceId,
            voiceName: known.name,
            pool: elevenPool.getSummary(),
          });
          return;
        } catch {
          fs.rmSync(previewOutPath, { force: true });
          // Fall through to live TTS synthesis
        }
      }

      const personalToken = String(req.body?.personalElevenToken || "").trim();
      const adminToken = String(req.body?.adminToken || "").trim();
      if (!personalToken && adminToken !== ADMIN_PASSWORD) {
        res.status(403).json({
          error:
            "Friend Mode: Please paste your own ElevenLabsOfficial API Key in 'Personal ElevenLabsOfficial Account (Use Your Own Credits)' to synthesize live voice samples, or unlock Admin Mode.",
        });
        return;
      }

      const fileName = `eleven_${safeId}.mp3`;
      const outPath = path.join(VOICES_DIR, fileName);
      if (!fs.existsSync(outPath) || fs.statSync(outPath).size < 500 || req.body?.forceSynth || personalToken) {
        const sampleText =
          String(req.body?.sampleText || "").trim() ||
          "He stood quietly by the window, holding the sealed envelope that would change everything before midnight.";
        await elevenPool.generateSpeechMp3({
          text: sampleText.slice(0, 260),
          voiceId: elevenVoiceId,
          outPath,
          customAccountToken: personalToken || undefined,
        });
      }
      res.json({
        url: `/api/media/voices/${encodeURIComponent(fileName)}`,
        voiceId: elevenVoiceId,
        voiceName: known?.name || elevenVoiceId,
        pool: elevenPool.getSummary(),
      });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : "Could not generate voice sample." });
    }
  });

  // ---- Asset Uploads (audio, character image, stock video) ----
  app.post("/api/upload/:kind", upload.single("file"), (req, res) => {
    const file = req.file;
    const kind = String(req.params.kind || "");
    if (!file) {
      res.status(400).json({ error: "No file uploaded." });
      return;
    }

    try {
      const ext = path.extname(file.filename).toLowerCase();
      if (kind === "character") {
        if (![".png", ".jpg", ".jpeg", ".webp"].includes(ext)) {
          fs.rmSync(file.path, { force: true });
          res.status(400).json({ error: "Character must be a PNG, JPG, or WebP image." });
          return;
        }
        const destName =
          sanitizeFilename(
            req.body?.name || path.basename(file.originalname, path.extname(file.originalname)),
            "character"
          ) + ext;
        const destPath = resolveInDir(CHARS_DIR, destName);
        if (!destPath) {
          fs.rmSync(file.path, { force: true });
          res.status(400).json({ error: "Invalid character filename." });
          return;
        }
        fs.renameSync(file.path, destPath);
        res.json({
          name: destName,
          url: `/api/media/characters/${encodeURIComponent(destName)}`,
        });
        return;
      }
      if (kind === "stock") {
        if (![".mp4", ".webm", ".mov"].includes(ext)) {
          fs.rmSync(file.path, { force: true });
          res.status(400).json({ error: "Stock upload must be an MP4, WebM, or MOV video." });
          return;
        }
        const destName =
          sanitizeFilename(path.basename(file.originalname, path.extname(file.originalname)), "clip") +
          (ext === ".webm" ? ".webm" : ".mp4");
        const destPath = resolveInDir(STOCK_DIR, destName);
        if (!destPath) {
          fs.rmSync(file.path, { force: true });
          res.status(400).json({ error: "Invalid stock filename." });
          return;
        }
        fs.renameSync(file.path, destPath);
        res.json({
          name: destName,
          url: `/api/media/stock/${encodeURIComponent(destName)}`,
        });
        return;
      }
      if (kind === "audio") {
        if (![".mp3", ".wav", ".m4a", ".ogg", ".webm", ".aac"].includes(ext)) {
          fs.rmSync(file.path, { force: true });
          res.status(400).json({ error: "Unsupported audio format." });
          return;
        }
        res.json({
          name: file.filename,
          originalName: file.originalname,
          url: `/api/media/uploads/${encodeURIComponent(file.filename)}`,
        });
        return;
      }
      if (kind === "scene") {
        if (![".mp4", ".webm", ".mov", ".png", ".jpg", ".jpeg", ".webp"].includes(ext)) {
          fs.rmSync(file.path, { force: true });
          res.status(400).json({ error: "Scene upload must be a video or image file." });
          return;
        }
        res.json({
          name: file.filename,
          originalName: file.originalname,
          url: `/api/media/uploads/${encodeURIComponent(file.filename)}`,
        });
        return;
      }
      fs.rmSync(file.path, { force: true });
      res.status(400).json({ error: "Unsupported upload kind." });
    } catch (err) {
      fs.rmSync(file.path, { force: true });
      res.status(500).json({ error: err instanceof Error ? err.message : "Upload failed." });
    }
  });

  // ---- Stock Video Search & Save ----
  app.post("/api/stock/search", async (req, res) => {
    try {
      const query = String(req.body?.query || "").trim();
      const provider = req.body?.provider || "All";
      if (!query) {
        res.status(400).json({ error: "Please enter a search query." });
        return;
      }
      const result = await searchStockVideos(query, provider);
      res.json(result);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : "Stock search failed." });
    }
  });

  app.post("/api/stock/save", async (req, res) => {
    try {
      const url = String(req.body?.url || "");
      const title = String(req.body?.title || "stock_clip");
      const fileName = `${sanitizeFilename(title, "stock")}_${crypto.randomBytes(3).toString("hex")}.mp4`;
      const destPath = path.join(STOCK_DIR, fileName);
      const info = await downloadAndVerifyVideo(url, destPath);
      res.json({
        name: fileName,
        url: `/api/media/stock/${encodeURIComponent(fileName)}`,
        width: info.width,
        height: info.height,
        duration: info.duration,
      });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : "Download failed." });
    }
  });

  app.post("/api/stock/pinterest-import", async (req, res) => {
    try {
      const url = String(req.body?.url || "").trim();
      if (!url) {
        res.status(400).json({ error: "Please paste a Pinterest video link." });
        return;
      }
      const fileName = `pinterest_${Date.now().toString(36)}_${crypto.randomBytes(2).toString("hex")}.mp4`;
      const destPath = path.join(STOCK_DIR, fileName);
      const info = await importPinterestPinUrl(url, destPath);
      res.json({
        name: fileName,
        url: `/api/media/stock/${encodeURIComponent(fileName)}`,
        title: info.title,
        width: info.width,
        height: info.height,
        duration: info.duration,
      });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : "Pinterest import failed." });
    }
  });

  // ---- Prepare Scene Preview Job ----
  app.post("/api/jobs/prepare", (req, res) => {
    if (countActiveJobs() >= MAX_TOTAL_QUEUE) {
      res.status(429).json({
        error: `Queue limit reached (${MAX_TOTAL_QUEUE} active/queued videos). Wait for one video to finish before adding more.`,
      });
      return;
    }

    const body = req.body || {};
    const jobId = `job_${Date.now().toString(36)}_${crypto.randomBytes(2).toString("hex")}`;
    const styleId = Number(body.styleId) || 1;
    const aspectRatio: AspectRatio = body.aspectRatio === "9:16" ? "9:16" : "16:9";
    const quality: VideoQuality = body.quality === "final" ? "final" : "test";
    const captionMode: CaptionMode = body.captionMode === "custom" ? "custom" : "template";
    const waveform: WaveformDesign = body.waveform || "style";

    const isAudioMode = body.inputMode === "audio";
    const cleanedScript = String(body.script || "").trim();
    const personalElevenToken = String(body.personalElevenToken || "").trim();
    const adminToken = String(body.adminToken || "").trim();
    let audioPath: string | undefined;
    if (isAudioMode) {
      if (!body.uploadedAudioFile) {
        res.status(400).json({ error: "Please upload an audio file or switch to Paste Script mode." });
        return;
      }
      const resolved = resolveInDir(UPLOADS_DIR, String(body.uploadedAudioFile));
      if (!resolved || !fs.existsSync(resolved)) {
        res.status(400).json({ error: "Uploaded audio file was not found. Please upload it again." });
        return;
      }
      audioPath = resolved;
    } else if (!cleanedScript) {
      res.status(400).json({ error: "Please paste a story script or switch to Upload Audio mode." });
      return;
    } else if (!personalElevenToken && adminToken !== ADMIN_PASSWORD) {
      res.status(403).json({
        error:
          "Friend Mode: Please paste your own ElevenLabsOfficial API Key in 'Personal ElevenLabsOfficial Account (Use Your Own Credits)' inside Story Studio to generate voiceover with your own credits (or unlock Admin Mode).",
      });
      return;
    }

    let characterPath: string | null = null;
    if (body.characterAsset === "__sample__") {
      characterPath = path.resolve(ROOT_DIR, "src/assets/images/studio_narrator_portrait_1795776839898.jpg");
    } else if (body.characterAsset) {
      const resolved = resolveInDir(CHARS_DIR, String(body.characterAsset));
      if (resolved && fs.existsSync(resolved)) characterPath = resolved;
    }

    let selectedStockPath: string | null = null;
    if (body.bgMode === "stock" && body.selectedStockFile) {
      const resolved = resolveInDir(STOCK_DIR, String(body.selectedStockFile));
      if (resolved && fs.existsSync(resolved)) selectedStockPath = resolved;
    } else if (body.bgMode === "uploaded" && body.uploadedBgFile) {
      const resolved = resolveInDir(UPLOADS_DIR, String(body.uploadedBgFile));
      if (resolved && fs.existsSync(resolved)) selectedStockPath = resolved;
    }

    const autoRender = body.autoRender !== false;
    const validPremSet = new Set<PremiumStockSource>(["mixkit", "artgrid", "artlist", "storyblocks"]);
    const premiumStockSources: PremiumStockSource[] = Array.isArray(body.premiumStockSources)
      ? body.premiumStockSources
          .map((s: unknown) => String(s || "").toLowerCase() as PremiumStockSource)
          .filter((s: PremiumStockSource) => validPremSet.has(s))
      : ["mixkit", "artgrid", "artlist", "storyblocks"];

    const rawBgMode = body.bgMode === "nano_banana" ? "images_10s" : body.bgMode;
    const validBgModes = new Set<BackgroundMode>(["auto", "images_10s", "stock", "uploaded"]);
    const resolvedBgMode: BackgroundMode = validBgModes.has(rawBgMode) ? rawBgMode : "auto";
    const voiceBar: VoiceBarConfig = {
      ...DEFAULT_VOICE_BAR,
      ...(body.voiceBar && typeof body.voiceBar === "object" ? body.voiceBar : {}),
      design: body.voiceBar?.design || waveform || "style",
    };
    const captionConfig: CaptionOverlayConfig = {
      ...DEFAULT_CAPTION_OVERLAY,
      ...(body.captionConfig && typeof body.captionConfig === "object" ? body.captionConfig : {}),
    };

    const fallbackVoiceId = elevenPool.getKnownVoices()[0]?.voiceId || DEFAULT_ELEVEN_VOICES[0].voiceId;
    const requestedVoiceId = String(body.elevenVoiceId || "").trim() || fallbackVoiceId;

    const job: InternalJob = {
      id: jobId,
      title: String(body.title || "Untitled Story").trim() || "Untitled Story",
      kind: autoRender ? "video" : "preview",
      state: "queued",
      progress: 0,
      stage: "Queued",
      aspectRatio,
      quality,
      styleId,
      captionId: String(body.captionId || getStyleById(styleId).defaultCaptionId),
      captionMode,
      captionConfig,
      waveform,
      voiceBar,
      subscribeTemplateId: String(body.subscribeTemplateId || getStyleById(styleId).defaultSubscribeId || "none"),
      subscribeCustomText: String(body.subscribeCustomText || ""),
      bgMode: resolvedBgMode,
      voiceEngine: "eleven_official",
      elevenVoiceId: requestedVoiceId,
      channelName: String(body.channelName || ""),
      logs: [],
      scenes: [],
      createdAt: Date.now(),
      updatedAt: Date.now(),
      _audioPath: audioPath,
      _characterPath: characterPath,
      _bgMode: resolvedBgMode,
      _selectedStockPath: selectedStockPath,
      _script: isAudioMode ? "" : cleanedScript,
      _autoTheme: String(body.autoTheme || ""),
      _sceneSeconds: Number(body.sceneSeconds) || 10,
      _autoRender: autoRender,
      _prioritizePinterest: body.prioritizePinterest !== false,
      _premiumStockSources: premiumStockSources,
      _personalElevenToken: personalElevenToken || undefined,
      _preplannedScenes: Array.isArray(body.preplannedScenes) ? body.preplannedScenes : undefined,
    };

    jobs.set(jobId, job);
    persistJobs();

    enqueueTask(async () => {
      try {
        await prepareScenesForJob(job);
        if (autoRender) {
          await runFinalRenderForJob(job);
        }
      } catch (err) {
        job.state = "error";
        job.stage = "Failed";
        job.error = err instanceof Error ? err.message : "Job failed unexpectedly.";
        addJobLog(job, `ERROR: ${job.error}`);
        persistJobs();
      }
    });

    res.json({ job: publicJob(job) });
  });

  // ---- Per-Scene Clip Swap / Re-search / Narration Edit ----
  app.post("/api/jobs/:id/scene/:index/swap", async (req, res) => {
    try {
      const job = jobs.get(req.params.id);
      const idx = parseInt(req.params.index, 10);
      if (!job || !Number.isInteger(idx) || !job.scenes[idx] || !job._sceneFiles?.[idx]) {
        res.status(404).json({ error: "Scene not found." });
        return;
      }

      const scene = job.scenes[idx];
      const segPath = job._sceneFiles[idx];
      const jobDir = path.join(JOBS_DIR, job.id);
      const scenesDir = path.join(jobDir, "scenes");
      const { w, h } = getDimensions(job.aspectRatio, job.quality);

      const { candidateUrl, candidateTitle, candidateProvider, newQuery, narration, stockFile, uploadedFile, useBackdrop } =
        req.body || {};

      if (typeof narration === "string" && narration.trim()) {
        const edited = narration.trim();
        scene.narration = edited;
        if (job._timedCaptions && job._timedCaptions.length > 0) {
          const outside = job._timedCaptions.filter(
            (tc) => tc.endSec <= scene.startSec + 0.05 || tc.startSec >= scene.endSec - 0.05
          );
          const insideIntervals = job._timedCaptions
            .filter((tc) => tc.endSec > scene.startSec + 0.05 && tc.startSec < scene.endSec - 0.05)
            .map((tc) => ({
              startSec: Math.max(scene.startSec, tc.startSec),
              endSec: Math.min(scene.endSec, tc.endSec),
            }))
            .filter((iv) => iv.endSec > iv.startSec + 0.08);
          const remapped = distributeTextAcrossSpeechSegments(
            edited,
            insideIntervals.length > 0
              ? insideIntervals
              : [{ startSec: scene.startSec, endSec: scene.endSec }]
          );
          job._timedCaptions = [...outside, ...remapped].sort((a, b) => a.startSec - b.startSec);
        }
      }

      const isImgMode = job._bgMode === "images_10s";
      const swapImgEffect = isImgMode ? (idx % 2 === 0 ? "zoom_in" : "zoom_out") : "none";

      if (useBackdrop) {
        await renderSceneClip({
          imageEffect: swapImgEffect,
          rootDir: ROOT_DIR,
          sceneIndex: idx,
          mood: scene.mood,
          durationSec: scene.durationSec,
          width: w,
          height: h,
          outputPath: segPath,
        });
        scene.provider = "Studio Backdrop";
        scene.clipTitle = isImgMode ? `Backdrop (${swapImgEffect === "zoom_in" ? "Zoom In" : "Zoom Out"})` : `Steady ${scene.mood} Backdrop`;
        scene.clipUrl = "";
        scene.isFallback = true;
      } else if (stockFile) {
        const resolved = resolveInDir(STOCK_DIR, String(stockFile));
        if (!resolved || !fs.existsSync(resolved)) {
          res.status(400).json({ error: "Saved stock clip not found." });
          return;
        }
        await renderSceneClip({
          sourceVideoPath: resolved,
          rootDir: ROOT_DIR,
          sceneIndex: idx,
          mood: scene.mood,
          durationSec: scene.durationSec,
          width: w,
          height: h,
          outputPath: segPath,
        });
        scene.provider = "Library";
        scene.clipTitle = String(stockFile);
        scene.clipUrl = "";
        scene.isFallback = false;
      } else if (uploadedFile) {
        const resolved = resolveInDir(UPLOADS_DIR, String(uploadedFile));
        if (!resolved || !fs.existsSync(resolved)) {
          res.status(400).json({ error: "Uploaded file not found." });
          return;
        }
        const ext = path.extname(resolved).toLowerCase();
        const isImg = [".jpg", ".jpeg", ".png", ".webp"].includes(ext);
        await renderSceneClip({
          sourceVideoPath: isImg ? undefined : resolved,
          sourceImagePath: isImg ? resolved : undefined,
          imageEffect: isImg ? swapImgEffect : undefined,
          rootDir: ROOT_DIR,
          sceneIndex: idx,
          mood: scene.mood,
          durationSec: scene.durationSec,
          width: w,
          height: h,
          outputPath: segPath,
        });
        scene.provider = "Custom Upload";
        scene.clipTitle = path.basename(resolved);
        scene.clipUrl = "";
        scene.isFallback = false;
      } else if (candidateUrl) {
        const urlStr = String(candidateUrl);
        const looksLikeImg = /\.(jpg|jpeg|png|webp)(\?|$)/i.test(urlStr) || isImgMode;
        if (looksLikeImg && !/(\.mp4|\.m3u8|\.webm)(\?|$)/i.test(urlStr)) {
          const imgPath = path.join(scenesDir, `swap_${idx}_${Date.now()}.jpg`);
          try {
            await downloadImageToFile(urlStr, imgPath);
            await renderSceneClip({
              sourceImagePath: imgPath,
              imageEffect: swapImgEffect,
              rootDir: ROOT_DIR,
              sceneIndex: idx,
              mood: scene.mood,
              durationSec: scene.durationSec,
              width: w,
              height: h,
              outputPath: segPath,
            });
            scene.provider = String(candidateProvider || "Photo");
            scene.clipTitle = String(candidateTitle || "Selected Photo");
            scene.clipUrl = urlStr;
            scene.isFallback = false;
            job._pendingStockUrls = [...(job._pendingStockUrls || []), urlStr];
          } finally {
            fs.rmSync(imgPath, { force: true });
          }
        } else {
          const rawPath = path.join(scenesDir, `swap_${idx}_${Date.now()}.mp4`);
          try {
            const info = await downloadAndVerifyVideo(urlStr, rawPath);
            await renderSceneClip({
              sourceVideoPath: rawPath,
              rootDir: ROOT_DIR,
              sceneIndex: idx,
              mood: scene.mood,
              durationSec: scene.durationSec,
              width: w,
              height: h,
              outputPath: segPath,
            });
            scene.provider = String(candidateProvider || "Stock");
            scene.clipTitle = String(candidateTitle || "Selected Clip");
            scene.clipUrl = urlStr;
            scene.width = info.width;
            scene.height = info.height;
            scene.isFallback = false;
            job._pendingStockUrls = [...(job._pendingStockUrls || []), urlStr];
          } finally {
            fs.rmSync(rawPath, { force: true });
          }
        }
      } else if (newQuery) {
        const q = sanitizeVisualQuery(String(newQuery), scene.primaryQuery);
        scene.primaryQuery = q;
        const found = isImgMode
          ? await searchStockImages(q, true, job.aspectRatio)
          : await searchStockVideos(q, "All", true, true);
        scene.candidates = found.items.slice(0, 8);
        let swapped = false;
        for (const cand of scene.candidates) {
          if (cand.url === scene.clipUrl) continue;
          const rawPath = path.join(scenesDir, `swap_${idx}_${Date.now()}.${isImgMode ? "jpg" : "mp4"}`);
          try {
            if (isImgMode) {
              await downloadImageToFile(cand.url, rawPath);
              await renderSceneClip({
                sourceImagePath: rawPath,
                imageEffect: swapImgEffect,
                rootDir: ROOT_DIR,
                sceneIndex: idx,
                mood: scene.mood,
                durationSec: scene.durationSec,
                width: w,
                height: h,
                outputPath: segPath,
              });
              scene.width = cand.width || w;
              scene.height = cand.height || h;
            } else {
              const info = await downloadAndVerifyVideo(cand.url, rawPath);
              await renderSceneClip({
                sourceVideoPath: rawPath,
                rootDir: ROOT_DIR,
                sceneIndex: idx,
                mood: scene.mood,
                durationSec: scene.durationSec,
                width: w,
                height: h,
                outputPath: segPath,
              });
              scene.width = info.width;
              scene.height = info.height;
            }
            scene.provider = cand.provider;
            scene.clipTitle = cand.title;
            scene.clipUrl = cand.url;
            scene.isFallback = false;
            swapped = true;
            break;
          } catch {
            // Try next candidate
          } finally {
            fs.rmSync(rawPath, { force: true });
          }
        }
        if (!swapped && found.items.length === 0) {
          res.status(404).json({ error: `No stock clips found for "${q}". Try broader visual terms.` });
          return;
        }
      }

      const segName = path.basename(segPath);
      scene.previewFile = `/api/media/previews/${job.id}/scenes/${segName}?v=${Date.now()}`;
      addJobLog(job, `Scene ${idx + 1} updated (${scene.provider}: ${scene.clipTitle}).`);
      persistJobs();
      res.json({ job: publicJob(job) });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : "Could not update scene clip." });
    }
  });

  // ---- Approve Preview & Start Final MP4 Render ----
  app.post("/api/jobs/:id/approve", (req, res) => {
    const job = jobs.get(req.params.id);
    if (!job || job.state !== "preview_ready") {
      res.status(400).json({ error: "Preview is not ready for approval." });
      return;
    }
    if (countActiveJobs() >= MAX_TOTAL_QUEUE) {
      res.status(429).json({ error: `Render queue is full (${MAX_TOTAL_QUEUE} jobs). Please wait for one to finish.` });
      return;
    }

    // Allow updating style/caption/voiceBar/subscribe right before final render
    const body = req.body || {};
    if (body.styleId) job.styleId = Number(body.styleId);
    if (body.captionMode) job.captionMode = body.captionMode === "custom" ? "custom" : "template";
    if (body.captionId) job.captionId = String(body.captionId);
    if (body.captionConfig && typeof body.captionConfig === "object") {
      job.captionConfig = { ...DEFAULT_CAPTION_OVERLAY, ...body.captionConfig };
    }
    if (body.waveform) job.waveform = body.waveform;
    if (body.voiceBar && typeof body.voiceBar === "object") {
      job.voiceBar = { ...DEFAULT_VOICE_BAR, ...body.voiceBar };
    }
    if (body.subscribeTemplateId !== undefined) job.subscribeTemplateId = String(body.subscribeTemplateId);
    if (body.subscribeCustomText !== undefined) job.subscribeCustomText = String(body.subscribeCustomText);
    if (body.channelName !== undefined) job.channelName = String(body.channelName);

    job.approved = true;
    job.state = "queued";
    job.stage = "Queued for final render";
    job.progress = 2;
    persistJobs();

    enqueueTask(async () => {
      try {
        await runFinalRenderForJob(job);
      } catch (err) {
        job.state = "error";
        job.stage = "Render failed";
        job.error = err instanceof Error ? err.message : "FFmpeg render failed.";
        addJobLog(job, `RENDER ERROR: ${job.error}`);
        persistJobs();
      }
    });

    res.json({ job: publicJob(job) });
  });

  // ---- Match Fresh HD Photo with Smooth Zoom In / Out (Pro Editor & Storyboard) ----
  app.post("/api/jobs/:id/scene/:index/generate-image", async (req, res) => {
    try {
      const job = jobs.get(req.params.id);
      const idx = parseInt(req.params.index, 10);
      if (!job || !Number.isInteger(idx) || !job.scenes[idx] || !job._sceneFiles?.[idx]) {
        res.status(404).json({ error: "Scene not found." });
        return;
      }
      const scene = job.scenes[idx];
      const segPath = job._sceneFiles[idx];
      const scenesDir = path.join(JOBS_DIR, job.id, "scenes");
      const imgPath = path.join(scenesDir, `slide_${String(idx + 1).padStart(3, "0")}_${Date.now()}.jpg`);
      const query = sanitizeVisualQuery(
        String(req.body?.prompt || scene.primaryQuery || scene.backupQuery || "cinematic scene").trim(),
        scene.primaryQuery || "cinematic scene"
      );
      const { w, h } = getDimensions(job.aspectRatio, job.quality);
      const zoomEffect = idx % 2 === 0 ? "zoom_in" : "zoom_out";

      const found = await searchStockImages(query, job._prioritizePinterest !== false, job.aspectRatio);
      scene.candidates = found.items.slice(0, 10);
      let picked: StockCandidate | null = null;
      for (const cand of found.items) {
        if (cand.url === scene.clipUrl) continue;
        try {
          await downloadImageToFile(cand.url, imgPath);
          picked = cand;
          break;
        } catch {
          fs.rmSync(imgPath, { force: true });
        }
      }

      try {
        await renderSceneClip({
          sourceImagePath: picked ? imgPath : undefined,
          imageEffect: zoomEffect,
          rootDir: ROOT_DIR,
          sceneIndex: idx,
          mood: scene.mood,
          durationSec: scene.durationSec,
          width: w,
          height: h,
          outputPath: segPath,
        });
      } finally {
        fs.rmSync(imgPath, { force: true });
      }

      scene.primaryQuery = query;
      scene.provider = picked?.provider || "Studio Backdrop";
      scene.clipTitle = picked?.title || `HD Photo #${idx + 1} (${zoomEffect === "zoom_in" ? "Zoom In" : "Zoom Out"})`;
      scene.clipUrl = picked?.url || "";
      scene.isFallback = !picked;
      scene.isAiImage = false;
      scene.previewFile = `/api/media/previews/${job.id}/scenes/${path.basename(segPath)}?v=${Date.now()}`;
      addJobLog(
        job,
        `Scene ${idx + 1} updated with HD photo from ${scene.provider} (Smooth ${zoomEffect === "zoom_in" ? "Zoom In" : "Zoom Out"}).`
      );
      persistJobs();
      res.json({ job: publicJob(job) });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : "Could not match HD image for scene." });
    }
  });

  // ---- Embedded Professional Video Editor: Save Edits & Re-Render Final MP4 ----
  app.post("/api/jobs/:id/editor-render", (req, res) => {
    const job = jobs.get(req.params.id);
    if (!job) {
      res.status(404).json({ error: "Job not found." });
      return;
    }
    if (!job._audioPath || !fs.existsSync(job._audioPath) || !job._sceneFiles?.length) {
      res.status(400).json({ error: "This job's source clips or audio are no longer available for re-rendering." });
      return;
    }
    if (countActiveJobs() >= MAX_TOTAL_QUEUE) {
      res.status(429).json({ error: `Render queue is full (${MAX_TOTAL_QUEUE} jobs). Wait for an active render to finish.` });
      return;
    }

    const body = req.body || {};
    if (typeof body.title === "string" && body.title.trim()) job.title = body.title.trim().slice(0, 120);
    if (body.styleId) job.styleId = Number(body.styleId);
    if (body.captionMode) job.captionMode = body.captionMode === "custom" ? "custom" : "template";
    if (body.captionId) job.captionId = String(body.captionId);
    if (body.captionConfig && typeof body.captionConfig === "object") {
      job.captionConfig = { ...DEFAULT_CAPTION_OVERLAY, ...body.captionConfig };
    }
    if (body.waveform) job.waveform = body.waveform;
    if (body.voiceBar && typeof body.voiceBar === "object") {
      const mergedVoiceBar = { ...DEFAULT_VOICE_BAR, ...body.voiceBar };
      job.voiceBar = mergedVoiceBar;
      job.waveform = mergedVoiceBar.design;
    }
    if (body.subscribeTemplateId !== undefined) job.subscribeTemplateId = String(body.subscribeTemplateId);
    if (body.subscribeCustomText !== undefined) job.subscribeCustomText = String(body.subscribeCustomText);
    if (body.channelName !== undefined) job.channelName = String(body.channelName);
    if (body.quality === "final" || body.quality === "test") job.quality = body.quality;

    if (Array.isArray(body.timedCaptions)) {
      const cleaned: TimedCaptionSegment[] = body.timedCaptions
        .map((c: { startSec?: number; endSec?: number; text?: string }) => ({
          startSec: Math.max(0, Number(c?.startSec) || 0),
          endSec: Math.max(0.1, Number(c?.endSec) || 0.5),
          text: String(c?.text || "").trim(),
        }))
        .filter((c: TimedCaptionSegment) => c.text.length > 0 && c.endSec > c.startSec)
        .sort((a: TimedCaptionSegment, b: TimedCaptionSegment) => a.startSec - b.startSec);
      job._timedCaptions = cleaned;
    }

    job.error = undefined;
    job.approved = true;
    job.state = "queued";
    job.stage = "Queued from Pro Editor";
    job.progress = 3;
    addJobLog(job, "Applied Pro Video Editor timeline, caption, voice bar & subscribe overlay edits — re-rendering MP4...");
    persistJobs();

    enqueueTask(async () => {
      try {
        await runFinalRenderForJob(job);
      } catch (err) {
        job.state = "error";
        job.stage = "Render failed";
        job.error = err instanceof Error ? err.message : "FFmpeg re-render failed.";
        addJobLog(job, `RENDER ERROR: ${job.error}`);
        persistJobs();
      }
    });

    res.json({ job: publicJob(job) });
  });

  // ---- Delete / Discard Job ----
  app.delete("/api/jobs/:id", (req, res) => {
    const job = jobs.get(req.params.id);
    if (!job) {
      res.status(404).json({ error: "Job not found." });
      return;
    }
    jobs.delete(req.params.id);
    persistJobs();
    try {
      const safeJobId = sanitizeFilename(job.id, "");
      if (safeJobId) {
        const jobDir = resolveInDir(JOBS_DIR, safeJobId);
        if (jobDir && fs.existsSync(jobDir)) {
          fs.rmSync(jobDir, { recursive: true, force: true });
        }
      }
      if (job.outputFile) {
        const outPath = resolveInDir(OUTPUTS_DIR, job.outputFile);
        if (outPath && fs.existsSync(outPath)) {
          fs.rmSync(outPath, { force: true });
        }
      }
    } catch {
      // non-fatal disk cleanup
    }
    res.json({ ok: true });
  });

  // ---- Job List & Single Job Status ----
  app.get("/api/jobs", (_req, res) => {
    const list = [...jobs.values()]
      .sort((a, b) => b.createdAt - a.createdAt)
      .map(publicJob);
    res.json({
      jobs: list,
      activeSlots: countActiveJobs(),
      maxSlots: MAX_CONCURRENT,
    });
  });

  app.get("/api/jobs/:id", (req, res) => {
    const job = jobs.get(req.params.id);
    if (!job) {
      res.status(404).json({ error: "Job not found." });
      return;
    }
    res.json({ job: publicJob(job) });
  });

  // ---- Safe Confined Media Streaming & Reliable Downloads ----
  app.get("/api/media/outputs/:file/meta", async (req, res) => {
    const resolved = resolveInDir(OUTPUTS_DIR, req.params.file);
    if (!resolved || !fs.existsSync(resolved)) {
      res.status(404).json({ error: "Output video file not found." });
      return;
    }
    try {
      const meta = await getFileMetaWithSha256(resolved);
      res.json(meta);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : "Could not inspect video file." });
    }
  });

  app.get("/api/media/outputs/:file", (req, res) => {
    const resolved = resolveInDir(OUTPUTS_DIR, req.params.file);
    if (!resolved) {
      res.status(400).json({ error: "Invalid filename." });
      return;
    }
    const download = req.query.download === "1";
    streamMediaFile(req, res, resolved, "video/mp4", download ? path.basename(resolved, ".mp4") : undefined);
  });

  app.get("/api/media/stock/:file/meta", async (req, res) => {
    const resolved = resolveInDir(STOCK_DIR, req.params.file);
    if (!resolved || !fs.existsSync(resolved)) {
      res.status(404).json({ error: "Stock video file not found." });
      return;
    }
    try {
      const meta = await getFileMetaWithSha256(resolved);
      res.json(meta);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : "Could not inspect stock file." });
    }
  });

  app.get("/api/media/stock/:file", (req, res) => {
    const resolved = resolveInDir(STOCK_DIR, req.params.file);
    if (!resolved) {
      res.status(400).json({ error: "Invalid filename." });
      return;
    }
    const download = req.query.download === "1";
    streamMediaFile(req, res, resolved, "video/mp4", download ? path.basename(resolved, path.extname(resolved)) : undefined);
  });

  app.get("/api/media/characters/:file", (req, res) => {
    const resolved = resolveInDir(CHARS_DIR, req.params.file);
    if (!resolved) {
      res.status(400).json({ error: "Invalid filename." });
      return;
    }
    const ext = path.extname(resolved).toLowerCase();
    const mime = ext === ".png" ? "image/png" : ext === ".webp" ? "image/webp" : "image/jpeg";
    streamMediaFile(req, res, resolved, mime);
  });

  app.get("/api/media/voices/:file", (req, res) => {
    const resolved = resolveInDir(VOICES_DIR, req.params.file);
    if (!resolved) {
      res.status(400).json({ error: "Invalid filename." });
      return;
    }
    const ext = path.extname(resolved).toLowerCase();
    streamMediaFile(req, res, resolved, ext === ".mp3" ? "audio/mpeg" : "audio/wav");
  });

  app.get("/api/media/uploads/:file", (req, res) => {
    const resolved = resolveInDir(UPLOADS_DIR, req.params.file);
    if (!resolved) {
      res.status(400).json({ error: "Invalid filename." });
      return;
    }
    const ext = path.extname(resolved).toLowerCase();
    const mime =
      ext === ".wav"
        ? "audio/wav"
        : ext === ".mp3"
        ? "audio/mpeg"
        : ext === ".mp4"
        ? "video/mp4"
        : ext === ".png"
        ? "image/png"
        : "application/octet-stream";
    streamMediaFile(req, res, resolved, mime);
  });

  app.get("/api/media/previews/:jobId/scenes/:file", (req, res) => {
    const safeJobId = sanitizeFilename(req.params.jobId, "");
    const base = path.join(JOBS_DIR, safeJobId, "scenes");
    const resolved = resolveInDir(base, req.params.file);
    if (!resolved) {
      res.status(400).json({ error: "Invalid preview path." });
      return;
    }
    streamMediaFile(req, res, resolved, "video/mp4");
  });

  app.get("/api/media/previews/:jobId/:file", (req, res) => {
    const safeJobId = sanitizeFilename(req.params.jobId, "");
    const base = path.join(JOBS_DIR, safeJobId);
    const resolved = resolveInDir(base, req.params.file);
    if (!resolved) {
      res.status(400).json({ error: "Invalid preview path." });
      return;
    }
    const ext = path.extname(resolved).toLowerCase();
    const mime = ext === ".wav" ? "audio/wav" : ext === ".mp3" ? "audio/mpeg" : "video/mp4";
    streamMediaFile(req, res, resolved, mime);
  });

  // ---- Vite Dev Middleware / Production Static ----
  if (process.env.NODE_ENV !== "production") {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(ROOT_DIR, "dist");
    app.use(express.static(distDir));
    app.get("*", (_req, res) => {
      res.sendFile(path.join(distDir, "index.html"));
    });
  }

  const PORT = Number(process.env.PORT || 3000);
  app.listen(PORT, "0.0.0.0", () => {
    console.log(`Shabeer AI Video Bot & Studio running on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error("Failed to start server:", err);
  process.exit(1);
});

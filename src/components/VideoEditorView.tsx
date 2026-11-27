import { useEffect, useMemo, useRef, useState } from "react";
import {
  AudioLines,
  Bell,
  Captions,
  Clapperboard,
  Film,
  Loader2,
  Pause,
  Play,
  Plus,
  Radio,
  RefreshCw,
  Search,
  Shield,
  Sliders,
  Sparkles,
  Trash2,
  Upload,
} from "lucide-react";
import {
  CAPTION_TEMPLATES,
  DEFAULT_CAPTION_OVERLAY,
  DEFAULT_VOICE_BAR,
  STYLE_NICHE_CATEGORIES,
  SUBSCRIBE_TEMPLATES,
  VIDEO_STYLES,
  WAVEFORM_OPTIONS,
  getCaptionById,
  getStyleById,
  getSubscribeTemplateById,
  type CaptionMode,
  type CaptionOverlayConfig,
  type RenderJob,
  type SavedAsset,
  type StyleNicheCategory,
  type TimedCaptionCue,
  type VideoQuality,
  type VoiceBarConfig,
  type VoiceBarPosition,
} from "../shared/catalog";

interface VideoEditorViewProps {
  jobs: RenderJob[];
  selectedJobId: string | null;
  onSelectJobId: (id: string) => void;
  stockFiles: SavedAsset[];
  activeSlots: number;
  maxSlots: number;
  onJobUpdated: (job: RenderJob) => void;
  onSwapScene: (
    jobId: string,
    sceneIndex: number,
    payload: Record<string, unknown>
  ) => Promise<void>;
  onUploadSceneMedia: (file: File) => Promise<string | null>;
  onGoToStudio: () => void;
  onGoToHistory: () => void;
  onNotify: (msg: string, type?: "info" | "success" | "error") => void;
}

type InspectorTab = "captions" | "scenes" | "voicebar" | "subscribe";

const VOICE_BAR_COLORS = [
  "#38BDF8",
  "#FACC15",
  "#EF4444",
  "#22C55E",
  "#A855F7",
  "#F97316",
  "#FFFFFF",
];

const VOICE_BAR_POSITIONS: Array<{ id: VoiceBarPosition; label: string }> = [
  { id: "bottom-left", label: "Bottom Left" },
  { id: "bottom-center", label: "Bottom Center" },
  { id: "bottom-right", label: "Bottom Right" },
  { id: "top-left", label: "Top Left" },
  { id: "top-center", label: "Top Center" },
  { id: "top-right", label: "Top Right" },
  { id: "custom", label: "Custom X / Y" },
];

function formatTimecode(sec: number): string {
  const s = Math.max(0, sec);
  const mins = Math.floor(s / 60);
  const rem = s - mins * 60;
  return `${String(mins).padStart(2, "0")}:${rem < 10 ? "0" : ""}${rem.toFixed(1)}`;
}

export function VideoEditorView({
  jobs,
  selectedJobId,
  onSelectJobId,
  stockFiles,
  activeSlots,
  maxSlots,
  onJobUpdated,
  onSwapScene,
  onUploadSceneMedia,
  onGoToStudio,
  onGoToHistory,
  onNotify,
}: VideoEditorViewProps) {
  const editableJobs = useMemo(
    () =>
      jobs.filter(
        (j) =>
          (j.state === "preview_ready" || j.state === "done" || j.state === "rendering" || j.state === "queued") &&
          j.scenes.length > 0
      ),
    [jobs]
  );

  const activeJob = useMemo(() => {
    if (selectedJobId) {
      const found = editableJobs.find((j) => j.id === selectedJobId);
      if (found) return found;
    }
    return editableJobs[0] || null;
  }, [editableJobs, selectedJobId]);

  const [inspectorTab, setInspectorTab] = useState<InspectorTab>("captions");
  const [stageMode, setStageMode] = useState<"composite" | "rendered">("composite");
  const [selectedSceneIdx, setSelectedSceneIdx] = useState(0);
  const [selectedCueIdx, setSelectedCueIdx] = useState<number | null>(null);

  // Editable project draft state synced from activeJob
  const [title, setTitle] = useState("");
  const [styleId, setStyleId] = useState(13);
  const [styleNicheFilter, setStyleNicheFilter] = useState<StyleNicheCategory>("Raven Stories");
  const [quality, setQuality] = useState<VideoQuality>("test");
  const [channelName, setChannelName] = useState("Raven Stories");
  const [captionMode, setCaptionMode] = useState<CaptionMode>("custom");
  const [captionId, setCaptionId] = useState("cap_sunset_pop_karaoke");
  const [captionConfig, setCaptionConfig] = useState<CaptionOverlayConfig>(DEFAULT_CAPTION_OVERLAY);
  const [voiceBar, setVoiceBar] = useState<VoiceBarConfig>(DEFAULT_VOICE_BAR);
  const [subscribeTemplateId, setSubscribeTemplateId] = useState("sub_raven_noir_bar");
  const [subscribeCustomText, setSubscribeCustomText] = useState("");
  const [cues, setCues] = useState<TimedCaptionCue[]>([]);

  // Scene editor inputs
  const [sceneQuery, setSceneQuery] = useState("");
  const [busySceneAction, setBusySceneAction] = useState(false);
  const [rendering, setRendering] = useState(false);

  // Playback state
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const sceneVideoRef = useRef<HTMLVideoElement | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(10);

  // Hydrate editor state whenever user switches job
  const hydratedJobIdRef = useRef<string | null>(null);
  useEffect(() => {
    if (!activeJob) return;
    if (hydratedJobIdRef.current === activeJob.id) return;
    hydratedJobIdRef.current = activeJob.id;

    setTitle(activeJob.title);
    setStyleId(activeJob.styleId);
    setStyleNicheFilter(getStyleById(activeJob.styleId).category);
    setQuality(activeJob.quality);
    setChannelName(activeJob.channelName || "Raven Stories");
    setCaptionMode(activeJob.captionMode || "template");
    setCaptionId(activeJob.captionId || getStyleById(activeJob.styleId).defaultCaptionId);
    setCaptionConfig({ ...DEFAULT_CAPTION_OVERLAY, ...(activeJob.captionConfig || {}) });
    setVoiceBar({
      ...DEFAULT_VOICE_BAR,
      ...(activeJob.voiceBar || {}),
      design: activeJob.voiceBar?.design || activeJob.waveform || "style",
    });
    setSubscribeTemplateId(activeJob.subscribeTemplateId || "none");
    setSubscribeCustomText(activeJob.subscribeCustomText || "");

    const initialCues =
      activeJob.timedCaptions && activeJob.timedCaptions.length > 0
        ? activeJob.timedCaptions
        : activeJob.scenes.map((sc) => ({
            startSec: sc.startSec,
            endSec: sc.endSec,
            text: sc.narration,
          }));
    setCues(initialCues);
    setSelectedSceneIdx(0);
    setSelectedCueIdx(initialCues.length > 0 ? 0 : null);
    setCurrentTime(0);
    setIsPlaying(false);
    setStageMode("composite");

    const maxEnd = activeJob.scenes.reduce((acc, s) => Math.max(acc, s.endSec), 10);
    setDuration(maxEnd);
  }, [activeJob]);

  // Keep scene query/prompt synced with selected scene
  const selectedScene = activeJob?.scenes[selectedSceneIdx] || activeJob?.scenes[0] || null;
  useEffect(() => {
    if (!selectedScene) return;
    setSceneQuery(selectedScene.primaryQuery || "");
  }, [selectedScene?.index, activeJob?.id]);

  // Determine active scene & caption cue at playhead
  const activePlayheadScene = useMemo(() => {
    if (!activeJob || activeJob.scenes.length === 0) return null;
    return (
      activeJob.scenes.find((s) => currentTime >= s.startSec && currentTime < s.endSec) ||
      activeJob.scenes[activeJob.scenes.length - 1]
    );
  }, [activeJob, currentTime]);

  const activePlayheadCue = useMemo(() => {
    return cues.find((c) => currentTime >= c.startSec && currentTime <= c.endSec) || null;
  }, [cues, currentTime]);

  // Sync scene clip video playback with master audio playhead
  useEffect(() => {
    const vid = sceneVideoRef.current;
    if (!vid || !activePlayheadScene) return;
    const offset = Math.max(0, currentTime - activePlayheadScene.startSec);
    if (Math.abs(vid.currentTime - offset) > 0.6) {
      try {
        vid.currentTime = offset;
      } catch {
        // ignore if metadata not loaded yet
      }
    }
    if (isPlaying && vid.paused) {
      vid.play().catch(() => {});
    } else if (!isPlaying && !vid.paused) {
      vid.pause();
    }
  }, [activePlayheadScene?.previewFile, isPlaying, currentTime]);

  const togglePlay = () => {
    const el = audioRef.current;
    if (!el) return;
    if (el.paused) {
      el.play().catch(() => {});
      setIsPlaying(true);
    } else {
      el.pause();
      setIsPlaying(false);
    }
  };

  const seekTo = (sec: number) => {
    const clamped = Math.max(0, Math.min(duration, sec));
    setCurrentTime(clamped);
    if (audioRef.current) {
      audioRef.current.currentTime = clamped;
    }
  };

  const handleSaveAndRender = async () => {
    if (!activeJob) return;
    setRendering(true);
    try {
      const res = await fetch(`/api/jobs/${activeJob.id}/editor-render`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: title.trim() || activeJob.title,
          styleId,
          quality,
          channelName,
          captionMode,
          captionId,
          captionConfig,
          waveform: voiceBar.design,
          voiceBar,
          subscribeTemplateId,
          subscribeCustomText,
          timedCaptions: cues,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Could not start re-render.");
      onJobUpdated(data.job);
      onNotify("Pro Editor changes saved — re-rendering final MP4!", "success");
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "Re-render failed", "error");
    } finally {
      setRendering(false);
    }
  };


  const handleRefetchScene = async () => {
    if (!activeJob || !selectedScene || !sceneQuery.trim()) return;
    setBusySceneAction(true);
    try {
      await onSwapScene(activeJob.id, selectedScene.index, { newQuery: sceneQuery.trim() });
    } finally {
      setBusySceneAction(false);
    }
  };

  const handleUploadForScene = async (file: File | undefined) => {
    if (!file || !activeJob || !selectedScene) return;
    setBusySceneAction(true);
    try {
      const uploaded = await onUploadSceneMedia(file);
      if (uploaded) {
        await onSwapScene(activeJob.id, selectedScene.index, { uploadedFile: uploaded });
      }
    } finally {
      setBusySceneAction(false);
    }
  };

  const updateCue = (idx: number, patch: Partial<TimedCaptionCue>) => {
    setCues((prev) =>
      prev.map((c, i) => {
        if (i !== idx) return c;
        const next = { ...c, ...patch };
        if (next.endSec <= next.startSec + 0.15) {
          next.endSec = Number((next.startSec + 0.3).toFixed(2));
        }
        return next;
      })
    );
  };

  const addCueAtPlayhead = () => {
    const start = Number(currentTime.toFixed(2));
    const end = Number(Math.min(duration, start + 2.5).toFixed(2));
    const next = [...cues, { startSec: start, endSec: Math.max(start + 0.5, end), text: "New caption line" }].sort(
      (a, b) => a.startSec - b.startSec
    );
    setCues(next);
    const idx = next.findIndex((c) => c.startSec === start && c.text === "New caption line");
    setSelectedCueIdx(idx >= 0 ? idx : next.length - 1);
  };

  const deleteCue = (idx: number) => {
    setCues((prev) => prev.filter((_, i) => i !== idx));
    setSelectedCueIdx(null);
  };

  if (!activeJob) {
    return (
      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl py-16 px-6 text-center space-y-3">
        <Sliders className="w-8 h-8 text-slate-300 dark:text-slate-700 mx-auto" />
        <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
          Embedded Pro Video Editor
        </h2>
        <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto">
          Generate or prepare a video in Story Studio first — then open it here to fine-tune synced captions, swap Matchstock scenes, reposition the voiceover bar, switch Subscribe overlays, and re-render.
        </p>
        <button
          type="button"
          onClick={onGoToStudio}
          className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-lg bg-blue-600 hover:bg-blue-700 text-white"
        >
          <Clapperboard className="w-4 h-4" />
          Open Story Studio
        </button>
      </section>
    );
  }

  const styleSpec = getStyleById(styleId);
  const resolvedCapId = captionMode === "template" ? styleSpec.defaultCaptionId : captionId;
  const capSpec = getCaptionById(resolvedCapId);
  const subSpec = getSubscribeTemplateById(subscribeTemplateId);
  const resolvedSubLabel = subscribeCustomText.trim() || subSpec.label;
  const resolvedWave = voiceBar.design === "style" ? styleSpec.defaultWave : voiceBar.design;
  const isVertical = activeJob.aspectRatio === "9:16";
  const isJobBusy = activeJob.state === "queued" || activeJob.state === "rendering";

  // Active karaoke word calculation from playhead
  const cueWords = (activePlayheadCue?.text || "").split(/\s+/).filter(Boolean);
  const activeWordIdx = (() => {
    if (!activePlayheadCue || cueWords.length === 0) return -1;
    const span = Math.max(0.1, activePlayheadCue.endSec - activePlayheadCue.startSec);
    const frac = Math.max(0, Math.min(0.999, (currentTime - activePlayheadCue.startSec) / span));
    return Math.floor(frac * cueWords.length);
  })();

  const voiceBarCss: React.CSSProperties = (() => {
    const wPct = Math.max(15, Math.min(92, voiceBar.widthPct));
    const hPct = Math.max(4, Math.min(18, voiceBar.heightPct));
    const base: React.CSSProperties = {
      width: `${wPct}%`,
      height: `${hPct}%`,
      opacity: voiceBar.opacity,
    };
    if (voiceBar.position === "custom") {
      return { ...base, left: `${voiceBar.xPct}%`, top: `${voiceBar.yPct}%` };
    }
    if (voiceBar.position === "top-left") return { ...base, left: "4%", top: "14%" };
    if (voiceBar.position === "top-center") return { ...base, left: "50%", top: "14%", transform: "translateX(-50%)" };
    if (voiceBar.position === "top-right") return { ...base, right: "4%", top: "14%" };
    if (voiceBar.position === "bottom-center") return { ...base, left: "50%", bottom: "22%", transform: "translateX(-50%)" };
    if (voiceBar.position === "bottom-right") return { ...base, right: "4%", bottom: "22%" };
    return { ...base, left: "4%", bottom: "22%" };
  })();

  const subPosClass = (() => {
    if (subSpec.isTicker) return "top-0 inset-x-0";
    if (subSpec.position === "top-right") return "top-3 right-3";
    if (subSpec.position === "top-center") return "top-3 left-1/2 -translate-x-1/2";
    if (subSpec.position === "bottom-left") return "bottom-12 left-3";
    if (subSpec.position === "bottom-right") return "bottom-12 right-3";
    if (subSpec.position === "bottom-center") return "bottom-12 left-1/2 -translate-x-1/2";
    return "top-3 left-3";
  })();

  return (
    <div className="space-y-5">
      {/* Hidden Master Audio Driver for Live Composite Preview */}
      {activeJob.audioFile && (
        <audio
          ref={audioRef}
          key={activeJob.audioFile}
          src={activeJob.audioFile}
          preload="auto"
          onLoadedMetadata={(e) => {
            const d = e.currentTarget.duration;
            if (Number.isFinite(d) && d > 0) setDuration(d);
          }}
          onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime)}
          onEnded={() => setIsPlaying(false)}
          className="hidden"
        />
      )}

      {/* Top Editor Action Bar */}
      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl px-5 py-3.5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3 min-w-0">
          <div className="flex items-center gap-2">
            <Sliders className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0" />
            <span className="text-sm font-bold text-slate-900 dark:text-white whitespace-nowrap">
              Pro Video Editor
            </span>
          </div>
          <select
            value={activeJob.id}
            onChange={(e) => {
              hydratedJobIdRef.current = null;
              onSelectJobId(e.target.value);
            }}
            className="rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-1.5 text-xs font-medium text-slate-900 dark:text-slate-100 max-w-[260px]"
          >
            {editableJobs.map((j) => (
              <option key={j.id} value={j.id}>
                {j.title} ({j.aspectRatio} · {j.scenes.length} scenes)
              </option>
            ))}
          </select>
          <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
            {activeJob.aspectRatio} · {cues.length} caption cues · {activeJob.scenes.length} scenes
          </span>
        </div>

        <div className="flex items-center gap-2">
          {activeJob.outputFile && (
            <button
              type="button"
              onClick={onGoToHistory}
              className="px-3 py-2 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
            >
              Download in History
            </button>
          )}
          <button
            type="button"
            disabled={rendering || isJobBusy || activeSlots >= 15}
            onClick={handleSaveAndRender}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white whitespace-nowrap"
          >
            {rendering || isJobBusy ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Sparkles className="w-3.5 h-3.5" />
            )}
            {isJobBusy
              ? `Rendering (${activeJob.progress}%)...`
              : "Save & Re-Render Final MP4"}
          </button>
        </div>
      </section>

      {/* Live Re-Render Progress Bar */}
      {isJobBusy && (
        <section className="bg-blue-50/70 dark:bg-blue-950/30 border border-blue-200 dark:border-blue-900 rounded-xl px-5 py-3 space-y-2">
          <div className="flex items-center justify-between text-xs">
            <span className="font-medium text-blue-900 dark:text-blue-200">
              {activeJob.stage} — Applying your caption, voice bar, scene &amp; subscribe edits...
            </span>
            <span className="font-mono tabular-nums font-bold text-blue-700 dark:text-blue-300">
              {activeJob.progress}%
            </span>
          </div>
          <div className="h-2 rounded-full bg-blue-100 dark:bg-blue-950 overflow-hidden">
            <div
              className="h-full bg-blue-600 transition-all duration-500"
              style={{ width: `${activeJob.progress}%` }}
            />
          </div>
        </section>
      )}

      {/* Main Editor 2-Column Workspace */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
        {/* Left/Center: Interactive Stage + 4-Track Visual Timeline */}
        <div className="xl:col-span-7 space-y-4">
          {/* Preview Stage */}
          <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg">
                <button
                  type="button"
                  onClick={() => setStageMode("composite")}
                  className={`px-3 py-1 text-xs font-medium rounded-md whitespace-nowrap ${
                    stageMode === "composite"
                      ? "bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm"
                      : "text-slate-600 dark:text-slate-400"
                  }`}
                >
                  Live Composite Stage
                </button>
                <button
                  type="button"
                  disabled={!activeJob.outputFile}
                  onClick={() => {
                    if (audioRef.current && !audioRef.current.paused) {
                      audioRef.current.pause();
                      setIsPlaying(false);
                    }
                    setStageMode("rendered");
                  }}
                  className={`px-3 py-1 text-xs font-medium rounded-md whitespace-nowrap disabled:opacity-40 ${
                    stageMode === "rendered"
                      ? "bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm"
                      : "text-slate-600 dark:text-slate-400"
                  }`}
                >
                  Final MP4 Output
                </button>
              </div>

              {stageMode === "composite" && (
                <div className="flex items-center gap-2.5">
                  <button
                    type="button"
                    onClick={togglePlay}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-slate-900 dark:bg-blue-600 text-white whitespace-nowrap"
                  >
                    {isPlaying ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
                    {isPlaying ? "Pause" : "Play Preview"}
                  </button>
                  <span className="text-xs font-mono tabular-nums text-slate-600 dark:text-slate-300">
                    {formatTimecode(currentTime)} / {formatTimecode(duration)}
                  </span>
                </div>
              )}
            </div>

            {stageMode === "rendered" && activeJob.outputFile ? (
              <div className="flex justify-center bg-slate-950 rounded-xl p-3">
                <video
                  key={activeJob.outputFile + activeJob.updatedAt}
                  src={`/api/media/outputs/${encodeURIComponent(activeJob.outputFile)}?v=${activeJob.updatedAt}`}
                  controls
                  className={
                    isVertical
                      ? "max-h-[440px] aspect-[9/16] rounded-lg"
                      : "w-full aspect-video rounded-lg"
                  }
                />
              </div>
            ) : (
              <div className="flex justify-center bg-slate-950 rounded-xl p-3">
                <div
                  className={`relative overflow-hidden rounded-lg bg-black select-none ${
                    isVertical ? "w-[240px] aspect-[9/16]" : "w-full aspect-video"
                  }`}
                >
                  {/* Active Scene Clip Video */}
                  {activePlayheadScene?.previewFile ? (
                    <video
                      ref={sceneVideoRef}
                      key={activePlayheadScene.previewFile}
                      src={activePlayheadScene.previewFile}
                      muted
                      playsInline
                      loop
                      preload="auto"
                      className="absolute inset-0 w-full h-full object-cover"
                      style={{
                        filter: styleSpec.darkBg ? "brightness(0.68)" : "brightness(0.88)",
                      }}
                    />
                  ) : (
                    <div className="absolute inset-0 flex items-center justify-center text-slate-500 text-xs">
                      No preview clip loaded
                    </div>
                  )}

                  <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-black/15 to-black/25 pointer-events-none" />

                  {/* Niche News / Tactical Overlays */}
                  {styleSpec.hasNewsBanner && subSpec.id === "none" && (
                    <div className="absolute top-0 inset-x-0 bg-red-700/95 text-white px-3 py-1 flex items-center gap-2 text-[10px] font-bold uppercase tracking-wider">
                      <Radio className="w-3 h-3 text-amber-300" />
                      <span>BREAKING STORY · {channelName || "LIVE REPORT"}</span>
                    </div>
                  )}
                  {styleSpec.hasTacticalHud && (
                    <div className="absolute top-2.5 right-2.5 flex items-center gap-1.5 px-2 py-0.5 rounded bg-slate-950/75 border border-sky-400/40 text-[9px] font-mono text-sky-300">
                      <Shield className="w-2.5 h-2.5" />
                      OPS · LIVE FEED
                    </div>
                  )}

                  {/* Subscribe Overlay */}
                  {subSpec.id !== "none" && resolvedSubLabel && (
                    subSpec.isTicker ? (
                      <div
                        className={`absolute ${subPosClass} px-3 py-1.5 flex items-center justify-center gap-2`}
                        style={{
                          backgroundColor: subSpec.bgHex,
                          color: subSpec.textHex,
                          borderBottom: `2px solid ${subSpec.accentHex}`,
                        }}
                      >
                        <span className="text-[10px] font-bold tracking-wider uppercase truncate">
                          {resolvedSubLabel}
                        </span>
                      </div>
                    ) : (
                      <div
                        className={`absolute ${subPosClass} flex items-center gap-1.5 px-2.5 py-1 rounded shadow-md`}
                        style={{
                          backgroundColor: `${subSpec.bgHex}EB`,
                          color: subSpec.textHex,
                          borderLeft: `3px solid ${subSpec.accentHex}`,
                        }}
                      >
                        <div className="leading-tight">
                          <div className="text-[10px] font-extrabold uppercase tracking-wide">
                            {resolvedSubLabel}
                          </div>
                          {subSpec.subLabel && (
                            <div className="text-[8px] opacity-80 uppercase">{subSpec.subLabel}</div>
                          )}
                        </div>
                        {subSpec.hasBell && (
                          <Bell className="w-3 h-3 shrink-0" style={{ color: subSpec.accentHex }} />
                        )}
                      </div>
                    )
                  )}

                  {/* Adjustable Voice Bar Preview */}
                  {resolvedWave !== "off" && (
                    <div
                      className={`absolute flex items-center justify-center gap-[3px] px-2 py-1 pointer-events-none ${
                        voiceBar.bgEnabled ? "rounded-md bg-slate-950/70 border border-white/15" : ""
                      }`}
                      style={voiceBarCss}
                    >
                      {Array.from({ length: 20 }, (_, i) => {
                        const waveH = isPlaying
                          ? Math.max(18, Math.round(Math.abs(Math.sin(currentTime * 6 + i * 0.6)) * 100))
                          : 24 + ((i * 19) % 58);
                        return (
                          <span
                            key={i}
                            className="rounded-full"
                            style={{
                              backgroundColor: voiceBar.color || "#38BDF8",
                              width: "3px",
                              height: `${waveH}%`,
                            }}
                          />
                        );
                      })}
                    </div>
                  )}

                  {/* Live Synced Caption Cue */}
                  {captionConfig.enabled && activePlayheadCue && (
                    <div
                      className="absolute inset-x-4 text-center pointer-events-none"
                      style={{
                        bottom: `${Math.max(4, Math.min(45, captionConfig.marginVPct))}%`,
                      }}
                    >
                      <div
                        className="inline-block max-w-full px-3 py-1 rounded-md font-bold leading-snug"
                        style={{
                          fontSize: `${Math.round((isVertical ? 13 : 16) * captionConfig.fontScale)}px`,
                          backgroundColor:
                            capSpec.mode === "band" || capSpec.mode === "phrasebox"
                              ? `${capSpec.highlightColor || "#0F172A"}E6`
                              : captionConfig.boldBox
                              ? "rgba(9, 9, 11, 0.86)"
                              : "transparent",
                          color: capSpec.textColor,
                          textShadow: "0 1px 6px #000",
                        }}
                      >
                        {cueWords.map((raw, idx) => {
                          const w = capSpec.uppercase ? raw.toUpperCase() : raw;
                          const isActive = idx === activeWordIdx;
                          return (
                            <span
                              key={idx}
                              className="inline-block mx-[2.5px]"
                              style={{
                                color: isActive
                                  ? capSpec.highlightColor || "#FACC15"
                                  : capSpec.textColor,
                              }}
                            >
                              {w}
                            </span>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* Scrubber Slider */}
            {stageMode === "composite" && (
              <div className="space-y-1">
                <input
                  type="range"
                  min={0}
                  max={Math.max(1, duration)}
                  step={0.05}
                  value={Math.min(duration, currentTime)}
                  onChange={(e) => seekTo(Number(e.target.value))}
                  className="w-full accent-blue-600 cursor-pointer"
                />
              </div>
            )}
          </section>

          {/* 4-Track Visual Timeline */}
          <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-3">
            <div className="flex items-center justify-between text-xs">
              <span className="font-semibold text-slate-900 dark:text-slate-100">
                Multi-Track Timeline ({formatTimecode(duration)})
              </span>
              <span className="text-slate-500 dark:text-slate-400">
                Click any scene or caption block to edit
              </span>
            </div>

            <div className="space-y-2 relative">
              {/* Track 1: Visual Scenes / Nano Banana Images */}
              <div className="flex items-center gap-2">
                <span className="w-20 text-[11px] font-medium text-slate-500 dark:text-slate-400 shrink-0 truncate">
                  V1 Scenes
                </span>
                <div className="flex-1 h-10 bg-slate-100 dark:bg-slate-950 rounded-lg border border-slate-200 dark:border-slate-800 flex overflow-hidden p-0.5 gap-0.5">
                  {activeJob.scenes.map((sc) => {
                    const widthPct = Math.max(4, (sc.durationSec / Math.max(1, duration)) * 100);
                    const isSel = selectedSceneIdx === sc.index;
                    return (
                      <button
                        key={sc.index}
                        type="button"
                        onClick={() => {
                          setSelectedSceneIdx(sc.index);
                          setInspectorTab("scenes");
                          seekTo(sc.startSec + 0.05);
                        }}
                        style={{ width: `${widthPct}%` }}
                        title={`Scene ${sc.index + 1}: ${sc.clipTitle} (${sc.durationSec.toFixed(1)}s)`}
                        className={`h-full rounded px-1.5 text-left overflow-hidden transition-colors border ${
                          isSel
                            ? "bg-blue-600 border-blue-400 text-white"
                            : sc.isAiImage
                            ? "bg-amber-500/20 border-amber-500/40 text-amber-900 dark:text-amber-200 hover:bg-amber-500/30"
                            : "bg-slate-200 dark:bg-slate-800 border-slate-300 dark:border-slate-700 text-slate-800 dark:text-slate-200 hover:bg-slate-300 dark:hover:bg-slate-700"
                        }`}
                      >
                        <div className="text-[10px] font-mono font-bold truncate">
                          S{sc.index + 1} · {sc.durationSec.toFixed(0)}s
                        </div>
                        <div className="text-[9px] opacity-80 truncate">{sc.provider}</div>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Track 2: Voice-Synced Captions */}
              <div className="flex items-center gap-2">
                <span className="w-20 text-[11px] font-medium text-slate-500 dark:text-slate-400 shrink-0 truncate">
                  T1 Captions
                </span>
                <div className="flex-1 h-8 bg-slate-100 dark:bg-slate-950 rounded-lg border border-slate-200 dark:border-slate-800 relative overflow-hidden">
                  {cues.map((cue, idx) => {
                    const leftPct = (cue.startSec / Math.max(1, duration)) * 100;
                    const wPct = Math.max(2, ((cue.endSec - cue.startSec) / Math.max(1, duration)) * 100);
                    const isSel = selectedCueIdx === idx;
                    return (
                      <button
                        key={idx}
                        type="button"
                        onClick={() => {
                          setSelectedCueIdx(idx);
                          setInspectorTab("captions");
                          seekTo(cue.startSec + 0.05);
                        }}
                        style={{ left: `${leftPct}%`, width: `${wPct}%` }}
                        title={`${cue.startSec.toFixed(1)}s–${cue.endSec.toFixed(1)}s: ${cue.text}`}
                        className={`absolute top-1 bottom-1 rounded px-1 text-[9px] font-medium truncate border ${
                          isSel
                            ? "bg-emerald-600 border-emerald-400 text-white z-10"
                            : "bg-emerald-500/20 border-emerald-500/40 text-emerald-900 dark:text-emerald-200 hover:bg-emerald-500/35"
                        }`}
                      >
                        {cue.text}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Track 3: Voiceover Bar */}
              <div className="flex items-center gap-2">
                <span className="w-20 text-[11px] font-medium text-slate-500 dark:text-slate-400 shrink-0 truncate">
                  A1 Voice Bar
                </span>
                <button
                  type="button"
                  onClick={() => setInspectorTab("voicebar")}
                  className="flex-1 h-7 rounded-lg border border-sky-300 dark:border-sky-900 bg-sky-50 dark:bg-sky-950/40 px-3 flex items-center justify-between text-[11px] text-sky-800 dark:text-sky-300 hover:bg-sky-100 dark:hover:bg-sky-950/70"
                >
                  <span className="font-medium truncate">
                    {resolvedWave === "off"
                      ? "Voice Bar Disabled"
                      : `Voice Bar: ${resolvedWave} · ${voiceBar.position} (${voiceBar.widthPct}% × ${voiceBar.heightPct}%)`}
                  </span>
                  <span
                    className="w-3 h-3 rounded-sm border border-black/20 shrink-0"
                    style={{ backgroundColor: voiceBar.color }}
                  />
                </button>
              </div>

              {/* Track 4: Subscribe CTA Overlay */}
              <div className="flex items-center gap-2">
                <span className="w-20 text-[11px] font-medium text-slate-500 dark:text-slate-400 shrink-0 truncate">
                  O1 Subscribe
                </span>
                <button
                  type="button"
                  onClick={() => setInspectorTab("subscribe")}
                  className="flex-1 h-7 rounded-lg border border-rose-300 dark:border-rose-900 bg-rose-50 dark:bg-rose-950/40 px-3 flex items-center justify-between text-[11px] text-rose-800 dark:text-rose-300 hover:bg-rose-100 dark:hover:bg-rose-950/70"
                >
                  <span className="font-medium truncate">
                    {subSpec.id === "none"
                      ? "No Subscribe Overlay"
                      : `${subSpec.name} · "${resolvedSubLabel}"`}
                  </span>
                  <span className="font-mono text-[10px] opacity-80">Style #{styleSpec.id}</span>
                </button>
              </div>
            </div>
          </section>
        </div>

        {/* Right Column: 4-Tab Inspector Panel */}
        <section className="xl:col-span-5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
          <div className="grid grid-cols-4 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60">
            {(
              [
                { id: "captions", label: "Captions", icon: Captions },
                { id: "scenes", label: "Scenes", icon: Film },
                { id: "voicebar", label: "Voice Bar", icon: AudioLines },
                { id: "subscribe", label: "Subscribe", icon: Bell },
              ] as const
            ).map((t) => {
              const Icon = t.icon;
              const active = inspectorTab === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setInspectorTab(t.id)}
                  className={`flex items-center justify-center gap-1.5 py-3 text-xs font-semibold border-b-2 transition-colors whitespace-nowrap ${
                    active
                      ? "border-blue-600 text-blue-600 dark:text-blue-400 bg-white dark:bg-slate-900"
                      : "border-transparent text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white"
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  {t.label}
                </button>
              );
            })}
          </div>

          <div className="p-4 space-y-4 max-h-[680px] overflow-y-auto">
            {/* TAB 1: CAPTIONS INSPECTOR */}
            {inspectorTab === "captions" && (
              <div className="space-y-4">
                <div className="flex items-center justify-between gap-2">
                  <label className="flex items-center gap-2 text-xs font-semibold text-slate-800 dark:text-slate-200 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={captionConfig.enabled}
                      onChange={(e) =>
                        setCaptionConfig((c) => ({ ...c, enabled: e.target.checked }))
                      }
                      className="rounded border-slate-300 text-blue-600"
                    />
                    Burn Captions into Final Video
                  </label>
                  <label className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-400 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={captionConfig.boldBox}
                      onChange={(e) =>
                        setCaptionConfig((c) => ({ ...c, boldBox: e.target.checked }))
                      }
                      className="rounded border-slate-300 text-blue-600"
                    />
                    Dark Contrast Box
                  </label>
                </div>

                {/* Size & Position Sliders */}
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <div className="flex justify-between text-[11px] text-slate-600 dark:text-slate-400 mb-1">
                      <span>Font Size</span>
                      <span className="font-mono">{Math.round(captionConfig.fontScale * 100)}%</span>
                    </div>
                    <input
                      type="range"
                      min={0.75}
                      max={1.5}
                      step={0.05}
                      value={captionConfig.fontScale}
                      onChange={(e) =>
                        setCaptionConfig((c) => ({ ...c, fontScale: Number(e.target.value) }))
                      }
                      className="w-full accent-blue-600"
                    />
                  </div>
                  <div>
                    <div className="flex justify-between text-[11px] text-slate-600 dark:text-slate-400 mb-1">
                      <span>Vertical Height</span>
                      <span className="font-mono">{captionConfig.marginVPct}%</span>
                    </div>
                    <input
                      type="range"
                      min={4}
                      max={42}
                      step={1}
                      value={captionConfig.marginVPct}
                      onChange={(e) =>
                        setCaptionConfig((c) => ({ ...c, marginVPct: Number(e.target.value) }))
                      }
                      className="w-full accent-blue-600"
                    />
                  </div>
                </div>

                {/* Caption Style Picker */}
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                    Caption Template Design ({CAPTION_TEMPLATES.length})
                  </label>
                  <select
                    value={resolvedCapId}
                    onChange={(e) => {
                      setCaptionMode("custom");
                      setCaptionId(e.target.value);
                    }}
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-xs text-slate-900 dark:text-slate-100"
                  >
                    {CAPTION_TEMPLATES.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name} ({c.mode})
                      </option>
                    ))}
                  </select>
                </div>

                {/* Timed Cues List */}
                <div className="pt-2 border-t border-slate-200 dark:border-slate-800 space-y-2.5">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                      Synced Caption Cues ({cues.length})
                    </span>
                    <button
                      type="button"
                      onClick={addCueAtPlayhead}
                      className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold rounded-md bg-blue-50 dark:bg-blue-950/50 text-blue-700 dark:text-blue-300 hover:bg-blue-100"
                    >
                      <Plus className="w-3 h-3" />
                      Add Cue
                    </button>
                  </div>

                  <div className="space-y-2 max-h-[340px] overflow-y-auto pr-1">
                    {cues.map((cue, idx) => {
                      const isSel = selectedCueIdx === idx;
                      return (
                        <div
                          key={idx}
                          onClick={() => {
                            setSelectedCueIdx(idx);
                            seekTo(cue.startSec + 0.05);
                          }}
                          className={`p-2.5 rounded-lg border space-y-2 cursor-pointer transition-colors ${
                            isSel
                              ? "border-blue-500 bg-blue-50/40 dark:bg-blue-950/25"
                              : "border-slate-200 dark:border-slate-800 bg-slate-50/40 dark:bg-slate-950/40"
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex items-center gap-1.5 text-[11px] font-mono">
                              <input
                                type="number"
                                step={0.1}
                                min={0}
                                value={cue.startSec}
                                onClick={(e) => e.stopPropagation()}
                                onChange={(e) =>
                                  updateCue(idx, { startSec: Math.max(0, Number(e.target.value) || 0) })
                                }
                                className="w-16 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-1.5 py-0.5 text-[11px] text-slate-900 dark:text-slate-100"
                              />
                              <span className="text-slate-400">–</span>
                              <input
                                type="number"
                                step={0.1}
                                min={0.2}
                                value={cue.endSec}
                                onClick={(e) => e.stopPropagation()}
                                onChange={(e) =>
                                  updateCue(idx, { endSec: Math.max(0.2, Number(e.target.value) || 0.5) })
                                }
                                className="w-16 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-1.5 py-0.5 text-[11px] text-slate-900 dark:text-slate-100"
                              />
                              <span className="text-slate-400">s</span>
                            </div>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                deleteCue(idx);
                              }}
                              className="p-1 text-slate-400 hover:text-red-500"
                              aria-label="Delete caption cue"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                          <input
                            type="text"
                            value={cue.text}
                            onClick={(e) => e.stopPropagation()}
                            onChange={(e) => updateCue(idx, { text: e.target.value })}
                            className="w-full rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-xs text-slate-900 dark:text-slate-100"
                          />
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>
            )}

            {/* TAB 2: SCENES & NANO BANANA PRO INSPECTOR */}
            {inspectorTab === "scenes" && selectedScene && (
              <div className="space-y-4">
                <div className="flex items-center justify-between">
                  <div>
                    <div className="text-xs font-bold text-slate-900 dark:text-white">
                      Scene {selectedScene.index + 1} of {activeJob.scenes.length}
                    </div>
                    <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                      {selectedScene.startSec.toFixed(1)}s – {selectedScene.endSec.toFixed(1)}s ({selectedScene.durationSec.toFixed(1)}s) · {selectedScene.provider}
                    </div>
                  </div>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      disabled={selectedSceneIdx <= 0}
                      onClick={() => setSelectedSceneIdx((i) => Math.max(0, i - 1))}
                      className="px-2 py-1 text-xs rounded border border-slate-200 dark:border-slate-700 disabled:opacity-40"
                    >
                      Prev
                    </button>
                    <button
                      type="button"
                      disabled={selectedSceneIdx >= activeJob.scenes.length - 1}
                      onClick={() =>
                        setSelectedSceneIdx((i) => Math.min(activeJob.scenes.length - 1, i + 1))
                      }
                      className="px-2 py-1 text-xs rounded border border-slate-200 dark:border-slate-700 disabled:opacity-40"
                    >
                      Next
                    </button>
                  </div>
                </div>


                {/* Matchstock / Pinterest Live Re-Search */}
                <div className="space-y-2">
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                    Swap from Pinterest &amp; Matchstock Media
                  </label>
                  <div className="flex gap-1.5">
                    <input
                      type="text"
                      value={sceneQuery}
                      onChange={(e) => setSceneQuery(e.target.value)}
                      placeholder="e.g. navy aircraft carrier ocean sunset"
                      className="flex-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2.5 py-1.5 text-xs text-slate-900 dark:text-slate-100"
                    />
                    <button
                      type="button"
                      disabled={busySceneAction}
                      onClick={handleRefetchScene}
                      className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold rounded-lg bg-slate-900 dark:bg-blue-600 text-white disabled:opacity-50 whitespace-nowrap"
                    >
                      {busySceneAction ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Search className="w-3.5 h-3.5" />
                      )}
                      Fetch
                    </button>
                  </div>
                </div>

                {/* Upload Local Clip / Image for this scene */}
                <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-200 dark:border-slate-800">
                  <label className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-700">
                    <Upload className="w-3.5 h-3.5" />
                    Upload Video / Photo
                    <input
                      type="file"
                      accept="video/*,image/*"
                      className="hidden"
                      onChange={(e) => handleUploadForScene(e.target.files?.[0])}
                    />
                  </label>

                  {stockFiles.length > 0 && (
                    <select
                      defaultValue=""
                      onChange={async (e) => {
                        if (!e.target.value) return;
                        setBusySceneAction(true);
                        try {
                          await onSwapScene(activeJob.id, selectedScene.index, {
                            stockFile: e.target.value,
                          });
                        } finally {
                          setBusySceneAction(false);
                        }
                      }}
                      className="flex-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2.5 py-1.5 text-xs text-slate-900 dark:text-slate-100"
                    >
                      <option value="">Or pick from Saved Library...</option>
                      {stockFiles.map((f) => (
                        <option key={f.name} value={f.name}>
                          {f.name}
                        </option>
                      ))}
                    </select>
                  )}
                </div>

                {/* Alternate Search Candidates */}
                {selectedScene.candidates.length > 0 && (
                  <div className="space-y-1.5">
                    <div className="text-[11px] font-semibold text-slate-600 dark:text-slate-400">
                      Alternative Matched Clips ({selectedScene.candidates.length})
                    </div>
                    <div className="space-y-1 max-h-40 overflow-y-auto">
                      {selectedScene.candidates.map((cand) => (
                        <button
                          key={cand.id}
                          type="button"
                          disabled={busySceneAction}
                          onClick={async () => {
                            setBusySceneAction(true);
                            try {
                              await onSwapScene(activeJob.id, selectedScene.index, {
                                candidateUrl: cand.url,
                                candidateTitle: cand.title,
                                candidateProvider: cand.provider,
                              });
                            } finally {
                              setBusySceneAction(false);
                            }
                          }}
                          className="w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs text-left"
                        >
                          <span className="truncate text-slate-800 dark:text-slate-200">
                            {cand.title}
                          </span>
                          <span className="text-[10px] font-mono text-slate-400 shrink-0">
                            {cand.provider}
                          </span>
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* TAB 3: ADJUSTABLE VOICEOVER BAR INSPECTOR */}
            {inspectorTab === "voicebar" && (
              <div className="space-y-4">
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                      Voice Bar Design
                    </label>
                    <select
                      value={voiceBar.design}
                      onChange={(e) =>
                        setVoiceBar((v) => ({
                          ...v,
                          design: e.target.value as VoiceBarConfig["design"],
                        }))
                      }
                      className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2.5 py-2 text-xs text-slate-900 dark:text-slate-100"
                    >
                      {WAVEFORM_OPTIONS.map((w) => (
                        <option key={w.id} value={w.id}>
                          {w.label}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                      Position Preset
                    </label>
                    <select
                      value={voiceBar.position}
                      onChange={(e) =>
                        setVoiceBar((v) => ({
                          ...v,
                          position: e.target.value as VoiceBarPosition,
                        }))
                      }
                      className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2.5 py-2 text-xs text-slate-900 dark:text-slate-100"
                    >
                      {VOICE_BAR_POSITIONS.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.label}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                {voiceBar.position === "custom" && (
                  <div className="grid grid-cols-2 gap-3 p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                    <div>
                      <div className="flex justify-between text-[11px] text-slate-600 dark:text-slate-400 mb-1">
                        <span>Horizontal X</span>
                        <span className="font-mono">{voiceBar.xPct}%</span>
                      </div>
                      <input
                        type="range"
                        min={0}
                        max={85}
                        value={voiceBar.xPct}
                        onChange={(e) => setVoiceBar((v) => ({ ...v, xPct: Number(e.target.value) }))}
                        className="w-full accent-blue-600"
                      />
                    </div>
                    <div>
                      <div className="flex justify-between text-[11px] text-slate-600 dark:text-slate-400 mb-1">
                        <span>Vertical Y</span>
                        <span className="font-mono">{voiceBar.yPct}%</span>
                      </div>
                      <input
                        type="range"
                        min={2}
                        max={88}
                        value={voiceBar.yPct}
                        onChange={(e) => setVoiceBar((v) => ({ ...v, yPct: Number(e.target.value) }))}
                        className="w-full accent-blue-600"
                      />
                    </div>
                  </div>
                )}

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <div className="flex justify-between text-[11px] text-slate-600 dark:text-slate-400 mb-1">
                      <span>Bar Width</span>
                      <span className="font-mono">{voiceBar.widthPct}%</span>
                    </div>
                    <input
                      type="range"
                      min={15}
                      max={92}
                      value={voiceBar.widthPct}
                      onChange={(e) => setVoiceBar((v) => ({ ...v, widthPct: Number(e.target.value) }))}
                      className="w-full accent-blue-600"
                    />
                  </div>
                  <div>
                    <div className="flex justify-between text-[11px] text-slate-600 dark:text-slate-400 mb-1">
                      <span>Bar Height</span>
                      <span className="font-mono">{voiceBar.heightPct}%</span>
                    </div>
                    <input
                      type="range"
                      min={4}
                      max={16}
                      value={voiceBar.heightPct}
                      onChange={(e) => setVoiceBar((v) => ({ ...v, heightPct: Number(e.target.value) }))}
                      className="w-full accent-blue-600"
                    />
                  </div>
                </div>

                <div>
                  <div className="flex justify-between text-[11px] text-slate-600 dark:text-slate-400 mb-1">
                    <span>Opacity</span>
                    <span className="font-mono">{Math.round(voiceBar.opacity * 100)}%</span>
                  </div>
                  <input
                    type="range"
                    min={0.3}
                    max={1}
                    step={0.05}
                    value={voiceBar.opacity}
                    onChange={(e) => setVoiceBar((v) => ({ ...v, opacity: Number(e.target.value) }))}
                    className="w-full accent-blue-600"
                  />
                </div>

                <div className="space-y-1.5">
                  <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400">
                    Waveform Color
                  </label>
                  <div className="flex flex-wrap items-center gap-2">
                    {VOICE_BAR_COLORS.map((hex) => (
                      <button
                        key={hex}
                        type="button"
                        onClick={() => setVoiceBar((v) => ({ ...v, color: hex }))}
                        className={`w-6 h-6 rounded-full border-2 ${
                          voiceBar.color.toUpperCase() === hex
                            ? "border-blue-600 scale-110"
                            : "border-slate-300 dark:border-slate-700"
                        }`}
                        style={{ backgroundColor: hex }}
                        aria-label={`Color ${hex}`}
                      />
                    ))}
                    <input
                      type="color"
                      value={voiceBar.color}
                      onChange={(e) => setVoiceBar((v) => ({ ...v, color: e.target.value }))}
                      className="w-8 h-6 rounded cursor-pointer border border-slate-300 dark:border-slate-700"
                    />
                  </div>
                </div>

                <label className="flex items-center gap-2 text-xs font-medium text-slate-700 dark:text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={voiceBar.bgEnabled}
                    onChange={(e) => setVoiceBar((v) => ({ ...v, bgEnabled: e.target.checked }))}
                    className="rounded border-slate-300 text-blue-600"
                  />
                  Show dark translucent backing panel behind voice bar
                </label>

                <button
                  type="button"
                  onClick={() => setVoiceBar(DEFAULT_VOICE_BAR)}
                  className="inline-flex items-center gap-1 text-xs text-slate-500 hover:text-slate-800 dark:hover:text-slate-200"
                >
                  <RefreshCw className="w-3 h-3" />
                  Reset Voice Bar to Default
                </button>
              </div>
            )}

            {/* TAB 4: SUBSCRIBE TEMPLATES & VIDEO STYLE */}
            {inspectorTab === "subscribe" && (
              <div className="space-y-4">
                <div className="grid grid-cols-2 gap-2.5">
                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                      Video Title
                    </label>
                    <input
                      type="text"
                      value={title}
                      onChange={(e) => setTitle(e.target.value)}
                      className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2.5 py-1.5 text-xs text-slate-900 dark:text-slate-100"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                      Render Quality
                    </label>
                    <select
                      value={quality}
                      onChange={(e) => setQuality(e.target.value as VideoQuality)}
                      className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2.5 py-1.5 text-xs text-slate-900 dark:text-slate-100"
                    >
                      <option value="test">720p Fast</option>
                      <option value="final">1080p HD</option>
                    </select>
                  </div>
                </div>

                {/* Subscribe Overlay Picker (14 Templates + None) */}
                <div className="space-y-2">
                  <label className="block text-xs font-semibold text-slate-800 dark:text-slate-200">
                    Subscribe Overlay Template ({SUBSCRIBE_TEMPLATES.length - 1} Templates)
                  </label>
                  <div className="grid grid-cols-2 gap-1.5 max-h-48 overflow-y-auto pr-1">
                    {SUBSCRIBE_TEMPLATES.map((tpl) => {
                      const active = subscribeTemplateId === tpl.id;
                      return (
                        <button
                          key={tpl.id}
                          type="button"
                          onClick={() => setSubscribeTemplateId(tpl.id)}
                          className={`flex items-center gap-2 px-2.5 py-2 rounded-lg border text-left text-xs transition-colors ${
                            active
                              ? "border-blue-600 bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300 font-semibold"
                              : "border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
                          }`}
                        >
                          <span
                            className="w-3 h-3 rounded-sm shrink-0 border border-black/15"
                            style={{ backgroundColor: tpl.id === "none" ? "#94A3B8" : tpl.accentHex }}
                          />
                          <span className="truncate">{tpl.name}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div>
                  <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                    Custom Subscribe Text (optional override)
                  </label>
                  <input
                    type="text"
                    value={subscribeCustomText}
                    onChange={(e) => setSubscribeCustomText(e.target.value)}
                    placeholder={subSpec.label || "e.g. SUBSCRIBE TO RAVEN STORIES"}
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2.5 py-1.5 text-xs text-slate-900 dark:text-slate-100"
                  />
                </div>

                {/* Video Style Switcher */}
                <div className="pt-2 border-t border-slate-200 dark:border-slate-800 space-y-2">
                  <label className="block text-xs font-semibold text-slate-800 dark:text-slate-200">
                    Raven Stories &amp; Niche Template
                  </label>
                  <div className="flex flex-wrap gap-1">
                    {STYLE_NICHE_CATEGORIES.map((cat) => (
                      <button
                        key={cat}
                        type="button"
                        onClick={() => setStyleNicheFilter(cat)}
                        className={`px-2 py-1 text-[11px] font-medium rounded-md ${
                          styleNicheFilter === cat
                            ? "bg-blue-600 text-white"
                            : "bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400"
                        }`}
                      >
                        {cat}
                      </button>
                    ))}
                  </div>
                  <select
                    value={styleId}
                    onChange={(e) => setStyleId(Number(e.target.value))}
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2.5 py-2 text-xs text-slate-900 dark:text-slate-100"
                  >
                    {VIDEO_STYLES.filter((s) => s.category === styleNicheFilter).map((s) => (
                      <option key={s.id} value={s.id}>
                        #{s.id} · {s.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            )}
          </div>
        </section>
      </div>
    </div>
  );
}

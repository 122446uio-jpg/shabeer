import { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  AudioLines,
  Bell,
  Captions,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Download,
  Film,
  Globe,
  ImagePlus,
  Images,
  KeyRound,
  Loader2,
  Mic,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Sliders,
  Sparkles,
  Trash2,
  Upload,
  Video,
  Volume2,
  X,
} from "lucide-react";
import {
  CAPTION_TEMPLATES,
  ELEVEN_STOCK_SOURCES,
  STUDIO_SAMPLE_ASSETS,
  STYLE_NICHE_CATEGORIES,
  SUBSCRIBE_TEMPLATES,
  VIDEO_STYLES,
  WAVEFORM_OPTIONS,
  getStyleById,
  type ElevenOfficialVoice,
  type ElevenPoolSummary,
  type PremiumStockSource,
  type RenderJob,
  type SavedAsset,
  type StudioConfig,
  type StyleNicheCategory,
  type VoiceBarPosition,
} from "../shared/catalog";
import { LiveStylePreview } from "./LiveStylePreview";
import { SceneStoryboard } from "./SceneStoryboard";

interface StudioWorkspaceProps {
  config: StudioConfig;
  onChangeConfig: (patch: Partial<StudioConfig>) => void;
  stockFiles: SavedAsset[];
  characters: SavedAsset[];
  elevenPool: ElevenPoolSummary | null;
  elevenVoices: ElevenOfficialVoice[];
  onRefreshElevenVoices: () => Promise<void>;
  onCloneVoice: (payload: {
    name: string;
    description?: string;
    accent?: string;
    audioUrl?: string;
    files: File[];
  }) => Promise<ElevenOfficialVoice | null>;
  onDeleteVoice: (voiceId: string) => Promise<void>;
  onPoolChange: (next: ElevenPoolSummary) => void;
  onOpenPoolTab: () => void;
  onOpenHistoryTab: () => void;
  onOpenEditorForJob: (jobId: string) => void;
  jobs: RenderJob[];
  focusedReviewJob: RenderJob | null;
  onSelectReviewJob: (jobId: string | null) => void;
  activeSlots: number;
  maxSlots: number;
  submitting: boolean;
  onPrepareScenes: () => Promise<void>;
  onUploadAudio: (file: File) => Promise<void>;
  onUploadCharacter: (file: File, name?: string) => Promise<void>;
  onUploadBackground: (file: File) => Promise<void>;
  onUploadSceneMedia: (file: File) => Promise<string | null>;
  onSwapScene: (
    jobId: string,
    sceneIndex: number,
    payload: Record<string, unknown>
  ) => Promise<void>;
  onApprovePreview: (jobId: string) => Promise<void>;
  onDiscardPreview: (jobId: string) => Promise<void>;
  onNotify: (msg: string, type?: "info" | "success" | "error") => void;
  isAdminUnlocked?: boolean;
  onRequestAdminUnlock?: () => void;
}

export function StudioWorkspace({
  config,
  onChangeConfig,
  stockFiles,
  characters,
  elevenPool,
  elevenVoices,
  onRefreshElevenVoices,
  onCloneVoice,
  onDeleteVoice,
  onPoolChange,
  onOpenPoolTab,
  onOpenHistoryTab,
  onOpenEditorForJob,
  jobs,
  focusedReviewJob,
  onSelectReviewJob,
  activeSlots,
  maxSlots,
  submitting,
  onPrepareScenes,
  onUploadAudio,
  onUploadCharacter,
  onUploadBackground,
  onUploadSceneMedia,
  onSwapScene,
  onApprovePreview,
  onDiscardPreview,
  onNotify,
  isAdminUnlocked = false,
  onRequestAdminUnlock,
}: StudioWorkspaceProps) {
  const [previewingVoice, setPreviewingVoice] = useState(false);
  const [refreshingVoices, setRefreshingVoices] = useState(false);
  const [showPersonalToken, setShowPersonalToken] = useState(false);
  const [voiceSampleUrl, setVoiceSampleUrl] = useState<string | null>(null);
  const [voiceSampleLabel, setVoiceSampleLabel] = useState<string>("");
  const voiceAudioRef = useRef<HTMLAudioElement | null>(null);
  const [voiceSearch, setVoiceSearch] = useState("");
  const [voiceFilter, setVoiceFilter] = useState<"all" | "cloned" | "premade">("all");
  const [uploadingAudio, setUploadingAudio] = useState(false);
  const [uploadingChar, setUploadingChar] = useState(false);
  const [expandedLogsMap, setExpandedLogsMap] = useState<Record<string, boolean>>({});
  const [watchingJobId, setWatchingJobId] = useState<string | null>(null);
  const liveQueueRef = useRef<HTMLElement | null>(null);

  // Instant Voice Clone panel state
  const [clonePanelOpen, setClonePanelOpen] = useState(false);
  const [cloneName, setCloneName] = useState("");
  const [cloneAccent, setCloneAccent] = useState("Urdu / Multilingual");
  const [cloneDesc, setCloneDesc] = useState("");
  const [cloneAudioUrl, setCloneAudioUrl] = useState("");
  const [cloneFiles, setCloneFiles] = useState<File[]>([]);
  const [cloningVoice, setCloningVoice] = useState(false);
  const [deletingVoice, setDeletingVoice] = useState(false);
  const [nicheTab, setNicheTab] = useState<StyleNicheCategory>(() => getStyleById(config.styleId).category);

  const selectedStyle = getStyleById(config.styleId);

  const runningJobs = useMemo(
    () => jobs.filter((j) => j.state === "preparing" || j.state === "rendering"),
    [jobs]
  );
  const queuedJobs = useMemo(() => jobs.filter((j) => j.state === "queued"), [jobs]);
  const liveStudioJobs = useMemo(() => {
    const active = jobs.filter(
      (j) =>
        j.state === "preparing" ||
        j.state === "rendering" ||
        j.state === "queued" ||
        j.state === "preview_ready"
    );
    const recentFinished = jobs
      .filter((j) => j.state === "done" || j.state === "error")
      .slice(0, 8);
    return [...active, ...recentFinished];
  }, [jobs]);

  const filteredVoices = useMemo(() => {
    const q = voiceSearch.trim().toLowerCase();
    return elevenVoices.filter((v) => {
      if (voiceFilter === "cloned" && !v.isCloned) return false;
      if (voiceFilter === "premade" && v.isCloned) return false;
      if (!q) return true;
      return (
        v.name.toLowerCase().includes(q) ||
        (v.accent || "").toLowerCase().includes(q) ||
        (v.description || "").toLowerCase().includes(q) ||
        (v.category || "").toLowerCase().includes(q)
      );
    });
  }, [elevenVoices, voiceSearch, voiceFilter]);

  const selectedVoiceObj = useMemo(
    () => elevenVoices.find((v) => v.voiceId === config.elevenVoiceId) || elevenVoices[0],
    [elevenVoices, config.elevenVoiceId]
  );

  const resolvedCharacterUrl = (() => {
    if (!config.characterAsset) return null;
    if (config.characterAsset === "__sample__") return STUDIO_SAMPLE_ASSETS.narratorPortrait;
    const found = characters.find((c) => c.name === config.characterAsset);
    return found ? found.url : null;
  })();

  useEffect(() => {
    if (!voiceSampleUrl || !voiceAudioRef.current) return;
    const el = voiceAudioRef.current;
    el.load();
    el.play().catch(() => {
      // Browser autoplay policy may pause until user clicks play on the audio bar
    });
  }, [voiceSampleUrl]);

  const handleVoicePreview = async () => {
    setPreviewingVoice(true);
    try {
      const targetVoiceId = selectedVoiceObj?.voiceId || config.elevenVoiceId;
      const res = await fetch("/api/voice/preview", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          elevenVoiceId: targetVoiceId,
          personalElevenToken: config.personalElevenToken || "",
          adminToken: config.adminToken || "",
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Voice preview failed");
      if (data.pool) onPoolChange(data.pool);
      const sep = String(data.url).includes("?") ? "&" : "?";
      setVoiceSampleLabel(data.voiceName || selectedVoiceObj?.name || targetVoiceId);
      setVoiceSampleUrl(`${data.url}${sep}t=${Date.now()}`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "Could not generate voice sample", "error");
    } finally {
      setPreviewingVoice(false);
    }
  };

  const handleReloadElevenVoices = async () => {
    setRefreshingVoices(true);
    try {
      await onRefreshElevenVoices();
    } finally {
      setRefreshingVoices(false);
    }
  };

  const handleSubmitClone = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!cloneName.trim() || (cloneFiles.length === 0 && !cloneAudioUrl.trim())) return;
    setCloningVoice(true);
    try {
      await onCloneVoice({
        name: cloneName.trim(),
        description: cloneDesc.trim(),
        accent: cloneAccent.trim(),
        audioUrl: cloneAudioUrl.trim() || undefined,
        files: cloneFiles,
      });
      setCloneName("");
      setCloneDesc("");
      setCloneAudioUrl("");
      setCloneFiles([]);
      setClonePanelOpen(false);
      setVoiceFilter("all");
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "Voice cloning failed", "error");
    } finally {
      setCloningVoice(false);
    }
  };

  const handleDeleteSelectedClone = async () => {
    if (!selectedVoiceObj?.isCloned) return;
    setDeletingVoice(true);
    try {
      await onDeleteVoice(selectedVoiceObj.voiceId);
    } finally {
      setDeletingVoice(false);
    }
  };

  const togglePremiumSource = (srcId: PremiumStockSource) => {
    const current = config.premiumStockSources || [];
    const exists = current.includes(srcId);
    const next = exists ? current.filter((s) => s !== srcId) : [...current, srcId];
    onChangeConfig({ premiumStockSources: next });
  };

  const firstScriptSentence = config.script
    .trim()
    .split(/(?<=[.!?۔\n])\s+/)[0]
    ?.slice(0, 72);

  return (
    <div className="space-y-6">
      {/* Main 2-Column Studio Grid */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        {/* Left Column: Script/Audio, Voice, Background & Character Controls */}
        <div className="xl:col-span-6 space-y-6">
          {/* Script & Audio Input Panel */}
          <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                  1. Story Script &amp; Narration
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  Write or paste your story in Urdu, Hindi, or English — or upload your own voice recording.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    onChangeConfig({
                      title: "",
                      script: "",
                      uploadedAudioFile: null,
                      uploadedAudioName: null,
                      preplannedScenes: undefined,
                    });
                    onNotify("Cleared form — ready to paste your next video script!", "info");
                  }}
                  title="Clear title & script to start your next video immediately"
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors whitespace-nowrap"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  New Video
                </button>
                <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg">
                  <button
                    type="button"
                    onClick={() => onChangeConfig({ inputMode: "script" })}
                    className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                      config.inputMode === "script"
                        ? "bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm"
                        : "text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white"
                    }`}
                  >
                    Paste Script
                  </button>
                  <button
                    type="button"
                    onClick={() => onChangeConfig({ inputMode: "audio" })}
                    className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                      config.inputMode === "audio"
                        ? "bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm"
                        : "text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white"
                    }`}
                  >
                    Upload Audio
                  </button>
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Video Title
                </label>
                <input
                  type="text"
                  value={config.title}
                  onChange={(e) => onChangeConfig({ title: e.target.value })}
                  placeholder="e.g. The Sealed Envelope"
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Channel Nameplate (Style 7)
                </label>
                <input
                  type="text"
                  value={config.channelName}
                  onChange={(e) => onChangeConfig({ channelName: e.target.value })}
                  placeholder="Shabeer Stories"
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>
            </div>

            {config.inputMode === "script" ? (
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
                  <span>Narration Script</span>
                  <span className="font-mono tabular-nums">
                    {config.script.trim() ? config.script.trim().split(/\s+/).length : 0} words
                  </span>
                </div>
                <textarea
                  rows={5}
                  value={config.script}
                  onChange={(e) =>
                    onChangeConfig({ script: e.target.value, preplannedScenes: undefined })
                  }
                  placeholder="Paste your story script here, or generate one with the AI Video Bot tab..."
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3.5 py-2.5 text-sm text-slate-900 dark:text-slate-100 leading-relaxed focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>
            ) : (
              <div className="p-4 rounded-lg border border-dashed border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950/60 flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  <Mic className="w-5 h-5 text-blue-600 dark:text-blue-400 shrink-0" />
                  <div className="min-w-0">
                    <div className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
                      {config.uploadedAudioName || "Upload MP3, WAV, or M4A voiceover"}
                    </div>
                    <div className="text-xs text-slate-500 dark:text-slate-400">
                      Gemini 3.5 will transcribe your audio automatically for captions &amp; visual scenes.
                    </div>
                  </div>
                </div>
                <label className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg bg-slate-900 dark:bg-blue-600 text-white cursor-pointer whitespace-nowrap">
                  {uploadingAudio ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Upload className="w-3.5 h-3.5" />
                  )}
                  Choose Audio
                  <input
                    type="file"
                    accept="audio/*"
                    className="hidden"
                    onChange={async (e) => {
                      const f = e.target.files?.[0];
                      if (!f) return;
                      setUploadingAudio(true);
                      try {
                        await onUploadAudio(f);
                      } finally {
                        setUploadingAudio(false);
                      }
                    }}
                  />
                </label>
              </div>
            )}

            {/* ElevenLabsOfficial Voice Studio + Instant Voice Cloning */}
            {config.inputMode === "script" && (
              <div className="pt-3 border-t border-slate-200 dark:border-slate-800 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <span className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                      ElevenLabsOfficial Voice Studio ({elevenVoices.length} voices)
                    </span>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      Select any multilingual or cloned voice below for your story narration.
                    </p>
                  </div>
                  {isAdminUnlocked && (
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => setClonePanelOpen((o) => !o)}
                        className={`inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold rounded-lg border transition-colors whitespace-nowrap ${
                          clonePanelOpen
                            ? "bg-blue-600 border-blue-600 text-white"
                            : "border-blue-300 dark:border-blue-800 bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300 hover:bg-blue-100 dark:hover:bg-blue-950/70"
                        }`}
                      >
                        <Plus className="w-3.5 h-3.5" />
                        Clone Voice
                      </button>
                      <button
                        type="button"
                        disabled={refreshingVoices}
                        onClick={handleReloadElevenVoices}
                        title="Sync all voices from active ElevenLabsOfficial accounts"
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700"
                      >
                        {refreshingVoices ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <RefreshCw className="w-3.5 h-3.5" />
                        )}
                        Sync All
                      </button>
                    </div>
                  )}
                </div>

                {/* Personal ElevenLabsOfficial Account Token (For Friends — Use Your Own Credits) */}
                <div
                  className={`p-3 rounded-xl border space-y-2 ${
                    config.personalElevenToken?.trim()
                      ? "bg-emerald-50/60 dark:bg-emerald-950/20 border-emerald-200 dark:border-emerald-900/60"
                      : !isAdminUnlocked
                      ? "bg-amber-50/60 dark:bg-amber-950/20 border-amber-200 dark:border-amber-900/60"
                      : "bg-slate-50 dark:bg-slate-950 border-slate-200 dark:border-slate-800"
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-800 dark:text-slate-100">
                      <KeyRound className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400 shrink-0" />
                      <span>
                        Personal ElevenLabsOfficial Account (Use Your Own Credits / اپنی API Key لگائیں)
                      </span>
                    </div>
                    {config.personalElevenToken?.trim() ? (
                      <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700 dark:text-emerald-300">
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        Using Your Personal Credits (Owner Pool Protected)
                      </span>
                    ) : !isAdminUnlocked ? (
                      <button
                        type="button"
                        onClick={onRequestAdminUnlock}
                        className="text-[11px] font-semibold text-amber-800 dark:text-amber-300 hover:underline"
                      >
                        Required in Friend Mode · Or Unlock Admin
                      </button>
                    ) : (
                      <span className="text-[11px] text-slate-500 dark:text-slate-400">
                        Optional for Admin (Leave blank to use your saved pool)
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-2">
                    <input
                      type={showPersonalToken ? "text" : "password"}
                      value={config.personalElevenToken || ""}
                      onChange={(e) => onChangeConfig({ personalElevenToken: e.target.value })}
                      placeholder="Paste your own ElevenLabsOfficial API Key here to use your own voiceover credits..."
                      className="flex-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1.5 text-xs font-mono text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPersonalToken((s) => !s)}
                      className="px-2.5 py-1.5 text-[11px] font-medium rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700 whitespace-nowrap"
                    >
                      {showPersonalToken ? "Hide" : "Show"}
                    </button>
                    {config.personalElevenToken?.trim() && (
                      <button
                        type="button"
                        onClick={() => onChangeConfig({ personalElevenToken: "" })}
                        className="px-2.5 py-1.5 text-[11px] font-medium rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 whitespace-nowrap"
                      >
                        Clear
                      </button>
                    )}
                  </div>
                  <p className="text-[11px] text-slate-600 dark:text-slate-400 leading-snug">
                    {config.personalElevenToken?.trim()
                      ? "Your personal ElevenLabsOfficial key is active in this browser only. All voiceovers will deduct from your personal key and 0 credits will be used from the owner's pool."
                      : !isAdminUnlocked
                      ? "Friend Mode is active: Paste your own ElevenLabsOfficial API Key above to generate voiceovers using your own credits, while enjoying full access to Matchstock Videos, 10s HD Images, and all 22 Studio Styles."
                      : "Admin Mode unlocked: Using your private rotating pool below unless a personal key is entered above."}
                  </p>
                </div>

                {isAdminUnlocked && (
                  <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs">
                    <span className="font-mono tabular-nums text-slate-600 dark:text-slate-300">
                      Owner Pool: <strong>{elevenPool?.activeAccounts ?? 0}</strong> active accounts ·{" "}
                      <strong>
                        {(elevenPool?.totalCreditsRemaining ?? 0).toLocaleString("en-US")}
                      </strong>{" "}
                      credits
                    </span>
                    <button
                      type="button"
                      onClick={onOpenPoolTab}
                      className="inline-flex items-center gap-1 font-semibold text-blue-600 dark:text-blue-400 hover:underline whitespace-nowrap"
                    >
                      <KeyRound className="w-3.5 h-3.5" />
                      {(elevenPool?.activeAccounts ?? 0) === 0 ? "Add 50-60 Keys" : "Manage Pool"}
                    </button>
                  </div>
                )}

                {/* Inline Instant Voice Clone Drawer */}
                {clonePanelOpen && (
                  <form
                    onSubmit={handleSubmitClone}
                    className="rounded-xl border border-blue-200 dark:border-blue-900/70 bg-blue-50/40 dark:bg-slate-950 p-4 space-y-3"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <div className="text-xs font-bold text-slate-900 dark:text-white">
                          Instant Voice Cloning (ElevenLabsOfficial)
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400">
                          Upload 1–5 clean voice samples (30s–3min, MP3/WAV/M4A). The cloned voice becomes selectable immediately.
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => setClonePanelOpen(false)}
                        className="p-1 rounded-md text-slate-500 hover:bg-slate-200/70 dark:hover:bg-slate-800"
                        aria-label="Close voice cloner"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      <div>
                        <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                          Cloned Voice Name *
                        </label>
                        <input
                          type="text"
                          required
                          value={cloneName}
                          onChange={(e) => setCloneName(e.target.value)}
                          placeholder="e.g. My Urdu Story Voice"
                          className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1.5 text-xs text-slate-900 dark:text-slate-100"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                          Accent / Language Tag
                        </label>
                        <input
                          type="text"
                          value={cloneAccent}
                          onChange={(e) => setCloneAccent(e.target.value)}
                          placeholder="e.g. Urdu, Punjabi, English"
                          className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1.5 text-xs text-slate-900 dark:text-slate-100"
                        />
                      </div>
                    </div>

                    <div>
                      <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                        Voice Notes (optional)
                      </label>
                      <input
                        type="text"
                        value={cloneDesc}
                        onChange={(e) => setCloneDesc(e.target.value)}
                        placeholder="e.g. Deep dramatic storytelling narration"
                        className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1.5 text-xs text-slate-900 dark:text-slate-100"
                      />
                    </div>

                    <div className="space-y-2">
                      <label className="flex items-center justify-between gap-2 p-2.5 rounded-lg border border-dashed border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 cursor-pointer text-xs">
                        <span className="text-slate-600 dark:text-slate-300">
                          {cloneFiles.length > 0
                            ? `${cloneFiles.length} audio sample${cloneFiles.length > 1 ? "s" : ""} selected (max 5)`
                            : "Select 1 to 5 clean voice audio files (.mp3, .wav, .m4a)..."}
                        </span>
                        <span className="inline-flex items-center gap-1 font-semibold text-blue-600 dark:text-blue-400 shrink-0">
                          <Upload className="w-3.5 h-3.5" />
                          Choose Files
                        </span>
                        <input
                          type="file"
                          multiple
                          accept="audio/*,.mp3,.wav,.m4a,.ogg,.webm"
                          className="hidden"
                          onChange={(e) => {
                            const picked = Array.from(e.target.files || []).slice(0, 5);
                            if (picked.length > 0) setCloneFiles(picked);
                          }}
                        />
                      </label>

                      {cloneFiles.length > 0 && (
                        <div className="flex flex-wrap gap-1.5">
                          {cloneFiles.map((f, idx) => (
                            <span
                              key={`${f.name}-${idx}`}
                              className="inline-flex items-center gap-1.5 px-2 py-1 rounded-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-[11px] font-mono text-slate-700 dark:text-slate-300"
                            >
                              {f.name}
                              <button
                                type="button"
                                onClick={() =>
                                  setCloneFiles((prev) => prev.filter((_, i) => i !== idx))
                                }
                                className="text-slate-400 hover:text-red-500"
                              >
                                <X className="w-3 h-3" />
                              </button>
                            </span>
                          ))}
                        </div>
                      )}
                      <div>
                        <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                          Or Paste Direct Audio Sample URL (optional)
                        </label>
                        <input
                          type="url"
                          value={cloneAudioUrl}
                          onChange={(e) => setCloneAudioUrl(e.target.value)}
                          placeholder="https://example.com/voice-sample.mp3"
                          className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1.5 text-xs text-slate-900 dark:text-slate-100"
                        />
                      </div>
                    </div>

                    <div className="flex justify-end">
                      <button
                        type="submit"
                        disabled={
                          cloningVoice ||
                          !cloneName.trim() ||
                          (cloneFiles.length === 0 && !cloneAudioUrl.trim())
                        }
                        className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white whitespace-nowrap"
                      >
                        {cloningVoice ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Mic className="w-3.5 h-3.5" />
                        )}
                        {cloningVoice ? "Cloning Voice..." : "Create Cloned Voice"}
                      </button>
                    </div>
                  </form>
                )}

                {/* Voice Search & Category Filter */}
                <div className="flex flex-wrap items-center gap-2">
                  <div className="relative flex-1 min-w-[160px]">
                    <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={voiceSearch}
                      onChange={(e) => setVoiceSearch(e.target.value)}
                      placeholder="Search voice name, accent, or tone..."
                      className="w-full pl-8 pr-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs text-slate-900 dark:text-slate-100"
                    />
                  </div>
                  <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg">
                    {(
                      [
                        { id: "all", label: `All (${elevenVoices.length})` },
                        {
                          id: "cloned",
                          label: `Cloned (${elevenVoices.filter((v) => v.isCloned).length})`,
                        },
                        { id: "premade", label: "Premade" },
                      ] as const
                    ).map((f) => (
                      <button
                        key={f.id}
                        type="button"
                        onClick={() => setVoiceFilter(f.id)}
                        className={`px-2 py-1 text-[11px] font-medium rounded-md whitespace-nowrap ${
                          voiceFilter === f.id
                            ? "bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm"
                            : "text-slate-600 dark:text-slate-400"
                        }`}
                      >
                        {f.label}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Voice Selector + Listen Sample */}
                <div className="flex flex-wrap items-end gap-2">
                  <div className="flex-1 min-w-[200px]">
                    <select
                      value={selectedVoiceObj?.voiceId || config.elevenVoiceId}
                      onChange={(e) => onChangeConfig({ elevenVoiceId: e.target.value })}
                      className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
                    >
                      {(() => {
                        const baseList = filteredVoices.length > 0 ? filteredVoices : elevenVoices;
                        const hasSelected = selectedVoiceObj && baseList.some((v) => v.voiceId === selectedVoiceObj.voiceId);
                        const optionsList = hasSelected || !selectedVoiceObj ? baseList : [selectedVoiceObj, ...baseList];
                        return optionsList.map((v) => (
                          <option key={v.voiceId} value={v.voiceId}>
                            {v.isCloned ? "[Cloned] " : ""}
                            {v.name} {v.accent ? `· ${v.accent}` : ""}
                          </option>
                        ));
                      })()}
                    </select>
                  </div>

                  <button
                    type="button"
                    disabled={previewingVoice}
                    onClick={handleVoicePreview}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-700 transition-colors whitespace-nowrap"
                  >
                    {previewingVoice ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Volume2 className="w-3.5 h-3.5" />
                    )}
                    Listen Sample
                  </button>

                  {selectedVoiceObj?.isCloned && (
                    <button
                      type="button"
                      disabled={deletingVoice}
                      onClick={handleDeleteSelectedClone}
                      title="Delete this cloned voice"
                      className="p-2 rounded-lg border border-red-200 dark:border-red-900 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40"
                    >
                      {deletingVoice ? (
                        <Loader2 className="w-4 h-4 animate-spin" />
                      ) : (
                        <Trash2 className="w-4 h-4" />
                      )}
                    </button>
                  )}
                </div>

                {selectedVoiceObj?.description && (
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    {selectedVoiceObj.description}
                  </p>
                )}

                {voiceSampleUrl && (
                  <div className="rounded-lg border border-blue-200 dark:border-blue-900/60 bg-blue-50/50 dark:bg-slate-950 p-2.5 space-y-1.5">
                    <div className="flex items-center justify-between text-[11px] text-slate-600 dark:text-slate-300">
                      <span className="font-semibold truncate">
                        Preview: {voiceSampleLabel || selectedVoiceObj?.name || "Voice Sample"}
                      </span>
                      <button
                        type="button"
                        onClick={() => setVoiceSampleUrl(null)}
                        className="text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
                        aria-label="Close voice preview"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                    <audio
                      ref={voiceAudioRef}
                      key={voiceSampleUrl}
                      controls
                      autoPlay
                      preload="auto"
                      src={voiceSampleUrl}
                      onError={() =>
                        onNotify("Audio player could not decode the voice sample.", "error")
                      }
                      className="w-full h-9"
                    />
                  </div>
                )}
              </div>
            )}
          </section>

          {/* Format, Background & Character Panel */}
          <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-5">
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              2. Format, Visual Source &amp; Character
            </h2>

            {/* Aspect Ratio & Quality */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Aspect Ratio
                </label>
                <div className="grid grid-cols-2 gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg">
                  {(["16:9", "9:16"] as const).map((ar) => (
                    <button
                      key={ar}
                      type="button"
                      onClick={() => onChangeConfig({ aspectRatio: ar })}
                      className={`py-1.5 text-xs font-semibold rounded-md transition-colors ${
                        config.aspectRatio === ar
                          ? "bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm"
                          : "text-slate-600 dark:text-slate-400"
                      }`}
                    >
                      {ar === "16:9" ? "16:9 YouTube" : "9:16 Shorts"}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Render Quality
                </label>
                <select
                  value={config.quality}
                  onChange={(e) =>
                    onChangeConfig({ quality: e.target.value as StudioConfig["quality"] })
                  }
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-xs font-medium text-slate-900 dark:text-slate-100"
                >
                  <option value="test">720p Fast Render</option>
                  <option value="final">1080p Final HD</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Voice Waveform
                </label>
                <select
                  value={config.waveform}
                  onChange={(e) =>
                    onChangeConfig({ waveform: e.target.value as StudioConfig["waveform"] })
                  }
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-xs font-medium text-slate-900 dark:text-slate-100"
                >
                  {WAVEFORM_OPTIONS.map((w) => (
                    <option key={w.id} value={w.id}>
                      {w.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {/* Visual Background Source */}
            <div className="pt-4 border-t border-slate-200 dark:border-slate-800 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Background Footage Mode
                </span>
                <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg">
                  {(
                    [
                      { id: "auto", label: "Matchstock Videos" },
                      { id: "images_10s", label: "10s Images (Zoom)" },
                      { id: "stock", label: "Saved Clip" },
                      { id: "uploaded", label: "Upload Clip" },
                    ] as const
                  ).map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => onChangeConfig({ bgMode: m.id })}
                      className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                        config.bgMode === m.id
                          ? "bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm"
                          : "text-slate-600 dark:text-slate-400"
                      }`}
                    >
                      {m.label}
                    </button>
                  ))}
                </div>
              </div>

              {config.bgMode === "auto" && (
                <div className="space-y-3">
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div className="sm:col-span-2">
                      <label className="block text-xs text-slate-500 dark:text-slate-400 mb-1">
                        Matchstock Visual Atmosphere / Niche Hint
                      </label>
                      <input
                        type="text"
                        value={config.autoTheme}
                        onChange={(e) => onChangeConfig({ autoTheme: e.target.value })}
                        placeholder="e.g. US Navy carrier, military helicopter, breaking news, rainy night"
                        className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-1.5 text-xs text-slate-900 dark:text-slate-100"
                      />
                    </div>
                    <div>
                      <label className="block text-xs text-slate-500 dark:text-slate-400 mb-1">
                        Avg Clip Length (sec)
                      </label>
                      <input
                        type="number"
                        min={5}
                        max={40}
                        value={config.sceneSeconds}
                        onChange={(e) =>
                          onChangeConfig({
                            sceneSeconds: Math.max(5, Math.min(40, Number(e.target.value) || 10)),
                          })
                        }
                        className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-1.5 text-xs font-mono tabular-nums text-slate-900 dark:text-slate-100"
                      />
                    </div>
                  </div>

                  {/* 100% Live Pinterest Videos First Toggle */}
                  <label className="flex items-start justify-between gap-3 p-3 rounded-lg bg-rose-50/50 dark:bg-rose-950/20 border border-rose-200 dark:border-rose-900/60 cursor-pointer">
                    <div>
                      <div className="text-xs font-semibold text-rose-900 dark:text-rose-200">
                        Prioritize Pinterest Live Videos (Real Videos Only · Steady Playback)
                      </div>
                      <div className="text-[11px] text-rose-800/80 dark:text-rose-300/80 mt-0.5">
                        Uses strictly real stock videos (Pinterest Videos, Pixabay, Mixkit, Wikimedia) with zero zoom, shake, or vibrate effects.
                      </div>
                    </div>
                    <input
                      type="checkbox"
                      checked={config.prioritizePinterest}
                      onChange={(e) => onChangeConfig({ prioritizePinterest: e.target.checked })}
                      className="mt-0.5 h-4 w-4 rounded border-rose-300 text-rose-600 focus:ring-rose-500 shrink-0"
                    />
                  </label>

                  {/* Auto-Open & Embed Premium Stock Sites */}
                  <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-2">
                    <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-700 dark:text-slate-300">
                      <Globe className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
                      Matchstock Backup Sources (Premium Stock Sites)
                    </div>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      Also checks selected sites for matching footage so every spoken segment gets accurate real video clips.
                    </p>
                    <div className="flex flex-wrap gap-2">
                      {ELEVEN_STOCK_SOURCES.map((src) => {
                        const checked = (config.premiumStockSources || []).includes(src.id);
                        return (
                          <button
                            key={src.id}
                            type="button"
                            onClick={() => togglePremiumSource(src.id)}
                            className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-xs font-medium transition-colors ${
                              checked
                                ? "border-blue-600 bg-blue-50 dark:bg-blue-950/50 text-blue-700 dark:text-blue-300"
                                : "border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-500 dark:text-slate-400"
                            }`}
                          >
                            <span
                              className={`w-2 h-2 rounded-full ${
                                checked ? "bg-blue-600 dark:bg-blue-400" : "bg-slate-300 dark:bg-slate-700"
                              }`}
                            />
                            {src.name}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>
              )}

              {config.bgMode === "images_10s" && (
                <div className="space-y-3">
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div className="sm:col-span-2">
                      <label className="block text-xs text-slate-500 dark:text-slate-400 mb-1">
                        Image Slideshow Theme / Mood Hint
                      </label>
                      <input
                        type="text"
                        value={config.autoTheme}
                        onChange={(e) => onChangeConfig({ autoTheme: e.target.value })}
                        placeholder="e.g. dark thriller night city, historical drama, emotional nature"
                        className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-1.5 text-xs text-slate-900 dark:text-slate-100"
                      />
                    </div>
                    <div>
                      <label className="block text-xs text-slate-500 dark:text-slate-400 mb-1">
                        Change Image Every (sec)
                      </label>
                      <input
                        type="number"
                        min={5}
                        max={25}
                        value={config.sceneSeconds}
                        onChange={(e) =>
                          onChangeConfig({
                            sceneSeconds: Math.max(5, Math.min(25, Number(e.target.value) || 10)),
                          })
                        }
                        className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-1.5 text-xs font-mono tabular-nums text-slate-900 dark:text-slate-100"
                      />
                    </div>
                  </div>

                  <label className="flex items-start justify-between gap-3 p-3 rounded-lg bg-indigo-50/50 dark:bg-indigo-950/20 border border-indigo-200 dark:border-indigo-900/60 cursor-pointer">
                    <div>
                      <div className="text-xs font-semibold text-indigo-900 dark:text-indigo-200">
                        Prioritize Pinterest HD Photos (100% Free · Pinterest + Pixabay)
                      </div>
                      <div className="text-[11px] text-indigo-800/80 dark:text-indigo-300/80 mt-0.5">
                        Switches to a fresh matched HD image every {config.sceneSeconds || 10} seconds with smooth alternating Zoom In / Zoom Out and soft crossfades — zero jitter.
                      </div>
                    </div>
                    <input
                      type="checkbox"
                      checked={config.prioritizePinterest}
                      onChange={(e) => onChangeConfig({ prioritizePinterest: e.target.checked })}
                      className="mt-0.5 h-4 w-4 rounded border-indigo-300 text-indigo-600 focus:ring-indigo-500 shrink-0"
                    />
                  </label>
                </div>
              )}

              {config.bgMode === "stock" && (
                <select
                  value={config.selectedStockFile || ""}
                  onChange={(e) => onChangeConfig({ selectedStockFile: e.target.value || null })}
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-xs text-slate-900 dark:text-slate-100"
                >
                  <option value="">Select a saved stock video from Library...</option>
                  {stockFiles.map((f) => (
                    <option key={f.name} value={f.name}>
                      {f.name}
                    </option>
                  ))}
                </select>
              )}

              {config.bgMode === "uploaded" && (
                <label className="flex items-center justify-between gap-3 p-3 rounded-lg border border-dashed border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950/50 cursor-pointer">
                  <span className="text-xs text-slate-600 dark:text-slate-300 truncate">
                    {config.uploadedBgFile || "Choose an MP4 video background from your device"}
                  </span>
                  <span className="inline-flex items-center gap-1 text-xs font-semibold text-blue-600 dark:text-blue-400 shrink-0">
                    <Upload className="w-3.5 h-3.5" />
                    Browse MP4
                  </span>
                  <input
                    type="file"
                    accept="video/mp4,video/webm"
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) onUploadBackground(f);
                    }}
                  />
                </label>
              )}
            </div>

            {/* Character Portrait */}
            <div className="pt-4 border-t border-slate-200 dark:border-slate-800 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <span className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                    Character / Narrator Portrait
                  </span>
                  <span className="text-xs text-slate-500 dark:text-slate-400 ml-2">
                    {selectedStyle.faceless ? "Selected style is faceless (portrait hidden)" : "Shown in narrator styles"}
                  </span>
                </div>
                <label className="inline-flex items-center gap-1.5 text-xs font-semibold text-blue-600 dark:text-blue-400 hover:underline cursor-pointer whitespace-nowrap">
                  {uploadingChar ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <ImagePlus className="w-3.5 h-3.5" />
                  )}
                  Upload Image
                  <input
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={async (e) => {
                      const f = e.target.files?.[0];
                      if (!f) return;
                      setUploadingChar(true);
                      try {
                        await onUploadCharacter(f);
                      } finally {
                        setUploadingChar(false);
                      }
                    }}
                  />
                </label>
              </div>

              <div className="flex items-center gap-3">
                {resolvedCharacterUrl && (
                  <img
                    src={resolvedCharacterUrl}
                    alt="Selected narrator portrait"
                    referrerPolicy="no-referrer"
                    className="w-11 h-11 rounded-lg object-cover border border-slate-200 dark:border-slate-700 shrink-0"
                  />
                )}
                <select
                  value={config.characterAsset || ""}
                  onChange={(e) => onChangeConfig({ characterAsset: e.target.value || null })}
                  className="flex-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-xs text-slate-900 dark:text-slate-100"
                >
                  <option value="">No character overlay</option>
                  <option value="__sample__">Studio Default Narrator Portrait</option>
                  {characters.map((c) => (
                    <option key={c.name} value={c.name}>
                      Saved: {c.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {/* Quick Video Creation Mode Choice (Videos vs 10s Images with Zoom) */}
            <div className="pt-4 border-t border-slate-200 dark:border-slate-800 space-y-3">
              <div className="space-y-2">
                <div className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Choose Video Creation Mode
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    onClick={() => onChangeConfig({ bgMode: "auto" })}
                    className={`flex items-start gap-2.5 p-3 rounded-xl border text-left transition-colors ${
                      config.bgMode === "auto"
                        ? "border-blue-600 ring-2 ring-blue-500/20 bg-blue-50/70 dark:bg-blue-950/40"
                        : "border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/60 hover:border-slate-300 dark:hover:border-slate-700"
                    }`}
                  >
                    <Video
                      className={`w-4 h-4 mt-0.5 shrink-0 ${
                        config.bgMode === "auto"
                          ? "text-blue-600 dark:text-blue-400"
                          : "text-slate-500 dark:text-slate-400"
                      }`}
                    />
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-slate-900 dark:text-white">
                        Matchstock Media (Videos)
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 leading-snug">
                        Real stock videos (Pinterest, Pixabay, Mixkit). Steady playback — no zoom or vibrate effects.
                      </div>
                    </div>
                  </button>

                  <button
                    type="button"
                    onClick={() => onChangeConfig({ bgMode: "images_10s" })}
                    className={`flex items-start gap-2.5 p-3 rounded-xl border text-left transition-colors ${
                      config.bgMode === "images_10s"
                        ? "border-indigo-600 ring-2 ring-indigo-500/20 bg-indigo-50/70 dark:bg-indigo-950/40"
                        : "border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/60 hover:border-slate-300 dark:hover:border-slate-700"
                    }`}
                  >
                    <Images
                      className={`w-4 h-4 mt-0.5 shrink-0 ${
                        config.bgMode === "images_10s"
                          ? "text-indigo-600 dark:text-indigo-400"
                          : "text-slate-500 dark:text-slate-400"
                      }`}
                    />
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-slate-900 dark:text-white">
                        10s Images (Zoom In / Out)
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 leading-snug">
                        New HD image every {config.sceneSeconds || 10}s with smooth Zoom In/Out &amp; crossfade. 100% Free.
                      </div>
                    </div>
                  </button>
                </div>
              </div>

              <label className="flex items-start justify-between gap-3 p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 cursor-pointer">
                <div>
                  <div className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                    Continuous One-Click Auto-Render (Clips → Final MP4)
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                    {config.autoRender
                      ? "Voiceover, matched visuals, captions, and final FFmpeg MP4 render run automatically back-to-back without stopping."
                      : "Manual review mode: pauses after preparing scenes so you can inspect or swap individual clips before rendering."}
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={config.autoRender}
                  onChange={(e) => onChangeConfig({ autoRender: e.target.checked })}
                  className="mt-0.5 h-4 w-4 rounded border-slate-300 text-blue-600 focus:ring-blue-500 shrink-0"
                />
              </label>

              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                  Live Workers:{" "}
                  <strong className="text-slate-800 dark:text-slate-200">
                    {runningJobs.length}/{maxSlots}
                  </strong>{" "}
                  simultaneous
                  {queuedJobs.length > 0 ? ` · ${queuedJobs.length} queued` : ""}
                </div>
                <button
                  type="button"
                  disabled={submitting || activeSlots >= 15}
                  onClick={async () => {
                    await onPrepareScenes();
                    window.setTimeout(() => {
                      liveQueueRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
                    }, 180);
                  }}
                  className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white transition-colors whitespace-nowrap"
                >
                  {submitting ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <Sparkles className="w-4 h-4" />
                  )}
                  {submitting
                    ? "Launching Video..."
                    : activeSlots >= maxSlots
                    ? `Add Video #${activeSlots + 1} to Queue`
                    : activeSlots > 0
                    ? `Generate Video #${activeSlots + 1} (${runningJobs.length}/${maxSlots} Live)`
                    : config.autoRender
                    ? "Generate Full Video (Auto Render)"
                    : "Prepare Scene Previews"}
                </button>
              </div>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                You can launch up to <strong>{maxSlots} videos at the exact same time</strong>. Start Video #1, then click <strong>New Video</strong> above to paste Script #2, #3, #4, and #5 — all appear live in the production stack below.
              </p>
            </div>
          </section>
        </div>

        {/* Right Column: Live Stage Preview, Raven Stories & Niche Templates, Captions, Subscribe & Voice Bar */}
        <div className="xl:col-span-6 space-y-6">
          {/* Live Interactive Preview Stage */}
          <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
            <LiveStylePreview
              styleId={config.styleId}
              captionMode={config.captionMode}
              captionId={config.captionId}
              captionConfig={config.captionConfig}
              waveform={config.waveform}
              voiceBar={config.voiceBar}
              subscribeTemplateId={config.subscribeTemplateId}
              subscribeCustomText={config.subscribeCustomText}
              aspectRatio={config.aspectRatio}
              channelName={config.channelName}
              characterUrl={resolvedCharacterUrl}
              sampleLine={firstScriptSentence}
            />
          </section>

          {/* 3. Raven Stories & Niche Templates */}
          <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                3. Raven Stories &amp; Niche Templates ({VIDEO_STYLES.length})
              </h2>
              <span className="text-xs text-slate-500 dark:text-slate-400">
                Raven Stories (13) · Navy · Military · News · AI Doc
              </span>
            </div>

            {/* Niche Category Tabs */}
            <div className="flex flex-wrap items-center gap-1.5">
              {STYLE_NICHE_CATEGORIES.map((cat) => {
                const count = VIDEO_STYLES.filter((s) => s.category === cat).length;
                const active = nicheTab === cat;
                return (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => setNicheTab(cat)}
                    className={`px-2.5 py-1 text-xs font-medium rounded-lg transition-colors whitespace-nowrap ${
                      active
                        ? "bg-blue-600 text-white"
                        : "bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700"
                    }`}
                  >
                    {cat} ({count})
                  </button>
                );
              })}
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 max-h-60 overflow-y-auto pr-1">
              {VIDEO_STYLES.filter((st) => st.category === nicheTab).map((st) => {
                const selected = st.id === config.styleId;
                return (
                  <button
                    key={st.id}
                    type="button"
                    onClick={() => {
                      const patch: Partial<StudioConfig> = { styleId: st.id };
                      if (st.defaultThemeHint) patch.autoTheme = st.defaultThemeHint;
                      if (st.defaultSubscribeId) patch.subscribeTemplateId = st.defaultSubscribeId;
                      onChangeConfig(patch);
                    }}
                    className={`text-left rounded-lg overflow-hidden border transition-colors ${
                      selected
                        ? "border-blue-600 ring-2 ring-blue-500/20 bg-blue-50/40 dark:bg-blue-950/30"
                        : "border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700 bg-slate-50/50 dark:bg-slate-950/40"
                    }`}
                  >
                    <div className="h-14 relative bg-slate-900 overflow-hidden">
                      <img
                        src={st.sampleBackdrop}
                        alt={st.name}
                        referrerPolicy="no-referrer"
                        className="w-full h-full object-cover opacity-80"
                      />
                      <div className="absolute inset-0 bg-gradient-to-t from-black/75 to-transparent" />
                      <span className="absolute bottom-1 left-2 text-[10px] font-mono text-white/95">
                        #{String(st.id).padStart(2, "0")} {st.faceless ? "· Faceless" : ""}
                      </span>
                    </div>
                    <div className="px-2.5 py-2 text-xs font-medium text-slate-800 dark:text-slate-200 truncate">
                      {st.name}
                    </div>
                  </button>
                );
              })}
            </div>
          </section>

          {/* 4. Priority Captions, Subscribe Overlays & Adjustable Voice Bar */}
          <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-5">
            {/* Priority Captions Header & Controls */}
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <Captions className="w-4 h-4 text-blue-600 dark:text-blue-400" />
                  <div>
                    <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                      4. Voice-Synced Captions (Priority)
                    </h2>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      High-contrast subtitles locked directly to spoken audio with zero word lag.
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg">
                  <button
                    type="button"
                    onClick={() => onChangeConfig({ captionMode: "template" })}
                    className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                      config.captionMode === "template"
                        ? "bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm"
                        : "text-slate-600 dark:text-slate-400"
                    }`}
                  >
                    Style Default
                  </button>
                  <button
                    type="button"
                    onClick={() => onChangeConfig({ captionMode: "custom" })}
                    className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                      config.captionMode === "custom"
                        ? "bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm"
                        : "text-slate-600 dark:text-slate-400"
                    }`}
                  >
                    Custom Preset
                  </button>
                </div>
              </div>

              {/* Caption Priority Quick Sliders */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                <label className="flex items-center gap-2 text-xs font-semibold text-slate-800 dark:text-slate-200 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={config.captionConfig.enabled}
                    onChange={(e) =>
                      onChangeConfig({
                        captionConfig: { ...config.captionConfig, enabled: e.target.checked },
                      })
                    }
                    className="rounded border-slate-300 text-blue-600"
                  />
                  Captions ON
                </label>

                <label className="flex items-center gap-2 text-xs font-medium text-slate-700 dark:text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={config.captionConfig.boldBox}
                    onChange={(e) =>
                      onChangeConfig({
                        captionConfig: { ...config.captionConfig, boldBox: e.target.checked },
                      })
                    }
                    className="rounded border-slate-300 text-blue-600"
                  />
                  Contrast Box
                </label>

                <div>
                  <div className="flex justify-between text-[11px] text-slate-500 dark:text-slate-400">
                    <span>Size</span>
                    <span className="font-mono">{Math.round(config.captionConfig.fontScale * 100)}%</span>
                  </div>
                  <input
                    type="range"
                    min={0.75}
                    max={1.5}
                    step={0.05}
                    value={config.captionConfig.fontScale}
                    onChange={(e) =>
                      onChangeConfig({
                        captionConfig: { ...config.captionConfig, fontScale: Number(e.target.value) },
                      })
                    }
                    className="w-full accent-blue-600"
                  />
                </div>

                <div>
                  <div className="flex justify-between text-[11px] text-slate-500 dark:text-slate-400">
                    <span>Height</span>
                    <span className="font-mono">{config.captionConfig.marginVPct}%</span>
                  </div>
                  <input
                    type="range"
                    min={4}
                    max={40}
                    step={1}
                    value={config.captionConfig.marginVPct}
                    onChange={(e) =>
                      onChangeConfig({
                        captionConfig: { ...config.captionConfig, marginVPct: Number(e.target.value) },
                      })
                    }
                    className="w-full accent-blue-600"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 max-h-44 overflow-y-auto pr-1">
                {CAPTION_TEMPLATES.map((cap) => {
                  const isSel =
                    (config.captionMode === "custom" ? config.captionId : selectedStyle.defaultCaptionId) ===
                    cap.id;
                  return (
                    <button
                      key={cap.id}
                      type="button"
                      onClick={() => onChangeConfig({ captionId: cap.id, captionMode: "custom" })}
                      className={`flex items-center gap-2 px-2.5 py-2 rounded-lg border text-left text-xs font-medium transition-colors ${
                        isSel
                          ? "border-blue-600 bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300"
                          : "border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-950/40 text-slate-700 dark:text-slate-300 hover:border-slate-300 dark:hover:border-slate-700"
                      }`}
                    >
                      <span
                        className="w-3 h-3 rounded-sm shrink-0 border border-black/15"
                        style={{ backgroundColor: cap.highlightColor || cap.textColor }}
                      />
                      <span className="truncate">{cap.name}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* 5. Subscribe Overlay Templates (14 Templates) */}
            <div className="pt-4 border-t border-slate-200 dark:border-slate-800 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Bell className="w-4 h-4 text-rose-600 dark:text-rose-400" />
                  <span className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    Subscribe Overlay Templates ({SUBSCRIBE_TEMPLATES.length - 1})
                  </span>
                </div>
                <input
                  type="text"
                  value={config.subscribeCustomText}
                  onChange={(e) => onChangeConfig({ subscribeCustomText: e.target.value })}
                  placeholder="Custom label (optional)..."
                  className="w-48 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2.5 py-1 text-xs text-slate-900 dark:text-slate-100"
                />
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5 max-h-40 overflow-y-auto pr-1">
                {SUBSCRIBE_TEMPLATES.map((tpl) => {
                  const isSel = config.subscribeTemplateId === tpl.id;
                  return (
                    <button
                      key={tpl.id}
                      type="button"
                      onClick={() => onChangeConfig({ subscribeTemplateId: tpl.id })}
                      className={`flex items-center gap-2 px-2.5 py-1.5 rounded-lg border text-left text-xs transition-colors ${
                        isSel
                          ? "border-rose-600 bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300 font-semibold"
                          : "border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
                      }`}
                    >
                      <span
                        className="w-2.5 h-2.5 rounded-sm shrink-0 border border-black/15"
                        style={{ backgroundColor: tpl.id === "none" ? "#94A3B8" : tpl.accentHex }}
                      />
                      <span className="truncate">{tpl.name}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* 6. Adjustable Voiceover Bar Template */}
            <div className="pt-4 border-t border-slate-200 dark:border-slate-800 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <AudioLines className="w-4 h-4 text-sky-600 dark:text-sky-400" />
                  <span className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    Adjustable Voiceover Bar
                  </span>
                </div>
                <label className="flex items-center gap-1.5 text-xs text-slate-600 dark:text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={config.voiceBar.bgEnabled}
                    onChange={(e) =>
                      onChangeConfig({
                        voiceBar: { ...config.voiceBar, bgEnabled: e.target.checked },
                      })
                    }
                    className="rounded border-slate-300 text-blue-600"
                  />
                  Backing Box
                </label>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                <div>
                  <label className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">
                    Position
                  </label>
                  <select
                    value={config.voiceBar.position}
                    onChange={(e) =>
                      onChangeConfig({
                        voiceBar: {
                          ...config.voiceBar,
                          position: e.target.value as VoiceBarPosition,
                        },
                      })
                    }
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2 py-1.5 text-xs text-slate-900 dark:text-slate-100"
                  >
                    <option value="bottom-left">Bottom Left</option>
                    <option value="bottom-center">Bottom Center</option>
                    <option value="bottom-right">Bottom Right</option>
                    <option value="top-left">Top Left</option>
                    <option value="top-center">Top Center</option>
                    <option value="top-right">Top Right</option>
                    <option value="custom">Custom X / Y</option>
                  </select>
                </div>

                <div>
                  <div className="flex justify-between text-[11px] text-slate-500 dark:text-slate-400 mb-1">
                    <span>Width</span>
                    <span className="font-mono">{config.voiceBar.widthPct}%</span>
                  </div>
                  <input
                    type="range"
                    min={15}
                    max={90}
                    value={config.voiceBar.widthPct}
                    onChange={(e) =>
                      onChangeConfig({
                        voiceBar: { ...config.voiceBar, widthPct: Number(e.target.value) },
                      })
                    }
                    className="w-full accent-blue-600"
                  />
                </div>

                <div>
                  <div className="flex justify-between text-[11px] text-slate-500 dark:text-slate-400 mb-1">
                    <span>Height</span>
                    <span className="font-mono">{config.voiceBar.heightPct}%</span>
                  </div>
                  <input
                    type="range"
                    min={4}
                    max={16}
                    value={config.voiceBar.heightPct}
                    onChange={(e) =>
                      onChangeConfig({
                        voiceBar: { ...config.voiceBar, heightPct: Number(e.target.value) },
                      })
                    }
                    className="w-full accent-blue-600"
                  />
                </div>

                <div>
                  <label className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">
                    Bar Color
                  </label>
                  <div className="flex items-center gap-1.5">
                    {["#38BDF8", "#FACC15", "#EF4444", "#22C55E", "#FFFFFF"].map((hex) => (
                      <button
                        key={hex}
                        type="button"
                        onClick={() =>
                          onChangeConfig({ voiceBar: { ...config.voiceBar, color: hex } })
                        }
                        className={`w-5 h-5 rounded-full border ${
                          config.voiceBar.color.toUpperCase() === hex
                            ? "border-blue-600 ring-2 ring-blue-500/30"
                            : "border-slate-300 dark:border-slate-700"
                        }`}
                        style={{ backgroundColor: hex }}
                        aria-label={`Voice bar color ${hex}`}
                      />
                    ))}
                  </div>
                </div>
              </div>

              {config.voiceBar.position === "custom" && (
                <div className="grid grid-cols-2 gap-3 p-2.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                  <div>
                    <div className="flex justify-between text-[11px] text-slate-500">
                      <span>Horizontal X</span>
                      <span className="font-mono">{config.voiceBar.xPct}%</span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={85}
                      value={config.voiceBar.xPct}
                      onChange={(e) =>
                        onChangeConfig({
                          voiceBar: { ...config.voiceBar, xPct: Number(e.target.value) },
                        })
                      }
                      className="w-full accent-blue-600"
                    />
                  </div>
                  <div>
                    <div className="flex justify-between text-[11px] text-slate-500">
                      <span>Vertical Y</span>
                      <span className="font-mono">{config.voiceBar.yPct}%</span>
                    </div>
                    <input
                      type="range"
                      min={2}
                      max={88}
                      value={config.voiceBar.yPct}
                      onChange={(e) =>
                        onChangeConfig({
                          voiceBar: { ...config.voiceBar, yPct: Number(e.target.value) },
                        })
                      }
                      className="w-full accent-blue-600"
                    />
                  </div>
                </div>
              )}
            </div>
          </section>
        </div>
      </div>

      {/* Live Multi-Video Production Queue (Up to 5 Videos Simultaneously) */}
      <section
        ref={liveQueueRef}
        className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4"
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Live Video Production Queue ({runningJobs.length}/{maxSlots} Running Simultaneously)
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Start up to {maxSlots} videos back-to-back in Story Studio — every video tracks its own voiceover, Matchstock scenes, captions, and final MP4 render right here.
            </p>
          </div>
          {jobs.length > 0 && (
            <button
              type="button"
              onClick={onOpenHistoryTab}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
            >
              <Film className="w-3.5 h-3.5" />
              All Render History ({jobs.length})
            </button>
          )}
        </div>

        {liveStudioJobs.length === 0 ? (
          <div className="flex items-center justify-between gap-4 px-4 py-4 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl text-xs text-slate-500 dark:text-slate-400">
            <div className="flex items-center gap-2.5">
              <Film className="w-4 h-4 text-slate-400 shrink-0" />
              <span>
                Click <strong className="text-slate-800 dark:text-slate-200">Generate Full Video (Auto Render)</strong> above. While Video #1 is generating, paste Script #2, #3, #4, and #5 to render up to {maxSlots} videos simultaneously.
              </span>
            </div>
            <span className="hidden md:inline-flex items-center gap-1 font-mono text-slate-400 whitespace-nowrap">
              <AudioLines className="w-3.5 h-3.5" />
              <Play className="w-3.5 h-3.5" />
              MP4 H.264 + AAC
            </span>
          </div>
        ) : (
          <div className="space-y-3">
            {liveStudioJobs.map((job, idx) => {
              const isRunning = job.state === "preparing" || job.state === "rendering";
              const isQueued = job.state === "queued";
              const isDone = job.state === "done" && Boolean(job.outputFile);
              const isError = job.state === "error";
              const isReview = job.state === "preview_ready";
              const logsOpen = expandedLogsMap[job.id] ?? isRunning;
              const isWatching = watchingJobId === job.id;

              return (
                <div
                  key={job.id}
                  className={`rounded-xl border p-4 space-y-3 transition-colors ${
                    isError
                      ? "bg-red-50/70 dark:bg-red-950/30 border-red-200 dark:border-red-900"
                      : isDone
                      ? "bg-emerald-50/35 dark:bg-emerald-950/15 border-emerald-200 dark:border-emerald-900/70"
                      : "bg-slate-50/70 dark:bg-slate-950/70 border-slate-200 dark:border-slate-800"
                  }`}
                >
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="flex items-start gap-2.5 min-w-0 flex-1">
                      <div className="mt-0.5 shrink-0">
                        {isRunning && <Loader2 className="w-4 h-4 animate-spin text-blue-600 dark:text-blue-400" />}
                        {isQueued && <Film className="w-4 h-4 text-slate-400" />}
                        {isDone && <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />}
                        {isError && <AlertCircle className="w-4 h-4 text-red-600 dark:text-red-400" />}
                        {isReview && <Sliders className="w-4 h-4 text-amber-600 dark:text-amber-400" />}
                      </div>
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                            #{idx + 1} · {job.title}
                          </span>
                          <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                            {job.aspectRatio} · {job.quality === "final" ? "1080p" : "720p"} ·{" "}
                            {job.bgMode === "images_10s"
                              ? "10s Images (Zoom)"
                              : job.bgMode === "stock"
                              ? "Saved Clip"
                              : job.bgMode === "uploaded"
                              ? "Uploaded Clip"
                              : "Matchstock Videos"}
                          </span>
                        </div>
                        <div className="text-xs text-slate-600 dark:text-slate-400 mt-0.5">
                          {job.state === "rendering"
                            ? `Phase 2/2: ${job.stage}`
                            : job.state === "preparing"
                            ? `Phase 1/2: ${job.stage}`
                            : isQueued
                            ? "Waiting for an open worker slot — starts automatically"
                            : isReview
                            ? `Ready for scene review (${job.scenes.length} clips prepared)`
                            : isDone
                            ? `Final MP4 ready · ${job.scenes.length} scenes · Completed in ${job.totalRenderDurationSec ?? "—"}s`
                            : "Render stopped with an error"}
                        </div>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      {(isRunning || isQueued) && (
                        <span className="text-xs font-mono font-bold tabular-nums text-blue-600 dark:text-blue-400">
                          {job.progress}%
                        </span>
                      )}

                      {isDone && job.outputFile && (
                        <>
                          <button
                            type="button"
                            onClick={() => setWatchingJobId(isWatching ? null : job.id)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold rounded-lg bg-slate-900 dark:bg-slate-800 text-white hover:bg-slate-800 whitespace-nowrap"
                          >
                            <Play className="w-3 h-3" />
                            {isWatching ? "Hide Player" : "Watch"}
                          </button>
                          <a
                            href={`/api/media/outputs/${encodeURIComponent(job.outputFile)}?download=1`}
                            download={job.outputFile}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white whitespace-nowrap"
                          >
                            <Download className="w-3 h-3" />
                            Download MP4
                          </a>
                          <button
                            type="button"
                            onClick={() => onOpenEditorForJob(job.id)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold rounded-lg border border-blue-300 dark:border-blue-800 bg-blue-50 dark:bg-blue-950/50 text-blue-700 dark:text-blue-300 hover:bg-blue-100 whitespace-nowrap"
                          >
                            <Sliders className="w-3 h-3" />
                            Pro Editor
                          </button>
                        </>
                      )}

                      {isReview && (
                        <button
                          type="button"
                          onClick={() => onSelectReviewJob(job.id)}
                          className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold rounded-lg bg-amber-600 hover:bg-amber-700 text-white whitespace-nowrap"
                        >
                          <Sliders className="w-3 h-3" />
                          Review &amp; Render
                        </button>
                      )}

                      {job.logs.length > 0 && (
                        <button
                          type="button"
                          onClick={() =>
                            setExpandedLogsMap((prev) => ({ ...prev, [job.id]: !logsOpen }))
                          }
                          className="inline-flex items-center gap-1 px-2 py-1.5 text-[11px] font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap"
                        >
                          {logsOpen ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
                          Logs
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={() => onDiscardPreview(job.id)}
                        title="Remove job from list"
                        className="p-1.5 rounded-lg text-slate-400 hover:text-red-600 dark:hover:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>

                  {(isRunning || isQueued) && (
                    <div className="h-2 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                      <div
                        className={`h-full transition-all duration-500 ${
                          job.state === "rendering" ? "bg-emerald-500" : "bg-blue-600"
                        }`}
                        style={{ width: `${Math.max(isQueued ? 2 : 4, job.progress)}%` }}
                      />
                    </div>
                  )}

                  {isError && (
                    <div className="text-xs text-red-700 dark:text-red-300">
                      {job.error || "Unexpected render error."}
                    </div>
                  )}

                  {isDone && isWatching && job.outputFile && (
                    <div className="aspect-video max-h-[360px] bg-black rounded-lg overflow-hidden mx-auto">
                      <video
                        src={`/api/media/outputs/${encodeURIComponent(job.outputFile)}`}
                        controls
                        className="w-full h-full object-contain"
                      />
                    </div>
                  )}

                  {logsOpen && job.logs.length > 0 && (
                    <pre className="text-[11px] font-mono text-slate-600 dark:text-slate-400 bg-white dark:bg-slate-900 rounded-lg p-2.5 max-h-28 overflow-y-auto whitespace-pre-wrap border border-slate-200 dark:border-slate-800">
                      {job.logs.slice(-6).join("\n")}
                    </pre>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Manual Review Storyboard (when Auto-Render is unchecked) */}
      {focusedReviewJob && focusedReviewJob.state === "preview_ready" && (
        <SceneStoryboard
          job={focusedReviewJob}
          stockFiles={stockFiles}
          onSwapScene={onSwapScene}
          onUploadSceneMedia={onUploadSceneMedia}
          onApprove={onApprovePreview}
          onDiscard={onDiscardPreview}
        />
      )}
    </div>
  );
}

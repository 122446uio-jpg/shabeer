import { useCallback, useEffect, useMemo, useState } from "react";
import {
  BarChart3,
  Bot,
  CheckCircle2,
  Clapperboard,
  Clock,
  Copy,
  Film,
  KeyRound,
  Lock,
  Menu,
  Moon,
  Plus,
  Share2,
  ShieldCheck,
  Sliders,
  Sun,
  Unlock,
  X,
} from "lucide-react";
import {
  DEFAULT_CAPTION_OVERLAY,
  DEFAULT_ELEVEN_VOICES,
  DEFAULT_VOICE_BAR,
  type BotMessage,
  type DownloadMetricRecord,
  type ElevenOfficialVoice,
  type ElevenPoolSummary,
  type PinterestConfigPublic,
  type RenderJob,
  type SavedAsset,
  type StockCandidate,
  type StudioConfig,
  type VideoBlueprint,
} from "./shared/catalog";
import { BotWorkspace } from "./components/BotWorkspace";
import { StudioWorkspace } from "./components/StudioWorkspace";
import { VideoEditorView } from "./components/VideoEditorView";
import { StockLibraryView } from "./components/StockLibraryView";
import { HistoryView } from "./components/HistoryView";
import { ElevenPoolView } from "./components/ElevenPoolView";
import { AnalyticsView } from "./components/AnalyticsView";

type WorkspaceTab = "bot" | "studio" | "editor" | "stock" | "pool" | "history" | "analytics";

interface ProviderInfo {
  id: StockCandidate["provider"];
  label: string;
  configured: boolean;
  requiresKey: boolean;
}

interface ToastItem {
  id: string;
  message: string;
  type: "info" | "success" | "error";
}

const INITIAL_STUDIO_CONFIG: StudioConfig = {
  title: "The Sealed Envelope",
  inputMode: "script",
  script:
    "Nobody at the long mahogany table expected the quiet man in the corner to speak. For ten years they had taken credit for everything he built, laughing whenever his name came up. That evening, he simply placed a single sealed envelope beside the director's glass and stood up to leave.",
  uploadedAudioFile: null,
  uploadedAudioName: null,
  elevenVoiceId: DEFAULT_ELEVEN_VOICES[0].voiceId,
  aspectRatio: "16:9",
  quality: "test",
  styleId: 13,
  captionMode: "template",
  captionId: "cap_sunset_pop_karaoke",
  captionConfig: { ...DEFAULT_CAPTION_OVERLAY },
  waveform: "style",
  voiceBar: { ...DEFAULT_VOICE_BAR },
  subscribeTemplateId: "sub_raven_noir_bar",
  subscribeCustomText: "",
  channelName: "Raven Stories",
  characterAsset: "__sample__",
  bgMode: "auto",
  selectedStockFile: null,
  uploadedBgFile: null,
  autoTheme: "dark moody cinematic story",
  sceneSeconds: 10,
  autoRender: true,
  prioritizePinterest: true,
  premiumStockSources: ["mixkit", "artgrid", "artlist", "storyblocks"],
};

const SHARED_APP_PUBLIC_URL =
  "https://ais-pre-34fuwpdom6coxo76ttxb7c-978565979081.asia-southeast1.run.app";

const NAV_ITEMS: Array<{ id: WorkspaceTab; label: string; icon: typeof Bot; adminOnly?: boolean }> = [
  { id: "bot", label: "AI Video Bot", icon: Bot },
  { id: "studio", label: "Story Studio", icon: Clapperboard },
  { id: "editor", label: "Pro Editor", icon: Sliders },
  { id: "stock", label: "Stock & Pinterest", icon: Film, adminOnly: true },
  { id: "pool", label: "Accounts & Pool", icon: KeyRound, adminOnly: true },
  { id: "history", label: "Render History", icon: Clock },
  { id: "analytics", label: "Analytics", icon: BarChart3, adminOnly: true },
];

export default function App() {
  const [activeTab, setActiveTab] = useState<WorkspaceTab>("studio");
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [dark, setDark] = useState(() => {
    try {
      return localStorage.getItem("shabeer-theme") === "dark";
    } catch {
      return false;
    }
  });

  const [config, setConfig] = useState<StudioConfig>(() => {
    let savedPersonalToken = "";
    let savedAdminToken = "";
    try {
      savedPersonalToken = localStorage.getItem("shabeer_personal_elo_token") || "";
      savedAdminToken = localStorage.getItem("shabeer_admin_token") || "";
    } catch {
      // ignore
    }
    return {
      ...INITIAL_STUDIO_CONFIG,
      personalElevenToken: savedPersonalToken,
      adminToken: savedAdminToken,
    };
  });

  // Admin Lock & Share Guide Modal State
  const [adminModalOpen, setAdminModalOpen] = useState(false);
  const [adminPasswordInput, setAdminPasswordInput] = useState("");
  const [adminError, setAdminError] = useState("");
  const [verifyingAdmin, setVerifyingAdmin] = useState(false);
  const [shareGuideOpen, setShareGuideOpen] = useState(false);
  const [copiedShareLink, setCopiedShareLink] = useState(false);

  const isAdminUnlocked = Boolean(config.adminToken && config.adminToken.trim().length > 0);
  const visibleNavItems = useMemo(
    () => NAV_ITEMS.filter((item) => isAdminUnlocked || !item.adminOnly),
    [isAdminUnlocked]
  );

  const [providers, setProviders] = useState<ProviderInfo[]>([]);
  const [stockFiles, setStockFiles] = useState<SavedAsset[]>([]);
  const [characters, setCharacters] = useState<SavedAsset[]>([]);
  const [elevenPool, setElevenPool] = useState<ElevenPoolSummary | null>(null);
  const [pinterestConfig, setPinterestConfig] = useState<PinterestConfigPublic | null>(null);
  const [elevenVoices, setElevenVoices] = useState<ElevenOfficialVoice[]>(DEFAULT_ELEVEN_VOICES);
  const [jobs, setJobs] = useState<RenderJob[]>([]);
  const [downloadMetrics, setDownloadMetrics] = useState<DownloadMetricRecord[]>([]);
  const [activeSlots, setActiveSlots] = useState(0);
  const [maxSlots, setMaxSlots] = useState(5);
  const [focusedPreviewId, setFocusedPreviewId] = useState<string | null>(null);
  const [editorJobId, setEditorJobId] = useState<string | null>(null);
  const [submittingJob, setSubmittingJob] = useState(false);

  // Bot state
  const [botMessages, setBotMessages] = useState<BotMessage[]>([]);
  const [activeBlueprint, setActiveBlueprint] = useState<VideoBlueprint | null>(null);
  const [botSending, setBotSending] = useState(false);

  // Toasts
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  const notify = useCallback((message: string, type: "info" | "success" | "error" = "info") => {
    const id = `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    setToasts((prev) => [...prev.slice(-3), { id, message, type }]);
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4500);
  }, []);

  useEffect(() => {
    document.documentElement.classList.toggle("dark", dark);
    try {
      localStorage.setItem("shabeer-theme", dark ? "dark" : "light");
    } catch {
      // ignore
    }
  }, [dark]);

  const loadBootstrap = useCallback(async () => {
    try {
      const res = await fetch("/api/bootstrap");
      if (!res.ok) return;
      const data = await res.json();
      setProviders(data.providers || []);
      setStockFiles(data.stockFiles || []);
      setCharacters(data.characters || []);
      if (data.elevenPool) setElevenPool(data.elevenPool);
      if (data.pinterestConfig) setPinterestConfig(data.pinterestConfig);
      if (Array.isArray(data.elevenVoices) && data.elevenVoices.length > 0) {
        setElevenVoices(data.elevenVoices);
      }
      setJobs(data.jobs || []);
      if (Array.isArray(data.downloadMetrics)) {
        setDownloadMetrics(data.downloadMetrics);
      }
      setActiveSlots(data.activeSlots || 0);
      setMaxSlots(data.maxSlots || 5);
    } catch {
      // ignore transient poll errors
    }
  }, []);

  const handleRecordDownloadEvent = useCallback(
    async (payload: {
      jobId?: string;
      title: string;
      fileName: string;
      source: "output" | "stock";
      outcome: "completed" | "failed" | "cancelled";
      bytesDownloaded: number;
      totalBytes: number;
      retriesCount: number;
      durationMs: number;
      avgSpeedBps: number;
      verifiedSha256: boolean;
      error?: string;
    }) => {
      try {
        const res = await fetch("/api/analytics/download-event", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        });
        const data = await res.json();
        if (res.ok && Array.isArray(data.downloadMetrics)) {
          setDownloadMetrics(data.downloadMetrics);
        }
      } catch {
        // non-fatal telemetry write
      }
    },
    []
  );

  const handleClearDownloadMetrics = useCallback(async () => {
    try {
      const res = await fetch("/api/analytics/download-events", { method: "DELETE" });
      if (res.ok) {
        setDownloadMetrics([]);
        notify("Download telemetry cleared.", "info");
      }
    } catch {
      notify("Could not clear download telemetry.", "error");
    }
  }, [notify]);

  const handleRefreshElevenVoices = useCallback(async (silent = false) => {
    try {
      const res = await fetch("/api/eleven-pool/voices?refresh=1");
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to load voices");
      if (Array.isArray(data.voices) && data.voices.length > 0) {
        const list = data.voices as ElevenOfficialVoice[];
        setElevenVoices(list);
        setConfig((prev) =>
          list.some((v) => v.voiceId === prev.elevenVoiceId)
            ? prev
            : { ...prev, elevenVoiceId: list[0].voiceId }
        );
        if (!silent) {
          notify(`Loaded ${list.length} ElevenLabsOfficial voices.`, "success");
        }
      }
    } catch (err) {
      if (!silent) {
        notify(err instanceof Error ? err.message : "Could not refresh voices", "error");
      }
    }
  }, [notify]);

  const handleCloneVoice = useCallback(
    async (payload: {
      name: string;
      description?: string;
      accent?: string;
      audioUrl?: string;
      files: File[];
    }): Promise<ElevenOfficialVoice | null> => {
      const fd = new FormData();
      fd.append("name", payload.name);
      if (payload.description) fd.append("description", payload.description);
      if (payload.accent) fd.append("accent", payload.accent);
      if (payload.audioUrl) fd.append("audioUrl", payload.audioUrl);
      for (const f of payload.files) {
        fd.append("files", f);
      }
      const res = await fetch("/api/eleven-pool/voices/clone", {
        method: "POST",
        body: fd,
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "Voice cloning failed");
      }
      if (Array.isArray(data.voices) && data.voices.length > 0) {
        setElevenVoices(data.voices);
      }
      if (data.pool) setElevenPool(data.pool);
      if (data.voice?.voiceId) {
        setConfig((prev) => ({ ...prev, elevenVoiceId: data.voice.voiceId }));
      }
      notify(`Cloned voice "${data.voice?.name || payload.name}" is ready and selected!`, "success");
      return data.voice || null;
    },
    [notify]
  );

  const handleDeleteVoice = useCallback(
    async (voiceId: string) => {
      try {
        const res = await fetch(`/api/eleven-pool/voices/${encodeURIComponent(voiceId)}`, {
          method: "DELETE",
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || "Could not delete voice");
        if (Array.isArray(data.voices) && data.voices.length > 0) {
          setElevenVoices(data.voices);
          setConfig((prev) =>
            prev.elevenVoiceId === voiceId
              ? { ...prev, elevenVoiceId: data.voices[0].voiceId }
              : prev
          );
        }
        notify("Cloned voice removed.", "info");
      } catch (err) {
        notify(err instanceof Error ? err.message : "Could not delete voice", "error");
      }
    },
    [notify]
  );

  const pollJobs = useCallback(async () => {
    try {
      const res = await fetch("/api/jobs");
      if (!res.ok) return;
      const data = await res.json();
      setJobs(data.jobs || []);
      setActiveSlots(data.activeSlots || 0);
      setMaxSlots(data.maxSlots || 5);
    } catch {
      // ignore transient network errors
    }
  }, []);

  useEffect(() => {
    loadBootstrap();
    handleRefreshElevenVoices(true);
    const timer = window.setInterval(pollJobs, 2500);
    return () => window.clearInterval(timer);
  }, [loadBootstrap, handleRefreshElevenVoices, pollJobs]);

  const patchConfig = (patch: Partial<StudioConfig>) => {
    setConfig((prev) => {
      const next = { ...prev, ...patch };
      try {
        if (typeof patch.personalElevenToken === "string") {
          localStorage.setItem("shabeer_personal_elo_token", patch.personalElevenToken);
        }
        if (typeof patch.adminToken === "string") {
          if (patch.adminToken) {
            localStorage.setItem("shabeer_admin_token", patch.adminToken);
          } else {
            localStorage.removeItem("shabeer_admin_token");
          }
        }
      } catch {
        // ignore storage errors
      }
      return next;
    });
  };

  const handleVerifyAdminPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!adminPasswordInput.trim()) return;
    setVerifyingAdmin(true);
    setAdminError("");
    try {
      const res = await fetch("/api/admin/verify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password: adminPasswordInput.trim() }),
      });
      const data = await res.json();
      if (!res.ok || !data.adminToken) {
        setAdminError(data.error || "Invalid Admin Password.");
        return;
      }
      patchConfig({ adminToken: data.adminToken });
      setAdminPasswordInput("");
      setAdminModalOpen(false);
      notify("Admin Mode Unlocked! All pool accounts, stock settings, and analytics are now visible.", "success");
    } catch {
      setAdminError("Could not verify password.");
    } finally {
      setVerifyingAdmin(false);
    }
  };

  const handleLockToFriendMode = () => {
    patchConfig({ adminToken: "" });
    if (activeTab === "pool" || activeTab === "stock" || activeTab === "analytics") {
      setActiveTab("studio");
    }
    notify("Locked into Friend Mode — internal pool and backend tabs are now hidden.", "info");
  };

  // ---- Bot Actions ----
  const handleSendBotMessage = async (text: string) => {
    const userMsg: BotMessage = {
      id: `u_${Date.now()}`,
      role: "user",
      content: text,
      createdAt: Date.now(),
    };
    const nextHistory = [...botMessages, userMsg];
    setBotMessages(nextHistory);
    setBotSending(true);
    try {
      const res = await fetch("/api/bot/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          messages: nextHistory.map((m) => ({ role: m.role, content: m.content })),
          context: { aspectRatio: config.aspectRatio, styleId: config.styleId },
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "AI Director could not reply.");

      const assistantMsg: BotMessage = {
        id: `a_${Date.now()}`,
        role: "assistant",
        content: data.reply || "Blueprint updated.",
        blueprint: data.blueprint,
        createdAt: Date.now(),
      };
      setBotMessages((prev) => [...prev, assistantMsg]);
      if (data.blueprint) {
        setActiveBlueprint(data.blueprint);
      }
    } catch (err) {
      notify(err instanceof Error ? err.message : "AI Bot error", "error");
    } finally {
      setBotSending(false);
    }
  };

  const triggerPrepareJob = async (cfg: StudioConfig, overrideAutoRender?: boolean) => {
    const autoRender = overrideAutoRender ?? cfg.autoRender;
    const payload =
      cfg.inputMode === "audio"
        ? { ...cfg, autoRender }
        : {
            ...cfg,
            inputMode: "script" as const,
            uploadedAudioFile: null,
            uploadedAudioName: null,
            autoRender,
          };

    setSubmittingJob(true);
    try {
      const res = await fetch("/api/jobs/prepare", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Could not start job.");
      const job: RenderJob = data.job;
      setJobs((prev) => [job, ...prev.filter((j) => j.id !== job.id)]);
      if (!autoRender) {
        setFocusedPreviewId(job.id);
      }
      if (autoRender) {
        notify(
          `Started "${job.title}" — generating live below! You can start up to ${maxSlots} videos simultaneously.`,
          "success"
        );
      } else {
        notify(`Preparing "${job.title}" scenes for review...`, "info");
      }
      await pollJobs();
    } catch (err) {
      notify(err instanceof Error ? err.message : "Failed to start job", "error");
    } finally {
      setSubmittingJob(false);
    }
  };

  const handleLoadBlueprint = (bp: VideoBlueprint, autoBuild: boolean) => {
    const matchedVoice = elevenVoices.some((v) => v.voiceId === bp.recommendedVoiceId)
      ? bp.recommendedVoiceId
      : config.elevenVoiceId || DEFAULT_ELEVEN_VOICES[0].voiceId;
    const nextCfg: StudioConfig = {
      ...config,
      title: bp.title,
      inputMode: "script",
      script: bp.script,
      aspectRatio: bp.aspectRatio,
      styleId: bp.recommendedStyleId,
      captionId: bp.recommendedCaptionId,
      captionMode: "template",
      elevenVoiceId: matchedVoice,
      autoTheme: bp.theme,
      bgMode: "auto",
      autoRender: true,
      preplannedScenes: bp.scenes,
    };
    setConfig(nextCfg);
    setActiveTab("studio");
    if (autoBuild) {
      triggerPrepareJob(nextCfg, true);
    } else {
      notify("Blueprint loaded into Story Studio.", "success");
    }
  };

  // ---- Upload Helpers ----
  const uploadAsset = async (kind: "audio" | "character" | "stock" | "scene", file: File) => {
    const fd = new FormData();
    fd.append("file", file);
    const res = await fetch(`/api/upload/${kind}`, { method: "POST", body: fd });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || "Upload failed");
    return data as { name: string; originalName?: string; url: string };
  };

  const handleUploadAudio = async (file: File) => {
    try {
      const data = await uploadAsset("audio", file);
      patchConfig({
        inputMode: "audio",
        uploadedAudioFile: data.name,
        uploadedAudioName: data.originalName || file.name,
      });
      notify(`Uploaded audio: ${file.name}`, "success");
    } catch (err) {
      notify(err instanceof Error ? err.message : "Audio upload failed", "error");
    }
  };

  const handleUploadCharacter = async (file: File) => {
    try {
      const data = await uploadAsset("character", file);
      await loadBootstrap();
      patchConfig({ characterAsset: data.name });
      notify(`Saved character portrait: ${data.name}`, "success");
    } catch (err) {
      notify(err instanceof Error ? err.message : "Character upload failed", "error");
    }
  };

  const handleUploadBackground = async (file: File) => {
    try {
      const data = await uploadAsset("scene", file);
      patchConfig({ bgMode: "uploaded", uploadedBgFile: data.name });
      notify(`Uploaded background clip: ${file.name}`, "success");
    } catch (err) {
      notify(err instanceof Error ? err.message : "Background upload failed", "error");
    }
  };

  const handleUploadSceneMedia = async (file: File): Promise<string | null> => {
    try {
      const data = await uploadAsset("scene", file);
      return data.name;
    } catch (err) {
      notify(err instanceof Error ? err.message : "Scene upload failed", "error");
      return null;
    }
  };

  // ---- Scene Swap, Approve & Delete ----
  const handleSwapScene = async (
    jobId: string,
    sceneIndex: number,
    payload: Record<string, unknown>
  ) => {
    try {
      const res = await fetch(`/api/jobs/${jobId}/scene/${sceneIndex}/swap`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Scene swap failed");
      setJobs((prev) => prev.map((j) => (j.id === jobId ? data.job : j)));
      notify(`Scene ${sceneIndex + 1} updated.`, "success");
    } catch (err) {
      notify(err instanceof Error ? err.message : "Could not swap scene clip", "error");
    }
  };

  const handleApprovePreview = async (jobId: string) => {
    try {
      const res = await fetch(`/api/jobs/${jobId}/approve`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          styleId: config.styleId,
          captionMode: config.captionMode,
          captionId: config.captionId,
          captionConfig: config.captionConfig,
          waveform: config.waveform,
          voiceBar: config.voiceBar,
          subscribeTemplateId: config.subscribeTemplateId,
          subscribeCustomText: config.subscribeCustomText,
          channelName: config.channelName,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Render approval failed");
      setJobs((prev) => prev.map((j) => (j.id === jobId ? data.job : j)));
      setFocusedPreviewId(null);
      setActiveTab("history");
      notify("Approved! Final MP4 render is underway.", "success");
    } catch (err) {
      notify(err instanceof Error ? err.message : "Approval failed", "error");
    }
  };

  const handleDeleteJob = async (jobId: string) => {
    try {
      await fetch(`/api/jobs/${jobId}`, { method: "DELETE" });
      setJobs((prev) => prev.filter((j) => j.id !== jobId));
      if (focusedPreviewId === jobId) setFocusedPreviewId(null);
      notify("Job removed.", "info");
    } catch {
      notify("Could not delete job.", "error");
    }
  };

  const focusedReviewJob =
    (focusedPreviewId && jobs.find((j) => j.id === focusedPreviewId && j.state === "preview_ready")) ||
    jobs.find((j) => j.state === "preview_ready") ||
    null;

  const readyPreviewCount = jobs.filter((j) => j.state === "preview_ready").length;
  const completedCount = jobs.filter((j) => j.state === "done").length;

  const currentTabLabel = NAV_ITEMS.find((n) => n.id === activeTab)?.label || "Workspace";

  return (
    <div className="min-h-screen flex bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100">
      {/* Persistent Desktop Sidebar */}
      <aside className="hidden lg:flex lg:flex-col w-64 shrink-0 bg-white dark:bg-slate-900 border-r border-slate-200 dark:border-slate-800">
        <div className="h-16 px-5 flex items-center justify-between border-b border-slate-200 dark:border-slate-800">
          <span className="font-display text-base font-bold tracking-tight text-slate-900 dark:text-white whitespace-nowrap">
            Shabeer AI Studio
          </span>
          <span
            className={`text-[10px] font-semibold px-2 py-0.5 rounded-md border ${
              isAdminUnlocked
                ? "bg-emerald-50 dark:bg-emerald-950/50 border-emerald-200 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300"
                : "bg-slate-100 dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300"
            }`}
          >
            {isAdminUnlocked ? "Admin" : "Locked"}
          </span>
        </div>

        <nav className="flex-1 p-3 space-y-1">
          {visibleNavItems.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            const trailing =
              item.id === "history" && (activeSlots > 0 || completedCount > 0)
                ? `${activeSlots > 0 ? `${activeSlots} active` : completedCount}`
                : item.id === "studio" && readyPreviewCount > 0
                ? `${readyPreviewCount} review`
                : item.id === "pool" && elevenPool && elevenPool.totalAccounts > 0
                ? `${elevenPool.activeAccounts}/${elevenPool.totalAccounts}`
                : null;

            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={`w-full flex items-center justify-between gap-2.5 px-3 py-2.5 rounded-lg text-sm font-medium transition-colors whitespace-nowrap ${
                  active
                    ? "bg-blue-50 dark:bg-blue-950/50 text-blue-700 dark:text-blue-300"
                    : "text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800/70 hover:text-slate-900 dark:hover:text-slate-100"
                }`}
              >
                <span className="flex items-center gap-2.5 truncate">
                  <Icon className="w-4 h-4 shrink-0" />
                  <span className="truncate">{item.label}</span>
                </span>
                {trailing && (
                  <span className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400 shrink-0">
                    {trailing}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        <div className="p-4 border-t border-slate-200 dark:border-slate-800 space-y-2 text-xs text-slate-500 dark:text-slate-400">
          <div className="flex items-center justify-between font-mono tabular-nums">
            <span>Render Capacity</span>
            <span className="text-slate-800 dark:text-slate-200 font-semibold">
              {activeSlots}/{maxSlots} slots
            </span>
          </div>
          {isAdminUnlocked && (
            <>
              <div className="flex items-center justify-between font-mono tabular-nums">
                <span>Pool Accounts</span>
                <span className="text-slate-800 dark:text-slate-200 font-semibold">
                  {elevenPool?.activeAccounts ?? 0} active
                </span>
              </div>
              <div className="flex items-center justify-between font-mono tabular-nums">
                <span>Saved Stock Clips</span>
                <span className="text-slate-800 dark:text-slate-200 font-semibold">
                  {stockFiles.length}
                </span>
              </div>
            </>
          )}
        </div>
      </aside>

      {/* Mobile Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-slate-950/50"
            onClick={() => setMobileMenuOpen(false)}
          />
          <div className="relative w-64 max-w-[80vw] bg-white dark:bg-slate-900 h-full flex flex-col border-r border-slate-200 dark:border-slate-800 z-10">
            <div className="h-14 px-4 flex items-center justify-between border-b border-slate-200 dark:border-slate-800">
              <span className="font-display font-bold text-slate-900 dark:text-white">
                Shabeer AI Studio
              </span>
              <button
                type="button"
                onClick={() => setMobileMenuOpen(false)}
                className="p-1.5 rounded-lg text-slate-500"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <nav className="p-3 space-y-1">
              {visibleNavItems.map((item) => {
                const Icon = item.icon;
                const active = activeTab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      setActiveTab(item.id);
                      setMobileMenuOpen(false);
                    }}
                    className={`w-full flex items-center gap-2.5 px-3 py-2.5 rounded-lg text-sm font-medium ${
                      active
                        ? "bg-blue-50 dark:bg-blue-950/50 text-blue-700 dark:text-blue-300"
                        : "text-slate-600 dark:text-slate-400"
                    }`}
                  >
                    <Icon className="w-4 h-4" />
                    {item.label}
                  </button>
                );
              })}
            </nav>
          </div>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Clean 3-Zone Top Bar */}
        <header className="h-16 px-4 sm:px-6 bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-4 sticky top-0 z-30">
          {/* Zone 1: Breadcrumb / Mobile Menu */}
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden p-2 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
              aria-label="Open navigation"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="text-sm text-slate-500 dark:text-slate-400 truncate">
              <span>Workspace</span>
              <span className="mx-2 text-slate-300 dark:text-slate-700">/</span>
              <span className="font-semibold text-slate-900 dark:text-slate-100">
                {currentTabLabel}
              </span>
            </div>
          </div>

          {/* Zone 2: Concise Top Nav Shortcuts on medium screens */}
          <div className="hidden md:flex lg:hidden items-center gap-5 text-sm font-medium text-slate-600 dark:text-slate-400">
            {visibleNavItems.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={`whitespace-nowrap shrink-0 transition-colors ${
                  activeTab === item.id
                    ? "text-blue-600 dark:text-blue-400 font-semibold"
                    : "hover:text-slate-900 dark:hover:text-white"
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>

          {/* Zone 3: Share Guide + Admin Lock + Theme Toggle + Primary Action */}
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setShareGuideOpen(true)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg border border-indigo-200 dark:border-indigo-800 bg-indigo-50 dark:bg-indigo-950/50 text-indigo-700 dark:text-indigo-300 hover:bg-indigo-100 dark:hover:bg-indigo-900/50 transition-colors whitespace-nowrap"
            >
              <Share2 className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Share Guide</span>
            </button>

            {isAdminUnlocked ? (
              <button
                type="button"
                onClick={handleLockToFriendMode}
                title="Click to Lock into Friend Mode before sharing"
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg border border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-100 dark:hover:bg-emerald-900/50 transition-colors whitespace-nowrap"
              >
                <Unlock className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Admin Unlocked (Lock)</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => {
                  setAdminError("");
                  setAdminModalOpen(true);
                }}
                title="Unlock Admin Mode with password"
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-700 transition-colors whitespace-nowrap"
              >
                <Lock className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Admin Lock</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => setDark((d) => !d)}
              aria-label="Toggle color theme"
              className="p-2 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
            >
              {dark ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>
            <button
              type="button"
              onClick={() => setActiveTab(activeTab === "studio" ? "bot" : "studio")}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg bg-blue-600 hover:bg-blue-700 text-white transition-colors whitespace-nowrap shrink-0"
            >
              <Plus className="w-3.5 h-3.5" />
              {activeTab === "studio" ? "Ask AI Bot" : "Open Studio"}
            </button>
          </div>
        </header>

        {/* Viewport Body */}
        <main className="flex-1 p-4 sm:p-6 max-w-[1440px] w-full mx-auto">
          {activeTab === "bot" && (
            <BotWorkspace
              messages={botMessages}
              activeBlueprint={activeBlueprint}
              elevenVoices={elevenVoices}
              sending={botSending}
              onSendMessage={handleSendBotMessage}
              onLoadBlueprint={handleLoadBlueprint}
            />
          )}

          {activeTab === "studio" && (
            <StudioWorkspace
              config={config}
              onChangeConfig={patchConfig}
              stockFiles={stockFiles}
              characters={characters}
              elevenPool={elevenPool}
              elevenVoices={elevenVoices}
              onRefreshElevenVoices={() => handleRefreshElevenVoices(false)}
              onCloneVoice={handleCloneVoice}
              onDeleteVoice={handleDeleteVoice}
              onPoolChange={setElevenPool}
              onOpenPoolTab={() => setActiveTab("pool")}
              onOpenHistoryTab={() => setActiveTab("history")}
              onOpenEditorForJob={(jobId) => {
                setEditorJobId(jobId);
                setActiveTab("editor");
              }}
              jobs={jobs}
              focusedReviewJob={focusedReviewJob}
              onSelectReviewJob={setFocusedPreviewId}
              activeSlots={activeSlots}
              maxSlots={maxSlots}
              submitting={submittingJob}
              onPrepareScenes={() => triggerPrepareJob(config)}
              onUploadAudio={handleUploadAudio}
              onUploadCharacter={handleUploadCharacter}
              onUploadBackground={handleUploadBackground}
              onUploadSceneMedia={handleUploadSceneMedia}
              onSwapScene={handleSwapScene}
              onApprovePreview={handleApprovePreview}
              onDiscardPreview={handleDeleteJob}
              onNotify={notify}
              isAdminUnlocked={isAdminUnlocked}
              onRequestAdminUnlock={() => {
                setAdminError("");
                setAdminModalOpen(true);
              }}
            />
          )}

          {activeTab === "editor" && (
            <VideoEditorView
              jobs={jobs}
              selectedJobId={editorJobId}
              onSelectJobId={setEditorJobId}
              stockFiles={stockFiles}
              activeSlots={activeSlots}
              maxSlots={maxSlots}
              onJobUpdated={(updated) =>
                setJobs((prev) => prev.map((j) => (j.id === updated.id ? updated : j)))
              }
              onSwapScene={handleSwapScene}
              onUploadSceneMedia={handleUploadSceneMedia}
              onGoToStudio={() => setActiveTab("studio")}
              onGoToHistory={() => setActiveTab("history")}
              onNotify={notify}
            />
          )}

          {activeTab === "stock" && (
            <StockLibraryView
              providers={providers}
              stockFiles={stockFiles}
              elevenPool={elevenPool}
              pinterestConfig={pinterestConfig}
              onPinterestConfigChange={setPinterestConfig}
              onPoolChange={setElevenPool}
              onOpenPoolTab={() => setActiveTab("pool")}
              onRefreshLibrary={loadBootstrap}
              onUseInStudio={(fileName) => {
                patchConfig({ bgMode: "stock", selectedStockFile: fileName });
                setActiveTab("studio");
                notify(`Selected "${fileName}" as Story Studio background.`, "success");
              }}
              onNotify={notify}
              onRecordDownloadEvent={handleRecordDownloadEvent}
            />
          )}

          {activeTab === "pool" && (
            <ElevenPoolView
              pool={elevenPool}
              voicesCount={elevenVoices.length}
              clonedVoicesCount={elevenVoices.filter((v) => v.isCloned).length}
              onPoolChange={setElevenPool}
              onNotify={notify}
            />
          )}


          {activeTab === "history" && (
            <HistoryView
              jobs={jobs}
              activeSlots={activeSlots}
              maxSlots={maxSlots}
              onReviewPreview={(jobId) => {
                setFocusedPreviewId(jobId);
                setActiveTab("studio");
              }}
              onOpenEditor={(jobId) => {
                setEditorJobId(jobId);
                setActiveTab("editor");
              }}
              onDeleteJob={handleDeleteJob}
              onGoCreate={() => setActiveTab("bot")}
              onNotify={notify}
              onRecordDownloadEvent={handleRecordDownloadEvent}
            />
          )}

          {activeTab === "analytics" && isAdminUnlocked && (
            <AnalyticsView
              jobs={jobs}
              downloadMetrics={downloadMetrics}
              onRefresh={loadBootstrap}
              onClearDownloadMetrics={handleClearDownloadMetrics}
              onGoToStudio={() => setActiveTab("studio")}
              onGoToHistory={() => setActiveTab("history")}
            />
          )}
        </main>
      </div>

      {/* Admin Password Lock Modal */}
      {adminModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/60">
          <div className="w-full max-w-md rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl p-6 space-y-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-blue-50 dark:bg-blue-950/60 border border-blue-200 dark:border-blue-800 flex items-center justify-center text-blue-600 dark:text-blue-400">
                  <Lock className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                    Unlock Admin Mode
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Enter your Admin Password to access Accounts &amp; Pool, Stock &amp; Pinterest, and Analytics.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setAdminModalOpen(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleVerifyAdminPassword} className="space-y-3">
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Admin Password
                </label>
                <input
                  type="password"
                  autoFocus
                  value={adminPasswordInput}
                  onChange={(e) => setAdminPasswordInput(e.target.value)}
                  placeholder="Enter Admin Password..."
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3.5 py-2 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
                {adminError && (
                  <p className="text-xs font-medium text-red-600 dark:text-red-400 mt-1.5">
                    {adminError}
                  </p>
                )}
              </div>

              <div className="flex items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setAdminModalOpen(false)}
                  className="px-3.5 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={verifyingAdmin || !adminPasswordInput.trim()}
                  className="px-4 py-2 text-xs font-semibold rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white"
                >
                  {verifyingAdmin ? "Verifying..." : "Unlock Admin"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Visual Step-by-Step Share with Friends Guide Modal */}
      {shareGuideOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/65 overflow-y-auto">
          <div className="w-full max-w-2xl rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl p-6 space-y-5 my-8">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-indigo-50 dark:bg-indigo-950/60 border border-indigo-200 dark:border-indigo-800 flex items-center justify-center text-indigo-600 dark:text-indigo-400 shrink-0">
                  <Share2 className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-slate-900 dark:text-white">
                    دوستوں کو ٹول شیئر کرنے کا مکمل طریقہ (Share with Friends Workflow)
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Your backend pool &amp; setup remain 100% locked while friends make videos using their own ElevenLabsOfficial key.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShareGuideOpen(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Visual 3-Step Diagram Cards */}
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              {/* Step 1 Visual Card */}
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 p-4 space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold px-2 py-0.5 rounded bg-blue-600 text-white">
                    STEP 1
                  </span>
                  <Share2 className="w-4 h-4 text-blue-600 dark:text-blue-400" />
                </div>
                <div className="rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-2.5 text-center space-y-1">
                  <div className="text-[10px] text-slate-400 uppercase tracking-wider">
                    Top Right of Google AI Studio
                  </div>
                  <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-md bg-blue-600 text-white text-xs font-bold">
                    <Share2 className="w-3 h-3" /> Publish / Share App
                  </div>
                </div>
                <div className="text-xs font-bold text-slate-900 dark:text-white">
                  1. Publish &amp; Copy Link
                </div>
                <p className="text-[11px] text-slate-600 dark:text-slate-400 leading-relaxed">
                  اوپر دائیں کونے (Top-Right) میں <strong>Share / Publish</strong> بٹن پر کلک کریں یا نیچے دیا گیا لنک کاپی کر کے دوستوں کو WhatsApp پر بھیجیں۔
                </p>
              </div>

              {/* Step 2 Visual Card */}
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 p-4 space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold px-2 py-0.5 rounded bg-emerald-600 text-white">
                    STEP 2
                  </span>
                  <ShieldCheck className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                </div>
                <div className="rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-2.5 text-center space-y-1">
                  <div className="text-[10px] text-slate-400 uppercase tracking-wider">
                    Automatic Friend Lock
                  </div>
                  <div className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 text-xs font-mono font-bold">
                    <Lock className="w-3 h-3 text-amber-500" /> Pool &amp; Code Hidden
                  </div>
                </div>
                <div className="text-xs font-bold text-slate-900 dark:text-white">
                  2. Backend is Auto-Locked
                </div>
                <p className="text-[11px] text-slate-600 dark:text-slate-400 leading-relaxed">
                  جب دوست لنک کھولیں گے تو ان کے پاس <strong>Accounts &amp; Pool</strong> اور بیک اینڈ چھپا ہوگا۔ وہ آپ کا کریڈٹ استعمال نہیں کر سکیں گے۔
                </p>
              </div>

              {/* Step 3 Visual Card */}
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 p-4 space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold px-2 py-0.5 rounded bg-indigo-600 text-white">
                    STEP 3
                  </span>
                  <KeyRound className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
                </div>
                <div className="rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-2.5 text-center space-y-1">
                  <div className="text-[10px] text-slate-400 uppercase tracking-wider">
                    In Story Studio Tab
                  </div>
                  <div className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-indigo-50 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300 text-xs font-semibold">
                    <KeyRound className="w-3 h-3" /> Paste Personal API Key
                  </div>
                </div>
                <div className="text-xs font-bold text-slate-900 dark:text-white">
                  3. Friends Put Their Own Key
                </div>
                <p className="text-[11px] text-slate-600 dark:text-slate-400 leading-relaxed">
                  دوست <strong>Story Studio</strong> میں <em>Personal ElevenLabsOfficial Account</em> والے باکس میں اپنی API Key لگائیں گے اور اپنی ویڈیوز بنائیں گے۔
                </p>
              </div>
            </div>

            {/* Direct Share Link Box */}
            <div className="rounded-xl border border-indigo-200 dark:border-indigo-900/60 bg-indigo-50/50 dark:bg-slate-950 p-4 space-y-2">
              <div className="text-xs font-bold text-slate-900 dark:text-white">
                Shareable App Link (یہ لنک کاپی کر کے دوستوں کو بھیجیں):
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="text"
                  readOnly
                  value={SHARED_APP_PUBLIC_URL}
                  className="flex-1 min-w-[220px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs font-mono text-slate-800 dark:text-slate-100"
                />
                <button
                  type="button"
                  onClick={() => {
                    navigator.clipboard.writeText(SHARED_APP_PUBLIC_URL).catch(() => {});
                    setCopiedShareLink(true);
                    notify("Share link copied to clipboard!", "success");
                    window.setTimeout(() => setCopiedShareLink(false), 3000);
                  }}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white whitespace-nowrap"
                >
                  {copiedShareLink ? (
                    <>
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      Copied!
                    </>
                  ) : (
                    <>
                      <Copy className="w-3.5 h-3.5" />
                      Copy Share Link
                    </>
                  )}
                </button>
              </div>
            </div>

            <div className="flex items-center justify-between pt-1">
              <span className="text-xs text-slate-500 dark:text-slate-400">
                Tip: Keep your Admin Password private so only you can unlock the pool.
              </span>
              <button
                type="button"
                onClick={() => setShareGuideOpen(false)}
                className="px-4 py-2 text-xs font-semibold rounded-lg bg-slate-900 dark:bg-slate-800 text-white"
              >
                Got It
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Toast Notifications */}
      {toasts.length > 0 && (
        <div className="fixed bottom-5 right-5 z-50 flex flex-col gap-2 max-w-sm">
          {toasts.map((t) => (
            <div
              key={t.id}
              className={`px-4 py-3 rounded-xl text-xs font-medium shadow-lg border ${
                t.type === "error"
                  ? "bg-red-50 dark:bg-red-950 border-red-200 dark:border-red-800 text-red-800 dark:text-red-200"
                  : t.type === "success"
                  ? "bg-emerald-50 dark:bg-emerald-950 border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200"
                  : "bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-100"
              }`}
            >
              {t.message}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

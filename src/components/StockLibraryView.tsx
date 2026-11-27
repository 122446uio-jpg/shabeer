import { useEffect, useRef, useState } from "react";
import {
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Clapperboard,
  Download,
  ExternalLink,
  Film,
  Grid2x2,
  KeyRound,
  Link2,
  Loader2,
  RotateCcw,
  Search,
  Settings2,
  Sparkles,
  Upload,
  Video,
  X,
} from "lucide-react";
import {
  ELEVEN_STOCK_SOURCES,
  type DiscoveredStockClip,
  type ElevenPoolSummary,
  type ElevenStockSourceSpec,
  type PinterestConfigPublic,
  type SavedAsset,
  type StockCandidate,
} from "../shared/catalog";
import {
  ResilientVideoDownloader,
  formatBytes,
  type DownloadProgressState,
} from "../lib/resilientDownload";

interface ProviderInfo {
  id: StockCandidate["provider"];
  label: string;
  configured: boolean;
  requiresKey: boolean;
}

interface StockLibraryViewProps {
  providers: ProviderInfo[];
  stockFiles: SavedAsset[];
  elevenPool: ElevenPoolSummary | null;
  pinterestConfig: PinterestConfigPublic | null;
  onPinterestConfigChange: (next: PinterestConfigPublic) => void;
  onPoolChange: (next: ElevenPoolSummary) => void;
  onOpenPoolTab: () => void;
  onRefreshLibrary: () => Promise<void>;
  onUseInStudio: (fileName: string) => void;
  onNotify: (msg: string, type?: "info" | "success" | "error") => void;
  onRecordDownloadEvent?: (payload: {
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
  }) => void;
}

const SOURCE_VISUALS: Record<
  ElevenStockSourceSpec["id"],
  { accentBar: string; iconBg: string; icon: typeof Film; btnCls: string }
> = {
  artgrid: {
    accentBar: "from-amber-500 via-orange-500 to-purple-500",
    iconBg: "bg-rose-500/15 text-rose-500 dark:text-rose-400 border-rose-500/25",
    icon: Grid2x2,
    btnCls: "bg-orange-600 hover:bg-orange-700 text-white",
  },
  artlist: {
    accentBar: "from-emerald-400 via-teal-500 to-cyan-500",
    iconBg: "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border-emerald-500/25",
    icon: Video,
    btnCls: "bg-emerald-600 hover:bg-emerald-700 text-white",
  },
  mixkit: {
    accentBar: "from-pink-500 via-rose-500 to-red-500",
    iconBg: "bg-pink-500/15 text-pink-600 dark:text-pink-400 border-pink-500/25",
    icon: Sparkles,
    btnCls: "bg-rose-600 hover:bg-rose-700 text-white",
  },
  storyblocks: {
    accentBar: "from-blue-500 via-indigo-500 to-violet-500",
    iconBg: "bg-blue-500/15 text-blue-600 dark:text-blue-400 border-blue-500/25",
    icon: Clapperboard,
    btnCls: "bg-blue-600 hover:bg-blue-700 text-white",
  },
};

export function StockLibraryView({
  providers,
  stockFiles,
  elevenPool,
  pinterestConfig,
  onPinterestConfigChange,
  onPoolChange,
  onOpenPoolTab,
  onRefreshLibrary,
  onUseInStudio,
  onNotify,
  onRecordDownloadEvent,
}: StockLibraryViewProps) {
  const [provider, setProvider] = useState<StockCandidate["provider"] | "All">("Pinterest");
  const [query, setQuery] = useState("navy aircraft carrier ocean");
  const [searching, setSearching] = useState(false);
  const [results, setResults] = useState<StockCandidate[]>([]);
  const [warnings, setWarnings] = useState<string[]>([]);
  const [savingId, setSavingId] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);

  // Pinterest direct link importer & optional API/Cookie settings
  const [pinterestUrl, setPinterestUrl] = useState("");
  const [importingPin, setImportingPin] = useState(false);
  const [pinSettingsOpen, setPinSettingsOpen] = useState(false);
  const [pinAccessToken, setPinAccessToken] = useState("");
  const [pinSessionCookie, setPinSessionCookie] = useState("");
  const [pinBoardUrl, setPinBoardUrl] = useState(pinterestConfig?.defaultBoardUrl || "");
  const [savingPinCfg, setSavingPinCfg] = useState(false);

  // ElevenLabsOfficial Stock Videos Downloader state
  const [activeSource, setActiveSource] = useState<ElevenStockSourceSpec | null>(null);
  const [downloadMode, setDownloadMode] = useState<"scan" | "single" | "multi">("scan");
  const [sourceUrlsText, setSourceUrlsText] = useState("");
  const [crawlQuery, setCrawlQuery] = useState("city night rain");
  const [crawlLimit, setCrawlLimit] = useState(2);
  const [discoveredClips, setDiscoveredClips] = useState<DiscoveredStockClip[]>([]);
  const [downloadingSource, setDownloadingSource] = useState(false);
  const [sourceErrors, setSourceErrors] = useState<string[]>([]);

  // Resilient local file saving for Saved Stock Library clips
  const clipDownloadersRef = useRef<Map<string, ResilientVideoDownloader>>(new Map());
  const [clipDownloadStates, setClipDownloadStates] = useState<
    Record<string, DownloadProgressState>
  >({});

  useEffect(() => {
    const map = clipDownloadersRef.current;
    return () => {
      for (const dl of map.values()) dl.cancel();
      map.clear();
    };
  }, []);

  const handleReliableStockSave = async (fileName: string) => {
    let dl = clipDownloadersRef.current.get(fileName);
    const wasCompleted = dl?.getState().status === "completed";
    if (!dl || dl.getState().status === "cancelled") {
      const encoded = encodeURIComponent(fileName);
      dl = new ResilientVideoDownloader({
        streamUrl: `/api/media/stock/${encoded}`,
        metaUrl: `/api/media/stock/${encoded}/meta`,
        fileName,
        onUpdate: (nextState) => {
          setClipDownloadStates((prev) => ({ ...prev, [fileName]: nextState }));
        },
      });
      clipDownloadersRef.current.set(fileName, dl);
    }
    const ok = await dl.startOrResume();
    const st = dl.getState();
    if (!wasCompleted && (st.status === "completed" || st.status === "failed")) {
      onRecordDownloadEvent?.({
        title: fileName,
        fileName,
        source: "stock",
        outcome: st.status,
        bytesDownloaded: st.bytesDownloaded,
        totalBytes: st.totalBytes,
        retriesCount: st.retriesCount,
        durationMs: st.elapsedMs,
        avgSpeedBps: st.avgSpeedBps,
        verifiedSha256: st.verifiedSha256,
        error: st.error || undefined,
      });
    }
    if (ok) {
      onNotify(`Verified & saved "${fileName}" to your device.`, "success");
    } else if (st.status === "failed") {
      onNotify(`Network interrupted saving "${fileName}" — click Retry to resume.`, "error");
    }
  };

  const handleSearch = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!query.trim()) return;
    setSearching(true);
    setWarnings([]);
    try {
      const res = await fetch("/api/stock/search", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ query: query.trim(), provider }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Search failed");
      setResults(data.items || []);
      setWarnings(data.warnings || []);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "Stock search failed", "error");
    } finally {
      setSearching(false);
    }
  };

  const handleSaveClip = async (item: StockCandidate) => {
    setSavingId(item.id);
    try {
      const res = await fetch("/api/stock/save", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url: item.url, title: item.title }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Download failed");
      onNotify(`Verified & saved: ${data.name}`, "success");
      await onRefreshLibrary();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "Could not download clip", "error");
    } finally {
      setSavingId(null);
    }
  };

  const handlePinterestImport = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pinterestUrl.trim()) return;
    setImportingPin(true);
    try {
      const res = await fetch("/api/stock/pinterest-import", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url: pinterestUrl.trim() }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Pinterest import failed");
      setPinterestUrl("");
      onNotify(`Imported Pinterest media as MP4: ${data.name}`, "success");
      await onRefreshLibrary();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "Could not import Pinterest media", "error");
    } finally {
      setImportingPin(false);
    }
  };

  const handleSavePinterestConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingPinCfg(true);
    try {
      const res = await fetch("/api/pinterest/config", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          accessToken: pinAccessToken.trim() || undefined,
          sessionCookie: pinSessionCookie.trim() || undefined,
          defaultBoardUrl: pinBoardUrl.trim(),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Could not save Pinterest settings.");
      if (data.pinterestConfig) onPinterestConfigChange(data.pinterestConfig);
      setPinAccessToken("");
      setPinSessionCookie("");
      setPinSettingsOpen(false);
      onNotify("Pinterest connection settings saved.", "success");
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "Could not save Pinterest settings", "error");
    } finally {
      setSavingPinCfg(false);
    }
  };

  const handleElevenStockDownload = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeSource) return;

    setDownloadingSource(true);
    setSourceErrors([]);
    setDiscoveredClips([]);

    try {
      if (downloadMode === "scan") {
        if (!crawlQuery.trim()) return;
        const res = await fetch("/api/eleven-pool/stock-crawl", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            source: activeSource.id,
            query: crawlQuery.trim(),
            limit: crawlLimit,
          }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || "Auto-scan failed");
        if (data.pool) onPoolChange(data.pool);
        if (Array.isArray(data.discovered)) setDiscoveredClips(data.discovered);
        if (Array.isArray(data.errors) && data.errors.length > 0) {
          setSourceErrors(data.errors);
        }
        if (Array.isArray(data.downloaded) && data.downloaded.length > 0) {
          onNotify(
            `Auto-scanned ${activeSource.name} & downloaded ${data.downloaded.length} verified MP4 clip${
              data.downloaded.length > 1 ? "s" : ""
            }!`,
            "success"
          );
          await onRefreshLibrary();
        } else if (!data.errors?.length) {
          onNotify(`No downloadable clips returned from ${activeSource.name}.`, "error");
        }
        return;
      }

      const urls = sourceUrlsText
        .split(/\r?\n/)
        .map((u) => u.trim())
        .filter(Boolean);
      if (urls.length === 0) return;

      const res = await fetch("/api/eleven-pool/stock-download", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          source: activeSource.id,
          urls: downloadMode === "single" ? [urls[0]] : urls.slice(0, 10),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Download failed");
      if (data.pool) onPoolChange(data.pool);
      if (Array.isArray(data.errors) && data.errors.length > 0) {
        setSourceErrors(data.errors);
      }
      if (Array.isArray(data.downloaded) && data.downloaded.length > 0) {
        onNotify(
          `Downloaded ${data.downloaded.length} verified clip${data.downloaded.length > 1 ? "s" : ""} from ${activeSource.name}.`,
          "success"
        );
        setSourceUrlsText("");
        await onRefreshLibrary();
      } else if (!data.errors?.length) {
        onNotify("No clips were downloaded.", "error");
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "Stock downloader failed", "error");
    } finally {
      setDownloadingSource(false);
    }
  };

  const handleUploadStock = async (file: File | undefined) => {
    if (!file) return;
    setUploading(true);
    try {
      const fd = new FormData();
      fd.append("file", file);
      const res = await fetch("/api/upload/stock", { method: "POST", body: fd });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Upload failed");
      onNotify(`Uploaded to library: ${data.name}`, "success");
      await onRefreshLibrary();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "Upload failed", "error");
    } finally {
      setUploading(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* ElevenLabsOfficial Premium Stock Videos Downloader */}
      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <div className="text-[11px] font-semibold uppercase tracking-wider text-blue-600 dark:text-blue-400">
              ElevenLabsOfficial · Premium Stock Footage
            </div>
            <h2 className="text-lg font-bold text-slate-900 dark:text-white mt-0.5">
              Stock Videos Downloader
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Download royalty-free 4K/HD stock videos from Artgrid, Artlist, Mixkit, and Storyblocks using your rotating ElevenLabsOfficial account pool.
            </p>
          </div>

          <div className="flex items-center gap-3">
            <div className="px-3.5 py-2 rounded-lg border border-emerald-200 dark:border-emerald-900/70 bg-emerald-50/70 dark:bg-emerald-950/40 text-right">
              <div className="text-[10px] font-semibold uppercase tracking-wider text-emerald-700 dark:text-emerald-400">
                Pool Credits ({elevenPool?.activeAccounts ?? 0} Active)
              </div>
              <div className="text-base font-bold font-mono tabular-nums text-emerald-700 dark:text-emerald-300">
                {(elevenPool?.totalCreditsRemaining ?? 0).toLocaleString("en-US")}
              </div>
            </div>

            <button
              type="button"
              onClick={onOpenPoolTab}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-700 whitespace-nowrap"
            >
              <KeyRound className="w-3.5 h-3.5" />
              Manage Pool
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4">
          {ELEVEN_STOCK_SOURCES.map((src) => {
            const vis = SOURCE_VISUALS[src.id];
            const Icon = vis.icon;
            const isSelected = activeSource?.id === src.id;
            return (
              <article
                key={src.id}
                className={`relative rounded-xl border overflow-hidden flex flex-col justify-between bg-slate-50/50 dark:bg-slate-950/60 transition-colors ${
                  isSelected
                    ? "border-blue-500 ring-2 ring-blue-500/20"
                    : "border-slate-200 dark:border-slate-800"
                }`}
              >
                <div className={`h-1 w-full bg-gradient-to-r ${vis.accentBar}`} />
                <div className="p-4 flex-1 flex flex-col justify-between gap-4">
                  <div className="space-y-3">
                    <div className="flex items-center gap-3">
                      <div
                        className={`w-10 h-10 rounded-lg border flex items-center justify-center shrink-0 ${vis.iconBg}`}
                      >
                        <Icon className="w-5 h-5" />
                      </div>
                      <div className="min-w-0">
                        <h3 className="text-sm font-bold text-slate-900 dark:text-white truncate">
                          {src.name}
                        </h3>
                        <div className="text-xs font-mono text-slate-500 dark:text-slate-400 truncate">
                          {src.domain}
                        </div>
                      </div>
                    </div>

                    <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                      {src.description}
                    </p>

                    <div className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-[11px] font-mono tabular-nums text-slate-600 dark:text-slate-300 flex items-center justify-between gap-2">
                      <span>Single: {src.singleCredits}cr</span>
                      <span className="text-slate-300 dark:text-slate-700">|</span>
                      <span>Multi: {src.multiCredits}cr</span>
                    </div>
                  </div>

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setActiveSource(src);
                        setSourceErrors([]);
                      }}
                      className={`flex-1 inline-flex items-center justify-center gap-1 px-3 py-2 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap ${vis.btnCls}`}
                    >
                      Open Downloader
                      <ChevronRight className="w-3.5 h-3.5" />
                    </button>
                    <a
                      href={src.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 px-2.5 py-2 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                      Visit
                    </a>
                  </div>
                </div>
              </article>
            );
          })}
        </div>

        {/* Inline Downloader Drawer when a source is opened */}
        {activeSource && (
          <form
            onSubmit={handleElevenStockDownload}
            className="rounded-xl border border-blue-200 dark:border-blue-900/60 bg-blue-50/40 dark:bg-slate-950 p-4 space-y-3"
          >
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <div className="text-sm font-semibold text-slate-900 dark:text-white">
                  {activeSource.name} Auto-Crawler &amp; Downloader ({activeSource.domain})
                </div>
                <div className="text-xs text-slate-500 dark:text-slate-400">
                  {downloadMode === "scan"
                    ? `Opens ${activeSource.domain}, extracts matching video URLs automatically, downloads & verifies MP4s straight into your library.`
                    : activeSource.id === "mixkit"
                    ? "Mixkit links are extracted directly as verified MP4s or routed via your ElevenLabsOfficial pool."
                    : "Downloads route automatically through your highest-credit ElevenLabsOfficial pool account and verify via FFprobe."}
                </div>
              </div>
              <div className="flex items-center gap-2">
                <div className="flex items-center gap-1 p-1 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg">
                  <button
                    type="button"
                    onClick={() => setDownloadMode("scan")}
                    className={`px-2.5 py-1 text-xs font-medium rounded-md whitespace-nowrap ${
                      downloadMode === "scan"
                        ? "bg-blue-600 text-white"
                        : "text-slate-600 dark:text-slate-400"
                    }`}
                  >
                    Auto-Scan Site
                  </button>
                  <button
                    type="button"
                    onClick={() => setDownloadMode("single")}
                    className={`px-2.5 py-1 text-xs font-medium rounded-md whitespace-nowrap ${
                      downloadMode === "single"
                        ? "bg-blue-600 text-white"
                        : "text-slate-600 dark:text-slate-400"
                    }`}
                  >
                    Single ({activeSource.singleCredits}cr)
                  </button>
                  <button
                    type="button"
                    onClick={() => setDownloadMode("multi")}
                    className={`px-2.5 py-1 text-xs font-medium rounded-md whitespace-nowrap ${
                      downloadMode === "multi"
                        ? "bg-blue-600 text-white"
                        : "text-slate-600 dark:text-slate-400"
                    }`}
                  >
                    Multi ({activeSource.multiCredits}cr)
                  </button>
                </div>
                <button
                  type="button"
                  onClick={() => setActiveSource(null)}
                  className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-200/70 dark:hover:bg-slate-800"
                  aria-label="Close downloader"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            {downloadMode === "scan" ? (
              <div className="flex flex-wrap items-center gap-2.5">
                <input
                  type="text"
                  value={crawlQuery}
                  onChange={(e) => setCrawlQuery(e.target.value)}
                  placeholder={`Enter English topic to auto-scan ${activeSource.name} (e.g. dark city rain, office drama, misty forest)...`}
                  className="flex-1 min-w-[220px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3.5 py-2 text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
                <select
                  value={crawlLimit}
                  onChange={(e) => setCrawlLimit(Number(e.target.value) || 2)}
                  className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-2 text-xs font-mono text-slate-900 dark:text-slate-100"
                >
                  {[1, 2, 3, 4, 5].map((n) => (
                    <option key={n} value={n}>
                      {n} {n === 1 ? "clip" : "clips"}
                    </option>
                  ))}
                </select>
              </div>
            ) : downloadMode === "single" ? (
              <input
                type="url"
                value={sourceUrlsText}
                onChange={(e) => setSourceUrlsText(e.target.value)}
                placeholder={`Paste ${activeSource.name} clip URL (https://${activeSource.domain}/...)`}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3.5 py-2 text-xs font-mono text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
            ) : (
              <textarea
                rows={4}
                value={sourceUrlsText}
                onChange={(e) => setSourceUrlsText(e.target.value)}
                placeholder={`Paste up to 10 ${activeSource.name} URLs (one per line)...`}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3.5 py-2 text-xs font-mono text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
            )}

            <div className="flex flex-wrap items-center justify-between gap-3">
              <span className="text-[11px] text-slate-500 dark:text-slate-400">
                {downloadMode === "scan" ? (
                  <>
                    Crawler Target: <span className="font-mono">https://{activeSource.domain}</span>
                  </>
                ) : (
                  <>
                    Endpoint:{" "}
                    <span className="font-mono">
                      {elevenPool?.baseUrl || "https://elevenlabsofficial.com"}
                      {elevenPool?.stockEndpointPath || "/api/stock/download"}
                    </span>
                  </>
                )}
              </span>
              <button
                type="submit"
                disabled={
                  downloadingSource ||
                  (downloadMode === "scan" ? !crawlQuery.trim() : !sourceUrlsText.trim())
                }
                className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white whitespace-nowrap"
              >
                {downloadingSource ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : downloadMode === "scan" ? (
                  <Search className="w-3.5 h-3.5" />
                ) : (
                  <Download className="w-3.5 h-3.5" />
                )}
                {downloadingSource
                  ? downloadMode === "scan"
                    ? `Scanning ${activeSource.name} & Downloading...`
                    : "Downloading & Verifying..."
                  : downloadMode === "scan"
                  ? "Auto-Scan & Download Clips"
                  : "Download to Library"}
              </button>
            </div>

            {discoveredClips.length > 0 && (
              <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3 space-y-1.5">
                <div className="text-[11px] font-semibold text-slate-700 dark:text-slate-300">
                  Auto-Extracted Clip URLs ({discoveredClips.length})
                </div>
                <div className="space-y-1 max-h-28 overflow-y-auto">
                  {discoveredClips.map((c, idx) => (
                    <div
                      key={idx}
                      className="text-[11px] font-mono text-slate-600 dark:text-slate-400 truncate"
                    >
                      {c.title} — <span className="text-blue-600 dark:text-blue-400">{c.directMp4Url || c.pageUrl}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {sourceErrors.length > 0 && (
              <div className="text-xs text-red-700 dark:text-red-400 bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900 rounded-lg p-3 space-y-1">
                {sourceErrors.map((err, i) => (
                  <div key={i}>{err}</div>
                ))}
              </div>
            )}
          </form>
        )}
      </section>

      {/* Search Bar, Pinterest Direct Link Importer & Providers */}
      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Pinterest &amp; Royalty-Free Stock Explorer
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Search Pinterest Videos, Wikimedia Commons, Internet Archive, and Pixabay — or paste a direct Pinterest video pin link below.
            </p>
          </div>
          <label className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-semibold rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-700 cursor-pointer whitespace-nowrap">
            {uploading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Upload className="w-3.5 h-3.5" />}
            Upload Local MP4
            <input
              type="file"
              accept="video/mp4,video/webm"
              className="hidden"
              onChange={(e) => handleUploadStock(e.target.files?.[0])}
            />
          </label>
        </div>

        {/* 100% Live Pinterest Status & Optional Account Credentials Bar */}
        <div className="rounded-xl border border-rose-200 dark:border-rose-900/60 bg-rose-50/40 dark:bg-rose-950/20 p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-start gap-2.5">
              <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 mt-0.5 shrink-0" />
              <div>
                <div className="text-xs font-bold text-slate-900 dark:text-white">
                  Pinterest Live Engine: 100% Active (No Login Required)
                </div>
                <div className="text-[11px] text-slate-600 dark:text-slate-300 mt-0.5">
                  Mode:{" "}
                  <span className="font-mono font-semibold">
                    {pinterestConfig?.mode === "api_v5"
                      ? "Pinterest API v5 + Public Live"
                      : pinterestConfig?.mode === "session_cookie"
                      ? "Authenticated Session + Public Live"
                      : "Public Live HD Videos (.m3u8 → MP4) + HD Photos (Ken-Burns MP4)"}
                  </span>
                </div>
              </div>
            </div>

            <button
              type="button"
              onClick={() => setPinSettingsOpen((o) => !o)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg border border-rose-300 dark:border-rose-800 bg-white dark:bg-slate-900 text-rose-700 dark:text-rose-300 hover:bg-rose-50 dark:hover:bg-rose-950/50 whitespace-nowrap"
            >
              <Settings2 className="w-3.5 h-3.5" />
              Optional Pinterest ID / Token
              {pinSettingsOpen ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
            </button>
          </div>

          {pinSettingsOpen && (
            <form
              onSubmit={handleSavePinterestConfig}
              className="pt-3 border-t border-rose-200/80 dark:border-rose-900/60 grid grid-cols-1 sm:grid-cols-3 gap-3"
            >
              <div>
                <label className="block text-[11px] font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Pinterest API v5 Access Token (optional)
                </label>
                <input
                  type="password"
                  value={pinAccessToken}
                  onChange={(e) => setPinAccessToken(e.target.value)}
                  placeholder={pinterestConfig?.hasAccessToken ? "Saved (paste new to update)" : "pina_..."}
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1.5 text-xs font-mono text-slate-900 dark:text-slate-100"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Pinterest Session Cookie `_pinterest_sess` (optional)
                </label>
                <input
                  type="password"
                  value={pinSessionCookie}
                  onChange={(e) => setPinSessionCookie(e.target.value)}
                  placeholder={pinterestConfig?.hasSessionCookie ? "Saved (paste new to update)" : "Optional session cookie"}
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1.5 text-xs font-mono text-slate-900 dark:text-slate-100"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Default Pinterest Board URL (optional)
                </label>
                <div className="flex gap-2">
                  <input
                    type="url"
                    value={pinBoardUrl}
                    onChange={(e) => setPinBoardUrl(e.target.value)}
                    placeholder="https://www.pinterest.com/user/board/"
                    className="flex-1 min-w-0 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-xs text-slate-900 dark:text-slate-100"
                  />
                  <button
                    type="submit"
                    disabled={savingPinCfg}
                    className="px-3 py-1.5 text-xs font-semibold rounded-lg bg-rose-600 hover:bg-rose-700 disabled:opacity-50 text-white whitespace-nowrap"
                  >
                    {savingPinCfg ? "Saving..." : "Save"}
                  </button>
                </div>
              </div>
            </form>
          )}

          {/* Direct Pinterest Pin Link Importer */}
          <form
            onSubmit={handlePinterestImport}
            className="flex flex-wrap items-center gap-2 p-2.5 rounded-lg bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800"
          >
            <Link2 className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0" />
            <input
              type="url"
              value={pinterestUrl}
              onChange={(e) => setPinterestUrl(e.target.value)}
              placeholder="Direct Pinterest Video or Photo Pin Link (https://www.pinterest.com/pin/... or https://pin.it/...)"
              className="flex-1 min-w-[220px] bg-transparent text-xs font-mono text-slate-900 dark:text-slate-100 focus:outline-none"
            />
            <button
              type="submit"
              disabled={importingPin || !pinterestUrl.trim()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-md bg-rose-600 hover:bg-rose-700 disabled:opacity-50 text-white whitespace-nowrap"
            >
              {importingPin ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Download className="w-3.5 h-3.5" />}
              {importingPin ? "Converting to MP4..." : "Import Pinterest Pin"}
            </button>
          </form>
        </div>

        {/* Provider Filter Segmented Bar */}
        <div className="flex flex-wrap items-center gap-1.5">
          {(["All", ...providers.map((p) => p.id)] as const).map((pId) => {
            const meta = providers.find((x) => x.id === pId);
            const active = provider === pId;
            return (
              <button
                key={pId}
                type="button"
                onClick={() => setProvider(pId)}
                className={`px-3 py-1.5 text-xs font-medium rounded-lg transition-colors whitespace-nowrap ${
                  active
                    ? "bg-blue-600 text-white"
                    : "bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700"
                }`}
              >
                {pId === "All" ? "All Active Sources" : meta?.label || pId}
                {meta && !meta.configured ? " (Needs Secret)" : ""}
              </button>
            );
          })}
        </div>

        <form onSubmit={handleSearch} className="flex items-center gap-2.5">
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search visuals (e.g. aesthetic night rain, ocean waves, luxury office)..."
            className="flex-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3.5 py-2 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
          />
          <button
            type="submit"
            disabled={searching}
            className="inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white transition-colors whitespace-nowrap"
          >
            {searching ? <Loader2 className="w-4 h-4 animate-spin" /> : <Search className="w-4 h-4" />}
            Search
          </button>
        </form>

        {warnings.length > 0 && (
          <div className="text-xs text-amber-700 dark:text-amber-400 space-y-1">
            {warnings.map((w, i) => (
              <div key={i}>{w}</div>
            ))}
          </div>
        )}

        {/* Search Results */}
        {searching ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 pt-2">
            {[1, 2, 3].map((n) => (
              <div
                key={n}
                className="h-52 rounded-xl bg-slate-100 dark:bg-slate-800/60 animate-pulse border border-slate-200 dark:border-slate-800"
              />
            ))}
          </div>
        ) : results.length > 0 ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 pt-2">
            {results.map((item) => {
              const isSaving = savingId === item.id;
              return (
                <article
                  key={item.id}
                  className="border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden flex flex-col bg-slate-50/40 dark:bg-slate-950/40"
                >
                  <div className="aspect-video bg-slate-950 relative overflow-hidden">
                    {item.mediaType === "image" || item.url.includes(".m3u8") ? (
                      <img
                        src={item.poster || item.url}
                        alt={item.title}
                        referrerPolicy="no-referrer"
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <video
                        src={item.url}
                        poster={item.poster || undefined}
                        controls
                        preload="none"
                        className="w-full h-full object-cover"
                      />
                    )}
                  </div>
                  <div className="p-3.5 flex-1 flex flex-col justify-between gap-2.5">
                    <div>
                      <div className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
                        {item.title}
                      </div>
                      <div className="text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums mt-0.5">
                        {item.provider} · {item.mediaType === "image" ? "HD Photo → MP4" : item.url.includes(".m3u8") ? "HD Video Stream" : `${item.duration}s`} · {item.width}×{item.height}
                      </div>
                    </div>
                    <button
                      type="button"
                      disabled={isSaving}
                      onClick={() => handleSaveClip(item)}
                      className="inline-flex items-center justify-center gap-1.5 w-full py-2 text-xs font-semibold rounded-lg bg-slate-900 dark:bg-blue-600 hover:bg-slate-800 dark:hover:bg-blue-700 disabled:opacity-50 text-white transition-colors"
                    >
                      {isSaving ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Download className="w-3.5 h-3.5" />
                      )}
                      {isSaving ? "Converting & Saving MP4..." : "Save to Library (MP4)"}
                    </button>
                  </div>
                </article>
              );
            })}
          </div>
        ) : (
          <div className="py-6 text-center text-xs text-slate-500 dark:text-slate-400">
            Search above to browse clips from Pinterest Videos, Pixabay, Wikimedia Commons, and Internet Archive.
          </div>
        )}
      </section>

      {/* Saved Local Library */}
      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
        <div>
          <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
            Saved Stock Library ({stockFiles.length})
          </h3>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Verified MP4 clips ready for instant reuse in Story Studio or per-scene swapping.
          </p>
        </div>

        {stockFiles.length === 0 ? (
          <div className="py-10 text-center border border-dashed border-slate-200 dark:border-slate-800 rounded-lg">
            <Film className="w-7 h-7 text-slate-300 dark:text-slate-700 mx-auto mb-2" />
            <div className="text-sm font-medium text-slate-700 dark:text-slate-300">
              No saved clips yet
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
              Download clips from ElevenLabsOfficial Stock Downloader, Pinterest, or upload your own MP4 videos.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {stockFiles.map((file) => {
              const dl = clipDownloadStates[file.name];
              const isDlActive =
                dl?.status === "verifying_meta" ||
                dl?.status === "downloading" ||
                dl?.status === "retrying" ||
                dl?.status === "verifying_file";
              return (
                <article
                  key={file.name}
                  className="border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden flex flex-col"
                >
                  <div className="aspect-video bg-slate-950">
                    <video src={file.url} controls preload="metadata" className="w-full h-full object-cover" />
                  </div>
                  <div className="p-3.5 space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <div className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                          {file.name}
                        </div>
                        <div className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                          {(file.sizeBytes / 1024 / 1024).toFixed(1)} MB
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          disabled={isDlActive}
                          onClick={() => handleReliableStockSave(file.name)}
                          title="Verified resumable download"
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 disabled:opacity-60 whitespace-nowrap"
                        >
                          {isDlActive ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : dl?.status === "failed" ? (
                            <RotateCcw className="w-3.5 h-3.5 text-red-500" />
                          ) : (
                            <Download className="w-3.5 h-3.5" />
                          )}
                          {isDlActive ? `${dl.percent}%` : dl?.status === "failed" ? "Retry" : "Save"}
                        </button>
                        <button
                          type="button"
                          onClick={() => onUseInStudio(file.name)}
                          className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold rounded-lg bg-blue-600 hover:bg-blue-700 text-white whitespace-nowrap"
                        >
                          <Check className="w-3.5 h-3.5" />
                          Use
                        </button>
                      </div>
                    </div>

                    {dl && dl.status !== "idle" && dl.status !== "cancelled" && (
                      <div className="space-y-1">
                        <div className="flex items-center justify-between text-[10px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                          <span className="truncate pr-2">
                            {dl.status === "retrying"
                              ? `Retrying (${dl.attempt}/${dl.maxAttempts})...`
                              : dl.status === "completed"
                              ? "SHA-256 verified"
                              : dl.status === "failed"
                              ? `Paused at ${formatBytes(dl.bytesDownloaded)}`
                              : `${formatBytes(dl.bytesDownloaded)} / ${formatBytes(dl.totalBytes)}`}
                          </span>
                          <span>{dl.percent}%</span>
                        </div>
                        <div className="h-1.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                          <div
                            className={`h-full transition-all duration-300 ${
                              dl.status === "failed"
                                ? "bg-red-500"
                                : dl.status === "retrying"
                                ? "bg-amber-500"
                                : dl.status === "completed"
                                ? "bg-emerald-500"
                                : "bg-blue-600"
                            }`}
                            style={{ width: `${dl.percent}%` }}
                          />
                        </div>
                      </div>
                    )}
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}

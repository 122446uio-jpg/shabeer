import { useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Download,
  Eye,
  Film,
  Loader2,
  Pause,
  Play,
  RotateCcw,
  ShieldCheck,
  Sliders,
  Trash2,
  X,
} from "lucide-react";
import { getStyleById, type RenderJob } from "../shared/catalog";
import {
  ResilientVideoDownloader,
  formatBytes,
  formatEta,
  formatSpeed,
  type DownloadProgressState,
} from "../lib/resilientDownload";

interface HistoryViewProps {
  jobs: RenderJob[];
  activeSlots: number;
  maxSlots: number;
  onReviewPreview: (jobId: string) => void;
  onOpenEditor: (jobId: string) => void;
  onDeleteJob: (jobId: string) => Promise<void>;
  onGoCreate: () => void;
  onNotify: (msg: string, type?: "info" | "success" | "error") => void;
  onRecordDownloadEvent: (payload: {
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
  }) => void;
}

type StatusFilter = "all" | "active" | "preview" | "done" | "error";

export function HistoryView({
  jobs,
  activeSlots,
  maxSlots,
  onReviewPreview,
  onOpenEditor,
  onDeleteJob,
  onGoCreate,
  onNotify,
  onRecordDownloadEvent,
}: HistoryViewProps) {
  const [filter, setFilter] = useState<StatusFilter>("all");
  const [expandedLogs, setExpandedLogs] = useState<Record<string, boolean>>({});
  const [playingJobId, setPlayingJobId] = useState<string | null>(null);

  // Per-job resilient download tracking
  const downloadersRef = useRef<Map<string, ResilientVideoDownloader>>(new Map());
  const [downloadStates, setDownloadStates] = useState<Record<string, DownloadProgressState>>({});

  useEffect(() => {
    const map = downloadersRef.current;
    return () => {
      for (const dl of map.values()) {
        dl.cancel();
      }
      map.clear();
    };
  }, []);

  const startResilientDownload = async (job: RenderJob) => {
    if (!job.outputFile) return;

    let dl = downloadersRef.current.get(job.id);
    const prevState = dl?.getState();

    // If cancelled previously, start fresh; if paused/failed/completed, resume or save copy
    if (!dl || prevState?.status === "cancelled") {
      const encoded = encodeURIComponent(job.outputFile);
      dl = new ResilientVideoDownloader({
        streamUrl: `/api/media/outputs/${encoded}`,
        metaUrl: `/api/media/outputs/${encoded}/meta`,
        fileName: job.outputFile,
        onUpdate: (nextState) => {
          setDownloadStates((prev) => ({ ...prev, [job.id]: nextState }));
        },
      });
      downloadersRef.current.set(job.id, dl);
    }

    const wasAlreadyCompleted = prevState?.status === "completed";
    const ok = await dl.startOrResume();
    const finalState = dl.getState();
    if (!wasAlreadyCompleted && (finalState.status === "completed" || finalState.status === "failed")) {
      onRecordDownloadEvent({
        jobId: job.id,
        title: job.title,
        fileName: job.outputFile,
        source: "output",
        outcome: finalState.status,
        bytesDownloaded: finalState.bytesDownloaded,
        totalBytes: finalState.totalBytes,
        retriesCount: finalState.retriesCount,
        durationMs: finalState.elapsedMs,
        avgSpeedBps: finalState.avgSpeedBps,
        verifiedSha256: finalState.verifiedSha256,
        error: finalState.error || undefined,
      });
    }
    if (ok && finalState.status === "completed") {
      onNotify(
        finalState.verifiedSha256
          ? `Verified (SHA-256) and saved "${job.title}".`
          : `Saved "${job.title}" to your device.`,
        "success"
      );
    } else if (finalState.status === "failed" && finalState.error) {
      onNotify(`Download paused due to network error — click Retry to resume.`, "error");
    }
  };

  const pauseDownload = (jobId: string) => {
    downloadersRef.current.get(jobId)?.pause();
  };

  const cancelDownload = (job: RenderJob, recordCancellation = true) => {
    const dl = downloadersRef.current.get(job.id);
    if (dl) {
      const prevStatus = dl.getState().status;
      dl.cancel();
      const snap = dl.getState();
      if (
        recordCancellation &&
        job.outputFile &&
        prevStatus !== "completed" &&
        prevStatus !== "idle" &&
        prevStatus !== "cancelled"
      ) {
        onRecordDownloadEvent({
          jobId: job.id,
          title: job.title,
          fileName: job.outputFile,
          source: "output",
          outcome: "cancelled",
          bytesDownloaded: snap.bytesDownloaded,
          totalBytes: snap.totalBytes,
          retriesCount: snap.retriesCount,
          durationMs: snap.elapsedMs,
          avgSpeedBps: snap.avgSpeedBps,
          verifiedSha256: false,
        });
      }
      downloadersRef.current.delete(job.id);
    }
    setDownloadStates((prev) => {
      const next = { ...prev };
      delete next[job.id];
      return next;
    });
  };

  const filtered = jobs.filter((j) => {
    if (filter === "active") return j.state === "queued" || j.state === "preparing" || j.state === "rendering";
    if (filter === "preview") return j.state === "preview_ready";
    if (filter === "done") return j.state === "done";
    if (filter === "error") return j.state === "error";
    return true;
  });

  const stateLabel = (j: RenderJob) => {
    if (j.state === "queued") return { text: "Queued", cls: "text-slate-600 dark:text-slate-400" };
    if (j.state === "preparing") return { text: "Preparing Scenes", cls: "text-amber-600 dark:text-amber-400" };
    if (j.state === "preview_ready") return { text: "Review Ready", cls: "text-blue-600 dark:text-blue-400" };
    if (j.state === "rendering") return { text: "Rendering MP4", cls: "text-blue-600 dark:text-blue-400" };
    if (j.state === "done") return { text: "Completed", cls: "text-emerald-600 dark:text-emerald-400" };
    return { text: "Error", cls: "text-red-600 dark:text-red-400" };
  };

  return (
    <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
      <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
            Render History &amp; Reliable Downloads
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 font-mono tabular-nums">
            {jobs.length} total projects · {activeSlots}/{maxSlots} active render slots · Resumable SHA-256 verified saving
          </p>
        </div>

        <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg">
          {(
            [
              { id: "all", label: "All" },
              { id: "active", label: "Active" },
              { id: "preview", label: "Review Ready" },
              { id: "done", label: "Completed" },
              { id: "error", label: "Errors" },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setFilter(tab.id)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                filter === tab.id
                  ? "bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm"
                  : "text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white"
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {filtered.length === 0 ? (
        <div className="py-14 px-6 text-center">
          <Film className="w-8 h-8 text-slate-300 dark:text-slate-700 mx-auto mb-3" />
          <div className="text-sm font-semibold text-slate-800 dark:text-slate-200">
            No render jobs in this view
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            Start a video in the AI Video Bot or Story Studio to track progress and download finished MP4s here.
          </p>
          <button
            type="button"
            onClick={onGoCreate}
            className="mt-4 px-4 py-2 text-xs font-semibold rounded-lg bg-blue-600 hover:bg-blue-700 text-white transition-colors"
          >
            Create First Video
          </button>
        </div>
      ) : (
        <div className="divide-y divide-slate-200 dark:divide-slate-800">
          {filtered.map((job) => {
            const st = stateLabel(job);
            const style = getStyleById(job.styleId);
            const showLogs = Boolean(expandedLogs[job.id]);
            const isPlaying = playingJobId === job.id;
            const dlState = downloadStates[job.id];
            const isDownloading =
              dlState?.status === "verifying_meta" ||
              dlState?.status === "downloading" ||
              dlState?.status === "retrying" ||
              dlState?.status === "verifying_file";
            const directDownloadUrl = job.outputFile
              ? `/api/media/outputs/${encodeURIComponent(job.outputFile)}?download=1`
              : "";
            const streamUrl = job.outputFile
              ? `/api/media/outputs/${encodeURIComponent(job.outputFile)}`
              : "";

            return (
              <div key={job.id} className="p-5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2.5">
                      <span className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                        {job.title}
                      </span>
                      <span className={`text-xs font-semibold ${st.cls}`}>{st.text}</span>
                    </div>
                    <div className="text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums mt-0.5">
                      {job.aspectRatio} · {job.quality === "final" ? "1080p" : "720p"} · Style {style.id} ({style.name}) ·{" "}
                      {new Date(job.createdAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
                    </div>
                  </div>

                  <div className="flex items-center gap-2">
                    {(job.state === "preview_ready" || job.state === "done") && job.scenes.length > 0 && (
                      <button
                        type="button"
                        onClick={() => onOpenEditor(job.id)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg border border-blue-300 dark:border-blue-800 bg-blue-50 dark:bg-blue-950/50 text-blue-700 dark:text-blue-300 hover:bg-blue-100 whitespace-nowrap"
                      >
                        <Sliders className="w-3.5 h-3.5" />
                        Pro Editor
                      </button>
                    )}

                    {job.state === "preview_ready" && (
                      <button
                        type="button"
                        onClick={() => onReviewPreview(job.id)}
                        className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold rounded-lg bg-blue-600 hover:bg-blue-700 text-white whitespace-nowrap"
                      >
                        <Eye className="w-3.5 h-3.5" />
                        Review &amp; Approve
                      </button>
                    )}

                    {job.state === "done" && job.outputFile && (
                      <>
                        <button
                          type="button"
                          onClick={() => setPlayingJobId(isPlaying ? null : job.id)}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-700 whitespace-nowrap"
                        >
                          <Play className="w-3.5 h-3.5" />
                          {isPlaying ? "Hide Player" : "Watch"}
                        </button>

                        <button
                          type="button"
                          disabled={isDownloading}
                          onClick={() => startResilientDownload(job)}
                          className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white whitespace-nowrap transition-colors"
                        >
                          {isDownloading ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : dlState?.status === "completed" ? (
                            <CheckCircle2 className="w-3.5 h-3.5" />
                          ) : dlState?.status === "paused" || dlState?.status === "failed" ? (
                            <RotateCcw className="w-3.5 h-3.5" />
                          ) : (
                            <Download className="w-3.5 h-3.5" />
                          )}
                          {isDownloading
                            ? `${dlState.percent}%`
                            : dlState?.status === "completed"
                            ? "Save Copy"
                            : dlState?.status === "paused"
                            ? "Resume MP4"
                            : dlState?.status === "failed"
                            ? "Retry Download"
                            : "Download MP4"}
                        </button>
                      </>
                    )}

                    <button
                      type="button"
                      onClick={() =>
                        setExpandedLogs((prev) => ({ ...prev, [job.id]: !prev[job.id] }))
                      }
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
                    >
                      Logs
                      {showLogs ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        cancelDownload(job, false);
                        onDeleteJob(job.id);
                      }}
                      aria-label="Delete job"
                      className="p-1.5 rounded-lg text-slate-400 hover:text-red-600 dark:hover:text-red-400 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>

                {/* Render Progress bar */}
                {(job.state === "queued" || job.state === "preparing" || job.state === "rendering") && (
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between text-xs">
                      <span className="text-slate-600 dark:text-slate-400">{job.stage}</span>
                      <span className="font-mono tabular-nums font-semibold text-blue-600 dark:text-blue-400">
                        {job.progress}%
                      </span>
                    </div>
                    <div className="h-2 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                      <div
                        className="h-full bg-blue-600 transition-all duration-500"
                        style={{ width: `${job.progress}%` }}
                      />
                    </div>
                  </div>
                )}

                {/* Resilient Download Progress & Retry Panel */}
                {job.state === "done" && dlState && dlState.status !== "idle" && dlState.status !== "cancelled" && (
                  <div
                    className={`rounded-lg border p-3.5 space-y-2.5 ${
                      dlState.status === "failed"
                        ? "bg-red-50/70 dark:bg-red-950/30 border-red-200 dark:border-red-900/60"
                        : dlState.status === "retrying" || dlState.status === "paused"
                        ? "bg-amber-50/70 dark:bg-amber-950/25 border-amber-200 dark:border-amber-900/60"
                        : dlState.status === "completed"
                        ? "bg-emerald-50/70 dark:bg-emerald-950/25 border-emerald-200 dark:border-emerald-900/60"
                        : "bg-slate-50 dark:bg-slate-950 border-slate-200 dark:border-slate-800"
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <div className="flex items-center gap-2 min-w-0">
                        {dlState.status === "completed" ? (
                          <ShieldCheck className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                        ) : dlState.status === "failed" ? (
                          <AlertTriangle className="w-4 h-4 text-red-600 dark:text-red-400 shrink-0" />
                        ) : dlState.status === "retrying" ? (
                          <RotateCcw className="w-4 h-4 text-amber-600 dark:text-amber-400 animate-spin shrink-0" />
                        ) : dlState.status === "paused" ? (
                          <Pause className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
                        ) : (
                          <Loader2 className="w-4 h-4 text-blue-600 dark:text-blue-400 animate-spin shrink-0" />
                        )}
                        <span className="font-medium text-slate-800 dark:text-slate-100 truncate">
                          {dlState.error || dlState.message}
                        </span>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        {dlState.totalBytes > 0 && (
                          <span className="font-mono tabular-nums text-[11px] text-slate-600 dark:text-slate-300">
                            {formatBytes(dlState.bytesDownloaded)} / {formatBytes(dlState.totalBytes)}
                          </span>
                        )}
                        {dlState.status === "downloading" && dlState.speedBps > 0 && (
                          <span className="font-mono tabular-nums text-[11px] text-slate-500 dark:text-slate-400">
                            · {formatSpeed(dlState.speedBps)} · {formatEta(dlState.etaSeconds)}
                          </span>
                        )}
                        <span className="font-mono tabular-nums font-semibold text-slate-900 dark:text-white">
                          {dlState.percent}%
                        </span>
                      </div>
                    </div>

                    {/* Transfer Progress Track */}
                    <div className="h-2 rounded-full bg-slate-200/80 dark:bg-slate-800 overflow-hidden">
                      <div
                        className={`h-full transition-all duration-300 ${
                          dlState.status === "failed"
                            ? "bg-red-500"
                            : dlState.status === "retrying" || dlState.status === "paused"
                            ? "bg-amber-500"
                            : dlState.status === "completed"
                            ? "bg-emerald-500"
                            : "bg-blue-600"
                        }`}
                        style={{ width: `${Math.max(dlState.status === "verifying_meta" ? 4 : 0, dlState.percent)}%` }}
                      />
                    </div>

                    {/* Transfer Controls Row */}
                    <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                      <div className="font-mono tabular-nums text-slate-500 dark:text-slate-400">
                        {dlState.status === "downloading" || dlState.status === "retrying"
                          ? `Resumable chunk transfer · Attempt ${dlState.attempt}/${dlState.maxAttempts}`
                          : dlState.status === "completed"
                          ? dlState.verifiedSha256
                            ? "Integrity check passed (SHA-256 match)"
                            : "Byte-length verified"
                          : dlState.status === "paused"
                          ? "Buffered bytes preserved in memory"
                          : dlState.status === "failed"
                          ? `Buffered ${formatBytes(dlState.bytesDownloaded)} preserved for instant resume`
                          : "Checking file integrity..."}
                      </div>

                      <div className="flex items-center gap-2">
                        {(dlState.status === "downloading" || dlState.status === "retrying") && (
                          <button
                            type="button"
                            onClick={() => pauseDownload(job.id)}
                            className="inline-flex items-center gap-1 px-2 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 font-medium"
                          >
                            <Pause className="w-3 h-3" />
                            Pause
                          </button>
                        )}

                        {(dlState.status === "paused" || dlState.status === "failed") && (
                          <button
                            type="button"
                            onClick={() => startResilientDownload(job)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-blue-600 hover:bg-blue-700 text-white font-semibold"
                          >
                            <RotateCcw className="w-3 h-3" />
                            {dlState.status === "paused" ? "Resume" : "Retry from Last Byte"}
                          </button>
                        )}

                        {dlState.status === "failed" && directDownloadUrl && (
                          <a
                            href={directDownloadUrl}
                            download={job.outputFile}
                            className="inline-flex items-center gap-1 px-2 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 font-medium"
                          >
                            Direct Link
                          </a>
                        )}

                        {dlState.status !== "completed" ? (
                          <button
                            type="button"
                            onClick={() => cancelDownload(job, true)}
                            className="inline-flex items-center gap-1 px-2 py-1 rounded text-slate-500 hover:text-red-600 dark:hover:text-red-400 font-medium"
                          >
                            <X className="w-3 h-3" />
                            Cancel
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => cancelDownload(job, false)}
                            className="text-slate-500 hover:text-slate-700 dark:hover:text-slate-300 font-medium"
                          >
                            Dismiss
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                )}

                {job.error && (
                  <div className="text-xs text-red-600 dark:text-red-400 bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900/50 rounded-lg px-3 py-2">
                    {job.error}
                  </div>
                )}

                {/* Inline MP4 Player */}
                {isPlaying && streamUrl && (
                  <div className="pt-2 flex justify-center bg-slate-950 rounded-xl p-3 border border-slate-200 dark:border-slate-800">
                    <video
                      src={streamUrl}
                      controls
                      autoPlay
                      className={
                        job.aspectRatio === "9:16"
                          ? "max-h-[460px] aspect-[9/16] rounded-lg"
                          : "w-full max-w-3xl aspect-video rounded-lg"
                      }
                    />
                  </div>
                )}

                {/* Expandable Process Logs */}
                {showLogs && (
                  <pre className="text-[11px] font-mono text-slate-600 dark:text-slate-400 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg p-3 max-h-40 overflow-y-auto whitespace-pre-wrap">
                    {job.logs.length > 0 ? job.logs.join("\n") : "No logs recorded for this job."}
                  </pre>
                )}
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}

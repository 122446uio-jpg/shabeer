import { useMemo, useState } from "react";
import {
  Activity,
  AlertTriangle,
  BarChart3,
  CheckCircle2,
  Clock,
  RefreshCw,
  RotateCcw,
  Trash2,
} from "lucide-react";
import type { DownloadMetricRecord, RenderJob } from "../shared/catalog";
import { formatBytes, formatSpeed } from "../lib/resilientDownload";

interface AnalyticsViewProps {
  jobs: RenderJob[];
  downloadMetrics: DownloadMetricRecord[];
  onRefresh: () => Promise<void>;
  onClearDownloadMetrics: () => Promise<void>;
  onGoToStudio: () => void;
  onGoToHistory: () => void;
}

type AnalyticsFilter = "all" | "completed" | "bottlenecks";

function formatDurationSec(sec: number): string {
  if (!Number.isFinite(sec) || sec <= 0) return "0s";
  if (sec < 60) return `${sec.toFixed(1)}s`;
  const m = Math.floor(sec / 60);
  const rem = Math.round(sec % 60);
  return `${m}m ${rem}s`;
}

function resolveJobTiming(job: RenderJob): { prepSec: number; renderSec: number; totalSec: number } {
  const hasExplicit =
    typeof job.prepDurationSec === "number" ||
    typeof job.renderDurationSec === "number" ||
    typeof job.totalRenderDurationSec === "number";

  if (hasExplicit) {
    const prepSec = Number((job.prepDurationSec ?? 0).toFixed(1));
    const renderSec = Number((job.renderDurationSec ?? 0).toFixed(1));
    const totalSec = Number(
      (job.totalRenderDurationSec ?? prepSec + renderSec).toFixed(1)
    );
    return { prepSec, renderSec, totalSec };
  }

  const elapsedSec = Math.max(
    1,
    Number(((Math.max(job.updatedAt, job.createdAt) - job.createdAt) / 1000).toFixed(1))
  );
  if (job.state === "preview_ready") {
    return { prepSec: elapsedSec, renderSec: 0, totalSec: elapsedSec };
  }
  return {
    prepSec: Number((elapsedSec * 0.45).toFixed(1)),
    renderSec: Number((elapsedSec * 0.55).toFixed(1)),
    totalSec: elapsedSec,
  };
}

export function AnalyticsView({
  jobs,
  downloadMetrics,
  onRefresh,
  onClearDownloadMetrics,
  onGoToStudio,
  onGoToHistory,
}: AnalyticsViewProps) {
  const [filter, setFilter] = useState<AnalyticsFilter>("all");
  const [refreshing, setRefreshing] = useState(false);
  const [clearing, setClearing] = useState(false);

  const handleRefresh = async () => {
    setRefreshing(true);
    try {
      await onRefresh();
    } finally {
      setRefreshing(false);
    }
  };

  const handleClear = async () => {
    setClearing(true);
    try {
      await onClearDownloadMetrics();
    } finally {
      setClearing(false);
    }
  };

  const downloadSummary = useMemo(() => {
    const total = downloadMetrics.length;
    let completed = 0;
    let failed = 0;
    let cancelled = 0;
    let verifiedCount = 0;
    let totalRetries = 0;
    let totalBytes = 0;
    let totalDurationMs = 0;

    for (const m of downloadMetrics) {
      if (m.outcome === "completed") completed++;
      else if (m.outcome === "failed") failed++;
      else cancelled++;
      if (m.verifiedSha256) verifiedCount++;
      totalRetries += m.retriesCount;
      totalBytes += m.bytesDownloaded;
      totalDurationMs += m.durationMs;
    }

    const attempted = completed + failed;
    const successRate = attempted > 0 ? Math.round((completed / attempted) * 100) : null;
    const avgRetries = total > 0 ? Number((totalRetries / total).toFixed(2)) : 0;
    const avgSpeedBps = totalDurationMs > 0 ? (totalBytes / totalDurationMs) * 1000 : 0;

    return {
      total,
      completed,
      failed,
      cancelled,
      verifiedCount,
      totalRetries,
      avgRetries,
      successRate,
      avgSpeedBps,
    };
  }, [downloadMetrics]);

  const downloadsByJob = useMemo(() => {
    const map = new Map<
      string,
      { attempts: number; completed: number; failed: number; retries: number; avgSpeedBps: number }
    >();
    for (const m of downloadMetrics) {
      if (!m.jobId) continue;
      const cur = map.get(m.jobId) || {
        attempts: 0,
        completed: 0,
        failed: 0,
        retries: 0,
        avgSpeedBps: 0,
      };
      cur.attempts += 1;
      if (m.outcome === "completed") cur.completed += 1;
      if (m.outcome === "failed") cur.failed += 1;
      cur.retries += m.retriesCount;
      if (m.avgSpeedBps > 0) {
        cur.avgSpeedBps =
          cur.avgSpeedBps === 0 ? m.avgSpeedBps : Math.round((cur.avgSpeedBps + m.avgSpeedBps) / 2);
      }
      map.set(m.jobId, cur);
    }
    return map;
  }, [downloadMetrics]);

  const jobRows = useMemo(() => {
    const rows = jobs.map((job) => {
      const timing = resolveJobTiming(job);
      const dl = downloadsByJob.get(job.id);
      const retries = dl?.retries ?? 0;

      let bottleneck: "Optimal" | "FFmpeg Compose" | "AI & Stock Prep" | "Network Retries" | "Failed Job" =
        "Optimal";
      if (job.state === "error") {
        bottleneck = "Failed Job";
      } else if (retries >= 2 || (dl && dl.failed > 0)) {
        bottleneck = "Network Retries";
      } else if (timing.renderSec > timing.prepSec * 1.4 && timing.renderSec >= 15) {
        bottleneck = "FFmpeg Compose";
      } else if (timing.prepSec > timing.renderSec * 1.4 && timing.prepSec >= 15) {
        bottleneck = "AI & Stock Prep";
      }

      return {
        job,
        shortLabel: job.title.length > 16 ? `${job.title.slice(0, 15)}…` : job.title,
        prepSec: timing.prepSec,
        renderSec: timing.renderSec,
        totalSec: timing.totalSec,
        retries,
        dlAttempts: dl?.attempts ?? 0,
        dlCompleted: dl?.completed ?? 0,
        dlFailed: dl?.failed ?? 0,
        avgSpeedBps: dl?.avgSpeedBps ?? 0,
        bottleneck,
      };
    });

    if (filter === "completed") {
      return rows.filter((r) => r.job.state === "done");
    }
    if (filter === "bottlenecks") {
      return rows.filter((r) => r.bottleneck !== "Optimal");
    }
    return rows;
  }, [jobs, downloadsByJob, filter]);

  const renderTimeSummary = useMemo(() => {
    const measured = jobRows.filter(
      (r) => r.job.state === "done" || r.job.state === "preview_ready"
    );
    if (measured.length === 0) {
      return {
        avgTotalSec: 0,
        avgPrepSec: 0,
        avgRenderSec: 0,
        slowest: null as (typeof jobRows)[number] | null,
      };
    }
    const sumTotal = measured.reduce((a, r) => a + r.totalSec, 0);
    const sumPrep = measured.reduce((a, r) => a + r.prepSec, 0);
    const sumRender = measured.reduce((a, r) => a + r.renderSec, 0);
    const slowest = [...measured].sort((a, b) => b.totalSec - a.totalSec)[0] || null;
    return {
      avgTotalSec: Number((sumTotal / measured.length).toFixed(1)),
      avgPrepSec: Number((sumPrep / measured.length).toFixed(1)),
      avgRenderSec: Number((sumRender / measured.length).toFixed(1)),
      slowest,
    };
  }, [jobRows]);

  const renderChartData = useMemo(() => {
    return jobRows
      .slice(0, 10)
      .reverse()
      .map((r) => ({
        name: r.shortLabel,
        fullTitle: r.job.title,
        prepSec: r.prepSec,
        renderSec: r.renderSec,
        totalSec: r.totalSec,
      }));
  }, [jobRows]);

  const outcomeChartData = useMemo(() => {
    return [
      { name: "Completed", value: downloadSummary.completed, color: "#10b981" },
      { name: "Failed", value: downloadSummary.failed, color: "#ef4444" },
      { name: "Cancelled", value: downloadSummary.cancelled, color: "#94a3b8" },
    ].filter((d) => d.value > 0);
  }, [downloadSummary]);

  const retryChartData = useMemo(() => {
    return downloadMetrics
      .slice(0, 14)
      .reverse()
      .map((m, idx) => ({
        label: `#${idx + 1}`,
        title: m.title,
        retries: m.retriesCount,
        durationSec: Number((m.durationMs / 1000).toFixed(2)),
        speedMbps: Number(((m.avgSpeedBps / (1024 * 1024)) || 0).toFixed(2)),
        outcome: m.outcome,
      }));
  }, [downloadMetrics]);

  const maxRenderTotalSec = useMemo(
    () => Math.max(10, ...renderChartData.map((d) => d.totalSec || d.prepSec + d.renderSec)),
    [renderChartData]
  );

  return (
    <div className="space-y-6">
      {/* Header & Controls */}
      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
            Performance &amp; Bottleneck Analytics
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Live telemetry across download success rates, network retry attempts, and per-job AI prep vs. FFmpeg render timings.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg">
            {(
              [
                { id: "all", label: "All Jobs" },
                { id: "completed", label: "Completed" },
                { id: "bottlenecks", label: "Bottlenecks" },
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

          <button
            type="button"
            disabled={refreshing}
            onClick={handleRefresh}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 whitespace-nowrap"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? "animate-spin" : ""}`} />
            Refresh
          </button>

          {downloadMetrics.length > 0 && (
            <button
              type="button"
              disabled={clearing}
              onClick={handleClear}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400 hover:text-red-600 dark:hover:text-red-400 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
            >
              <Trash2 className="w-3.5 h-3.5" />
              Clear Downloads
            </button>
          )}
        </div>
      </section>

      {/* 4 KPI Summary Cards */}
      <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500 dark:text-slate-400">
            <span>Download Success Rate</span>
            <CheckCircle2 className="w-4 h-4 text-emerald-500" />
          </div>
          <div className="mt-1.5 text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-white">
            {downloadSummary.successRate !== null ? `${downloadSummary.successRate}%` : "—"}
          </div>
          <div className="text-[11px] text-slate-500 dark:text-slate-400 font-mono tabular-nums mt-0.5">
            {downloadSummary.completed} completed · {downloadSummary.verifiedCount} SHA-256 verified
          </div>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500 dark:text-slate-400">
            <span>Network Retry Attempts</span>
            <RotateCcw className="w-4 h-4 text-amber-500" />
          </div>
          <div className="mt-1.5 text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-white">
            {downloadSummary.totalRetries}
          </div>
          <div className="text-[11px] text-slate-500 dark:text-slate-400 font-mono tabular-nums mt-0.5">
            Avg {downloadSummary.avgRetries}/transfer · {formatSpeed(downloadSummary.avgSpeedBps)} avg
          </div>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500 dark:text-slate-400">
            <span>Avg Total Render Time</span>
            <Clock className="w-4 h-4 text-blue-500" />
          </div>
          <div className="mt-1.5 text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-white">
            {renderTimeSummary.avgTotalSec > 0
              ? formatDurationSec(renderTimeSummary.avgTotalSec)
              : "—"}
          </div>
          <div className="text-[11px] text-slate-500 dark:text-slate-400 font-mono tabular-nums mt-0.5">
            Prep {formatDurationSec(renderTimeSummary.avgPrepSec)} · Compose{" "}
            {formatDurationSec(renderTimeSummary.avgRenderSec)}
          </div>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500 dark:text-slate-400">
            <span>Slowest Job Bottleneck</span>
            <AlertTriangle className="w-4 h-4 text-rose-500" />
          </div>
          <div className="mt-1.5 text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-white">
            {renderTimeSummary.slowest
              ? formatDurationSec(renderTimeSummary.slowest.totalSec)
              : "—"}
          </div>
          <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate mt-0.5">
            {renderTimeSummary.slowest
              ? `${renderTimeSummary.slowest.job.title} (${renderTimeSummary.slowest.bottleneck})`
              : "No completed jobs measured yet"}
          </div>
        </div>
      </section>

      {/* Primary Charts Grid */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
        {/* Chart 1: Total Rendering Time per Job (Stacked Prep vs FFmpeg Compose) */}
        <section className="xl:col-span-8 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Total Rendering Time per Job (Seconds)
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Compares AI voice + stock prep time against FFmpeg final MP4 compositing per job.
              </p>
            </div>
            <div className="flex items-center gap-4 text-xs">
              <span className="inline-flex items-center gap-1.5 text-slate-600 dark:text-slate-300">
                <span className="w-2.5 h-2.5 rounded-sm bg-blue-500" />
                AI Voice &amp; Stock Prep
              </span>
              <span className="inline-flex items-center gap-1.5 text-slate-600 dark:text-slate-300">
                <span className="w-2.5 h-2.5 rounded-sm bg-violet-500" />
                FFmpeg Final Render
              </span>
            </div>
          </div>

          {renderChartData.length === 0 ? (
            <div className="h-64 flex flex-col items-center justify-center text-center border border-dashed border-slate-200 dark:border-slate-800 rounded-lg px-4">
              <BarChart3 className="w-7 h-7 text-slate-300 dark:text-slate-700 mb-2" />
              <div className="text-sm font-medium text-slate-700 dark:text-slate-300">
                No render timings recorded yet
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 max-w-xs">
                Prepare or render a video in Story Studio to inspect AI prep vs. FFmpeg encoding durations.
              </p>
              <button
                type="button"
                onClick={onGoToStudio}
                className="mt-3 px-3.5 py-1.5 text-xs font-semibold rounded-lg bg-blue-600 hover:bg-blue-700 text-white"
              >
                Open Story Studio
              </button>
            </div>
          ) : (
            <div className="h-72 w-full flex flex-col justify-end pt-4">
              <div className="flex-1 flex items-end gap-3 border-b border-slate-200 dark:border-slate-800 pb-2 px-2">
                {renderChartData.map((d, i) => {
                  const prepPct = Math.max(2, Math.round((d.prepSec / maxRenderTotalSec) * 100));
                  const renderPct = Math.max(0, Math.round((d.renderSec / maxRenderTotalSec) * 100));
                  return (
                    <div
                      key={`${d.name}_${i}`}
                      title={`${d.fullTitle}\nPrep: ${d.prepSec.toFixed(1)}s | FFmpeg: ${d.renderSec.toFixed(1)}s | Total: ${d.totalSec.toFixed(1)}s`}
                      className="flex-1 flex flex-col items-center justify-end h-full group"
                    >
                      <div className="text-[10px] font-mono tabular-nums text-slate-500 dark:text-slate-400 mb-1">
                        {d.totalSec.toFixed(0)}s
                      </div>
                      <div className="w-full max-w-[44px] flex flex-col justify-end h-44">
                        {renderPct > 0 && (
                          <div
                            style={{ height: `${renderPct}%` }}
                            className="w-full bg-violet-500 rounded-t transition-all"
                          />
                        )}
                        <div
                          style={{ height: `${prepPct}%` }}
                          className={`w-full bg-blue-500 ${renderPct === 0 ? "rounded-t" : ""} rounded-b transition-all`}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
              <div className="flex items-center gap-3 pt-2 px-2">
                {renderChartData.map((d, i) => (
                  <div
                    key={`lbl_${i}`}
                    className="flex-1 text-center text-[11px] text-slate-500 dark:text-slate-400 truncate"
                    title={d.fullTitle}
                  >
                    {d.name}
                  </div>
                ))}
              </div>
            </div>
          )}
        </section>

        {/* Chart 2: Download Success Rate Breakdown */}
        <section className="xl:col-span-4 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 flex flex-col justify-between space-y-4">
          <div>
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Download Success Breakdown
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Outcome ratio of verified resilient video saves.
            </p>
          </div>

          {outcomeChartData.length === 0 ? (
            <div className="flex-1 min-h-[220px] flex flex-col items-center justify-center text-center border border-dashed border-slate-200 dark:border-slate-800 rounded-lg px-4">
              <Activity className="w-7 h-7 text-slate-300 dark:text-slate-700 mb-2" />
              <div className="text-sm font-medium text-slate-700 dark:text-slate-300">
                No downloads tracked yet
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                Download a rendered MP4 in Render History or a clip in Stock Library to populate success telemetry.
              </p>
              <button
                type="button"
                onClick={onGoToHistory}
                className="mt-3 px-3.5 py-1.5 text-xs font-semibold rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-700"
              >
                Go to Render History
              </button>
            </div>
          ) : (
            <>
              <div className="h-52 w-full flex flex-col items-center justify-center gap-3">
                <div className="text-3xl font-bold font-mono tabular-nums text-emerald-600 dark:text-emerald-400">
                  {downloadSummary.successRate ?? 100}%
                </div>
                <div className="w-full h-4 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden flex">
                  {outcomeChartData.map((entry) => {
                    const pct = Math.max(
                      4,
                      Math.round((entry.value / Math.max(1, downloadSummary.total)) * 100)
                    );
                    return (
                      <div
                        key={entry.name}
                        style={{ width: `${pct}%`, backgroundColor: entry.color }}
                        title={`${entry.name}: ${entry.value}`}
                        className="h-full transition-all"
                      />
                    );
                  })}
                </div>
                <div className="text-xs text-slate-500 dark:text-slate-400">
                  {downloadSummary.total} total transfers tracked
                </div>
              </div>
              <div className="grid grid-cols-3 gap-2 pt-2 border-t border-slate-200 dark:border-slate-800 text-center">
                <div>
                  <div className="text-xs font-mono font-bold tabular-nums text-emerald-600 dark:text-emerald-400">
                    {downloadSummary.completed}
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">Completed</div>
                </div>
                <div>
                  <div className="text-xs font-mono font-bold tabular-nums text-red-600 dark:text-red-400">
                    {downloadSummary.failed}
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">Failed</div>
                </div>
                <div>
                  <div className="text-xs font-mono font-bold tabular-nums text-slate-600 dark:text-slate-400">
                    {downloadSummary.cancelled}
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">Cancelled</div>
                </div>
              </div>
            </>
          )}
        </section>
      </div>

      {/* Chart 3: Network Retry Attempts & Transfer Duration Trend */}
      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Network Retry Attempts &amp; Transfer Duration
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Spot network instability spikes by comparing retry counts and transfer speed across recent downloads.
            </p>
          </div>
          <span className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
            Last {retryChartData.length} transfers
          </span>
        </div>

        {retryChartData.length === 0 ? (
          <div className="py-10 text-center text-xs text-slate-500 dark:text-slate-400 border border-dashed border-slate-200 dark:border-slate-800 rounded-lg">
            Transfer retry telemetry will appear automatically after your first resilient video download.
          </div>
        ) : (
          <div className="grid grid-cols-2 sm:grid-cols-4 md:grid-cols-7 gap-2.5">
            {retryChartData.map((item) => (
              <div
                key={item.label}
                className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 space-y-1"
              >
                <div className="flex items-center justify-between text-[11px] font-mono text-slate-500">
                  <span>{item.label}</span>
                  <span>{item.durationSec}s</span>
                </div>
                <div className="text-xs font-semibold text-slate-800 dark:text-slate-200 truncate" title={item.title}>
                  {item.title}
                </div>
                <div className="text-[11px] font-mono text-amber-600 dark:text-amber-400">
                  {item.retries} retries · {item.speedMbps} MB/s
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Per-Job Bottleneck Breakdown Table */}
      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Per-Job Pipeline &amp; Download Breakdown ({jobRows.length})
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Identifies whether each video spent most time in AI scene preparation, FFmpeg compositing, or network transfer retries.
            </p>
          </div>
        </div>

        {jobRows.length === 0 ? (
          <div className="p-8 text-center text-xs text-slate-500 dark:text-slate-400">
            No render jobs match the selected filter.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 text-slate-500 dark:text-slate-400">
                  <th className="py-2.5 px-4 font-semibold">Job</th>
                  <th className="py-2.5 px-4 font-semibold">Format</th>
                  <th className="py-2.5 px-4 font-semibold text-right">Prep Time</th>
                  <th className="py-2.5 px-4 font-semibold text-right">FFmpeg Time</th>
                  <th className="py-2.5 px-4 font-semibold text-right">Total Time</th>
                  <th className="py-2.5 px-4 font-semibold text-right">Size</th>
                  <th className="py-2.5 px-4 font-semibold text-right">DL Retries</th>
                  <th className="py-2.5 px-4 font-semibold">Bottleneck</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                {jobRows.map((row) => {
                  const flagCls =
                    row.bottleneck === "Failed Job" || row.bottleneck === "Network Retries"
                      ? "text-red-700 dark:text-red-400 bg-red-50 dark:bg-red-950/40 border-red-200 dark:border-red-900"
                      : row.bottleneck === "FFmpeg Compose" || row.bottleneck === "AI & Stock Prep"
                      ? "text-amber-700 dark:text-amber-400 bg-amber-50 dark:bg-amber-950/40 border-amber-200 dark:border-amber-900"
                      : "text-emerald-700 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-900";

                  return (
                    <tr
                      key={row.job.id}
                      className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40 transition-colors"
                    >
                      <td className="py-2.5 px-4">
                        <div className="font-medium text-slate-900 dark:text-slate-100 truncate max-w-[200px]">
                          {row.job.title}
                        </div>
                        <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                          {row.job.scenes.length} scenes · {row.job.state}
                        </div>
                      </td>
                      <td className="py-2.5 px-4 font-mono tabular-nums text-slate-600 dark:text-slate-300">
                        {row.job.aspectRatio} · {row.job.quality === "final" ? "1080p" : "720p"}
                      </td>
                      <td className="py-2.5 px-4 font-mono tabular-nums text-right text-slate-700 dark:text-slate-300">
                        {formatDurationSec(row.prepSec)}
                      </td>
                      <td className="py-2.5 px-4 font-mono tabular-nums text-right text-slate-700 dark:text-slate-300">
                        {formatDurationSec(row.renderSec)}
                      </td>
                      <td className="py-2.5 px-4 font-mono tabular-nums font-semibold text-right text-slate-900 dark:text-white">
                        {formatDurationSec(row.totalSec)}
                      </td>
                      <td className="py-2.5 px-4 font-mono tabular-nums text-right text-slate-600 dark:text-slate-400">
                        {row.job.outputSizeBytes ? formatBytes(row.job.outputSizeBytes) : "—"}
                      </td>
                      <td className="py-2.5 px-4 font-mono tabular-nums text-right text-slate-700 dark:text-slate-300">
                        {row.dlAttempts > 0 ? `${row.retries} (${row.dlAttempts}x)` : "—"}
                      </td>
                      <td className="py-2.5 px-4">
                        <span
                          className={`inline-flex items-center px-2 py-0.5 rounded border text-[11px] font-medium whitespace-nowrap ${flagCls}`}
                        >
                          {row.bottleneck}
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}

import { useState } from "react";
import {
  CheckCircle2,
  Film,
  Loader2,
  RefreshCw,
  Search,
  Trash2,
  Upload,
  Volume2,
} from "lucide-react";
import type { RenderJob, SavedAsset, SceneItem } from "../shared/catalog";

interface SceneStoryboardProps {
  job: RenderJob;
  stockFiles: SavedAsset[];
  onSwapScene: (
    jobId: string,
    sceneIndex: number,
    payload: {
      candidateUrl?: string;
      candidateTitle?: string;
      candidateProvider?: string;
      newQuery?: string;
      narration?: string;
      stockFile?: string;
      uploadedFile?: string;
      useBackdrop?: boolean;
    }
  ) => Promise<void>;
  onUploadSceneMedia: (file: File) => Promise<string | null>;
  onApprove: (jobId: string) => Promise<void>;
  onDiscard: (jobId: string) => Promise<void>;
}

export function SceneStoryboard({
  job,
  stockFiles,
  onSwapScene,
  onUploadSceneMedia,
  onApprove,
  onDiscard,
}: SceneStoryboardProps) {
  const [busyScene, setBusyScene] = useState<number | null>(null);
  const [expandedSwap, setExpandedSwap] = useState<number | null>(null);
  const [queryInputs, setQueryInputs] = useState<Record<number, string>>({});
  const [narrationInputs, setNarrationInputs] = useState<Record<number, string>>({});
  const [approving, setApproving] = useState(false);

  const handleAction = async (idx: number, fn: () => Promise<void>) => {
    setBusyScene(idx);
    try {
      await fn();
    } finally {
      setBusyScene(null);
    }
  };

  const handleApproveClick = async () => {
    setApproving(true);
    try {
      await onApprove(job.id);
    } finally {
      setApproving(false);
    }
  };

  const handleUploadForScene = async (sc: SceneItem, file: File | undefined) => {
    if (!file) return;
    await handleAction(sc.index, async () => {
      const uploadedName = await onUploadSceneMedia(file);
      if (uploadedName) {
        await onSwapScene(job.id, sc.index, { uploadedFile: uploadedName });
      }
    });
  };

  return (
    <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
      {/* Header */}
      <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
            Scene Storyboard Review — {job.title}
          </h3>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 font-mono tabular-nums">
            {job.scenes.length} scenes · {job.aspectRatio} ·{" "}
            {job.scenes.filter((s) => !s.isFallback).length} verified stock clips ·{" "}
            {job.scenes.filter((s) => s.isFallback).length} cinematic backdrops
          </p>
        </div>

        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={() => onDiscard(job.id)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap"
          >
            <Trash2 className="w-3.5 h-3.5" />
            Discard
          </button>
          <button
            type="button"
            disabled={approving || busyScene !== null}
            onClick={handleApproveClick}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white transition-colors whitespace-nowrap"
          >
            {approving ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <CheckCircle2 className="w-3.5 h-3.5" />
            )}
            Approve All &amp; Render MP4
          </button>
        </div>
      </div>

      {/* Master Voiceover Audio Bar */}
      {job.audioFile && (
        <div className="px-5 py-3 bg-slate-50 dark:bg-slate-950/60 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center gap-4">
          <div className="flex items-center gap-2 text-xs font-medium text-slate-700 dark:text-slate-300">
            <Volume2 className="w-4 h-4 text-blue-600 dark:text-blue-400" />
            Generated Voiceover Track
          </div>
          <audio controls src={job.audioFile} className="h-8 flex-1 min-w-[220px]" />
        </div>
      )}

      {/* Scene Cards Grid */}
      <div className="p-5 grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-5">
        {job.scenes.map((sc) => {
          const isBusy = busyScene === sc.index;
          const isOpen = expandedSwap === sc.index;
          const qVal = queryInputs[sc.index] ?? sc.primaryQuery;
          const nVal = narrationInputs[sc.index] ?? sc.narration;

          return (
            <article
              key={sc.index}
              className="flex flex-col border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden bg-slate-50/40 dark:bg-slate-950/40"
            >
              {/* Video Clip Preview */}
              <div className="relative bg-slate-950 aspect-video">
                {sc.previewFile ? (
                  <video
                    key={sc.previewFile}
                    src={sc.previewFile}
                    controls
                    preload="metadata"
                    className="w-full h-full object-contain"
                  />
                ) : (
                  <div className="w-full h-full flex items-center justify-center text-slate-500">
                    <Film className="w-6 h-6" />
                  </div>
                )}
                {isBusy && (
                  <div className="absolute inset-0 bg-slate-950/70 flex items-center justify-center gap-2 text-xs font-medium text-white">
                    <Loader2 className="w-4 h-4 animate-spin" />
                    Updating scene clip...
                  </div>
                )}
              </div>

              {/* Scene Info & Controls */}
              <div className="p-4 flex-1 flex flex-col gap-3">
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="font-semibold text-slate-900 dark:text-slate-100">
                    Scene {sc.index + 1}
                  </span>
                  <span className="font-mono tabular-nums text-slate-500 dark:text-slate-400">
                    {sc.startSec.toFixed(1)}s – {sc.endSec.toFixed(1)}s ({sc.durationSec.toFixed(1)}s)
                  </span>
                </div>

                <div className="text-xs text-slate-500 dark:text-slate-400 truncate">
                  <span
                    className={
                      sc.isFallback
                        ? "text-amber-600 dark:text-amber-400 font-medium"
                        : "text-emerald-600 dark:text-emerald-400 font-medium"
                    }
                  >
                    {sc.isFallback ? "Studio Backdrop" : sc.provider}
                  </span>
                  {" · "}
                  <span className="font-mono tabular-nums">
                    {sc.width}×{sc.height}
                  </span>
                  {" · "}
                  <span>{sc.clipTitle}</span>
                </div>

                {/* Inline Narration Edit */}
                <textarea
                  rows={2}
                  value={nVal}
                  onChange={(e) =>
                    setNarrationInputs((prev) => ({ ...prev, [sc.index]: e.target.value }))
                  }
                  onBlur={() => {
                    if (nVal.trim() && nVal.trim() !== sc.narration) {
                      handleAction(sc.index, () =>
                        onSwapScene(job.id, sc.index, { narration: nVal.trim() })
                      );
                    }
                  }}
                  className="w-full text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-2 text-slate-800 dark:text-slate-200 resize-none focus:outline-none focus:ring-2 focus:ring-blue-500"
                />

                {/* Quick Re-Search Input */}
                <div className="flex items-center gap-1.5">
                  <input
                    type="text"
                    value={qVal}
                    onChange={(e) =>
                      setQueryInputs((prev) => ({ ...prev, [sc.index]: e.target.value }))
                    }
                    placeholder="Visual search query..."
                    className="flex-1 min-w-0 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-slate-800 dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-blue-500"
                  />
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() =>
                      handleAction(sc.index, () =>
                        onSwapScene(job.id, sc.index, { newQuery: qVal })
                      )
                    }
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700 transition-colors whitespace-nowrap shrink-0"
                  >
                    <Search className="w-3.5 h-3.5" />
                    Re-fetch
                  </button>
                </div>

                {/* Swap Controls Row */}
                <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-200 dark:border-slate-800">
                  <button
                    type="button"
                    onClick={() => setExpandedSwap(isOpen ? null : sc.index)}
                    className="inline-flex items-center gap-1 text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline whitespace-nowrap"
                  >
                    <RefreshCw className="w-3 h-3" />
                    {isOpen ? "Hide Alternatives" : `Swap Clip (${sc.candidates.length})`}
                  </button>

                  <label className="inline-flex items-center gap-1 text-xs font-medium text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white cursor-pointer whitespace-nowrap">
                    <Upload className="w-3 h-3" />
                    Upload Clip
                    <input
                      type="file"
                      accept="video/*,image/*"
                      className="hidden"
                      onChange={(e) => handleUploadForScene(sc, e.target.files?.[0])}
                    />
                  </label>
                </div>

                {/* Expanded Alternatives Picker */}
                {isOpen && (
                  <div className="pt-2 border-t border-slate-200 dark:border-slate-800 space-y-2">
                    {sc.candidates.length > 0 && (
                      <div className="space-y-1">
                        <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                          Alternate search results
                        </div>
                        <div className="max-h-32 overflow-y-auto space-y-1">
                          {sc.candidates.map((cand) => (
                            <button
                              key={cand.id}
                              type="button"
                              disabled={isBusy}
                              onClick={() =>
                                handleAction(sc.index, () =>
                                  onSwapScene(job.id, sc.index, {
                                    candidateUrl: cand.url,
                                    candidateTitle: cand.title,
                                    candidateProvider: cand.provider,
                                  })
                                )
                              }
                              className={`w-full text-left px-2.5 py-1.5 rounded text-xs transition-colors flex items-center justify-between gap-2 ${
                                cand.url === sc.clipUrl
                                  ? "bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 font-medium"
                                  : "hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-300"
                              }`}
                            >
                              <span className="truncate">{cand.title}</span>
                              <span className="text-[10px] font-mono text-slate-400 shrink-0">
                                {cand.provider}
                              </span>
                            </button>
                          ))}
                        </div>
                      </div>
                    )}

                    {stockFiles.length > 0 && (
                      <div className="space-y-1">
                        <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                          Saved Library
                        </div>
                        <select
                          defaultValue=""
                          onChange={(e) => {
                            if (!e.target.value) return;
                            handleAction(sc.index, () =>
                              onSwapScene(job.id, sc.index, { stockFile: e.target.value })
                            );
                          }}
                          className="w-full text-xs rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-1.5 text-slate-700 dark:text-slate-200"
                        >
                          <option value="">Choose saved stock video...</option>
                          {stockFiles.map((f) => (
                            <option key={f.name} value={f.name}>
                              {f.name}
                            </option>
                          ))}
                        </select>
                      </div>
                    )}

                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() =>
                        handleAction(sc.index, () =>
                          onSwapScene(job.id, sc.index, { useBackdrop: true })
                        )
                      }
                      className="w-full text-xs py-1.5 rounded border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                    >
                      Use Cinematic Ken-Burns Studio Backdrop
                    </button>
                  </div>
                )}
              </div>
            </article>
          );
        })}
      </div>
    </section>
  );
}

export type DownloadStatus =
  | "idle"
  | "verifying_meta"
  | "downloading"
  | "retrying"
  | "paused"
  | "verifying_file"
  | "completed"
  | "failed"
  | "cancelled";

export interface DownloadProgressState {
  status: DownloadStatus;
  percent: number;
  bytesDownloaded: number;
  totalBytes: number;
  speedBps: number;
  avgSpeedBps: number;
  etaSeconds: number | null;
  attempt: number;
  maxAttempts: number;
  retriesCount: number;
  elapsedMs: number;
  retryInSeconds: number | null;
  verifiedSha256: boolean;
  error: string | null;
  message: string;
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB"];
  let val = bytes;
  let idx = 0;
  while (val >= 1024 && idx < units.length - 1) {
    val /= 1024;
    idx++;
  }
  return `${val >= 100 || idx === 0 ? val.toFixed(0) : val.toFixed(1)} ${units[idx]}`;
}

export function formatSpeed(bps: number): string {
  if (!Number.isFinite(bps) || bps <= 0) return "—";
  return `${formatBytes(bps)}/s`;
}

export function formatEta(seconds: number | null): string {
  if (seconds === null || !Number.isFinite(seconds) || seconds < 0) return "—";
  const s = Math.ceil(seconds);
  if (s < 60) return `${s}s left`;
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${m}m ${rem}s left`;
}

function triggerBrowserSave(blob: Blob, fileName: string) {
  const objectUrl = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = objectUrl;
  a.download = fileName;
  a.style.display = "none";
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(objectUrl), 15_000);
}

async function computeBlobSha256(blob: Blob): Promise<string | null> {
  if (typeof crypto === "undefined" || !crypto.subtle) return null;
  try {
    const buffer = await blob.arrayBuffer();
    const digest = await crypto.subtle.digest("SHA-256", buffer);
    return Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("");
  } catch {
    return null;
  }
}

interface MetaResponse {
  fileName: string;
  sizeBytes: number;
  sha256: string;
  etag: string;
  acceptRanges: boolean;
}

const BACKOFF_DELAYS_MS = [1200, 2500, 4500, 8000, 12000];
const DEFAULT_CHUNK_BYTES = 1024 * 1024; // 1 MB chunks for fine-grained resumable recovery
const CHUNK_IDLE_TIMEOUT_MS = 22_000;

export class ResilientVideoDownloader {
  private readonly streamUrl: string;
  private readonly metaUrl: string;
  private readonly fileName: string;
  private readonly maxAttempts: number;
  private readonly onUpdate: (state: DownloadProgressState) => void;

  private chunks: Uint8Array[] = [];
  private bytesDownloaded = 0;
  private totalBytes = 0;
  private expectedSha256 = "";
  private completedBlob: Blob | null = null;

  private abortController: AbortController | null = null;
  private paused = false;
  private cancelled = false;
  private running = false;
  private retriesCount = 0;
  private startedAtMs: number | null = null;

  private state: DownloadProgressState;

  constructor(opts: {
    streamUrl: string;
    metaUrl: string;
    fileName: string;
    maxAttempts?: number;
    onUpdate: (state: DownloadProgressState) => void;
  }) {
    this.streamUrl = opts.streamUrl;
    this.metaUrl = opts.metaUrl;
    this.fileName = opts.fileName;
    this.maxAttempts = opts.maxAttempts ?? BACKOFF_DELAYS_MS.length;
    this.onUpdate = opts.onUpdate;
    this.state = {
      status: "idle",
      percent: 0,
      bytesDownloaded: 0,
      totalBytes: 0,
      speedBps: 0,
      avgSpeedBps: 0,
      etaSeconds: null,
      attempt: 1,
      maxAttempts: this.maxAttempts,
      retriesCount: 0,
      elapsedMs: 0,
      retryInSeconds: null,
      verifiedSha256: false,
      error: null,
      message: "Ready",
    };
  }

  private emit(patch: Partial<DownloadProgressState>) {
    this.state = { ...this.state, ...patch };
    this.onUpdate(this.state);
  }

  public getState(): DownloadProgressState {
    return this.state;
  }

  public saveCompletedCopy(): boolean {
    if (!this.completedBlob) return false;
    triggerBrowserSave(this.completedBlob, this.fileName);
    return true;
  }

  public pause() {
    if (!this.running) return;
    this.paused = true;
    this.abortController?.abort();
    this.emit({
      status: "paused",
      speedBps: 0,
      etaSeconds: null,
      retryInSeconds: null,
      message: `Paused at ${formatBytes(this.bytesDownloaded)} — click Resume to continue.`,
    });
  }

  public cancel() {
    const elapsedMs = this.startedAtMs ? Math.max(0, Date.now() - this.startedAtMs) : 0;
    this.cancelled = true;
    this.paused = false;
    this.abortController?.abort();
    const downloadedBeforeCancel = this.bytesDownloaded;
    this.chunks = [];
    this.bytesDownloaded = 0;
    this.completedBlob = null;
    this.emit({
      status: "cancelled",
      percent: 0,
      bytesDownloaded: downloadedBeforeCancel,
      speedBps: 0,
      avgSpeedBps: elapsedMs > 0 ? (downloadedBeforeCancel / elapsedMs) * 1000 : 0,
      etaSeconds: null,
      elapsedMs,
      retriesCount: this.retriesCount,
      retryInSeconds: null,
      error: null,
      message: "Download cancelled.",
    });
  }

  public async startOrResume(): Promise<boolean> {
    if (this.running) return false;

    // If already verified and cached in memory, save immediately
    if (this.completedBlob && this.state.status === "completed") {
      triggerBrowserSave(this.completedBlob, this.fileName);
      return true;
    }

    if (this.state.status === "failed") {
      this.retriesCount += 1;
    }
    if (!this.startedAtMs) {
      this.startedAtMs = Date.now();
    }

    this.paused = false;
    this.cancelled = false;
    this.running = true;

    try {
      // Step 1: Fetch metadata & SHA-256 with retry (if not already loaded)
      if (this.totalBytes === 0) {
        this.emit({
          status: "verifying_meta",
          error: null,
          message: "Checking video size and SHA-256 integrity signature...",
        });
        const meta = await this.fetchMetaWithRetry();
        if (!meta) return false;
        this.totalBytes = meta.sizeBytes;
        this.expectedSha256 = meta.sha256;
      }

      if (this.totalBytes <= 0) {
        throw new Error("Rendered video file is empty on the server.");
      }

      // Step 2: Resumable byte-range chunked transfer
      const chunkSize =
        this.totalBytes > 20 * 1024 * 1024
          ? 2 * 1024 * 1024
          : this.totalBytes < 2 * 1024 * 1024
          ? 512 * 1024
          : DEFAULT_CHUNK_BYTES;

      let speedEma = 0;
      let lastTickTime = performance.now();
      let bytesSinceLastTick = 0;

      while (this.bytesDownloaded < this.totalBytes) {
        if (this.cancelled || this.paused) return false;

        const rangeStart = this.bytesDownloaded;
        const rangeEnd = Math.min(this.totalBytes - 1, rangeStart + chunkSize - 1);
        const expectedLen = rangeEnd - rangeStart + 1;

        let chunkOk = false;
        let lastErr = "Network connection lost";

        for (let attempt = 1; attempt <= this.maxAttempts; attempt++) {
          if (this.cancelled || this.paused) return false;

          this.emit({
            status: "downloading",
            attempt,
            retryInSeconds: null,
            error: null,
            message:
              attempt > 1
                ? `Resuming download from ${formatBytes(this.bytesDownloaded)} (attempt ${attempt}/${this.maxAttempts})...`
                : `Downloading video...`,
          });

          const controller = new AbortController();
          this.abortController = controller;
          let idleTimer = window.setTimeout(() => controller.abort(), CHUNK_IDLE_TIMEOUT_MS);

          const resetIdle = () => {
            window.clearTimeout(idleTimer);
            idleTimer = window.setTimeout(() => controller.abort(), CHUNK_IDLE_TIMEOUT_MS);
          };

          const chunkParts: Uint8Array[] = [];
          let chunkBytesRead = 0;

          try {
            const res = await fetch(this.streamUrl, {
              headers: {
                Range: `bytes=${rangeStart}-${rangeEnd}`,
              },
              cache: "no-store",
              signal: controller.signal,
            });

            if (res.status === 416) {
              throw new Error("Video file changed on server — restarting download.");
            }
            if (!res.ok) {
              throw new Error(`Server returned HTTP ${res.status}`);
            }

            // If server ignored Range and returned full 200 stream from byte 0
            const fullResponseFallback = res.status === 200 && rangeStart === 0;
            if (res.status === 200 && rangeStart > 0) {
              throw new Error("Server did not honor partial byte range; retrying.");
            }

            const reader = res.body?.getReader();
            if (!reader) {
              throw new Error("Empty response stream.");
            }

            while (true) {
              const { done, value } = await reader.read();
              if (done) break;
              resetIdle();
              if (value && value.byteLength > 0) {
                chunkParts.push(value);
                chunkBytesRead += value.byteLength;
                bytesSinceLastTick += value.byteLength;

                const now = performance.now();
                const elapsedMs = now - lastTickTime;
                if (elapsedMs >= 180) {
                  const instBps = (bytesSinceLastTick / elapsedMs) * 1000;
                  speedEma = speedEma === 0 ? instBps : speedEma * 0.65 + instBps * 0.35;
                  lastTickTime = now;
                  bytesSinceLastTick = 0;

                  const currentTotal = this.bytesDownloaded + chunkBytesRead;
                  const remaining = Math.max(0, this.totalBytes - currentTotal);
                  const eta = speedEma > 100 ? remaining / speedEma : null;
                  const pct = Math.min(99, Math.round((currentTotal / this.totalBytes) * 100));

                  this.emit({
                    status: "downloading",
                    bytesDownloaded: currentTotal,
                    totalBytes: this.totalBytes,
                    percent: pct,
                    speedBps: speedEma,
                    etaSeconds: eta,
                  });
                }
              }
            }

            window.clearTimeout(idleTimer);

            if (!fullResponseFallback && chunkBytesRead !== expectedLen) {
              throw new Error(
                `Incomplete chunk received (${formatBytes(chunkBytesRead)} of ${formatBytes(expectedLen)}).`
              );
            }

            // Commit verified chunk parts into buffer
            for (const part of chunkParts) {
              this.chunks.push(part);
            }
            this.bytesDownloaded += chunkBytesRead;

            const pct = Math.min(99, Math.round((this.bytesDownloaded / this.totalBytes) * 100));
            this.emit({
              status: "downloading",
              bytesDownloaded: this.bytesDownloaded,
              totalBytes: this.totalBytes,
              percent: pct,
            });

            chunkOk = true;
            break;
          } catch (err) {
            window.clearTimeout(idleTimer);
            if (this.cancelled || this.paused) return false;

            const isAbort = err instanceof DOMException && err.name === "AbortError";
            lastErr = isAbort
              ? "Connection timed out waiting for data"
              : err instanceof Error
              ? err.message
              : "Network error";

            if (attempt < this.maxAttempts) {
              const delayMs = BACKOFF_DELAYS_MS[Math.min(attempt - 1, BACKOFF_DELAYS_MS.length - 1)];
              const okToContinue = await this.waitWithCountdown(delayMs, attempt + 1, lastErr);
              if (!okToContinue) return false;
            }
          } finally {
            this.abortController = null;
          }
        }

        if (!chunkOk) {
          const elapsedMs = this.startedAtMs ? Math.max(1, Date.now() - this.startedAtMs) : 0;
          this.emit({
            status: "failed",
            speedBps: 0,
            avgSpeedBps: elapsedMs > 0 ? (this.bytesDownloaded / elapsedMs) * 1000 : 0,
            etaSeconds: null,
            elapsedMs,
            retriesCount: this.retriesCount,
            retryInSeconds: null,
            error: `${lastErr}. Saved ${formatBytes(this.bytesDownloaded)} in memory — click Retry to resume without losing progress.`,
            message: "Download interrupted after multiple retries.",
          });
          return false;
        }
      }

      // Step 3: Assemble & Verify Integrity (exact byte count + SHA-256)
      this.emit({
        status: "verifying_file",
        percent: 99,
        speedBps: 0,
        etaSeconds: 0,
        message: "Verifying file integrity (SHA-256) before saving...",
      });

      const blob = new Blob(this.chunks as BlobPart[], { type: "video/mp4" });
      if (blob.size !== this.totalBytes) {
        this.chunks = [];
        this.bytesDownloaded = 0;
        throw new Error(
          `File size mismatch (${formatBytes(blob.size)} vs expected ${formatBytes(this.totalBytes)}). Please retry.`
        );
      }

      let verifiedSha256 = false;
      if (this.expectedSha256) {
        const actualHash = await computeBlobSha256(blob);
        if (actualHash) {
          if (actualHash !== this.expectedSha256) {
            this.chunks = [];
            this.bytesDownloaded = 0;
            throw new Error("SHA-256 checksum mismatch detected. Discarded corrupted buffer — please retry.");
          }
          verifiedSha256 = true;
        }
      }

      this.completedBlob = blob;
      this.chunks = [];
      triggerBrowserSave(blob, this.fileName);

      const elapsedMs = this.startedAtMs ? Math.max(1, Date.now() - this.startedAtMs) : 1;
      const avgSpeedBps = (this.totalBytes / elapsedMs) * 1000;

      this.emit({
        status: "completed",
        percent: 100,
        bytesDownloaded: this.totalBytes,
        totalBytes: this.totalBytes,
        speedBps: 0,
        avgSpeedBps,
        etaSeconds: 0,
        elapsedMs,
        retriesCount: this.retriesCount,
        retryInSeconds: null,
        verifiedSha256,
        error: null,
        message: verifiedSha256
          ? "SHA-256 verified · Video saved reliably."
          : "Transfer complete · Video saved reliably.",
      });
      return true;
    } catch (err) {
      if (this.cancelled || this.paused) return false;
      const elapsedMs = this.startedAtMs ? Math.max(1, Date.now() - this.startedAtMs) : 0;
      this.emit({
        status: "failed",
        speedBps: 0,
        avgSpeedBps: elapsedMs > 0 ? (this.bytesDownloaded / elapsedMs) * 1000 : 0,
        etaSeconds: null,
        elapsedMs,
        retriesCount: this.retriesCount,
        retryInSeconds: null,
        error: err instanceof Error ? err.message : "Download failed.",
        message: "Download failed.",
      });
      return false;
    } finally {
      this.running = false;
    }
  }

  private async fetchMetaWithRetry(): Promise<MetaResponse | null> {
    let lastErr = "Could not connect to server";
    for (let attempt = 1; attempt <= this.maxAttempts; attempt++) {
      if (this.cancelled || this.paused) return null;
      const controller = new AbortController();
      this.abortController = controller;
      const timer = window.setTimeout(() => controller.abort(), 12_000);
      try {
        const res = await fetch(this.metaUrl, { cache: "no-store", signal: controller.signal });
        window.clearTimeout(timer);
        if (!res.ok) {
          const data = await res.json().catch(() => ({}));
          throw new Error(data.error || `Metadata check failed (HTTP ${res.status})`);
        }
        return (await res.json()) as MetaResponse;
      } catch (err) {
        window.clearTimeout(timer);
        if (this.cancelled || this.paused) return null;
        lastErr = err instanceof Error ? err.message : "Network error";
        if (attempt < this.maxAttempts) {
          const delayMs = BACKOFF_DELAYS_MS[Math.min(attempt - 1, BACKOFF_DELAYS_MS.length - 1)];
          const ok = await this.waitWithCountdown(delayMs, attempt + 1, lastErr);
          if (!ok) return null;
        }
      } finally {
        this.abortController = null;
      }
    }
    throw new Error(`Could not inspect video file: ${lastErr}`);
  }

  private async waitWithCountdown(
    delayMs: number,
    nextAttempt: number,
    reason: string
  ): Promise<boolean> {
    this.retriesCount += 1;
    const endAt = Date.now() + delayMs;
    while (Date.now() < endAt) {
      if (this.cancelled || this.paused) return false;
      const secs = Math.max(1, Math.ceil((endAt - Date.now()) / 1000));
      this.emit({
        status: "retrying",
        attempt: nextAttempt,
        retriesCount: this.retriesCount,
        speedBps: 0,
        etaSeconds: null,
        retryInSeconds: secs,
        message: `${reason} — retrying from ${formatBytes(this.bytesDownloaded)} in ${secs}s (attempt ${nextAttempt}/${this.maxAttempts})...`,
      });
      await new Promise((r) => window.setTimeout(r, 300));
    }
    return !this.cancelled && !this.paused;
  }
}

import crypto from "crypto";
import fs from "fs";
import path from "path";
import { execFile } from "child_process";
import { promisify } from "util";
import {
  DEFAULT_ELEVEN_VOICES,
  type DiscoveredStockClip,
  type ElevenOfficialVoice,
  type ElevenPoolAccountPublic,
  type ElevenPoolSummary,
  type PremiumStockSource,
} from "../src/shared/catalog.js";
import { downloadAndVerifyVideo, isAllowedMediaUrl, verifyVideoFile } from "./stockService.js";

const execFileAsync = promisify(execFile);

const BROWSER_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36";

interface StoredAccount {
  id: string;
  label: string;
  apiKey: string;
  status: "active" | "low_credits" | "exhausted" | "error";
  creditsRemaining: number | null;
  creditsLimit: number | null;
  requestsCount: number;
  lastUsedAt: number | null;
  lastError?: string;
  addedAt: number;
}

interface PoolStoreData {
  baseUrl: string;
  stockEndpointPath: string;
  accounts: StoredAccount[];
  clonedVoices?: ElevenOfficialVoice[];
}

function isSafeHttpsEndpoint(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== "https:") return false;
    const host = parsed.hostname.toLowerCase();
    if (
      host === "localhost" ||
      host === "127.0.0.1" ||
      host === "::1" ||
      host === "169.254.169.254" ||
      /^10\./.test(host) ||
      /^192\.168\./.test(host) ||
      /^172\.(1[6-9]|2\d|3[01])\./.test(host) ||
      /^\d+\.\d+\.\d+\.\d+$/.test(host)
    ) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

function maskKey(key: string): string {
  const clean = key.trim();
  if (clean.length <= 8) return "••••";
  return `${clean.slice(0, 4)}••••${clean.slice(-4)}`;
}

function fingerprintKey(key: string): string {
  return crypto.createHash("sha256").update(key.trim()).digest("hex").slice(0, 16);
}

function splitScriptForEleven(text: string, maxChars = 1400): string[] {
  const clean = text.replace(/\s+/g, " ").trim();
  if (!clean) return [];
  const sentences = clean.split(/(?<=[.!?۔\n])\s+/);
  const chunks: string[] = [];
  let cur = "";
  for (const s of sentences) {
    if ((cur + " " + s).trim().length <= maxChars) {
      cur = (cur + " " + s).trim();
    } else {
      if (cur) chunks.push(cur);
      if (s.length > maxChars) {
        for (let i = 0; i < s.length; i += maxChars) {
          chunks.push(s.slice(i, i + maxChars));
        }
        cur = "";
      } else {
        cur = s;
      }
    }
  }
  if (cur) chunks.push(cur);
  return chunks;
}

export class ElevenOfficialPoolService {
  private storeFile: string;
  private keyFile: string;
  private encKey: Buffer;
  private data: PoolStoreData;
  private cachedVoices: ElevenOfficialVoice[] = [];
  private voicesFetchedAt = 0;
  private activeTtsCalls = 0;
  private ttsWaiters: Array<() => void> = [];

  private async acquireTtsSlot(): Promise<void> {
    if (this.activeTtsCalls < 2) {
      this.activeTtsCalls++;
      return;
    }
    await new Promise<void>((resolve) => this.ttsWaiters.push(resolve));
    this.activeTtsCalls++;
  }

  private releaseTtsSlot(): void {
    this.activeTtsCalls = Math.max(0, this.activeTtsCalls - 1);
    const next = this.ttsWaiters.shift();
    if (next) next();
  }

  constructor(workspaceDir: string) {
    this.storeFile = path.join(workspaceDir, "eleven_pool.enc");
    this.keyFile = path.join(workspaceDir, ".pool_secret");
    this.encKey = this.loadOrCreateSecret();
    this.data = this.loadStore();
    this.ingestEnvKeys();
  }

  private loadOrCreateSecret(): Buffer {
    const envSecret = (process.env.ELEVEN_POOL_SECRET || "").trim();
    if (envSecret) {
      return crypto.createHash("sha256").update(envSecret).digest();
    }
    if (fs.existsSync(this.keyFile)) {
      const hex = fs.readFileSync(this.keyFile, "utf-8").trim();
      if (hex.length === 64) return Buffer.from(hex, "hex");
    }
    const fresh = crypto.randomBytes(32);
    fs.writeFileSync(this.keyFile, fresh.toString("hex"), { mode: 0o600 });
    return fresh;
  }

  private encryptPayload(obj: PoolStoreData): string {
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv("aes-256-gcm", this.encKey, iv);
    const plain = Buffer.from(JSON.stringify(obj), "utf-8");
    const enc = Buffer.concat([cipher.update(plain), cipher.final()]);
    const tag = cipher.getAuthTag();
    return JSON.stringify({
      v: 1,
      iv: iv.toString("base64"),
      tag: tag.toString("base64"),
      data: enc.toString("base64"),
    });
  }

  private decryptPayload(raw: string): PoolStoreData | null {
    try {
      const parsed = JSON.parse(raw) as { iv: string; tag: string; data: string };
      const decipher = crypto.createDecipheriv(
        "aes-256-gcm",
        this.encKey,
        Buffer.from(parsed.iv, "base64")
      );
      decipher.setAuthTag(Buffer.from(parsed.tag, "base64"));
      const dec = Buffer.concat([
        decipher.update(Buffer.from(parsed.data, "base64")),
        decipher.final(),
      ]);
      return JSON.parse(dec.toString("utf-8")) as PoolStoreData;
    } catch {
      return null;
    }
  }

  private loadStore(): PoolStoreData {
    const defaultBase =
      (process.env.ELEVENLABS_OFFICIAL_BASE_URL || "").trim() ||
      "https://elevenlabsofficial.com";
    if (fs.existsSync(this.storeFile)) {
      const dec = this.decryptPayload(fs.readFileSync(this.storeFile, "utf-8"));
      if (dec && Array.isArray(dec.accounts)) {
        return {
          baseUrl: dec.baseUrl || defaultBase,
          stockEndpointPath: dec.stockEndpointPath || "/api/stock/download",
          accounts: dec.accounts,
          clonedVoices: Array.isArray(dec.clonedVoices) ? dec.clonedVoices : [],
        };
      }
    }
    return {
      baseUrl: defaultBase,
      stockEndpointPath: "/api/stock/download",
      accounts: [],
      clonedVoices: [],
    };
  }

  private saveStore(): void {
    fs.writeFileSync(this.storeFile, this.encryptPayload(this.data), { mode: 0o600 });
  }

  private ingestEnvKeys(): void {
    const envBulk = (process.env.ELEVENLABS_OFFICIAL_KEYS || "").trim();
    if (!envBulk) return;
    const res = this.bulkImport(envBulk);
    if (res.added > 0) this.saveStore();
  }

  public getSummary(): ElevenPoolSummary {
    const accounts: ElevenPoolAccountPublic[] = this.data.accounts.map((a) => ({
      id: a.id,
      label: a.label,
      maskedKey: maskKey(a.apiKey),
      status: a.status,
      creditsRemaining: a.creditsRemaining,
      creditsLimit: a.creditsLimit,
      requestsCount: a.requestsCount,
      lastUsedAt: a.lastUsedAt,
      lastError: a.lastError,
      addedAt: a.addedAt,
    }));

    let activeAccounts = 0;
    let exhaustedAccounts = 0;
    let errorAccounts = 0;
    let totalCreditsRemaining = 0;

    for (const a of accounts) {
      if (a.status === "active" || a.status === "low_credits") activeAccounts++;
      else if (a.status === "exhausted") exhaustedAccounts++;
      else errorAccounts++;
      if (typeof a.creditsRemaining === "number" && a.creditsRemaining > 0) {
        totalCreditsRemaining += a.creditsRemaining;
      } else if (a.status === "active" && a.creditsRemaining === null) {
        // Default 800,000 credit estimate for newly imported ElevenLabsOfficial accounts prior to live sync
        totalCreditsRemaining += 800_000;
      }
    }

    return {
      baseUrl: this.data.baseUrl,
      stockEndpointPath: this.data.stockEndpointPath,
      totalAccounts: accounts.length,
      activeAccounts,
      exhaustedAccounts,
      errorAccounts,
      totalCreditsRemaining,
      accounts,
    };
  }

  public updateConfig(baseUrl?: string, stockEndpointPath?: string): ElevenPoolSummary {
    if (typeof baseUrl === "string" && baseUrl.trim()) {
      const normalized = baseUrl.trim().replace(/\/+$/, "");
      if (!isSafeHttpsEndpoint(normalized)) {
        throw new Error("Base URL must be a valid public https:// domain.");
      }
      this.data.baseUrl = normalized;
    }
    if (typeof stockEndpointPath === "string" && stockEndpointPath.trim()) {
      const cleaned = stockEndpointPath.trim();
      if (!cleaned.startsWith("/")) {
        throw new Error("Stock endpoint path must start with '/'.");
      }
      this.data.stockEndpointPath = cleaned.slice(0, 120);
    }
    this.saveStore();
    return this.getSummary();
  }

  public bulkImport(rawText: string, defaultCredits = 800_000): { added: number; duplicates: number; total: number } {
    const existingPrints = new Set(this.data.accounts.map((a) => fingerprintKey(a.apiKey)));
    const lines = rawText
      .split(/\r?\n/)
      .flatMap((line) => {
        // If single line with commas and no label pairs, split by comma only if all tokens look like keys
        const t = line.trim();
        if (!t || t.startsWith("#")) return [];
        return [t];
      });

    let added = 0;
    let duplicates = 0;

    for (const line of lines) {
      if (this.data.accounts.length >= 200) break;
      let label = "";
      let apiKey = "";

      if (line.includes("|")) {
        const parts = line.split("|").map((p) => p.trim());
        label = parts[0] || "";
        apiKey = parts[1] || "";
      } else if (line.includes(",") && line.split(",").length === 2) {
        const parts = line.split(",").map((p) => p.trim());
        label = parts[0] || "";
        apiKey = parts[1] || "";
      } else if (line.includes("\t")) {
        const parts = line.split("\t").map((p) => p.trim());
        label = parts[0] || "";
        apiKey = parts[1] || "";
      } else {
        apiKey = line.trim();
      }

      if (!apiKey || apiKey.length < 8) continue;
      const fp = fingerprintKey(apiKey);
      if (existingPrints.has(fp)) {
        duplicates++;
        continue;
      }

      existingPrints.add(fp);
      const nextNum = this.data.accounts.length + 1;
      this.data.accounts.push({
        id: `acc_${Date.now().toString(36)}_${crypto.randomBytes(2).toString("hex")}`,
        label: (label || `Account #${String(nextNum).padStart(2, "0")}`).slice(0, 48),
        apiKey,
        status: "active",
        creditsRemaining: defaultCredits,
        creditsLimit: defaultCredits,
        requestsCount: 0,
        lastUsedAt: null,
        addedAt: Date.now(),
      });
      added++;
    }

    if (added > 0) this.saveStore();
    return { added, duplicates, total: this.data.accounts.length };
  }

  public removeAccount(id: string): boolean {
    const before = this.data.accounts.length;
    this.data.accounts = this.data.accounts.filter((a) => a.id !== id);
    if (this.data.accounts.length !== before) {
      this.saveStore();
      return true;
    }
    return false;
  }

  public clearExhausted(): number {
    const before = this.data.accounts.length;
    this.data.accounts = this.data.accounts.filter(
      (a) => a.status !== "exhausted" && a.status !== "error"
    );
    const removed = before - this.data.accounts.length;
    if (removed > 0) this.saveStore();
    return removed;
  }

  public resetAccount(id: string): boolean {
    const acc = this.data.accounts.find((a) => a.id === id);
    if (!acc) return false;
    acc.status = "active";
    acc.lastError = undefined;
    this.saveStore();
    return true;
  }

  private pickOrderedActiveAccounts(): StoredAccount[] {
    const eligible = this.data.accounts.filter(
      (a) => a.status === "active" || a.status === "low_credits"
    );
    // Prioritize highest known credits, then least recently used for even load distribution
    return [...eligible].sort((a, b) => {
      const ca = a.creditsRemaining ?? 800_000;
      const cb = b.creditsRemaining ?? 800_000;
      if (Math.abs(cb - ca) > 50_000) return cb - ca;
      return (a.lastUsedAt || 0) - (b.lastUsedAt || 0);
    });
  }

  public async syncAccountCredits(accountId?: string): Promise<ElevenPoolSummary> {
    const targets = accountId
      ? this.data.accounts.filter((a) => a.id === accountId)
      : this.data.accounts;

    const batchSize = 5;
    for (let i = 0; i < targets.length; i += batchSize) {
      const slice = targets.slice(i, i + batchSize);
      await Promise.all(
        slice.map(async (acc) => {
          const endpoints = [
            `${this.data.baseUrl}/v1/me`,
            `${this.data.baseUrl}/api/me`,
            `${this.data.baseUrl}/api/credits`,
            `${this.data.baseUrl}/v1/user/subscription`,
            `${this.data.baseUrl}/api/v1/user/subscription`,
          ];
          let lastErr = "";
          for (const url of endpoints) {
            const controller = new AbortController();
            const timer = setTimeout(() => controller.abort(), 12000);
            try {
              const res = await fetch(url, {
                headers: {
                  "xi-api-key": acc.apiKey,
                  Authorization: `Bearer ${acc.apiKey}`,
                  Accept: "application/json",
                  "User-Agent": BROWSER_UA,
                },
                signal: controller.signal,
              });
              clearTimeout(timer);
              if (res.status === 401 || res.status === 403) {
                acc.status = "error";
                acc.lastError = `Auth rejected (HTTP ${res.status})`;
                return;
              }
              if (!res.ok) {
                lastErr = `HTTP ${res.status}`;
                continue;
              }
              const json = (await res.json()) as Record<string, unknown>;
              const limit = Number(json.character_limit ?? json.credit_limit ?? json.limit ?? 0);
              const used = Number(json.character_count ?? json.credits_used ?? 0);
              const directRemaining = Number(
                json.credits ?? json.credits_left ?? json.remaining_credits ?? json.balance ?? NaN
              );
              let remaining: number | null = null;
              if (Number.isFinite(directRemaining)) {
                remaining = Math.max(0, Math.round(directRemaining));
              } else if (limit > 0) {
                remaining = Math.max(0, Math.round(limit - used));
              }
              if (remaining !== null) {
                acc.creditsRemaining = remaining;
                acc.creditsLimit = limit > 0 ? limit : Math.max(remaining, acc.creditsLimit || 800_000);
                acc.status =
                  remaining <= 500
                    ? "exhausted"
                    : remaining < 25_000
                    ? "low_credits"
                    : "active";
                acc.lastError = undefined;
                return;
              }
            } catch (err) {
              clearTimeout(timer);
              lastErr = err instanceof Error ? err.message : "Network error";
            }
          }
          if (lastErr) {
            acc.lastError = `Sync note: ${lastErr.slice(0, 70)}`;
          }
        })
      );
    }

    this.saveStore();
    return this.getSummary();
  }

  public getKnownVoices(): ElevenOfficialVoice[] {
    const base = this.cachedVoices.length > 0 ? this.cachedVoices : DEFAULT_ELEVEN_VOICES;
    return this.mergeVoicesWithClones(base);
  }

  private mergeVoicesWithClones(remoteVoices: ElevenOfficialVoice[]): ElevenOfficialVoice[] {
    const map = new Map<string, ElevenOfficialVoice>();
    // Cloned voices appear first for fast access
    for (const cv of this.data.clonedVoices || []) {
      map.set(cv.voiceId, { ...cv, category: cv.category || "cloned", isCloned: true });
    }
    for (const rv of remoteVoices) {
      const existing = map.get(rv.voiceId);
      const isCloned =
        existing?.isCloned ||
        rv.isCloned ||
        /cloned|generated|professional|custom/i.test(rv.category || "");
      map.set(rv.voiceId, {
        ...existing,
        ...rv,
        isCloned,
      });
    }
    return Array.from(map.values());
  }

  public async fetchVoices(forceRefresh = false): Promise<ElevenOfficialVoice[]> {
    if (!forceRefresh && this.cachedVoices.length > 0 && Date.now() - this.voicesFetchedAt < 300_000) {
      return this.mergeVoicesWithClones(this.cachedVoices);
    }
    const candidates = this.pickOrderedActiveAccounts();
    for (const acc of candidates.slice(0, 4)) {
      const endpoints = [
        `${this.data.baseUrl}/v1/voices`,
        `${this.data.baseUrl}/api/v1/voices`,
        `${this.data.baseUrl}/api/voices`,
      ];
      for (const url of endpoints) {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 14000);
        try {
          const res = await fetch(url, {
            headers: {
              "xi-api-key": acc.apiKey,
              Authorization: `Bearer ${acc.apiKey}`,
              Accept: "application/json",
              "User-Agent": BROWSER_UA,
            },
            signal: controller.signal,
          });
          clearTimeout(timer);
          if (!res.ok) continue;
          const json = (await res.json()) as {
            voices?: Array<{
              voice_id?: string;
              el_voice_id?: string;
              id?: string;
              name?: string;
              category?: string;
              description?: string;
              accent?: string;
              gender?: string;
              lang_name?: string;
              language?: string;
              labels?: Record<string, string>;
              preview_url?: string;
              preview?: string;
              is_cloned?: boolean;
              source?: string;
            }>;
          };
          const mapped: ElevenOfficialVoice[] = (json.voices || [])
            .filter((v) => (v.voice_id || v.el_voice_id || v.id) && v.name)
            .map((v) => {
              const accentStr = [v.accent || v.labels?.accent, v.lang_name || v.labels?.language]
                .filter(Boolean)
                .map((s) => String(s).trim())
                .filter((s, idx, arr) => arr.findIndex((x) => x.toLowerCase() === s.toLowerCase()) === idx)
                .join(" · ");
              return {
                voiceId: String(v.voice_id || v.el_voice_id || v.id),
                name: String(v.name),
                category: String(v.category || "premade"),
                accent: accentStr,
                gender: String(v.gender || v.labels?.gender || ""),
                description: String(v.description || v.labels?.description || v.labels?.use_case || ""),
                previewUrl: String(v.preview_url || v.preview || ""),
                isCloned: Boolean(
                  v.is_cloned ||
                    v.source === "clone" ||
                    /cloned|custom|generated/i.test(String(v.category || ""))
                ),
              };
            });
          if (mapped.length > 0) {
            this.cachedVoices = mapped;
            this.voicesFetchedAt = Date.now();
            return this.mergeVoicesWithClones(mapped);
          }
        } catch {
          clearTimeout(timer);
        }
      }
    }
    return this.mergeVoicesWithClones(DEFAULT_ELEVEN_VOICES);
  }

  public async downloadAudioToFile(audioUrl: string, destPath: string): Promise<number> {
    if (!/^https:\/\//i.test(audioUrl)) {
      throw new Error("Audio URL must use https://");
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 45000);
    try {
      const res = await fetch(audioUrl, {
        headers: { "User-Agent": BROWSER_UA, Accept: "audio/*,*/*;q=0.8" },
        signal: controller.signal,
      });
      clearTimeout(timer);
      if (!res.ok) {
        throw new Error(`Audio download failed (HTTP ${res.status})`);
      }
      const buf = Buffer.from(await res.arrayBuffer());
      if (buf.length < 500) {
        throw new Error("Downloaded audio file was empty or too small.");
      }
      fs.writeFileSync(destPath, buf);
      return buf.length;
    } catch (err) {
      clearTimeout(timer);
      throw err;
    }
  }

  private async pollTtsTask(acc: StoredAccount, taskId: string): Promise<{ audioUrl: string; creditsLeft?: number }> {
    const deadline = Date.now() + 150_000;
    const resultUrl = `${this.data.baseUrl}/v1/tts/result/${encodeURIComponent(taskId)}`;
    while (Date.now() < deadline) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 15000);
      try {
        const res = await fetch(resultUrl, {
          headers: {
            "xi-api-key": acc.apiKey,
            Authorization: `Bearer ${acc.apiKey}`,
            Accept: "application/json",
            "User-Agent": BROWSER_UA,
          },
          signal: controller.signal,
        });
        clearTimeout(timer);
        if (res.ok) {
          const json = (await res.json()) as Record<string, unknown>;
          const audioUrl = String(json.audio_url || json.direct_url || json.url || "").trim();
          const status = String(json.status || "").toLowerCase();
          const creditsLeft = Number(json.credits_left ?? NaN);
          if (audioUrl && /^https:\/\//i.test(audioUrl)) {
            return {
              audioUrl,
              creditsLeft: Number.isFinite(creditsLeft) ? creditsLeft : undefined,
            };
          }
          if (status === "failed" || status === "error") {
            throw new Error(String(json.error || "TTS task failed on server."));
          }
        }
      } catch (err) {
        clearTimeout(timer);
        if (err instanceof Error && /failed on server/i.test(err.message)) throw err;
      }
      await new Promise((r) => setTimeout(r, 1500));
    }
    throw new Error("Timed out waiting for ElevenLabsOfficial TTS task audio.");
  }

  public async cloneVoice(opts: {
    name: string;
    description?: string;
    accent?: string;
    audioUrl?: string;
    files: Array<{ filePath: string; originalName: string; mimeType: string; publicUrl?: string }>;
  }): Promise<{
    voice: ElevenOfficialVoice;
    accountUsed: string;
    voices: ElevenOfficialVoice[];
  }> {
    const cleanName = opts.name.trim().slice(0, 64);
    if (!cleanName) {
      throw new Error("Voice name is required.");
    }
    const candidateAudioUrl =
      (opts.audioUrl && /^https?:\/\//i.test(opts.audioUrl.trim()) ? opts.audioUrl.trim() : "") ||
      opts.files.find((f) => f.publicUrl && /^https:\/\//i.test(f.publicUrl))?.publicUrl ||
      "";

    if (!candidateAudioUrl && (!opts.files || opts.files.length === 0)) {
      throw new Error("Upload an audio sample (MP3, WAV, or M4A) or provide a direct audio URL to clone a voice.");
    }

    const ordered = this.pickOrderedActiveAccounts();
    if (ordered.length === 0) {
      throw new Error(
        "No active ElevenLabsOfficial accounts in pool. Add your account API keys in Accounts & Pool first."
      );
    }

    let lastErr = "Voice clone request failed";

    for (const acc of ordered.slice(0, 5)) {
      // 1) Native ElevenLabsOfficial /v1/clone JSON endpoint (expects audio_url)
      if (candidateAudioUrl) {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 45000);
        try {
          const res = await fetch(`${this.data.baseUrl}/v1/clone`, {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "xi-api-key": acc.apiKey,
              Authorization: `Bearer ${acc.apiKey}`,
              "User-Agent": BROWSER_UA,
            },
            body: JSON.stringify({
              name: cleanName,
              audio_url: candidateAudioUrl,
              description: opts.description?.trim().slice(0, 240) || undefined,
              accent: opts.accent?.trim().slice(0, 40) || undefined,
            }),
            signal: controller.signal,
          });
          clearTimeout(timer);

          if (res.status === 402 || res.status === 429) {
            acc.status = "exhausted";
            acc.lastError = `Quota/slot limit reached (HTTP ${res.status})`;
            this.saveStore();
            continue;
          }
          if (res.status === 401 || res.status === 403) {
            acc.status = "error";
            acc.lastError = `Key rejected (HTTP ${res.status})`;
            this.saveStore();
            continue;
          }
          if (res.ok) {
            const json = (await res.json()) as Record<string, unknown>;
            const newId = String(json.voice_id || json.el_voice_id || json.id || "").trim();
            if (newId) {
              const clonedVoice: ElevenOfficialVoice = {
                voiceId: newId,
                name: cleanName,
                category: "cloned",
                accent: opts.accent?.trim() || "Custom Clone",
                description: opts.description?.trim() || "Instant cloned voice",
                previewUrl: candidateAudioUrl,
                isCloned: true,
              };
              this.data.clonedVoices = [
                clonedVoice,
                ...(this.data.clonedVoices || []).filter((v) => v.voiceId !== newId),
              ];
              acc.requestsCount += 1;
              acc.lastUsedAt = Date.now();
              this.saveStore();
              this.voicesFetchedAt = 0;
              const voices = await this.fetchVoices(true);
              return { voice: clonedVoice, accountUsed: acc.label, voices };
            }
          } else if (res.status !== 404 && res.status !== 405) {
            const bodyTxt = await res.text().catch(() => "");
            lastErr = `HTTP ${res.status}: ${bodyTxt.slice(0, 160)}`;
          }
        } catch (err) {
          clearTimeout(timer);
          lastErr = err instanceof Error ? err.message : String(err);
        }
      }

      // 2) Standard ElevenLabs multipart fallback (/v1/voices/add) for compatible providers
      if (opts.files.length > 0) {
        const endpoints = [
          `${this.data.baseUrl}/v1/voices/add`,
          `${this.data.baseUrl}/api/v1/voices/add`,
        ];

        for (const url of endpoints) {
          const form = new FormData();
          form.append("name", cleanName);
          if (opts.description?.trim()) {
            form.append("description", opts.description.trim().slice(0, 240));
          }
          if (opts.accent?.trim()) {
            form.append("labels", JSON.stringify({ accent: opts.accent.trim().slice(0, 40) }));
          }
          form.append("remove_background_noise", "true");

          for (const f of opts.files) {
            const buf = fs.readFileSync(f.filePath);
            const blob = new Blob([buf], { type: f.mimeType || "audio/mpeg" });
            form.append("files", blob, f.originalName || "sample.mp3");
          }

          const controller = new AbortController();
          const timer = setTimeout(() => controller.abort(), 45000);
          try {
            const res = await fetch(url, {
              method: "POST",
              headers: {
                "xi-api-key": acc.apiKey,
                Authorization: `Bearer ${acc.apiKey}`,
                "User-Agent": BROWSER_UA,
              },
              body: form,
              signal: controller.signal,
            });
            clearTimeout(timer);

            if (res.status === 402 || res.status === 429) {
              acc.status = "exhausted";
              acc.lastError = `Quota/slot limit reached (HTTP ${res.status})`;
              this.saveStore();
              break;
            }
            if (res.status === 401 || res.status === 403) {
              acc.status = "error";
              acc.lastError = `Key rejected (HTTP ${res.status})`;
              this.saveStore();
              break;
            }
            if (!res.ok) {
              if (res.status !== 404 && res.status !== 405) {
                const bodyTxt = await res.text().catch(() => "");
                lastErr = `HTTP ${res.status}: ${bodyTxt.slice(0, 140)}`;
              }
              continue;
            }

            const json = (await res.json()) as Record<string, unknown>;
            const newId = String(json.voice_id || json.id || "").trim();
            if (!newId) {
              lastErr = "Voice clone endpoint did not return a voice_id.";
              continue;
            }

            const clonedVoice: ElevenOfficialVoice = {
              voiceId: newId,
              name: cleanName,
              category: "cloned",
              accent: opts.accent?.trim() || "Custom Clone",
              description: opts.description?.trim() || "Instant cloned voice",
              isCloned: true,
            };

            this.data.clonedVoices = [
              clonedVoice,
              ...(this.data.clonedVoices || []).filter((v) => v.voiceId !== newId),
            ];
            acc.requestsCount += 1;
            acc.lastUsedAt = Date.now();
            this.saveStore();
            this.voicesFetchedAt = 0;

            const voices = await this.fetchVoices(true);
            return { voice: clonedVoice, accountUsed: acc.label, voices };
          } catch (err) {
            clearTimeout(timer);
            lastErr = err instanceof Error ? err.message : String(err);
          }
        }
      }
    }

    throw new Error(`Could not clone voice on ElevenLabsOfficial: ${lastErr}`);
  }

  public async deleteVoice(voiceId: string): Promise<ElevenOfficialVoice[]> {
    const cleanId = voiceId.trim();
    if (!cleanId) throw new Error("Voice ID is required.");

    const ordered = this.pickOrderedActiveAccounts();
    for (const acc of ordered.slice(0, 2)) {
      const endpoints = [
        `${this.data.baseUrl}/v1/voices/${encodeURIComponent(cleanId)}`,
        `${this.data.baseUrl}/api/v1/voices/${encodeURIComponent(cleanId)}`,
      ];
      for (const url of endpoints) {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 10000);
        try {
          const res = await fetch(url, {
            method: "DELETE",
            headers: {
              "xi-api-key": acc.apiKey,
              Authorization: `Bearer ${acc.apiKey}`,
              "User-Agent": BROWSER_UA,
            },
            signal: controller.signal,
          });
          clearTimeout(timer);
          if (res.ok) break;
        } catch {
          clearTimeout(timer);
        }
      }
    }

    this.data.clonedVoices = (this.data.clonedVoices || []).filter((v) => v.voiceId !== cleanId);
    this.cachedVoices = this.cachedVoices.filter((v) => v.voiceId !== cleanId);
    this.saveStore();
    return this.getKnownVoices();
  }

  public async generateSpeechMp3(opts: {
    text: string;
    voiceId: string;
    modelId?: string;
    outPath: string;
    customAccountToken?: string;
    onLog?: (msg: string) => void;
    onProgress?: (cur: number, total: number) => void;
  }): Promise<{ filePath: string; accountUsed: string }> {
    const chunks = splitScriptForEleven(opts.text, 1800);
    if (chunks.length === 0) throw new Error("Script is empty.");

    const customToken = String(opts.customAccountToken || "").trim();
    const isCustomAccount = customToken.length > 0;
    const customAccountObj: StoredAccount | null = isCustomAccount
      ? {
          id: "personal_guest_key",
          label: "Personal Account (Own Credits)",
          apiKey: customToken,
          status: "active",
          creditsRemaining: null,
          creditsLimit: null,
          requestsCount: 0,
          lastUsedAt: Date.now(),
          addedAt: Date.now(),
        }
      : null;

    const tmpDir = path.join(path.dirname(opts.outPath), `elo_tts_${Date.now()}_${crypto.randomBytes(2).toString("hex")}`);
    fs.mkdirSync(tmpDir, { recursive: true });
    const partFiles: string[] = [];
    let lastAccountLabel = "";

    // Build smart voice ID candidates: requested ID, EL:-prefixed/stripped twin, plus first synced account voice as safety fallback
    const rawVoice = String(opts.voiceId || "").trim();
    const voiceCandidates: string[] = [];
    const pushUniqueVoice = (v?: string) => {
      const clean = String(v || "").trim();
      if (clean && !voiceCandidates.includes(clean)) voiceCandidates.push(clean);
    };
    pushUniqueVoice(rawVoice);
    if (rawVoice && !rawVoice.includes(":")) {
      pushUniqueVoice(`EL:${rawVoice}`);
    } else if (rawVoice.startsWith("EL:")) {
      pushUniqueVoice(rawVoice.slice(3));
    }
    if (this.cachedVoices.length === 0) {
      await this.fetchVoices(false).catch(() => {});
    }
    if (this.cachedVoices[0]?.voiceId) {
      pushUniqueVoice(this.cachedVoices[0].voiceId);
    }

    try {
      for (let i = 0; i < chunks.length; i++) {
        const chunkText = chunks[i];
        const ordered =
          isCustomAccount && customAccountObj
            ? [customAccountObj]
            : this.pickOrderedActiveAccounts();
        if (ordered.length === 0) {
          throw new Error(
            "No active ElevenLabsOfficial accounts left in the pool. Add more accounts or paste your personal ElevenLabsOfficial API Key in Story Studio."
          );
        }

        let chunkSuccess = false;
        let lastErr = "TTS request failed";

        await this.acquireTtsSlot();
        try {
          for (const acc of ordered) {
            const attempts: Array<{ url: string; body: Record<string, unknown>; accept: string; voiceUsed: string }> = [];
            for (const vId of voiceCandidates) {
              attempts.push({
                url: `${this.data.baseUrl}/v1/tts`,
                body: { text: chunkText, voice_id: vId, engine: "elpro" },
                accept: "application/json, audio/mpeg",
                voiceUsed: vId,
              });
              attempts.push({
                url: `${this.data.baseUrl}/v1/tts`,
                body: { text: chunkText, voice_id: vId, engine: "el" },
                accept: "application/json, audio/mpeg",
                voiceUsed: vId,
              });
            }
            if (rawVoice) {
              attempts.push({
                url: `${this.data.baseUrl}/v1/text-to-speech/${encodeURIComponent(rawVoice.replace(/^EL:/, ""))}`,
                body: {
                  text: chunkText,
                  model_id: opts.modelId || "eleven_multilingual_v2",
                  voice_settings: { stability: 0.48, similarity_boost: 0.78 },
                },
                accept: "audio/mpeg",
                voiceUsed: rawVoice,
              });
            }

            for (const attempt of attempts) {
              const controller = new AbortController();
              const timer = setTimeout(() => controller.abort(), 90000);
              try {
                const res = await fetch(attempt.url, {
                  method: "POST",
                  headers: {
                    "Content-Type": "application/json",
                    Accept: attempt.accept,
                    "xi-api-key": acc.apiKey,
                    Authorization: `Bearer ${acc.apiKey}`,
                    "User-Agent": BROWSER_UA,
                  },
                  body: JSON.stringify(attempt.body),
                  signal: controller.signal,
                });
                clearTimeout(timer);

                if (res.status === 402) {
                  acc.status = "exhausted";
                  acc.creditsRemaining = 0;
                  acc.lastError = `Credits exhausted (HTTP 402)`;
                  lastErr = isCustomAccount
                    ? "Your personal ElevenLabsOfficial account has run out of credits (HTTP 402). Please paste a fresh key with available credits."
                    : `Account "${acc.label}" credits exhausted (HTTP 402)`;
                  if (!isCustomAccount) {
                    opts.onLog?.(`Account "${acc.label}" credits exhausted — rotating to next pool account...`);
                    this.saveStore();
                  }
                  break;
                }
                if (res.status === 429) {
                  const bodyTxt = await res.text().catch(() => "");
                  if (/credit|quota|balance|insufficient/i.test(bodyTxt)) {
                    acc.status = "exhausted";
                    acc.creditsRemaining = 0;
                    acc.lastError = `Credits/quota reached (HTTP 429)`;
                    lastErr = isCustomAccount
                      ? "Your personal ElevenLabsOfficial account has reached its credit quota (HTTP 429). Please paste a new key."
                      : `Account "${acc.label}" quota reached (HTTP 429)`;
                    if (!isCustomAccount) {
                      opts.onLog?.(`Account "${acc.label}" quota reached — rotating to next pool account...`);
                      this.saveStore();
                    }
                    break;
                  }
                  // Transient concurrency rate-limit when running 5 videos at once — brief backoff & retry
                  lastErr = `Rate limited (HTTP 429), retrying...`;
                  await new Promise((r) => setTimeout(r, 1800));
                  continue;
                }
                if (res.status === 401) {
                  acc.status = "error";
                  acc.lastError = `Invalid key (HTTP 401)`;
                  lastErr = isCustomAccount
                    ? "Your personal ElevenLabsOfficial API Key was rejected (HTTP 401 Invalid Key). Please check and paste a valid key."
                    : `Invalid key (HTTP 401)`;
                  if (!isCustomAccount) {
                    opts.onLog?.(`Account "${acc.label}" rejected — rotating to next pool account...`);
                    this.saveStore();
                  }
                  break;
                }
                if (res.status === 403) {
                  const bodyTxt = await res.text().catch(() => "");
                  if (attempt.body.engine === "elpro" && /plan|pro|unlock|engine/i.test(bodyTxt)) {
                    lastErr = `elpro unavailable on this plan, falling back to el`;
                    continue;
                  }
                  acc.status = "error";
                  acc.lastError = `Access denied (HTTP 403)`;
                  lastErr = isCustomAccount
                    ? "Your personal ElevenLabsOfficial API Key was denied access (HTTP 403). Please check your key."
                    : `Access denied (HTTP 403)`;
                  if (!isCustomAccount) {
                    opts.onLog?.(`Account "${acc.label}" rejected — rotating to next pool account...`);
                    this.saveStore();
                  }
                  break;
                }
                if (!res.ok) {
                  const bodyTxt = await res.text().catch(() => "");
                  lastErr = `HTTP ${res.status}: ${bodyTxt.slice(0, 120)}`;
                  if (/quota|credit|insufficient|limit/i.test(bodyTxt)) {
                    acc.status = "exhausted";
                    acc.creditsRemaining = 0;
                    acc.lastError = "Insufficient credits";
                    if (!isCustomAccount) this.saveStore();
                    break;
                  }
                  continue;
                }

                const ct = (res.headers.get("content-type") || "").toLowerCase();
                const partPath = path.join(tmpDir, `part_${String(i).padStart(3, "0")}.mp3`);
                let liveCreditsLeft: number | undefined;

                if (ct.includes("application/json")) {
                  const json = (await res.json()) as Record<string, unknown>;
                  const parsedCredits = Number(json.credits_left ?? json.credits ?? NaN);
                  if (Number.isFinite(parsedCredits)) liveCreditsLeft = Math.max(0, Math.round(parsedCredits));

                  let audioUrl = String(json.direct_url || json.audio_url || json.url || "").trim();
                  const taskId = String(json.task_id || json.id || "").trim();

                  if (!audioUrl && taskId) {
                    const polled = await this.pollTtsTask(acc, taskId);
                    audioUrl = polled.audioUrl;
                    if (polled.creditsLeft !== undefined) liveCreditsLeft = polled.creditsLeft;
                  }

                  if (!audioUrl || !/^https:\/\//i.test(audioUrl)) {
                    lastErr = `TTS JSON response did not include an audio URL: ${JSON.stringify(json).slice(0, 140)}`;
                    continue;
                  }

                  await this.downloadAudioToFile(audioUrl, partPath);
                } else {
                  const buf = Buffer.from(await res.arrayBuffer());
                  if (buf.length < 500) {
                    lastErr = "Received empty audio payload";
                    continue;
                  }
                  fs.writeFileSync(partPath, buf);
                }

                if (attempt.voiceUsed !== rawVoice && i === 0) {
                  opts.onLog?.(`Matched live ElevenLabsOfficial voice ID: ${attempt.voiceUsed}`);
                }

                partFiles.push(partPath);
                acc.requestsCount += 1;
                acc.lastUsedAt = Date.now();
                if (!isCustomAccount) {
                  if (liveCreditsLeft !== undefined) {
                    acc.creditsRemaining = liveCreditsLeft;
                    if (acc.creditsLimit === null || liveCreditsLeft > acc.creditsLimit) {
                      acc.creditsLimit = Math.max(liveCreditsLeft, acc.creditsLimit || 800_000);
                    }
                    acc.status = liveCreditsLeft <= 500 ? "exhausted" : liveCreditsLeft < 25_000 ? "low_credits" : "active";
                  } else if (typeof acc.creditsRemaining === "number") {
                    acc.creditsRemaining = Math.max(0, acc.creditsRemaining - chunkText.length);
                    if (acc.creditsRemaining < 25_000) acc.status = "low_credits";
                  }
                  acc.lastError = undefined;
                  this.saveStore();
                } else if (liveCreditsLeft !== undefined) {
                  opts.onLog?.(`Personal ElevenLabsOfficial account remaining credits: ${liveCreditsLeft.toLocaleString("en-US")}`);
                }
                lastAccountLabel = acc.label;
                chunkSuccess = true;
                break;
              } catch (err) {
                clearTimeout(timer);
                lastErr = err instanceof Error ? err.message : String(err);
              }
            }
            if (chunkSuccess) break;
          }
        } finally {
          this.releaseTtsSlot();
        }

        if (!chunkSuccess) {
          throw new Error(`ElevenLabsOfficial TTS failed across active accounts: ${lastErr}`);
        }
        opts.onProgress?.(i + 1, chunks.length);
      }

      if (partFiles.length === 1) {
        fs.copyFileSync(partFiles[0], opts.outPath);
      } else {
        const listFile = path.join(tmpDir, "concat.txt");
        fs.writeFileSync(
          listFile,
          partFiles.map((p) => `file '${p.replace(/\\/g, "/").replace(/'/g, "'\\''")}'`).join("\n"),
          "utf-8"
        );
        await execFileAsync(
          "ffmpeg",
          [
            "-y",
            "-v",
            "error",
            "-f",
            "concat",
            "-safe",
            "0",
            "-i",
            listFile,
            "-c:a",
            "libmp3lame",
            "-q:a",
            "2",
            opts.outPath,
          ],
          { timeout: 120000 }
        );
      }

      return { filePath: opts.outPath, accountUsed: lastAccountLabel };
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  }

  public async downloadStockFromSource(opts: {
    source: "artgrid" | "artlist" | "mixkit" | "storyblocks";
    urls: string[];
    stockDir: string;
  }): Promise<{
    downloaded: Array<{ name: string; url: string; source: string; width: number; height: number }>;
    errors: string[];
  }> {
    const cleanUrls = opts.urls
      .map((u) => u.trim())
      .filter((u) => /^https?:\/\//i.test(u))
      .slice(0, 10);

    if (cleanUrls.length === 0) {
      throw new Error("Please enter at least one valid stock video URL.");
    }

    const downloaded: Array<{ name: string; url: string; source: string; width: number; height: number }> = [];
    const errors: string[] = [];

    for (const targetUrl of cleanUrls) {
      try {
        // Direct Mixkit public video page extraction (works immediately even without paid credit spend!)
        if (opts.source === "mixkit" && /mixkit\.co/i.test(targetUrl)) {
          const directMp4 = await this.tryExtractMixkitDirectMp4(targetUrl);
          if (directMp4) {
            const fname = `mixkit_${Date.now().toString(36)}_${crypto.randomBytes(2).toString("hex")}.mp4`;
            const dest = path.join(opts.stockDir, fname);
            const info = await downloadAndVerifyVideo(directMp4, dest);
            downloaded.push({
              name: fname,
              url: `/api/media/stock/${encodeURIComponent(fname)}`,
              source: "Mixkit",
              width: info.width,
              height: info.height,
            });
            continue;
          }
        }

        // Route through ElevenLabsOfficial account pool with automatic credit rotation
        const ordered = this.pickOrderedActiveAccounts();
        if (ordered.length === 0) {
          throw new Error(
            "No active ElevenLabsOfficial accounts in pool. Add your account API keys in Accounts & Pool first."
          );
        }

        const creditCost =
          opts.source === "mixkit"
            ? cleanUrls.length > 1
              ? 200
              : 100
            : cleanUrls.length > 1
            ? 1000
            : 500;

        let success = false;
        let lastErr = "ElevenLabsOfficial stock endpoint did not return a downloadable MP4";

        for (const acc of ordered) {
          const candidatePaths = Array.from(
            new Set([
              this.data.stockEndpointPath,
              "/api/stock/download",
              "/api/v1/stock/download",
              "/api/stock-videos/download",
            ])
          );

          for (const epPath of candidatePaths) {
            const apiUrl = `${this.data.baseUrl}${epPath}`;
            const controller = new AbortController();
            const timer = setTimeout(() => controller.abort(), 45000);
            try {
              const res = await fetch(apiUrl, {
                method: "POST",
                headers: {
                  "Content-Type": "application/json",
                  "xi-api-key": acc.apiKey,
                  Authorization: `Bearer ${acc.apiKey}`,
                  "User-Agent": BROWSER_UA,
                },
                body: JSON.stringify({
                  source: opts.source,
                  provider: opts.source,
                  url: targetUrl,
                  mode: cleanUrls.length > 1 ? "multi" : "single",
                }),
                signal: controller.signal,
              });
              clearTimeout(timer);

              if (res.status === 402 || res.status === 429) {
                acc.status = "exhausted";
                acc.creditsRemaining = 0;
                acc.lastError = `Credits exhausted (HTTP ${res.status})`;
                this.saveStore();
                break;
              }
              if (res.status === 401 || res.status === 403) {
                acc.status = "error";
                acc.lastError = `Key rejected (HTTP ${res.status})`;
                this.saveStore();
                break;
              }
              if (!res.ok) {
                lastErr = `HTTP ${res.status} from ${epPath}`;
                continue;
              }

              const ctype = (res.headers.get("content-type") || "").toLowerCase();
              const fname = `${opts.source}_${Date.now().toString(36)}_${crypto
                .randomBytes(2)
                .toString("hex")}.mp4`;
              const dest = path.join(opts.stockDir, fname);

              if (ctype.includes("video/") || ctype.includes("octet-stream")) {
                const buf = Buffer.from(await res.arrayBuffer());
                fs.writeFileSync(dest, buf);
                const check = await verifyVideoFile(dest);
                if (!check.valid) {
                  fs.rmSync(dest, { force: true });
                  lastErr = "Returned stream was not a valid MP4 video";
                  continue;
                }
                downloaded.push({
                  name: fname,
                  url: `/api/media/stock/${encodeURIComponent(fname)}`,
                  source: opts.source,
                  width: check.width,
                  height: check.height,
                });
              } else {
                const json = (await res.json()) as Record<string, unknown>;
                const dlUrl = String(
                  json.download_url || json.downloadUrl || json.video_url || json.url || ""
                );
                if (!dlUrl) {
                  lastErr = String(json.error || json.message || "No download URL in response");
                  continue;
                }
                const info = await downloadAndVerifyVideo(dlUrl, dest);
                downloaded.push({
                  name: fname,
                  url: `/api/media/stock/${encodeURIComponent(fname)}`,
                  source: opts.source,
                  width: info.width,
                  height: info.height,
                });
              }

              acc.requestsCount += 1;
              acc.lastUsedAt = Date.now();
              if (typeof acc.creditsRemaining === "number") {
                acc.creditsRemaining = Math.max(0, acc.creditsRemaining - creditCost);
              }
              this.saveStore();
              success = true;
              break;
            } catch (err) {
              clearTimeout(timer);
              lastErr = err instanceof Error ? err.message : String(err);
            }
          }
          if (success) break;
        }

        if (!success) {
          errors.push(`${targetUrl.slice(0, 60)} — ${lastErr}`);
        }
      } catch (err) {
        errors.push(`${targetUrl.slice(0, 60)} — ${err instanceof Error ? err.message : "Failed"}`);
      }
    }

    return { downloaded, errors };
  }

  private async tryExtractMixkitDirectMp4(pageUrl: string): Promise<string | null> {
    if (!isAllowedMediaUrl(pageUrl)) return null;
    try {
      const parsed = new URL(pageUrl);
      const host = parsed.hostname.toLowerCase();
      if (host !== "mixkit.co" && !host.endsWith(".mixkit.co")) return null;
    } catch {
      return null;
    }
    if (pageUrl.endsWith(".mp4")) return pageUrl;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 12000);
    try {
      const res = await fetch(pageUrl, {
        headers: { "User-Agent": BROWSER_UA },
        signal: controller.signal,
      });
      clearTimeout(timer);
      if (!res.ok) return null;
      const html = await res.text();
      const match = html.match(/https:\/\/assets\.mixkit\.co\/videos\/[^"'\s]+\.mp4/i);
      return match ? match[0] : null;
    } catch {
      clearTimeout(timer);
      return null;
    }
  }

  public async discoverPremiumStockUrls(
    source: PremiumStockSource,
    query: string,
    limit = 6
  ): Promise<DiscoveredStockClip[]> {
    const cleanQuery = query
      .replace(/[^a-zA-Z0-9\s-]/g, " ")
      .replace(/\s+/g, " ")
      .trim();
    if (!cleanQuery) return [];

    const maxItems = Math.max(1, Math.min(12, limit));
    const slug = cleanQuery.toLowerCase().replace(/\s+/g, "-");
    const firstWord = slug.split("-")[0] || slug;
    const encoded = encodeURIComponent(cleanQuery);

    const searchUrls: string[] = [];
    if (source === "mixkit") {
      searchUrls.push(
        `https://mixkit.co/free-stock-video/${encodeURIComponent(slug)}/`,
        `https://mixkit.co/free-stock-video/discover/${encodeURIComponent(slug)}/`
      );
      if (firstWord !== slug) {
        searchUrls.push(`https://mixkit.co/free-stock-video/${encodeURIComponent(firstWord)}/`);
      }
    } else if (source === "artgrid") {
      searchUrls.push(`https://artgrid.io/search?term=${encoded}`);
    } else if (source === "artlist") {
      searchUrls.push(`https://artlist.io/stock-footage/search?terms=${encoded}`);
    } else if (source === "storyblocks") {
      searchUrls.push(`https://www.storyblocks.com/video/search/${encodeURIComponent(slug)}`);
    }

    const seen = new Set<string>();
    const results: DiscoveredStockClip[] = [];

    for (const searchUrl of searchUrls) {
      if (results.length >= maxItems) break;
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 14000);
      try {
        const res = await fetch(searchUrl, {
          headers: {
            "User-Agent": BROWSER_UA,
            Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
            "Accept-Language": "en-US,en;q=0.9",
          },
          signal: controller.signal,
        });
        clearTimeout(timer);
        if (!res.ok) continue;
        const html = await res.text();

        if (source === "mixkit") {
          // 1) Direct HD/Preview MP4 streams hosted on assets.mixkit.co
          const mp4Matches = html.matchAll(
            /https:\/\/assets\.mixkit\.co\/videos\/[0-9]+\/[0-9]+-(?:720|1080|medium|small)\.mp4/gi
          );
          for (const m of mp4Matches) {
            const mp4Url = m[0];
            const idMatch = mp4Url.match(/\/videos\/([0-9]+)\//);
            const clipKey = idMatch ? idMatch[1] : mp4Url;
            if (seen.has(clipKey)) continue;
            seen.add(clipKey);
            results.push({
              source: "mixkit",
              title: `Mixkit ${cleanQuery} #${clipKey}`,
              pageUrl: `https://mixkit.co/free-stock-video/${slug}/`,
              directMp4Url: mp4Url,
            });
            if (results.length >= maxItems) break;
          }

          // 2) Fallback: any assets.mixkit.co/videos/...mp4 URL
          if (results.length < maxItems) {
            const anyMp4 = html.matchAll(/https:\/\/assets\.mixkit\.co\/videos\/[^"'\s<>]+\.mp4/gi);
            for (const m of anyMp4) {
              const mp4Url = m[0];
              if (seen.has(mp4Url)) continue;
              seen.add(mp4Url);
              results.push({
                source: "mixkit",
                title: `Mixkit ${cleanQuery} (${results.length + 1})`,
                pageUrl: searchUrl,
                directMp4Url: mp4Url,
              });
              if (results.length >= maxItems) break;
            }
          }
        } else if (source === "artgrid") {
          const matches = html.matchAll(/(?:https:\/\/artgrid\.io)?(\/clip\/[0-9]+\/[a-zA-Z0-9_-]+)/g);
          for (const m of matches) {
            const fullUrl = `https://artgrid.io${m[1]}`;
            if (seen.has(fullUrl)) continue;
            seen.add(fullUrl);
            const titleSlug = m[1].split("/").pop()?.replace(/[-_]+/g, " ") || cleanQuery;
            results.push({
              source: "artgrid",
              title: `Artgrid: ${titleSlug}`,
              pageUrl: fullUrl,
            });
            if (results.length >= maxItems) break;
          }
        } else if (source === "artlist") {
          const matches = html.matchAll(
            /(?:https:\/\/artlist\.io)?(\/stock-footage\/clip\/[a-zA-Z0-9_-]+\/[0-9]+)/g
          );
          for (const m of matches) {
            const fullUrl = `https://artlist.io${m[1]}`;
            if (seen.has(fullUrl)) continue;
            seen.add(fullUrl);
            const parts = m[1].split("/");
            const titleSlug = (parts[3] || cleanQuery).replace(/[-_]+/g, " ");
            results.push({
              source: "artlist",
              title: `Artlist: ${titleSlug}`,
              pageUrl: fullUrl,
            });
            if (results.length >= maxItems) break;
          }
        } else if (source === "storyblocks") {
          const matches = html.matchAll(
            /(?:https:\/\/www\.storyblocks\.com)?(\/video\/stock\/[a-zA-Z0-9_-]+-[a-zA-Z0-9]+)/g
          );
          for (const m of matches) {
            const fullUrl = `https://www.storyblocks.com${m[1]}`;
            if (seen.has(fullUrl)) continue;
            seen.add(fullUrl);
            const titleSlug = m[1].replace(/^\/video\/stock\//, "").replace(/[-_]+/g, " ");
            results.push({
              source: "storyblocks",
              title: `Storyblocks: ${titleSlug.slice(0, 60)}`,
              pageUrl: fullUrl,
            });
            if (results.length >= maxItems) break;
          }
        }
      } catch {
        clearTimeout(timer);
      }
    }

    return results;
  }

  public async crawlAndDownloadStock(opts: {
    source: PremiumStockSource;
    query: string;
    limit?: number;
    stockDir: string;
  }): Promise<{
    source: PremiumStockSource;
    query: string;
    discovered: DiscoveredStockClip[];
    downloaded: Array<{ name: string; url: string; source: string; width: number; height: number }>;
    errors: string[];
  }> {
    const limit = Math.max(1, Math.min(5, Number(opts.limit) || 2));
    const discovered = await this.discoverPremiumStockUrls(opts.source, opts.query, limit + 3);
    if (discovered.length === 0) {
      return {
        source: opts.source,
        query: opts.query,
        discovered: [],
        downloaded: [],
        errors: [
          `No public clip links were exposed by ${opts.source} search for "${opts.query}". Try another English keyword or paste clip URLs directly.`,
        ],
      };
    }

    const downloaded: Array<{ name: string; url: string; source: string; width: number; height: number }> = [];
    const errors: string[] = [];

    if (opts.source === "mixkit") {
      for (const clip of discovered) {
        if (downloaded.length >= limit) break;
        const targetMp4 = clip.directMp4Url || (await this.tryExtractMixkitDirectMp4(clip.pageUrl));
        if (!targetMp4) continue;
        const fname = `mixkit_${Date.now().toString(36)}_${crypto.randomBytes(2).toString("hex")}.mp4`;
        const dest = path.join(opts.stockDir, fname);
        try {
          const info = await downloadAndVerifyVideo(targetMp4, dest);
          downloaded.push({
            name: fname,
            url: `/api/media/stock/${encodeURIComponent(fname)}`,
            source: "Mixkit",
            width: info.width,
            height: info.height,
          });
        } catch (err) {
          errors.push(`${clip.title}: ${err instanceof Error ? err.message : "Download failed"}`);
        }
      }
      return {
        source: opts.source,
        query: opts.query,
        discovered: discovered.slice(0, limit + 2),
        downloaded,
        errors,
      };
    }

    // Artgrid, Artlist, Storyblocks -> route discovered URLs via ElevenLabsOfficial pool
    const urls = discovered.slice(0, limit).map((c) => c.pageUrl);
    const dlRes = await this.downloadStockFromSource({
      source: opts.source,
      urls,
      stockDir: opts.stockDir,
    });
    return {
      source: opts.source,
      query: opts.query,
      discovered: discovered.slice(0, limit + 2),
      downloaded: dlRes.downloaded,
      errors: dlRes.errors,
    };
  }

  public async crawlSingleSceneClip(opts: {
    sources: PremiumStockSource[];
    query: string;
    destPath: string;
    tempStockDir: string;
    skipUrls: Set<string>;
  }): Promise<{
    provider: "Mixkit" | "Artgrid" | "Artlist" | "Storyblocks";
    title: string;
    clipUrl: string;
    width: number;
    height: number;
  } | null> {
    const providerLabel: Record<PremiumStockSource, "Mixkit" | "Artgrid" | "Artlist" | "Storyblocks"> = {
      mixkit: "Mixkit",
      artgrid: "Artgrid",
      artlist: "Artlist",
      storyblocks: "Storyblocks",
    };

    const hasActivePool = this.pickOrderedActiveAccounts().length > 0;
    // Order Mixkit first if included (direct fast verified HD MP4), then pool-backed premium sources
    const orderedSources = [...opts.sources].sort((a, b) => (a === "mixkit" ? -1 : b === "mixkit" ? 1 : 0));

    for (const src of orderedSources) {
      if (src !== "mixkit" && !hasActivePool) continue;
      const discovered = await this.discoverPremiumStockUrls(src, opts.query, 6);
      for (const clip of discovered) {
        const keyUrl = clip.directMp4Url || clip.pageUrl;
        if (opts.skipUrls.has(keyUrl)) continue;

        if (src === "mixkit" && clip.directMp4Url) {
          try {
            const info = await downloadAndVerifyVideo(clip.directMp4Url, opts.destPath);
            return {
              provider: "Mixkit",
              title: clip.title,
              clipUrl: clip.directMp4Url,
              width: info.width,
              height: info.height,
            };
          } catch {
            fs.rmSync(opts.destPath, { force: true });
          }
        } else if (src !== "mixkit") {
          try {
            const res = await this.downloadStockFromSource({
              source: src,
              urls: [clip.pageUrl],
              stockDir: opts.tempStockDir,
            });
            if (res.downloaded.length > 0) {
              const saved = res.downloaded[0];
              const savedFile = path.join(opts.tempStockDir, saved.name);
              if (fs.existsSync(savedFile)) {
                fs.copyFileSync(savedFile, opts.destPath);
                return {
                  provider: providerLabel[src],
                  title: clip.title,
                  clipUrl: clip.pageUrl,
                  width: saved.width,
                  height: saved.height,
                };
              }
            }
          } catch {
            // Try next clip/source
          }
        }
      }
    }
    return null;
  }
}

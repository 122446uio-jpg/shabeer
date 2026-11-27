import fs from "fs";
import path from "path";
import crypto from "crypto";
import { execFile } from "child_process";
import { promisify } from "util";
import type {
  PinterestConfigPublic,
  StockCandidate,
  StockProviderId,
} from "../src/shared/catalog.js";

const execFileAsync = promisify(execFile);

const BROWSER_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36";

const WIKIMEDIA_UA =
  "ShabeerAIVideoStudio/1.0 (https://shabeer-studio.app; media-bot@shabeer-studio.app)";

const ALLOWED_MEDIA_HOSTS = [
  "upload.wikimedia.org",
  "commons.wikimedia.org",
  "archive.org",
  "pixabay.com",
  "cdn.pixabay.com",
  "pinterest.com",
  "www.pinterest.com",
  "pin.it",
  "pinimg.com",
  "i.pinimg.com",
  "v1.pinimg.com",
  "v.pinimg.com",
  "elevenlabsofficial.com",
  "mixkit.co",
  "assets.mixkit.co",
  "artgrid.io",
  "artlist.io",
  "storyblocks.com",
  "cloudfront.net",
  "akamaized.net",
];

interface PinterestStoredConfig {
  accessToken?: string;
  sessionCookie?: string;
  defaultBoardUrl?: string;
  prioritizePinterest?: boolean;
}

let pinterestConfigFile = path.resolve(process.cwd(), "workspace_data", "pinterest_config.json");
let pinterestConfig: PinterestStoredConfig = { prioritizePinterest: true };

export function initPinterestConfig(workspaceDir: string) {
  pinterestConfigFile = path.join(workspaceDir, "pinterest_config.json");
  try {
    if (fs.existsSync(pinterestConfigFile)) {
      const parsed = JSON.parse(fs.readFileSync(pinterestConfigFile, "utf-8")) as PinterestStoredConfig;
      pinterestConfig = {
        prioritizePinterest: true,
        ...parsed,
      };
    }
  } catch {
    pinterestConfig = { prioritizePinterest: true };
  }
}

export function getPinterestConfigPublic(): PinterestConfigPublic {
  const hasToken = Boolean((pinterestConfig.accessToken || process.env.PINTEREST_ACCESS_TOKEN || "").trim());
  const hasCookie = Boolean((pinterestConfig.sessionCookie || "").trim());
  return {
    connected: true,
    mode: hasToken ? "api_v5" : hasCookie ? "session_cookie" : "public_live",
    hasAccessToken: hasToken,
    hasSessionCookie: hasCookie,
    defaultBoardUrl: pinterestConfig.defaultBoardUrl || "",
    prioritizePinterest: pinterestConfig.prioritizePinterest !== false,
  };
}

export function updatePinterestConfig(patch: {
  accessToken?: string;
  sessionCookie?: string;
  defaultBoardUrl?: string;
  prioritizePinterest?: boolean;
  clearCredentials?: boolean;
}): PinterestConfigPublic {
  if (patch.clearCredentials) {
    pinterestConfig.accessToken = "";
    pinterestConfig.sessionCookie = "";
  }
  if (typeof patch.accessToken === "string" && patch.accessToken.trim()) {
    pinterestConfig.accessToken = patch.accessToken.trim();
  }
  if (typeof patch.sessionCookie === "string" && patch.sessionCookie.trim()) {
    pinterestConfig.sessionCookie = patch.sessionCookie.trim();
  }
  if (typeof patch.defaultBoardUrl === "string") {
    pinterestConfig.defaultBoardUrl = patch.defaultBoardUrl.trim();
  }
  if (typeof patch.prioritizePinterest === "boolean") {
    pinterestConfig.prioritizePinterest = patch.prioritizePinterest;
  }
  try {
    fs.mkdirSync(path.dirname(pinterestConfigFile), { recursive: true });
    fs.writeFileSync(pinterestConfigFile, JSON.stringify(pinterestConfig, null, 2), "utf-8");
  } catch {
    // non-fatal
  }
  return getPinterestConfigPublic();
}

export function isAllowedMediaUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
      return false;
    }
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
    return ALLOWED_MEDIA_HOSTS.some(
      (allowed) => host === allowed || host.endsWith("." + allowed)
    );
  } catch {
    return false;
  }
}

async function fetchJsonWithRetry<T>(
  url: string,
  headers: Record<string, string> = {},
  retries = 2,
  timeoutMs = 15000
): Promise<T> {
  let lastErr: unknown;
  for (let attempt = 0; attempt <= retries; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(url, {
        headers: { "User-Agent": BROWSER_UA, ...headers },
        signal: controller.signal,
      });
      clearTimeout(timer);
      if (!res.ok) {
        const retryable = res.status === 429 || res.status >= 500;
        const err = new Error(`HTTP ${res.status} ${res.statusText}`);
        if (!retryable || attempt === retries) throw err;
        await new Promise((r) => setTimeout(r, 800 * (attempt + 1)));
        continue;
      }
      return (await res.json()) as T;
    } catch (err) {
      clearTimeout(timer);
      lastErr = err;
      if (attempt === retries) throw err;
      await new Promise((r) => setTimeout(r, 800 * (attempt + 1)));
    }
  }
  throw lastErr;
}

export async function searchPixabay(query: string): Promise<StockCandidate[]> {
  const key = (process.env.PIXABAY_API_KEY || "").trim();
  if (!key) return [];
  const url = `https://pixabay.com/api/videos/?key=${encodeURIComponent(key)}&q=${encodeURIComponent(
    query.trim()
  )}&per_page=12&safesearch=true`;
  const data = await fetchJsonWithRetry<{
    hits?: Array<{
      id: number;
      tags?: string;
      duration?: number;
      videos?: Record<string, { url?: string; width?: number; height?: number; thumbnail?: string }>;
    }>;
  }>(url);

  const items: StockCandidate[] = [];
  for (const hit of data.hits || []) {
    const v = hit.videos || {};
    const pick = v.medium || v.large || v.small;
    if (!pick?.url) continue;
    items.push({
      id: `pixabay_${hit.id}`,
      title: (hit.tags || `Pixabay Clip ${hit.id}`).slice(0, 64),
      provider: "Pixabay",
      url: pick.url,
      mediaType: "video",
      poster: pick.thumbnail || "",
      duration: Number(hit.duration) || 10,
      width: Number(pick.width) || 1280,
      height: Number(pick.height) || 720,
    });
  }
  return items;
}

export async function searchPixabayImages(
  query: string,
  aspectRatio?: "16:9" | "9:16"
): Promise<StockCandidate[]> {
  const key = (process.env.PIXABAY_API_KEY || "").trim();
  if (!key) return [];
  const orientation = aspectRatio === "9:16" ? "vertical" : "horizontal";
  const url = `https://pixabay.com/api/?key=${encodeURIComponent(key)}&q=${encodeURIComponent(
    query.trim()
  )}&image_type=photo&orientation=${orientation}&per_page=15&safesearch=true`;
  const data = await fetchJsonWithRetry<{
    hits?: Array<{
      id: number;
      tags?: string;
      largeImageURL?: string;
      webformatURL?: string;
      imageWidth?: number;
      imageHeight?: number;
      previewURL?: string;
    }>;
  }>(url);

  const items: StockCandidate[] = [];
  for (const hit of data.hits || []) {
    const imgUrl = hit.largeImageURL || hit.webformatURL;
    if (!imgUrl) continue;
    items.push({
      id: `pixabay_img_${hit.id}`,
      title: (hit.tags || `Pixabay Photo ${hit.id}`).slice(0, 64),
      provider: "Pixabay",
      url: imgUrl,
      mediaType: "image",
      poster: hit.previewURL || imgUrl,
      duration: 10,
      width: Number(hit.imageWidth) || 1280,
      height: Number(hit.imageHeight) || 720,
    });
  }
  return items;
}

interface PinterestSessionCache {
  cookieHeader: string;
  csrf: string;
  appVersion: string;
  fetchedAt: number;
}

let pinterestSessionCache: PinterestSessionCache | null = null;
let pinterestSessionInFlight: Promise<PinterestSessionCache> | null = null;

async function getPinterestSession(): Promise<PinterestSessionCache> {
  if (pinterestSessionCache && Date.now() - pinterestSessionCache.fetchedAt < 10 * 60 * 1000) {
    return pinterestSessionCache;
  }
  if (pinterestSessionInFlight) {
    return pinterestSessionInFlight;
  }
  pinterestSessionInFlight = (async () => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 14000);
    try {
      const customCookie = (pinterestConfig.sessionCookie || "").trim();
      const res = await fetch("https://www.pinterest.com/search/videos/?q=cinematic+ocean", {
        headers: {
          "User-Agent": BROWSER_UA,
          Accept: "text/html,application/xhtml+xml",
          "Accept-Language": "en-US,en;q=0.9",
          ...(customCookie ? { Cookie: customCookie } : {}),
        },
        signal: controller.signal,
      });
      const rawCookies = res.headers.getSetCookie?.() || [];
      const baseCookies = rawCookies.map((c) => c.split(";")[0]).filter(Boolean);
      const cookieHeader = customCookie ? `${customCookie}; ${baseCookies.join("; ")}` : baseCookies.join("; ");
      const csrfMatch = cookieHeader.match(/csrftoken=([^;]+)/);
      const csrf = csrfMatch ? csrfMatch[1] : "";
      const html = await res.text();
      const pwsMatch = html.match(/<script[^>]*id="__PWS_DATA__"[^>]*>([\s\S]*?)<\/script>/);
      let appVersion = "";
      if (pwsMatch) {
        try {
          const parsed = JSON.parse(pwsMatch[1]) as { appVersion?: string };
          appVersion = parsed.appVersion || "";
        } catch {
          // ignore parse error
        }
      }
      pinterestSessionCache = {
        cookieHeader,
        csrf,
        appVersion,
        fetchedAt: Date.now(),
      };
      return pinterestSessionCache;
    } finally {
      clearTimeout(timer);
      pinterestSessionInFlight = null;
    }
  })();
  return pinterestSessionInFlight;
}

type PinterestRawVideoEntry = {
  url?: string;
  width?: number;
  height?: number;
  duration?: number;
  thumbnail?: string;
};

type PinterestRawPin = {
  id?: string;
  title?: string;
  grid_title?: string;
  description?: string;
  images?: {
    orig?: { url?: string; width?: number; height?: number };
    "736x"?: { url?: string; width?: number; height?: number };
  };
  videos?: {
    video_list?: Record<string, PinterestRawVideoEntry>;
  };
  story_pin_data?: {
    pages?: Array<{
      blocks?: Array<{
        video?: { video_list?: Record<string, PinterestRawVideoEntry> };
      }>;
    }>;
  };
};

function extractBestPinterestVideo(pin: PinterestRawPin): PinterestRawVideoEntry | null {
  const vlist =
    pin.videos?.video_list ||
    pin.story_pin_data?.pages
      ?.flatMap((p) => p.blocks || [])
      .find((b) => b.video?.video_list)?.video?.video_list;
  if (!vlist) return null;

  const entries = Object.values(vlist).filter((v) => Boolean(v?.url));
  if (entries.length === 0) return null;

  // Prefer direct MP4 streams first, then highest-resolution HLS (.m3u8) which FFmpeg converts cleanly
  entries.sort((a, b) => {
    const score = (v: PinterestRawVideoEntry) => {
      const u = (v.url || "").toLowerCase();
      const isMp4 = u.includes(".mp4") ? 10000 : u.includes(".m3u8") ? 5000 : 0;
      return isMp4 + (v.width || 0);
    };
    return score(b) - score(a);
  });
  return entries[0] || null;
}

async function queryPinterestResource(
  query: string,
  scope: "videos" | "pins",
  pageSize = 24
): Promise<PinterestRawPin[]> {
  const session = await getPinterestSession();
  const q = query.trim();
  const dataObj = {
    options: {
      query: q,
      scope,
      rs: "typed",
      page_size: pageSize,
    },
    context: {},
  };
  const sourceUrl = `/search/${scope}/?q=${encodeURIComponent(q)}`;
  const apiUrl =
    `https://www.pinterest.com/resource/BaseSearchResource/get/?source_url=` +
    encodeURIComponent(sourceUrl) +
    `&data=` +
    encodeURIComponent(JSON.stringify(dataObj)) +
    `&_=${Date.now()}`;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 14000);
  try {
    const sr = await fetch(apiUrl, {
      headers: {
        "User-Agent": BROWSER_UA,
        Accept: "application/json, text/javascript, */*, q=0.01",
        "X-Requested-With": "XMLHttpRequest",
        "X-CSRFToken": session.csrf,
        "X-APP-VERSION": session.appVersion,
        "X-Pinterest-AppState": "active",
        "X-Pinterest-Source-Url": sourceUrl,
        "X-Pinterest-PWS-Handler": "www/search/[scope].js",
        Referer: `https://www.pinterest.com${sourceUrl}`,
        ...(session.cookieHeader ? { Cookie: session.cookieHeader } : {}),
      },
      signal: controller.signal,
    });
    if (!sr.ok) {
      // Clear cached session so next attempt gets fresh CSRF/appVersion
      pinterestSessionCache = null;
      throw new Error(`Pinterest HTTP ${sr.status}`);
    }
    const json = (await sr.json()) as {
      resource_response?: { data?: { results?: PinterestRawPin[] } };
    };
    return json.resource_response?.data?.results || [];
  } finally {
    clearTimeout(timer);
  }
}

async function searchPinterestApiV5(query: string): Promise<StockCandidate[]> {
  const token = (pinterestConfig.accessToken || process.env.PINTEREST_ACCESS_TOKEN || "").trim();
  if (!token) return [];
  try {
    const url = `https://api.pinterest.com/v5/search/pins?query=${encodeURIComponent(query.trim())}&page_size=20`;
    const res = await fetch(url, {
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: "application/json",
      },
    });
    if (!res.ok) return [];
    const data = (await res.json()) as {
      items?: Array<{
        id?: string;
        title?: string;
        description?: string;
        media?: {
          media_type?: string;
          images?: Record<string, { url?: string; width?: number; height?: number }>;
        };
      }>;
    };
    const out: StockCandidate[] = [];
    for (const pin of data.items || []) {
      const img =
        pin.media?.images?.originals ||
        pin.media?.images?.["1200x"] ||
        pin.media?.images?.["600x"];
      if (!img?.url) continue;
      out.push({
        id: `pin_v5_${pin.id || crypto.randomBytes(3).toString("hex")}`,
        title: (pin.title || pin.description || "Pinterest Pin").slice(0, 64),
        provider: "Pinterest",
        url: img.url,
        mediaType: "image",
        poster: img.url,
        duration: 10,
        width: Number(img.width) || 1280,
        height: Number(img.height) || 720,
      });
    }
    return out;
  } catch {
    return [];
  }
}

export async function searchPinterest(
  query: string,
  includeImages = true
): Promise<StockCandidate[]> {
  const items: StockCandidate[] = [];
  const seen = new Set<string>();

  // 1. Live Pinterest Videos (scope: "videos" — returns real HD MP4/HLS video pins!)
  try {
    const videoPins = await queryPinterestResource(query, "videos", 24);
    for (const pin of videoPins) {
      const best = extractBestPinterestVideo(pin);
      if (!best?.url || seen.has(best.url)) continue;
      seen.add(best.url);
      const rawTitle = (pin.grid_title || pin.title || pin.description || `${query} Pinterest Video`).trim();
      items.push({
        id: `pin_vid_${pin.id || crypto.randomBytes(3).toString("hex")}`,
        title: rawTitle.slice(0, 64),
        provider: "Pinterest",
        url: best.url,
        mediaType: "video",
        poster: best.thumbnail || pin.images?.orig?.url || pin.images?.["736x"]?.url || "",
        duration: Math.max(4, Math.round((Number(best.duration) || 12000) / 1000)),
        width: Number(best.width) || 1080,
        height: Number(best.height) || 1920,
      });
      if (items.length >= 16) break;
    }
  } catch {
    // Fall through to pins/API v5
  }

  // 2. Live Pinterest High-Res Visual Pins (great for Matchstock & Ken-Burns motion!)
  if (includeImages && items.length < 18) {
    try {
      const imgPins = await queryPinterestResource(query, "pins", 20);
      for (const pin of imgPins) {
        const vid = extractBestPinterestVideo(pin);
        if (vid?.url && !seen.has(vid.url)) {
          seen.add(vid.url);
          items.push({
            id: `pin_v2_${pin.id || crypto.randomBytes(3).toString("hex")}`,
            title: (pin.grid_title || pin.title || pin.description || "Pinterest Video").slice(0, 64),
            provider: "Pinterest",
            url: vid.url,
            mediaType: "video",
            poster: vid.thumbnail || pin.images?.orig?.url || "",
            duration: Math.max(4, Math.round((Number(vid.duration) || 12000) / 1000)),
            width: Number(vid.width) || 720,
            height: Number(vid.height) || 1280,
          });
          continue;
        }
        const orig = pin.images?.orig || pin.images?.["736x"];
        if (!orig?.url || seen.has(orig.url)) continue;
        if ((orig.width || 0) < 400 && (orig.height || 0) < 400) continue;
        seen.add(orig.url);
        items.push({
          id: `pin_img_${pin.id || crypto.randomBytes(3).toString("hex")}`,
          title: (pin.grid_title || pin.title || pin.description || `${query} Pinterest Photo`).slice(0, 64),
          provider: "Pinterest",
          url: orig.url,
          mediaType: "image",
          poster: orig.url,
          duration: 10,
          width: Number(orig.width) || 1080,
          height: Number(orig.height) || 1080,
        });
        if (items.length >= 22) break;
      }
    } catch {
      // ignore if pins scope throttled
    }
  }

  // 3. Optional Pinterest API v5 token pins if user configured an API key (only when images allowed)
  if (includeImages && items.length < 6) {
    const v5 = await searchPinterestApiV5(query);
    for (const it of v5) {
      if (!seen.has(it.url)) {
        seen.add(it.url);
        items.push(it);
      }
    }
  }

  return items;
}

export async function searchPinterestImages(query: string): Promise<StockCandidate[]> {
  const items: StockCandidate[] = [];
  const seen = new Set<string>();
  try {
    const imgPins = await queryPinterestResource(query, "pins", 24);
    for (const pin of imgPins) {
      const orig = pin.images?.orig || pin.images?.["736x"];
      if (!orig?.url || seen.has(orig.url)) continue;
      if ((orig.width || 0) < 500 && (orig.height || 0) < 500) continue;
      seen.add(orig.url);
      items.push({
        id: `pin_photo_${pin.id || crypto.randomBytes(3).toString("hex")}`,
        title: (pin.grid_title || pin.title || pin.description || `${query} Pinterest Photo`).slice(0, 64),
        provider: "Pinterest",
        url: orig.url,
        mediaType: "image",
        poster: orig.url,
        duration: 10,
        width: Number(orig.width) || 1080,
        height: Number(orig.height) || 1080,
      });
      if (items.length >= 20) break;
    }
  } catch {
    // Fallback to API v5 below
  }

  if (items.length < 6) {
    const v5 = await searchPinterestApiV5(query);
    for (const it of v5) {
      if (!seen.has(it.url)) {
        seen.add(it.url);
        items.push(it);
      }
    }
  }

  return items;
}

export async function searchWikimediaImages(query: string): Promise<StockCandidate[]> {
  const params = new URLSearchParams({
    action: "query",
    format: "json",
    generator: "search",
    gsrsearch: `filetype:bitmap ${query.trim()}`,
    gsrnamespace: "6",
    gsrlimit: "12",
    prop: "imageinfo",
    iiprop: "url|size|mime",
    iiurlwidth: "1600",
  });
  const url = `https://commons.wikimedia.org/w/api.php?${params.toString()}`;
  const data = await fetchJsonWithRetry<{
    query?: {
      pages?: Record<
        string,
        {
          pageid: number;
          title?: string;
          imageinfo?: Array<{
            url?: string;
            thumburl?: string;
            width?: number;
            height?: number;
            mime?: string;
          }>;
        }
      >;
    };
  }>(url, { "User-Agent": WIKIMEDIA_UA });

  const items: StockCandidate[] = [];
  for (const p of Object.values(data.query?.pages || {})) {
    const ii = p.imageinfo?.[0];
    if (!ii) continue;
    const mime = (ii.mime || "").toLowerCase();
    if (!mime.includes("jpeg") && !mime.includes("png") && !mime.includes("webp")) continue;
    const imgUrl = ii.thumburl || ii.url;
    if (!imgUrl) continue;
    if ((ii.width || 0) < 600 && (ii.height || 0) < 600) continue;
    const cleanTitle = (p.title || "Wikimedia Photo")
      .replace(/^File:/i, "")
      .replace(/\.[a-z0-9]+$/i, "")
      .replace(/_/g, " ")
      .slice(0, 64);
    items.push({
      id: `wiki_img_${p.pageid}`,
      title: cleanTitle,
      provider: "Wikimedia",
      url: imgUrl,
      mediaType: "image",
      poster: imgUrl,
      duration: 10,
      width: Number(ii.width) || 1280,
      height: Number(ii.height) || 720,
    });
  }
  return items;
}

export async function convertHlsToMp4(hlsUrl: string, destPath: string): Promise<{ width: number; height: number; duration: number }> {
  if (!isAllowedMediaUrl(hlsUrl)) {
    throw new Error("Blocked HLS stream URL: host not in allowlist.");
  }
  const tmpPath = `${destPath}.${crypto.randomBytes(4).toString("hex")}.mp4`;
  try {
    await execFileAsync(
      "ffmpeg",
      [
        "-y",
        "-v",
        "error",
        "-user_agent",
        BROWSER_UA,
        "-i",
        hlsUrl,
        "-t",
        "35",
        "-an",
        "-c:v",
        "libx264",
        "-preset",
        "veryfast",
        "-crf",
        "22",
        "-pix_fmt",
        "yuv420p",
        "-movflags",
        "+faststart",
        tmpPath,
      ],
      { timeout: 45000 }
    );
    const check = await verifyVideoFile(tmpPath);
    if (!check.valid) {
      throw new Error("Converted Pinterest HLS stream failed verification.");
    }
    fs.renameSync(tmpPath, destPath);
    return { width: check.width, height: check.height, duration: check.duration };
  } catch (err) {
    fs.rmSync(tmpPath, { force: true });
    throw err;
  }
}

export async function downloadImageToFile(rawUrl: string, destPath: string): Promise<string> {
  if (!isAllowedMediaUrl(rawUrl)) {
    throw new Error("Blocked image URL: host not in allowlist.");
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 20000);
  try {
    const res = await fetch(rawUrl, {
      headers: { "User-Agent": BROWSER_UA },
      redirect: "follow",
      signal: controller.signal,
    });
    clearTimeout(timer);
    if (!res.ok) throw new Error(`Image download HTTP ${res.status}`);
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length < 4000) throw new Error("Downloaded image too small.");
    fs.writeFileSync(destPath, buf);
    return destPath;
  } catch (err) {
    clearTimeout(timer);
    throw err;
  }
}

export async function renderPinterestImageToMp4(
  imageUrl: string,
  destPath: string,
  durationSec = 10
): Promise<{ width: number; height: number; duration: number }> {
  const tmpImg = `${destPath}.${crypto.randomBytes(3).toString("hex")}.jpg`;
  const tmpVid = `${destPath}.${crypto.randomBytes(3).toString("hex")}.mp4`;
  try {
    await downloadImageToFile(imageUrl, tmpImg);
    const frames = Math.max(90, Math.round(durationSec * 30));
    await execFileAsync(
      "ffmpeg",
      [
        "-y",
        "-v",
        "error",
        "-i",
        tmpImg,
        "-vf",
        `scale=3840:2160:force_original_aspect_ratio=increase:flags=lanczos,crop=3840:2160,setsar=1,zoompan=z='min(1.0+0.12*on/${frames},1.12)':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=${frames}:s=1280x720:fps=30,format=yuv420p`,
        "-t",
        durationSec.toFixed(2),
        "-an",
        "-c:v",
        "libx264",
        "-preset",
        "veryfast",
        "-crf",
        "21",
        "-pix_fmt",
        "yuv420p",
        "-movflags",
        "+faststart",
        tmpVid,
      ],
      { timeout: 35000 }
    );
    fs.renameSync(tmpVid, destPath);
    return { width: 1280, height: 720, duration: durationSec };
  } finally {
    fs.rmSync(tmpImg, { force: true });
    fs.rmSync(tmpVid, { force: true });
  }
}

export async function importPinterestPinUrl(
  pinUrl: string,
  destPath: string
): Promise<{ width: number; height: number; duration: number; title: string }> {
  const cleanUrl = pinUrl.trim();
  if (!isAllowedMediaUrl(cleanUrl) || !/(pinterest\.|pin\.it|pinimg\.com)/i.test(cleanUrl)) {
    throw new Error("Please enter a valid Pinterest link (pinterest.com/pin/..., pin.it/..., or pinimg.com).");
  }

  if (/\.m3u8(\?|$)/i.test(cleanUrl)) {
    const info = await convertHlsToMp4(cleanUrl, destPath);
    return { ...info, title: "Pinterest Video" };
  }
  if (/\.mp4(\?|$)/i.test(cleanUrl)) {
    const info = await downloadAndVerifyVideo(cleanUrl, destPath);
    return { ...info, title: "Pinterest Video" };
  }
  if (/\.(jpg|jpeg|png|webp)(\?|$)/i.test(cleanUrl)) {
    const info = await renderPinterestImageToMp4(cleanUrl, destPath, 10);
    return { ...info, title: "Pinterest Photo Motion" };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 18000);
  try {
    const customCookie = (pinterestConfig.sessionCookie || "").trim();
    const res = await fetch(cleanUrl, {
      headers: {
        "User-Agent": BROWSER_UA,
        Accept: "text/html,application/xhtml+xml",
        "Accept-Language": "en-US,en;q=0.9",
        ...(customCookie ? { Cookie: customCookie } : {}),
      },
      redirect: "follow",
      signal: controller.signal,
    });
    clearTimeout(timer);
    if (!res.ok) {
      throw new Error(`Could not open Pinterest link (HTTP ${res.status}). Ensure the pin is public.`);
    }
    const html = await res.text();
    const titleMatch = html.match(/<title[^>]*>([^<]+)<\/title>/i);
    const title = (titleMatch?.[1] || "Pinterest Media").replace(/\s*\|\s*Pinterest.*/i, "").trim().slice(0, 60);

    const mp4Matches = Array.from(
      new Set(html.match(/https:\/\/v\d*\.pinimg\.com\/videos\/[^"'\s\\]+\.mp4/gi) || [])
    );
    mp4Matches.sort((a, b) => {
      const score = (u: string) => (u.includes("1080") ? 4 : u.includes("720p") ? 3 : u.includes("expMp4") ? 2 : 1);
      return score(b) - score(a);
    });
    for (const candidateMp4 of mp4Matches.slice(0, 4)) {
      try {
        const info = await downloadAndVerifyVideo(candidateMp4, destPath);
        return { ...info, title };
      } catch {
        // try next
      }
    }

    const hlsMatches = Array.from(
      new Set(html.match(/https:\/\/v\d*\.pinimg\.com\/videos\/[^"'\s\\]+\.m3u8/gi) || [])
    );
    for (const candidateHls of hlsMatches.slice(0, 3)) {
      try {
        const info = await convertHlsToMp4(candidateHls, destPath);
        return { ...info, title };
      } catch {
        // try next
      }
    }

    const origImgMatches = Array.from(
      new Set(html.match(/https:\/\/i\.pinimg\.com\/(?:originals|736x)\/[^"'\s\\]+\.(?:jpg|jpeg|png|webp)/gi) || [])
    );
    for (const candidateImg of origImgMatches.slice(0, 3)) {
      try {
        const info = await renderPinterestImageToMp4(candidateImg, destPath, 10);
        return { ...info, title };
      } catch {
        // try next
      }
    }

    throw new Error("No downloadable Pinterest video or high-res photo was found on that link.");
  } catch (err) {
    clearTimeout(timer);
    throw err;
  }
}

export async function searchWikimedia(query: string): Promise<StockCandidate[]> {
  const params = new URLSearchParams({
    action: "query",
    format: "json",
    generator: "search",
    gsrsearch: `filetype:video ${query.trim()}`,
    gsrnamespace: "6",
    gsrlimit: "14",
    prop: "videoinfo",
    viprop: "url|size|derivatives|thumburl",
    viurlwidth: "640",
  });
  const url = `https://commons.wikimedia.org/w/api.php?${params.toString()}`;
  const data = await fetchJsonWithRetry<{
    query?: {
      pages?: Record<
        string,
        {
          pageid: number;
          title?: string;
          videoinfo?: Array<{
            url?: string;
            thumburl?: string;
            width?: number;
            height?: number;
            duration?: number;
            derivatives?: Array<{ src?: string; type?: string; width?: number; height?: number }>;
          }>;
        }
      >;
    };
  }>(url, { "User-Agent": WIKIMEDIA_UA });

  const items: StockCandidate[] = [];
  const pages = Object.values(data.query?.pages || {});
  for (const p of pages) {
    const vi = p.videoinfo?.[0];
    if (!vi) continue;
    const ders = (vi.derivatives || []).filter(
      (d) =>
        d.src &&
        (d.src.endsWith(".mp4") || d.src.endsWith(".webm")) &&
        (d.width || 0) >= 360
    );
    ders.sort((a, b) => Math.abs((a.width || 720) - 720) - Math.abs((b.width || 720) - 720));
    const chosen = ders[0];
    const videoUrl =
      chosen?.src || (vi.url?.endsWith(".webm") || vi.url?.endsWith(".mp4") ? vi.url : "");
    if (!videoUrl) continue;
    const cleanTitle = (p.title || "Wikimedia clip")
      .replace(/^File:/i, "")
      .replace(/\.[a-z0-9]+$/i, "")
      .replace(/_/g, " ")
      .slice(0, 64);

    items.push({
      id: `wiki_${p.pageid}`,
      title: cleanTitle,
      provider: "Wikimedia",
      url: videoUrl,
      mediaType: "video",
      poster: vi.thumburl || "",
      duration: Math.round(Number(vi.duration) || 12),
      width: Number(chosen?.width || vi.width) || 640,
      height: Number(chosen?.height || vi.height) || 360,
    });
  }
  return items;
}

export async function searchArchive(query: string): Promise<StockCandidate[]> {
  const params = new URLSearchParams({
    q: `mediatype:movies AND (${query.trim()}) AND format:MPEG4`,
    "fl[]": "identifier,title",
    rows: "8",
    output: "json",
  });
  const url = `https://archive.org/advancedsearch.php?${params.toString()}`;
  const data = await fetchJsonWithRetry<{
    response?: { docs?: Array<{ identifier?: string; title?: string }> };
  }>(url);

  const docs = (data.response?.docs || []).slice(0, 6);
  const items: StockCandidate[] = [];

  await Promise.all(
    docs.map(async (doc) => {
      if (!doc.identifier) return;
      try {
        const meta = await fetchJsonWithRetry<{
          files?: Array<{ name?: string; size?: string; length?: string; width?: string; height?: string }>;
        }>(`https://archive.org/metadata/${encodeURIComponent(doc.identifier)}`, {}, 0, 8000);
        const mp4 = (meta.files || []).find(
          (f) =>
            f.name &&
            f.name.toLowerCase().endsWith(".mp4") &&
            Number(f.size || 0) > 100_000 &&
            Number(f.size || 0) < 60_000_000
        );
        if (!mp4?.name) return;
        items.push({
          id: `archive_${doc.identifier}`,
          title: (doc.title || doc.identifier).slice(0, 64),
          provider: "Archive.org",
          url: `https://archive.org/download/${encodeURIComponent(
            doc.identifier
          )}/${encodeURIComponent(mp4.name)}`,
          mediaType: "video",
          poster: `https://archive.org/services/img/${encodeURIComponent(doc.identifier)}`,
          duration: Math.round(Number(mp4.length) || 20),
          width: Number(mp4.width) || 640,
          height: Number(mp4.height) || 360,
        });
      } catch {
        // Ignore slow/unavailable archive item
      }
    })
  );

  return items;
}

export function getAvailableProviders(): Array<{
  id: StockProviderId;
  label: string;
  configured: boolean;
  requiresKey: boolean;
}> {
  return [
    {
      id: "Pinterest",
      label: "Pinterest Live (Videos & HD Photos)",
      configured: true,
      requiresKey: false,
    },
    {
      id: "Pixabay",
      label: "Pixabay HD",
      configured: Boolean((process.env.PIXABAY_API_KEY || "").trim()),
      requiresKey: true,
    },
    {
      id: "Wikimedia",
      label: "Wikimedia Commons",
      configured: true,
      requiresKey: false,
    },
    {
      id: "Archive.org",
      label: "Internet Archive",
      configured: true,
      requiresKey: false,
    },
  ];
}

export async function searchStockVideos(
  query: string,
  provider?: StockProviderId | "All",
  prioritizePinterest = true,
  videosOnly = false
): Promise<{ items: StockCandidate[]; warnings: string[] }> {
  const q = query.trim();
  if (!q) return { items: [], warnings: [] };

  const warnings: string[] = [];
  const results: StockCandidate[] = [];

  const providersToRun: StockProviderId[] =
    !provider || provider === "All"
      ? (["Pinterest", "Pixabay", "Wikimedia", "Archive.org"] as StockProviderId[]).filter((p) => {
          if (p === "Pixabay") return Boolean(process.env.PIXABAY_API_KEY?.trim());
          return true;
        })
      : [provider];

  await Promise.all(
    providersToRun.map(async (prov) => {
      try {
        let found: StockCandidate[] = [];
        if (prov === "Pixabay") {
          if (!process.env.PIXABAY_API_KEY?.trim()) {
            warnings.push("Pixabay requires PIXABAY_API_KEY in server Secrets.");
            return;
          }
          found = await searchPixabay(q);
        } else if (prov === "Pinterest") {
          found = await searchPinterest(q, !videosOnly);
        } else if (prov === "Wikimedia") {
          found = await searchWikimedia(q);
        } else if (prov === "Archive.org") {
          found = await searchArchive(q);
        }
        results.push(...found);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        warnings.push(`${prov}: ${msg.slice(0, 120)}`);
      }
    })
  );

  const seen = new Set<string>();
  const unique = results.filter((it) => {
    if (!it.url || seen.has(it.url)) return false;
    if (videosOnly) {
      if (it.mediaType === "image") return false;
      if (/\.(jpg|jpeg|png|webp)(\?|$)/i.test(it.url)) return false;
    }
    seen.add(it.url);
    return true;
  });

  unique.sort((a, b) => {
    const score = (it: StockCandidate) => {
      let s = (it.width || 640) * (it.height || 360);
      if (it.mediaType === "video") s += 1_500_000;
      if (prioritizePinterest && it.provider === "Pinterest") s += 1_200_000;
      return s;
    };
    return score(b) - score(a);
  });
  return { items: unique.slice(0, 30), warnings };
}

export async function searchStockImages(
  query: string,
  prioritizePinterest = true,
  aspectRatio?: "16:9" | "9:16"
): Promise<{ items: StockCandidate[]; warnings: string[] }> {
  const q = query.trim();
  if (!q) return { items: [], warnings: [] };

  const warnings: string[] = [];
  const results: StockCandidate[] = [];

  const tasks: Array<Promise<void>> = [
    searchPinterestImages(q)
      .then((found) => {
        results.push(...found);
      })
      .catch((err) => {
        warnings.push(`Pinterest Photos: ${err instanceof Error ? err.message.slice(0, 100) : "retry"}`);
      }),
  ];

  if (process.env.PIXABAY_API_KEY?.trim()) {
    tasks.push(
      searchPixabayImages(q, aspectRatio)
        .then((found) => {
          results.push(...found);
        })
        .catch((err) => {
          warnings.push(`Pixabay Photos: ${err instanceof Error ? err.message.slice(0, 100) : "retry"}`);
        })
    );
  }

  await Promise.all(tasks);

  if (results.length < 4) {
    try {
      const wikiImgs = await searchWikimediaImages(q);
      results.push(...wikiImgs);
    } catch {
      // optional backup
    }
  }

  const seen = new Set<string>();
  const unique = results.filter((it) => {
    if (!it.url || seen.has(it.url)) return false;
    seen.add(it.url);
    return true;
  });

  const wantPortrait = aspectRatio === "9:16";
  unique.sort((a, b) => {
    const score = (it: StockCandidate) => {
      const w = it.width || 1000;
      const h = it.height || 1000;
      let s = Math.min(w * h, 2_500_000);
      const isPortrait = h > w;
      if (wantPortrait === isPortrait) s += 1_400_000;
      if (prioritizePinterest && it.provider === "Pinterest") s += 700_000;
      if (!prioritizePinterest && it.provider === "Pixabay") s += 700_000;
      return s;
    };
    return score(b) - score(a);
  });

  return { items: unique.slice(0, 24), warnings };
}

export async function verifyVideoFile(
  filePath: string
): Promise<{ valid: boolean; width: number; height: number; duration: number }> {
  try {
    const stat = fs.statSync(filePath);
    if (stat.size < 20_000) return { valid: false, width: 0, height: 0, duration: 0 };
    const { stdout } = await execFileAsync(
      "ffprobe",
      [
        "-v",
        "error",
        "-select_streams",
        "v:0",
        "-show_entries",
        "stream=width,height:format=duration",
        "-of",
        "json",
        filePath,
      ],
      { timeout: 10000 }
    );
    const parsed = JSON.parse(stdout) as {
      streams?: Array<{ width?: number; height?: number }>;
      format?: { duration?: string };
    };
    const st = parsed.streams?.[0];
    if (!st || !st.width || !st.height) {
      return { valid: false, width: 0, height: 0, duration: 0 };
    }
    return {
      valid: true,
      width: st.width,
      height: st.height,
      duration: Number(parsed.format?.duration) || 5,
    };
  } catch {
    return { valid: false, width: 0, height: 0, duration: 0 };
  }
}

export async function downloadAndVerifyVideo(
  rawUrl: string,
  destPath: string,
  maxBytes = 85 * 1024 * 1024
): Promise<{ width: number; height: number; duration: number }> {
  if (!isAllowedMediaUrl(rawUrl)) {
    throw new Error("Blocked download URL: host is not in the trusted stock media allowlist.");
  }

  // Handle Pinterest HLS (.m3u8) streams seamlessly via FFmpeg
  if (/\.m3u8(\?|$)/i.test(rawUrl)) {
    return await convertHlsToMp4(rawUrl, destPath);
  }

  // Handle high-res Pinterest image pins by converting into smooth cinematic Ken-Burns MP4
  if (/\.(jpg|jpeg|png|webp)(\?|$)/i.test(rawUrl)) {
    return await renderPinterestImageToMp4(rawUrl, destPath, 10);
  }

  let lastErr: unknown;
  for (let attempt = 0; attempt < 3; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 35000);
    const tmpPath = `${destPath}.${crypto.randomBytes(4).toString("hex")}.tmp`;
    try {
      const isWikimedia = /wikimedia\.org/i.test(rawUrl);
      const res = await fetch(rawUrl, {
        headers: { "User-Agent": isWikimedia ? WIKIMEDIA_UA : BROWSER_UA },
        redirect: "follow",
        signal: controller.signal,
      });
      if (!res.ok) {
        throw new Error(`Download failed with HTTP ${res.status}`);
      }
      if (res.url && !isAllowedMediaUrl(res.url)) {
        throw new Error("Redirected download URL is not on the trusted media allowlist.");
      }
      const ctype = (res.headers.get("content-type") || "").toLowerCase();
      if (ctype.includes("text/html") || ctype.includes("application/json")) {
        throw new Error(`Expected video media, received ${ctype}`);
      }
      if (ctype.includes("image/")) {
        clearTimeout(timer);
        fs.rmSync(tmpPath, { force: true });
        return await renderPinterestImageToMp4(rawUrl, destPath, 10);
      }

      const contentLen = Number(res.headers.get("content-length") || 0);
      if (contentLen > maxBytes) {
        throw new Error(`Clip exceeds size limit (${Math.round(contentLen / 1024 / 1024)} MB).`);
      }

      const reader = res.body?.getReader();
      if (!reader) throw new Error("Empty download stream.");

      const ws = fs.createWriteStream(tmpPath);
      let wsErr: Error | null = null;
      ws.on("error", (e) => {
        wsErr = e;
      });
      let written = 0;
      try {
        while (true) {
          if (wsErr) throw wsErr;
          const { done, value } = await reader.read();
          if (done) break;
          if (value) {
            written += value.byteLength;
            if (written > maxBytes) {
              throw new Error("Download exceeded maximum file size.");
            }
            if (!ws.write(value)) {
              await new Promise<void>((resolve, reject) => {
                ws.once("drain", resolve);
                ws.once("error", reject);
              });
            }
          }
        }
        await new Promise<void>((resolve, reject) => {
          ws.once("finish", resolve);
          ws.once("error", reject);
          ws.end();
        });
      } catch (writeErr) {
        ws.destroy();
        throw writeErr;
      }

      clearTimeout(timer);
      const check = await verifyVideoFile(tmpPath);
      if (!check.valid) {
        fs.rmSync(tmpPath, { force: true });
        throw new Error("Downloaded file failed video stream integrity check.");
      }

      fs.renameSync(tmpPath, destPath);
      return { width: check.width, height: check.height, duration: check.duration };
    } catch (err) {
      clearTimeout(timer);
      fs.rmSync(tmpPath, { force: true });
      lastErr = err;
      if (attempt < 2) {
        await new Promise((r) => setTimeout(r, 900 * (attempt + 1)));
      }
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error(String(lastErr));
}

export class UsedStockRegistry {
  private filePath: string;
  private used = new Set<string>();

  constructor(workspaceDir: string) {
    this.filePath = path.join(workspaceDir, "used_stock.json");
    try {
      if (fs.existsSync(this.filePath)) {
        const arr = JSON.parse(fs.readFileSync(this.filePath, "utf-8"));
        if (Array.isArray(arr)) arr.forEach((u) => typeof u === "string" && this.used.add(u));
      }
    } catch {
      // ignore corrupted file
    }
  }

  has(url: string): boolean {
    return this.used.has(url);
  }

  markUsed(urls: string[]): void {
    let changed = false;
    for (const u of urls) {
      if (u && !this.used.has(u)) {
        this.used.add(u);
        changed = true;
      }
    }
    if (changed) {
      fs.writeFileSync(this.filePath, JSON.stringify([...this.used].slice(-1000), null, 2));
    }
  }
}

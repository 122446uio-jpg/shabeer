import { GoogleGenAI, ThinkingLevel, Type } from "@google/genai";
import { execFile } from "child_process";
import fs from "fs";
import path from "path";
import { promisify } from "util";
import {
  VIDEO_STYLES,
  CAPTION_TEMPLATES,
  DEFAULT_ELEVEN_VOICES,
  type AspectRatio,
  type VideoBlueprint,
} from "../src/shared/catalog.js";
import {
  distributeTextAcrossSpeechSegments,
  type SpeechInterval,
  type TimedCaptionSegment,
} from "./renderService.js";

const execFileAsync = promisify(execFile);

function getClient(apiVersion?: "v1beta"): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey === "MY_GEMINI_API_KEY") {
    throw new Error(
      "GEMINI_API_KEY is not configured. Please check Settings > Secrets in AI Studio."
    );
  }
  return new GoogleGenAI({
    apiKey,
    ...(apiVersion ? { apiVersion } : {}),
    httpOptions: {
      headers: {
        "User-Agent": "aistudio-build",
      },
    },
  });
}

async function withRetry<T>(fn: () => Promise<T>, maxRetries = 3): Promise<T> {
  let lastErr: unknown;
  for (let attempt = 0; attempt < maxRetries; attempt++) {
    try {
      return await fn();
    } catch (err) {
      lastErr = err;
      const msg = err instanceof Error ? err.message : String(err);
      const retryable = /429|500|502|503|504|UNAVAILABLE|ECONNRESET|ETIMEDOUT|timeout/i.test(msg);
      if (!retryable || attempt === maxRetries - 1) throw err;
      await new Promise((r) => setTimeout(r, 900 * (attempt + 1)));
    }
  }
  throw lastErr;
}

function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`${label} timed out after ${ms}ms`)), ms);
    promise.then(
      (val) => {
        clearTimeout(timer);
        resolve(val);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      }
    );
  });
}

async function generateWithTextFallback(
  ai: GoogleGenAI,
  params: Omit<Parameters<GoogleGenAI["models"]["generateContent"]>[0], "model">,
  primaryTimeoutMs = 15000
) {
  try {
    return await withTimeout(
      ai.models.generateContent({ ...params, model: "gemini-4-hydrogen" }),
      primaryTimeoutMs,
      "gemini-4-hydrogen"
    );
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (/503|429|UNAVAILABLE|high demand|overloaded|timed out|timeout/i.test(msg)) {
      const fallbackConfig = params.config ? { ...params.config } : undefined;
      if (fallbackConfig && "thinkingConfig" in fallbackConfig) {
        delete (fallbackConfig as Record<string, unknown>).thinkingConfig;
      }
      return await withRetry(
        () =>
          withTimeout(
            ai.models.generateContent({
              ...params,
              config: fallbackConfig,
              model: "gemini-3.1-flash-lite",
            }),
            20000,
            "gemini-3.1-flash-lite"
          ),
        2
      );
    }
    throw err;
  }
}

export interface ChatTurnInput {
  role: "user" | "assistant";
  content: string;
}

export interface DirectorBotResult {
  reply: string;
  blueprint?: VideoBlueprint;
}

export async function chatWithDirector(
  history: ChatTurnInput[],
  activeContext?: { aspectRatio?: string; styleId?: number; language?: string }
): Promise<DirectorBotResult> {
  const ai = getClient();

  const styleSummary = VIDEO_STYLES.map(
    (s) => `${s.id}: ${s.name} [${s.category}] (${s.faceless ? "faceless" : "narrator"})`
  ).join("; ");
  const voiceSummary = DEFAULT_ELEVEN_VOICES.map(
    (v) => `${v.voiceId} (${v.name})`
  ).join("; ");
  const captionSummary = CAPTION_TEMPLATES.slice(0, 14)
    .map((c) => `${c.id}: ${c.name}`)
    .join("; ");

  const systemInstruction = `You are Shabeer AI Director — an expert AI Video Producer Bot inside Shabeer AI Video Studio.
You help creators build engaging YouTube story videos (16:9) and Shorts/Reels (9:16) across Raven Stories, Navy, Military, Breaking News, and AI Image Stories in Urdu, Roman Urdu, Hindi, or English.

Core rules:
1. Reply in the same language the user writes in (Urdu script, Roman Urdu, Hindi, or English). Keep your reply helpful, concise, and direct.
2. Whenever the user gives a story idea, topic, rough outline, or pastes a script — OR asks to modify a previous blueprint — you MUST return a complete updated "blueprint" object alongside your reply.
3. For every scene in blueprint.scenes:
   - Write concrete, filmable English Matchstock Media search queries in "primaryQuery" (2 to 4 concrete visual words directly matching the exact spoken words, e.g. "navy aircraft carrier ocean", "military soldiers tactical helicopter", "breaking news courtroom podium", "rainy city street night").
   - NEVER put character proper names (like "Derek", "Ali", "Carol") or abstract filler words ("about", "thought", "said") in primaryQuery or backupQuery!
   - Provide a broader 2-3 word "backupQuery".
   - Provide a detailed visual "imagePrompt" suitable for Nano Banana Pro cinematic image generation matching that scene's spoken moment.
   - Keep each scene duration around 10 seconds (matching ~23 words per scene).
4. Pick valid IDs from:
   - Styles: ${styleSummary}
   - Voices: ${voiceSummary}
   - Captions: ${captionSummary}
5. Current studio context: ${JSON.stringify(activeContext || {})}.`;

  const contents = history.slice(-10).map((turn) => ({
    role: turn.role === "assistant" ? "model" : "user",
    parts: [{ text: turn.content }],
  }));

  const response = await generateWithTextFallback(ai, {
    contents,
    config: {
      systemInstruction,
      responseMimeType: "application/json",
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          reply: {
            type: Type.STRING,
            description: "Conversational reply to the user in their language.",
          },
          hasBlueprint: {
            type: Type.BOOLEAN,
            description: "True if a ready-to-build video blueprint is included.",
          },
          blueprint: {
            type: Type.OBJECT,
            description: "Complete structured video production blueprint when hasBlueprint is true.",
            properties: {
              title: { type: Type.STRING },
              language: { type: Type.STRING, description: "ur, hi, or en" },
              aspectRatio: { type: Type.STRING, description: "16:9 or 9:16" },
              recommendedStyleId: { type: Type.INTEGER },
              recommendedCaptionId: { type: Type.STRING },
              recommendedVoiceId: { type: Type.STRING },
              theme: { type: Type.STRING, description: "Short visual atmosphere theme in English" },
              script: { type: Type.STRING, description: "Complete polished narration script" },
              scenes: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    narration: { type: Type.STRING },
                    durationSec: { type: Type.NUMBER },
                    primaryQuery: { type: Type.STRING },
                    backupQuery: { type: Type.STRING },
                    imagePrompt: { type: Type.STRING },
                    mood: { type: Type.STRING },
                  },
                  required: ["narration", "durationSec", "primaryQuery", "backupQuery", "mood"],
                },
              },
            },
            required: [
              "title",
              "language",
              "aspectRatio",
              "recommendedStyleId",
              "recommendedCaptionId",
              "recommendedVoiceId",
              "theme",
              "script",
              "scenes",
            ],
          },
        },
        required: ["reply", "hasBlueprint"],
      },
    },
  });

  const raw = (response.text ?? "{}").trim();
  const parsed = JSON.parse(raw) as {
    reply?: string;
    hasBlueprint?: boolean;
    blueprint?: VideoBlueprint;
  };

  let blueprint: VideoBlueprint | undefined;
  if (parsed.hasBlueprint && parsed.blueprint && parsed.blueprint.scenes?.length > 0) {
    const bp = parsed.blueprint;
    const validStyle = VIDEO_STYLES.some((s) => s.id === bp.recommendedStyleId)
      ? bp.recommendedStyleId
      : 13;
    const validCaption = CAPTION_TEMPLATES.some((c) => c.id === bp.recommendedCaptionId)
      ? bp.recommendedCaptionId
      : "cap_blue_pill_karaoke";
    const validVoice = DEFAULT_ELEVEN_VOICES.some((v) => v.voiceId === bp.recommendedVoiceId)
      ? bp.recommendedVoiceId
      : DEFAULT_ELEVEN_VOICES[0].voiceId;
    const validRatio = bp.aspectRatio === "9:16" ? "9:16" : "16:9";
    const validLang = bp.language === "ur" || bp.language === "hi" ? bp.language : "en";

    blueprint = {
      ...bp,
      aspectRatio: validRatio,
      language: validLang,
      recommendedStyleId: validStyle,
      recommendedCaptionId: validCaption,
      recommendedVoiceId: validVoice,
      scenes: bp.scenes.map((sc) => ({
        narration: sc.narration?.trim() || "",
        durationSec: Math.max(3, Math.min(45, Number(sc.durationSec) || 10)),
        primaryQuery: sanitizeVisualQuery(sc.primaryQuery, bp.theme || "cinematic city night"),
        backupQuery: sanitizeVisualQuery(sc.backupQuery, "cinematic dramatic scene"),
        imagePrompt: (sc.imagePrompt || "").trim() || undefined,
        mood: sc.mood || "dramatic",
      })),
    };
  }

  return {
    reply: parsed.reply || "Video plan ready.",
    blueprint,
  };
}

export function sanitizeVisualQuery(q: string | undefined, fallback: string): string {
  const cleaned = (q || "")
    .replace(/[^a-zA-Z0-9\s-]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (cleaned.length < 3) return fallback;
  return cleaned.split(" ").slice(0, 5).join(" ");
}

function buildSmartKeywordQuery(text: string, fallback: string): string {
  const lower = text.toLowerCase();
  // Niche-aware Matchstock visual boosters so every spoken topic hits accurate footage
  const domainMatches: Array<[RegExp, string]> = [
    [/\b(navy|warship|carrier|submarine|destroyer|fleet|sailor|admiral|seal team|maritime)\b/, "navy warship ocean deck"],
    [/\b(military|soldier|army|combat|helicopter|platoon|tactical|veteran|troops|marine)\b/, "military soldiers tactical"],
    [/\b(police|detective|court|judge|lawyer|arrest|crime|evidence|investigation)\b/, "courtroom police investigation"],
    [/\b(breaking|news|president|senate|congress|press|headline|broadcast|reporter)\b/, "news press conference city"],
    [/\b(ranch|cattle|barn|fence|horse|farm|cottage|porch|truck|dog|k9|shepherd)\b/, "ranch farm cabin countryside"],
    [/\b(hospital|doctor|ambulance|surgery|patient|nurse|clinic)\b/, "hospital corridor doctor"],
    [/\b(rain|storm|night|street|city|alley|car|driving|headlights)\b/, "rainy city street night"],
    [/\b(office|boardroom|ceo|envelope|contract|meeting|suit|bank|money)\b/, "dark corporate office desk"],
    [/\b(wedding|waltz|ballroom|bride|ring|gown|mansion|chandelier)\b/, "luxury ballroom mansion night"],
    [/\b(forest|mountain|snow|winter|cabin|river|creek|ocean|waves)\b/, "misty forest mountain river"],
  ];
  for (const [re, q] of domainMatches) {
    if (re.test(lower)) return q;
  }
  const stopWords = new Set([
    "the", "and", "that", "this", "with", "from", "have", "were", "they", "their", "about",
    "into", "when", "then", "than", "what", "which", "there", "would", "could", "should",
    "said", "told", "asked", "looked", "felt", "thought", "knew", "just", "very", "like",
    "your", "been", "being", "after", "before", "over", "under", "again", "never", "always",
    "because", "really", "didn", "don", "doesn", "wasn", "weren", "you", "here", "going",
  ]);
  const nouns = lower
    .replace(/[^a-z\s]/g, " ")
    .split(/\s+/)
    .filter((w) => w.length >= 4 && !stopWords.has(w))
    .slice(0, 3);
  return nouns.length >= 2 ? sanitizeVisualQuery(nouns.join(" "), fallback) : fallback;
}

export async function planScenesFromScript(
  script: string,
  targetSceneSec: number,
  theme?: string,
  totalDurationSec?: number,
  nicheCategory?: string
): Promise<VideoBlueprint["scenes"]> {
  const ai = getClient();
  const safeTarget = Math.max(5, Math.min(40, Math.round(targetSceneSec || 10)));
  const wordCount = script.trim().split(/\s+/).filter(Boolean).length;
  const estTotal =
    totalDurationSec && totalDurationSec > 2
      ? totalDurationSec
      : Math.max(8, Math.round(wordCount / 2.3));
  // Support up to 48 scenes so 10-second pacing works smoothly even on long stories
  const desiredCount = Math.max(2, Math.min(48, Math.max(1, Math.round(estTotal / safeTarget))));
  const baseFallbackQuery = sanitizeVisualQuery(theme, "cinematic dramatic storytelling");

  // Deterministic sentence/word chunker used as fallback OR pre-slicer for very long scripts
  const splitScriptIntoBeats = (count: number): string[] => {
    const clean = script.replace(/\s+/g, " ").trim();
    const sentences = clean.split(/(?<=[.!?؟۔])\s+/).filter(Boolean);
    if (sentences.length >= count) {
      const totalChars = sentences.reduce((a, s) => a + s.length, 0) || 1;
      const targetChars = totalChars / count;
      const beats: string[] = [];
      let cur = "";
      for (const s of sentences) {
        if (cur && cur.length + s.length > targetChars * 1.15 && beats.length < count - 1) {
          beats.push(cur.trim());
          cur = s;
        } else {
          cur = cur ? `${cur} ${s}` : s;
        }
      }
      if (cur.trim()) beats.push(cur.trim());
      return beats;
    }
    const words = clean.split(/\s+/).filter(Boolean);
    const perBeat = Math.max(4, Math.ceil(words.length / count));
    const beats: string[] = [];
    for (let i = 0; i < words.length; i += perBeat) {
      beats.push(words.slice(i, i + perBeat).join(" "));
    }
    return beats.length > 0 ? beats : [clean];
  };

  const fallbackSplitScenes = (): VideoBlueprint["scenes"] => {
    const beats = splitScriptIntoBeats(desiredCount);
    return beats.map((narr) => {
      const q = buildSmartKeywordQuery(narr, baseFallbackQuery);
      return {
        narration: narr,
        durationSec: safeTarget,
        primaryQuery: q,
        backupQuery: baseFallbackQuery,
        imagePrompt: `Cinematic photorealistic film still illustrating: ${narr.slice(0, 180)}. ${
          theme || "Dramatic cinematic lighting, 35mm film grain, ultra detailed, no text or watermarks."
        }`,
        mood: "dramatic",
      };
    });
  };

  // For long stories (> 18 beats), pre-slice into exact target-second beats and ask Gemini in compact batches for exact Matchstock queries + Nano Banana image prompts!
  if (desiredCount > 18) {
    const beats = splitScriptIntoBeats(desiredCount);
    const results: VideoBlueprint["scenes"] = [];
    const batchSize = 14;
    for (let start = 0; start < beats.length; start += batchSize) {
      const slice = beats.slice(start, start + batchSize);
      const numbered = slice.map((b, idx) => `${idx + 1}. ${b.slice(0, 260)}`).join("\n");
      const batchPrompt = `For each numbered narration segment below, produce an exact English Matchstock Media search query (2-4 concrete filmable words matching the spoken nouns/action — NEVER character names), a 2-3 word backupQuery, a rich cinematic Nano Banana Pro imagePrompt (no text/letters in image), and a 1-word mood.
${nicheCategory ? `Niche style: ${nicheCategory}.` : ""}
${theme ? `Visual atmosphere: ${theme}.` : ""}

SEGMENTS:
${numbered}`;
      try {
        const resp = await generateWithTextFallback(
          ai,
          {
            contents: batchPrompt,
            config: {
              thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
              responseMimeType: "application/json",
              responseSchema: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    primaryQuery: { type: Type.STRING },
                    backupQuery: { type: Type.STRING },
                    imagePrompt: { type: Type.STRING },
                    mood: { type: Type.STRING },
                  },
                  required: ["primaryQuery", "backupQuery", "imagePrompt", "mood"],
                },
              },
            },
          },
          14000
        );
        const arr = JSON.parse((resp.text ?? "[]").trim()) as Array<{
          primaryQuery?: string;
          backupQuery?: string;
          imagePrompt?: string;
          mood?: string;
        }>;
        for (let i = 0; i < slice.length; i++) {
          const item = arr[i];
          const narr = slice[i];
          const smartFb = buildSmartKeywordQuery(narr, baseFallbackQuery);
          results.push({
            narration: narr,
            durationSec: safeTarget,
            primaryQuery: sanitizeVisualQuery(item?.primaryQuery, smartFb),
            backupQuery: sanitizeVisualQuery(item?.backupQuery, baseFallbackQuery),
            imagePrompt:
              (item?.imagePrompt || "").trim() ||
              `Cinematic film frame depicting ${smartFb}: ${narr.slice(0, 160)}, realistic lighting, no text`,
            mood: item?.mood || "dramatic",
          });
        }
      } catch {
        for (const narr of slice) {
          const smartFb = buildSmartKeywordQuery(narr, baseFallbackQuery);
          results.push({
            narration: narr,
            durationSec: safeTarget,
            primaryQuery: smartFb,
            backupQuery: baseFallbackQuery,
            imagePrompt: `Cinematic dramatic film still showing ${smartFb}: ${narr.slice(0, 160)}, ultra detailed, no text`,
            mood: "dramatic",
          });
        }
      }
    }
    return results;
  }

  const prompt = `Break the following narration script into exactly ${desiredCount} sequential visual scenes (each around ${safeTarget} seconds, summing close to ${Math.round(estTotal)} seconds total).
Preserve the exact original narration text distributed naturally across all scenes without omitting words.
For EACH scene:
1. "primaryQuery": 2 to 4 concrete, filmable ENGLISH Matchstock Media visual words directly matching the exact words spoken in that scene (e.g. "navy aircraft carrier sea", "military helicopter desert", "breaking news podium", "cattle ranch wooden barn", "rainy window night"). NEVER include character names or abstract verbs like "said" or "thought".
2. "backupQuery": a slightly broader 2-3 word visual query.
3. "imagePrompt": a vivid, cinematic visual scene description for Nano Banana Pro AI image generation depicting the exact moment spoken (photorealistic film still, dramatic lighting, NO embedded text/captions/watermarks).
${nicheCategory ? `Niche template category: "${nicheCategory}".` : ""}
${theme ? `Overall visual atmosphere: "${theme}".` : ""}

SCRIPT:
${script}`;

  try {
    const response = await generateWithTextFallback(
      ai,
      {
        contents: prompt,
        config: {
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          responseMimeType: "application/json",
          responseSchema: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                narration: { type: Type.STRING },
                durationSec: { type: Type.NUMBER },
                primaryQuery: { type: Type.STRING },
                backupQuery: { type: Type.STRING },
                imagePrompt: { type: Type.STRING },
                mood: { type: Type.STRING },
              },
              required: ["narration", "durationSec", "primaryQuery", "backupQuery", "imagePrompt", "mood"],
            },
          },
        },
      },
      15000
    );

    const raw = (response.text ?? "[]").trim();
    const arr = JSON.parse(raw) as VideoBlueprint["scenes"];
    if (!Array.isArray(arr) || arr.length === 0) {
      return fallbackSplitScenes();
    }

    return arr.map((sc) => {
      const narr = (sc.narration || "").trim();
      const smartFb = buildSmartKeywordQuery(narr, baseFallbackQuery);
      return {
        narration: narr,
        durationSec: Math.max(4, Math.min(60, Number(sc.durationSec) || safeTarget)),
        primaryQuery: sanitizeVisualQuery(sc.primaryQuery, smartFb),
        backupQuery: sanitizeVisualQuery(sc.backupQuery, baseFallbackQuery),
        imagePrompt:
          (sc.imagePrompt || "").trim() ||
          `Cinematic film frame depicting ${smartFb}: ${narr.slice(0, 160)}, realistic lighting, no text`,
        mood: sc.mood || "dramatic",
      };
    });
  } catch {
    return fallbackSplitScenes();
  }
}

/**
 * Generate a bespoke story scene image using Nano Banana Pro (`gemini-3-pro-image`)
 * following @google/genai guidelines (server-side, imageConfig, parts iteration, no responseMimeType).
 */
export async function generateNanoBananaSceneImage(opts: {
  prompt: string;
  aspectRatio: AspectRatio;
  outPath: string;
  theme?: string;
  nicheCategory?: string;
}): Promise<{ filePath: string; modelUsed: string }> {
  const ai = getClient();
  const fullPrompt = [
    opts.prompt.trim(),
    opts.nicheCategory ? `Visual genre: ${opts.nicheCategory}.` : "",
    opts.theme ? `Atmosphere & color grade: ${opts.theme}.` : "",
    "Ultra-detailed cinematic 35mm film still, dramatic natural lighting, sharp focus, rich composition. Strictly NO text, NO subtitles, NO watermarks, NO logos.",
  ]
    .filter(Boolean)
    .join(" ");

  const candidateModels = [
    "gemini-3-pro-image",
    "gemini-nano-banana-2.1",
    "gemini-3.1-flash-lite-image",
  ] as const;

  const tryModel = async (modelName: (typeof candidateModels)[number]) => {
    const response = await withTimeout(
      ai.models.generateContent({
        model: modelName,
        contents: {
          parts: [{ text: fullPrompt }],
        },
        config: {
          imageConfig: {
            aspectRatio: opts.aspectRatio,
            imageSize: "1K",
          },
        },
      }),
      45000,
      modelName
    );

    for (const part of response.candidates?.[0]?.content?.parts ?? []) {
      if (part.inlineData?.data) {
        const buf = Buffer.from(part.inlineData.data, "base64");
        if (buf.length > 2000) {
          fs.writeFileSync(opts.outPath, buf);
          return { filePath: opts.outPath, modelUsed: modelName };
        }
      }
    }
    throw new Error(`${modelName} returned no image bytes.`);
  };

  let lastMsg = "";
  let sawBillingQuota = false;
  for (const modelName of candidateModels) {
    try {
      return await withRetry(() => tryModel(modelName), modelName === "gemini-3-pro-image" ? 2 : 1);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      lastMsg = msg;
      if (/403|PERMISSION_DENIED|API_KEY_INVALID|billing|RESOURCE_EXHAUSTED|429/i.test(msg)) {
        sawBillingQuota = true;
        continue;
      }
      if (/404|NOT_FOUND|503|UNAVAILABLE/i.test(msg)) {
        continue;
      }
      throw err;
    }
  }

  if (sawBillingQuota) {
    throw new Error(
      "Nano Banana Pro AI Image generation requires a billing-enabled Gemini API key in AI Studio Settings > Secrets. Switch Background Mode to 'Matchstock Media' to render 100% free with Pinterest & Stock clips."
    );
  }
  throw new Error(`Nano Banana Pro could not generate scene image: ${lastMsg.slice(0, 140)}`);
}

let transcribeModelQuotaExhaustedUntil = 0;

async function transcribeInlineAudio(
  base64Audio: string,
  mimeType: string,
  prompt: string,
  timeoutMs = 25000
): Promise<string> {
  const parts = [
    { inlineData: { mimeType: mimeType || "audio/mpeg", data: base64Audio } },
    { text: prompt },
  ];

  // Try dedicated transcribe model first unless we already saw 429 quota exhaustion recently
  if (Date.now() > transcribeModelQuotaExhaustedUntil) {
    try {
      const aiBeta = getClient("v1beta");
      const res = await withTimeout(
        aiBeta.models.generateContent({
          model: "gemini-3.5-transcribe",
          contents: { parts },
        }),
        timeoutMs,
        "gemini-3.5-transcribe"
      );
      const txt = (res.text ?? "").trim();
      if (txt) return txt;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (/429|RESOURCE_EXHAUSTED|quota/i.test(msg)) {
        // Skip transcribe model for 15 minutes and immediately fall back to multimodal Gemini models
        transcribeModelQuotaExhaustedUntil = Date.now() + 15 * 60 * 1000;
      }
      // Fall through to standard multimodal Gemini models
    }
  }

  const ai = getClient();
  const fallbackModels = ["gemini-4-hydrogen", "gemini-3.1-flash-lite"] as const;
  let lastErr: unknown;
  for (const model of fallbackModels) {
    try {
      const res = await withTimeout(
        ai.models.generateContent({
          model,
          contents: { parts },
        }),
        timeoutMs,
        model
      );
      const txt = (res.text ?? "").trim();
      if (txt) return txt;
    } catch (err) {
      lastErr = err;
    }
  }
  if (lastErr) throw lastErr;
  return "";
}

export async function transcribeAudioFile(
  filePath: string,
  mimeType: string
): Promise<string> {
  let targetPath = filePath;
  let targetMime = mimeType || "audio/mpeg";
  let tempCompressed: string | null = null;

  try {
    const stat = fs.statSync(filePath);
    // Compress large uploads (>8MB) to mono 24kbps MP3 so long story audio transcribes cleanly in 1 request
    if (stat.size > 8 * 1024 * 1024) {
      tempCompressed = `${filePath}.tx_${Date.now()}.mp3`;
      await execFileAsync(
        "ffmpeg",
        [
          "-y",
          "-v",
          "error",
          "-i",
          filePath,
          "-ac",
          "1",
          "-ar",
          "16000",
          "-c:a",
          "libmp3lame",
          "-b:a",
          "24k",
          tempCompressed,
        ],
        { timeout: 60000 }
      );
      targetPath = tempCompressed;
      targetMime = "audio/mpeg";
    }

    const base64Audio = fs.readFileSync(targetPath).toString("base64");
    const text = await transcribeInlineAudio(
      base64Audio,
      targetMime,
      "Transcribe this narration audio accurately in its original spoken language. Return only the clean transcript text without extra commentary or timestamps. If there is only tone/music and no speech, return an empty string.",
      45000
    );

    return text.trim();
  } finally {
    if (tempCompressed) {
      fs.rmSync(tempCompressed, { force: true });
    }
  }
}

export async function alignCaptionsToAudio(opts: {
  audioPath: string;
  speechSegments: SpeechInterval[];
  workDir: string;
  referenceScript?: string;
  onProgress?: (doneBlocks: number, totalBlocks: number) => void;
}): Promise<TimedCaptionSegment[]> {
  const { audioPath, speechSegments, workDir, referenceScript, onProgress } = opts;
  if (!speechSegments || speechSegments.length === 0) return [];

  const cleanRef = (referenceScript || "").replace(/\s+/g, " ").trim();
  const tmpDir = path.join(workDir, `caption_sync_${Date.now()}`);
  fs.mkdirSync(tmpDir, { recursive: true });

  interface SyncBlock {
    startSec: number;
    endSec: number;
    subSegments: SpeechInterval[];
  }

  // Smart block grouping:
  // <= 25 segments: 1:1 per spoken phrase (~2-4s each)
  // 26-80 segments: ~14s pause-bounded blocks
  // > 80 segments (10+ min stories): ~26s pause-bounded blocks (~22 blocks total -> ~8s with concurrency 8)
  const maxBlockSpan =
    speechSegments.length <= 25 ? 0 : speechSegments.length <= 80 ? 14 : 26;
  const maxSubsPerBlock = speechSegments.length <= 80 ? 6 : 12;

  const blocks: SyncBlock[] = [];
  for (const seg of speechSegments) {
    const prev = blocks[blocks.length - 1];
    if (
      prev &&
      maxBlockSpan > 0 &&
      seg.endSec - prev.startSec <= maxBlockSpan &&
      prev.subSegments.length < maxSubsPerBlock
    ) {
      prev.endSec = seg.endSec;
      prev.subSegments.push({ ...seg });
    } else {
      blocks.push({
        startSec: seg.startSec,
        endSec: seg.endSec,
        subSegments: [{ ...seg }],
      });
    }
  }

  try {
    const blockResults: Array<TimedCaptionSegment[] | null> = new Array(blocks.length).fill(null);
    const concurrency = 8;
    let completed = 0;

    for (let i = 0; i < blocks.length; i += concurrency) {
      const batch = blocks.slice(i, i + concurrency);
      await Promise.all(
        batch.map(async (blk, offset) => {
          const idx = i + offset;
          const padStart = Math.max(0, blk.startSec - 0.04);
          const padEnd = blk.endSec + 0.06;
          const slicePath = path.join(tmpDir, `blk_${String(idx).padStart(3, "0")}.mp3`);
          try {
            await execFileAsync(
              "ffmpeg",
              [
                "-y",
                "-v",
                "error",
                "-ss",
                padStart.toFixed(3),
                "-to",
                padEnd.toFixed(3),
                "-i",
                audioPath,
                "-ac",
                "1",
                "-ar",
                "16000",
                "-c:a",
                "libmp3lame",
                "-b:a",
                "48k",
                slicePath,
              ],
              { timeout: 20000 }
            );
            const b64 = fs.readFileSync(slicePath).toString("base64");
            const spoken = (
              await transcribeInlineAudio(
                b64,
                "audio/mpeg",
                "Transcribe only the exact spoken words in this audio clip in the original spoken language. Output plain transcript text only, no timestamps or commentary.",
                24000
              )
            )
              .replace(/\s+/g, " ")
              .trim();
            if (spoken) {
              if (blk.subSegments.length === 1) {
                blockResults[idx] = [
                  {
                    startSec: blk.startSec,
                    endSec: blk.endSec,
                    text: spoken,
                  },
                ];
              } else {
                blockResults[idx] = distributeTextAcrossSpeechSegments(spoken, blk.subSegments);
              }
            }
          } catch {
            // Handled by coverage check below
          } finally {
            fs.rmSync(slicePath, { force: true });
            completed++;
            onProgress?.(completed, blocks.length);
          }
        })
      );
    }

    const validBlocks = blockResults.filter(
      (r): r is TimedCaptionSegment[] => r !== null && r.length > 0
    );
    if (validBlocks.length >= Math.max(1, Math.floor(blocks.length * 0.45))) {
      return validBlocks.flat();
    }
  } catch {
    // Fall through to deterministic acoustic distribution
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }

  if (cleanRef) {
    return distributeTextAcrossSpeechSegments(cleanRef, speechSegments);
  }
  return [];
}

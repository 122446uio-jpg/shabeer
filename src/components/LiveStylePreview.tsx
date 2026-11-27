import { useEffect, useMemo, useState } from "react";
import { Bell, Pause, Play, Radio, Shield, Volume2 } from "lucide-react";
import {
  DEFAULT_CAPTION_OVERLAY,
  DEFAULT_VOICE_BAR,
  STUDIO_SAMPLE_ASSETS,
  getCaptionById,
  getStyleById,
  getSubscribeTemplateById,
  type AspectRatio,
  type CaptionMode,
  type CaptionOverlayConfig,
  type VoiceBarConfig,
  type WaveformDesign,
} from "../shared/catalog";

interface LiveStylePreviewProps {
  styleId: number;
  captionMode: CaptionMode;
  captionId: string;
  captionConfig?: CaptionOverlayConfig;
  waveform: WaveformDesign;
  voiceBar?: VoiceBarConfig;
  subscribeTemplateId?: string;
  subscribeCustomText?: string;
  aspectRatio: AspectRatio;
  channelName: string;
  characterUrl: string | null;
  sampleLine?: string;
}

const DEFAULT_WORDS = [
  "He",
  "placed",
  "the",
  "sealed",
  "envelope",
  "quietly",
  "on",
  "the",
  "table.",
];

export function LiveStylePreview({
  styleId,
  captionMode,
  captionId,
  captionConfig,
  waveform,
  voiceBar,
  subscribeTemplateId,
  subscribeCustomText,
  aspectRatio,
  channelName,
  characterUrl,
  sampleLine,
}: LiveStylePreviewProps) {
  const [playing, setPlaying] = useState(true);
  const [tick, setTick] = useState(0);

  const style = getStyleById(styleId);
  const resolvedCaptionId = captionMode === "template" ? style.defaultCaptionId : captionId;
  const caption = getCaptionById(resolvedCaptionId);
  const capCfg = { ...DEFAULT_CAPTION_OVERLAY, ...(captionConfig || {}) };
  const vb = { ...DEFAULT_VOICE_BAR, ...(voiceBar || {}) };
  const rawDesign = vb.design !== "style" ? vb.design : waveform;
  const resolvedWave = rawDesign === "style" ? style.defaultWave : rawDesign;
  const isVertical = aspectRatio === "9:16";

  const subSpec = getSubscribeTemplateById(
    subscribeTemplateId !== undefined ? subscribeTemplateId : style.defaultSubscribeId || "none"
  );
  const resolvedSubLabel = (subscribeCustomText || "").trim() || subSpec.label;

  const words = useMemo(() => {
    const clean = (sampleLine || "").trim();
    if (!clean) return DEFAULT_WORDS;
    const split = clean.split(/\s+/).filter(Boolean).slice(0, 9);
    return split.length >= 3 ? split : DEFAULT_WORDS;
  }, [sampleLine]);

  useEffect(() => {
    if (!playing) return;
    const id = window.setInterval(() => setTick((t) => t + 1), 340);
    return () => window.clearInterval(id);
  }, [playing]);

  const activeWordIdx = tick % words.length;
  const charSrc = characterUrl || STUDIO_SAMPLE_ASSETS.narratorPortrait;
  const isKaraoke =
    caption.mode === "pill" ||
    caption.mode === "box" ||
    caption.mode === "word" ||
    caption.mode === "underline";

  const waveBars = useMemo(() => {
    return Array.from({ length: 20 }, (_, i) => {
      const v = Math.abs(Math.sin((tick * 0.72 + i * 0.55) * 1.12));
      return Math.max(16, Math.round(v * 100));
    });
  }, [tick]);

  const voiceBarStyle = useMemo((): React.CSSProperties => {
    if (resolvedWave === "vertical" && !isVertical) {
      return {
        right: "32.5%",
        top: "12%",
        bottom: "12%",
        width: "16px",
        opacity: vb.opacity,
      };
    }

    const wPct = Math.max(15, Math.min(92, vb.widthPct));
    const hPct = Math.max(4, Math.min(18, vb.heightPct));
    const base: React.CSSProperties = {
      width: `${wPct}%`,
      height: `${hPct}%`,
      opacity: vb.opacity,
    };

    if (vb.position === "custom") {
      return { ...base, left: `${vb.xPct}%`, top: `${vb.yPct}%` };
    }
    if (vb.position === "top-left") return { ...base, left: "4%", top: "14%" };
    if (vb.position === "top-center") return { ...base, left: "50%", top: "14%", transform: "translateX(-50%)" };
    if (vb.position === "top-right") return { ...base, right: "4%", top: "14%" };
    if (vb.position === "bottom-center") return { ...base, left: "50%", bottom: "22%", transform: "translateX(-50%)" };
    if (vb.position === "bottom-right") return { ...base, right: "4%", bottom: "22%" };
    return { ...base, left: "4%", bottom: "22%" };
  }, [resolvedWave, isVertical, vb]);

  const subPosClass = (() => {
    if (subSpec.isTicker) return "top-0 inset-x-0";
    if (subSpec.position === "top-right") return "top-2.5 right-2.5";
    if (subSpec.position === "top-center") return "top-2.5 left-1/2 -translate-x-1/2";
    if (subSpec.position === "bottom-left") return "bottom-12 left-2.5";
    if (subSpec.position === "bottom-right") return "bottom-12 right-2.5";
    if (subSpec.position === "bottom-center") return "bottom-12 left-1/2 -translate-x-1/2";
    return "top-2.5 left-2.5";
  })();

  const captionContainerStyle = useMemo((): React.CSSProperties => {
    const vPct = Math.max(4, Math.min(45, capCfg.marginVPct));
    if (caption.position === "top-center") {
      return { top: `${vPct}%`, left: "4%", right: "4%", textAlign: "center" };
    }
    if (caption.position === "left-middle" && !isVertical) {
      return { top: "50%", transform: "translateY(-50%)", left: "4%", right: "36%", textAlign: "left" };
    }
    if (caption.position === "center-right" && !isVertical) {
      return { top: "50%", transform: "translateY(-50%)", left: "34%", right: "4%", textAlign: "center" };
    }
    if (caption.position === "bottom-left" && !isVertical) {
      return { bottom: `${vPct}%`, left: "4%", right: "34%", textAlign: "left" };
    }
    if (caption.position === "bottom-right" && !isVertical) {
      return { bottom: `${vPct}%`, left: "34%", right: "4%", textAlign: "right" };
    }
    return { bottom: `${vPct}%`, left: "4%", right: "4%", textAlign: "center" };
  }, [capCfg.marginVPct, caption.position, isVertical]);

  const baseFontPx = Math.round((isVertical ? 12 : 14) * capCfg.fontScale);

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
            #{style.id} · {style.name}
            <span className="ml-2 text-xs font-normal text-slate-500 dark:text-slate-400">
              {style.category}
            </span>
          </div>
          <div className="text-xs text-slate-500 dark:text-slate-400 truncate">
            {aspectRatio} · {capCfg.enabled ? caption.name : "Captions Off"} ·{" "}
            {resolvedWave === "off" ? "Voice Bar Off" : `${resolvedWave} bar`}
            {subSpec.id !== "none" ? ` · ${subSpec.name}` : ""}
          </div>
        </div>
        <button
          type="button"
          onClick={() => setPlaying((p) => !p)}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 transition-colors whitespace-nowrap shrink-0"
        >
          {playing ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
          {playing ? "Pause Motion" : "Play Motion"}
        </button>
      </div>

      {/* Stage container */}
      <div className="flex justify-center bg-slate-950 rounded-xl p-3 border border-slate-200 dark:border-slate-800">
        <div
          className={`relative overflow-hidden rounded-lg bg-slate-900 select-none shadow-sm ${
            isVertical ? "w-[225px] aspect-[9/16]" : "w-full aspect-video"
          }`}
        >
          {/* Animated Backdrop */}
          <img
            src={style.sampleBackdrop}
            alt={`${style.name} backdrop`}
            referrerPolicy="no-referrer"
            className="absolute inset-0 w-full h-full object-cover transition-transform duration-1000 ease-out"
            style={{
              transform: playing ? `scale(${1.04 + (tick % 12) * 0.005})` : "scale(1.04)",
              filter: style.darkBg ? "brightness(0.62) saturate(0.85)" : "brightness(0.82)",
            }}
          />

          {/* Contrast scrim for captions */}
          <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-black/15 to-black/25 pointer-events-none" />

          {/* Niche Breaking News Top Banner */}
          {style.hasNewsBanner && subSpec.id === "none" && (
            <div className="absolute top-0 inset-x-0 bg-red-700/95 text-white px-3 py-1 flex items-center gap-2 text-[9px] font-bold tracking-wider uppercase">
              <Radio className="w-3 h-3 text-amber-300 shrink-0" />
              <span className="truncate">BREAKING STORY · {channelName.trim() || "LIVE REPORT"}</span>
            </div>
          )}

          {/* Niche Navy / Military Tactical HUD */}
          {style.hasTacticalHud && (
            <div className="absolute top-2 right-2.5 flex items-center gap-1.5 px-2 py-0.5 rounded bg-slate-950/75 border border-sky-400/40 text-[9px] font-mono text-sky-300 tracking-wider">
              <Shield className="w-2.5 h-2.5" />
              <span>OPS · LIVE FEED</span>
            </div>
          )}

          {/* Style 2: Photo Card Backdrop */}
          {!style.faceless && style.layoutType === "photo-card" && (
            <div
              className={`absolute bg-white p-1.5 rounded-md shadow-lg ${
                isVertical ? "top-10 left-5 right-5 h-[36%]" : "top-4 left-[12%] right-[12%] h-[62%]"
              }`}
            >
              <img
                src={charSrc}
                alt="Story photo card"
                referrerPolicy="no-referrer"
                className="w-full h-full object-cover rounded-sm"
              />
            </div>
          )}

          {/* Subscribe Overlay Template (14 Templates) */}
          {subSpec.id !== "none" && resolvedSubLabel ? (
            subSpec.isTicker ? (
              <div
                className={`absolute ${subPosClass} px-3 py-1.5 flex items-center justify-center gap-2 shadow-md`}
                style={{
                  backgroundColor: subSpec.bgHex,
                  color: subSpec.textHex,
                  borderBottom: `2px solid ${subSpec.accentHex}`,
                }}
              >
                <span
                  className="w-2 h-2 rounded-full shrink-0"
                  style={{ backgroundColor: subSpec.accentHex }}
                />
                <span className="text-[9px] font-bold tracking-wider uppercase truncate">
                  {resolvedSubLabel}
                </span>
              </div>
            ) : (
              <div
                className={`absolute ${subPosClass} flex items-center gap-1.5 px-2.5 py-1 rounded shadow-md border border-white/10`}
                style={{
                  backgroundColor: `${subSpec.bgHex}EB`,
                  color: subSpec.textHex,
                  borderLeft: `3px solid ${subSpec.accentHex}`,
                }}
              >
                <div className="leading-tight">
                  <div className="text-[9px] font-extrabold tracking-wide uppercase">
                    {resolvedSubLabel}
                  </div>
                  {subSpec.subLabel && (
                    <div className="text-[7px] opacity-80 tracking-wider uppercase">
                      {subSpec.subLabel}
                    </div>
                  )}
                </div>
                {subSpec.hasBell && (
                  <Bell className="w-3 h-3 shrink-0" style={{ color: subSpec.accentHex }} />
                )}
              </div>
            )
          ) : (
            <>
              {style.hasPills && (
                <div className="absolute top-3 left-3 flex flex-col gap-1">
                  {["Subscribe", "Like", "Share"].map((lbl) => (
                    <span
                      key={lbl}
                      className="px-2 py-0.5 text-[9px] font-bold rounded-full bg-red-600 text-white tracking-wide w-fit"
                    >
                      {lbl}
                    </span>
                  ))}
                </div>
              )}
              {style.hasSubscribeBar && (
                <div
                  className={`absolute top-2.5 ${
                    style.hasSubscribeBar === "right" ? "right-2.5" : "left-2.5"
                  } flex items-center gap-1.5 bg-white/95 text-slate-900 rounded px-2 py-1 shadow`}
                >
                  <span className="bg-red-600 text-white text-[8px] font-bold px-1.5 py-0.5 rounded-sm">
                    SUBSCRIBE
                  </span>
                  <Volume2 className="w-2.5 h-2.5 text-slate-600" />
                </div>
              )}
            </>
          )}

          {/* Narrator Portrait Overlays */}
          {!style.faceless && style.layoutType === "center-narrator" && (
            <div
              className={`absolute left-1/2 -translate-x-1/2 overflow-hidden rounded-lg border border-white/15 shadow-lg ${
                isVertical ? "top-10 w-[56%] h-[34%]" : "top-6 w-[30%] h-[66%]"
              }`}
            >
              <img src={charSrc} alt="Narrator" referrerPolicy="no-referrer" className="w-full h-full object-cover" />
            </div>
          )}

          {!style.faceless && style.layoutType === "right-narrator" && (
            <div
              className={`absolute overflow-hidden rounded-lg border border-white/15 shadow-lg ${
                isVertical ? "top-10 right-3 w-[44%] h-[30%]" : "top-4 right-3 w-[28%] h-[64%]"
              }`}
            >
              <img src={charSrc} alt="Narrator" referrerPolicy="no-referrer" className="w-full h-full object-cover" />
            </div>
          )}

          {!style.faceless && style.layoutType === "left-narrator" && (
            <div
              className={`absolute overflow-hidden rounded-lg border border-white/15 shadow-lg ${
                isVertical ? "top-10 left-3 w-[44%] h-[30%]" : "top-4 left-3 w-[28%] h-[64%]"
              }`}
            >
              <img src={charSrc} alt="Narrator" referrerPolicy="no-referrer" className="w-full h-full object-cover" />
            </div>
          )}

          {!style.faceless && style.layoutType === "split-right" && (
            <div
              className={`absolute overflow-hidden border-l border-white/20 ${
                isVertical ? "top-0 inset-x-0 h-[32%]" : "top-0 right-0 bottom-0 w-[33%]"
              }`}
            >
              <img src={charSrc} alt="Narrator panel" referrerPolicy="no-referrer" className="w-full h-full object-cover" />
            </div>
          )}

          {!style.faceless && style.layoutType === "split-left" && (
            <div
              className={`absolute overflow-hidden border-r border-white/20 ${
                isVertical ? "top-0 inset-x-0 h-[32%]" : "top-0 left-0 bottom-0 w-[30%]"
              }`}
            >
              <img src={charSrc} alt="Narrator panel" referrerPolicy="no-referrer" className="w-full h-full object-cover" />
            </div>
          )}

          {!style.faceless && style.layoutType === "top-portrait" && (
            <div
              className={`absolute left-1/2 -translate-x-1/2 overflow-hidden rounded-md border border-white/20 shadow ${
                isVertical ? "top-6 w-[52%] h-[28%]" : "top-2 w-[26%] h-[42%]"
              }`}
            >
              <img src={charSrc} alt="Top portrait" referrerPolicy="no-referrer" className="w-full h-full object-cover" />
            </div>
          )}

          {/* Style 7: Channel Nameplate */}
          {style.hasChannelPlate && (
            <div
              className={`absolute bg-slate-900/90 border border-white/15 text-white font-semibold text-[10px] px-3 py-1 rounded text-center truncate ${
                isVertical ? "top-[42%] inset-x-8" : "top-[66%] right-3 w-[28%]"
              }`}
            >
              {channelName.trim() || "Raven Stories"}
            </div>
          )}

          {/* Adjustable Live Voiceover Bar Overlay */}
          {resolvedWave !== "off" && (
            <div
              className={`absolute flex items-center justify-center gap-[2px] pointer-events-none px-2 py-1 ${
                resolvedWave === "vertical" && !isVertical ? "flex-col" : "flex-row"
              } ${vb.bgEnabled ? "rounded-md bg-slate-950/65 border border-white/10" : ""}`}
              style={voiceBarStyle}
            >
              {waveBars.map((hPct, i) => {
                const isLine = resolvedWave === "line";
                const isDot = resolvedWave === "dotted";
                return (
                  <span
                    key={i}
                    className="rounded-full transition-all duration-200"
                    style={{
                      backgroundColor: vb.color || "#38BDF8",
                      ...(resolvedWave === "vertical" && !isVertical
                        ? { height: "2px", width: `${Math.max(4, hPct * 0.14)}px` }
                        : isLine
                        ? {
                            width: "4px",
                            height: "2px",
                            transform: `translateY(${((hPct - 50) / 50) * 6}px)`,
                          }
                        : isDot
                        ? {
                            width: "3px",
                            height: "3px",
                            transform: `translateY(${((hPct - 50) / 50) * 5}px)`,
                          }
                        : {
                            width: "3px",
                            height: `${Math.max(18, hPct)}%`,
                          }),
                    }}
                  />
                );
              })}
            </div>
          )}

          {/* Live Styled Caption Preview (Priority — High Contrast, Zero Color Collision) */}
          {capCfg.enabled && (
            <div className="absolute pointer-events-none" style={captionContainerStyle}>
              <div
                className={`inline-block max-w-full leading-snug font-bold tracking-tight transition-colors ${
                  caption.mode === "band" || caption.mode === "glowband"
                    ? "w-full px-3 py-1.5 rounded-none"
                    : caption.mode === "phrasebox" ||
                      ((caption.mode === "pill" || caption.mode === "box") && capCfg.boldBox)
                    ? "px-3 py-1 rounded-md"
                    : "px-1.5 py-0.5"
                }`}
                style={{
                  fontSize: `${baseFontPx}px`,
                  backgroundColor:
                    caption.mode === "band" || caption.mode === "phrasebox"
                      ? `${caption.highlightColor || "#0F172A"}E6`
                      : caption.mode === "glowband"
                      ? `${caption.highlightColor || "#DB2777"}C2`
                      : (caption.mode === "pill" || caption.mode === "box") && capCfg.boldBox
                      ? "rgba(9, 9, 11, 0.84)"
                      : "transparent",
                  color: caption.textColor,
                  borderLeft: caption.goldEdge ? "3px solid #D4A020" : undefined,
                  textShadow:
                    caption.mode === "band" || caption.mode === "phrasebox"
                      ? "none"
                      : `0 1px 6px ${caption.strokeColor || "#000"}, 0 0 2px #000`,
                }}
              >
                {words.map((rawW, idx) => {
                  const w = caption.uppercase ? rawW.toUpperCase() : rawW;
                  const active = isKaraoke && idx === activeWordIdx;
                  return (
                    <span
                      key={idx}
                      className="inline-block mx-[2px] transition-all duration-150"
                      style={{
                        color: active
                          ? caption.highlightColor || "#FACC15"
                          : caption.textColor,
                        transform: active ? "scale(1.06)" : undefined,
                        borderBottom:
                          active && caption.mode === "underline"
                            ? `2px solid ${caption.highlightColor || "#38BDF8"}`
                            : undefined,
                      }}
                    >
                      {w}
                    </span>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

import { useRef, useState } from "react";
import {
  ArrowRight,
  Bot,
  Film,
  Loader2,
  Play,
  Send,
  Sparkles,
  User,
} from "lucide-react";
import {
  getCaptionById,
  getElevenVoiceById,
  getStyleById,
  type BotMessage,
  type ElevenOfficialVoice,
  type VideoBlueprint,
} from "../shared/catalog";

interface BotWorkspaceProps {
  messages: BotMessage[];
  activeBlueprint: VideoBlueprint | null;
  elevenVoices: ElevenOfficialVoice[];
  sending: boolean;
  onSendMessage: (text: string) => Promise<void>;
  onLoadBlueprint: (bp: VideoBlueprint, autoBuild: boolean) => void;
}

const STARTER_PROMPTS = [
  {
    label: "Urdu Revenge Story (16:9)",
    prompt:
      "مجھے 60 سیکنڈ کی ایک سنسنی خیز اردو بدلہ (Revenge) اسٹوری ویڈیو کا اسکرپٹ اور سین پلان بنا دو جس میں ایک ایماندار ملازم کو غلط الزام لگا کر نکال دیا جاتا ہے اور وہ ایک سال بعد اسی کمپنی کا مالک بن کر واپس آتا ہے۔",
  },
  {
    label: "English Drama Story (16:9)",
    prompt:
      "Write a dramatic 55-second English revenge story about a quiet army veteran who brings a sealed envelope to a family dinner and exposes a 10-year secret. Plan cinematic scenes and stock queries.",
  },
  {
    label: "Viral Vertical Short (9:16)",
    prompt:
      "Create a punchy 35-second 9:16 YouTube Short in Roman Urdu about why silent people are often the most dangerous when underestimated. Give sharp visual scenes for stock footage.",
  },
];

export function BotWorkspace({
  messages,
  activeBlueprint,
  elevenVoices,
  sending,
  onSendMessage,
  onLoadBlueprint,
}: BotWorkspaceProps) {
  const [input, setInput] = useState("");
  const endRef = useRef<HTMLDivElement>(null);

  const handleSubmit = async (e?: React.FormEvent) => {
    e?.preventDefault();
    const trimmed = input.trim();
    if (!trimmed || sending) return;
    setInput("");
    await onSendMessage(trimmed);
    setTimeout(() => endRef.current?.scrollIntoView({ behavior: "smooth" }), 120);
  };

  const totalSec = activeBlueprint
    ? activeBlueprint.scenes.reduce((acc, s) => acc + s.durationSec, 0)
    : 0;

  return (
    <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-stretch">
      {/* Left: Conversational AI Director */}
      <section className="xl:col-span-7 flex flex-col bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl min-h-[620px] max-h-[calc(100vh-140px)]">
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-4">
          <div>
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              AI Video Director Bot
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Describe your story idea in Urdu, Roman Urdu, Hindi, or English — or paste an existing script to plan scenes and stock queries.
            </p>
          </div>
        </div>

        {/* Message Feed */}
        <div className="flex-1 overflow-y-auto px-5 py-5 space-y-5">
          {messages.length === 0 ? (
            <div className="py-6 space-y-6">
              <div className="max-w-lg space-y-2">
                <h3 className="text-lg font-semibold text-slate-900 dark:text-slate-100 text-balance">
                  Tell the AI Bot what video you want to create today
                </h3>
                <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
                  The bot writes or polishes your narration script, splits it into timed scenes, generates accurate English stock search queries (no character-name search bugs), and hands a complete project straight to the Studio.
                </p>
              </div>

              <div className="space-y-2.5">
                <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
                  Try a starter prompt
                </div>
                <div className="grid grid-cols-1 gap-2.5">
                  {STARTER_PROMPTS.map((item) => (
                    <button
                      key={item.label}
                      type="button"
                      disabled={sending}
                      onClick={() => onSendMessage(item.prompt)}
                      className="text-left p-3.5 rounded-lg border border-slate-200 dark:border-slate-800 hover:border-blue-500 dark:hover:border-blue-500 bg-slate-50/70 dark:bg-slate-800/40 transition-colors group"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-semibold text-blue-600 dark:text-blue-400">
                          {item.label}
                        </span>
                        <ArrowRight className="w-3.5 h-3.5 text-slate-400 group-hover:text-blue-600 transition-colors" />
                      </div>
                      <p className="text-sm text-slate-700 dark:text-slate-300 mt-1 line-clamp-2">
                        {item.prompt}
                      </p>
                    </button>
                  ))}
                </div>
              </div>
            </div>
          ) : (
            messages.map((msg) => {
              const isUser = msg.role === "user";
              return (
                <div key={msg.id} className={`flex gap-3 ${isUser ? "justify-end" : "justify-start"}`}>
                  {!isUser && (
                    <div className="w-8 h-8 rounded-lg bg-blue-600 text-white flex items-center justify-center shrink-0 mt-0.5">
                      <Bot className="w-4 h-4" />
                    </div>
                  )}
                  <div
                    className={`max-w-[85%] rounded-xl px-4 py-3 text-sm leading-relaxed ${
                      isUser
                        ? "bg-blue-600 text-white"
                        : "bg-slate-100 dark:bg-slate-800 text-slate-800 dark:text-slate-100"
                    }`}
                  >
                    <div className="whitespace-pre-wrap">{msg.content}</div>
                    {msg.blueprint && (
                      <div className="mt-3 pt-3 border-t border-slate-200/80 dark:border-slate-700 flex flex-wrap items-center justify-between gap-2">
                        <div className="text-xs text-slate-600 dark:text-slate-300 font-mono tabular-nums">
                          {msg.blueprint.title} · {msg.blueprint.aspectRatio} · {msg.blueprint.scenes.length} scenes
                        </div>
                        <button
                          type="button"
                          onClick={() => onLoadBlueprint(msg.blueprint!, true)}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-md bg-blue-600 hover:bg-blue-700 text-white transition-colors whitespace-nowrap"
                        >
                          <Play className="w-3 h-3" />
                          Build Full Video Now
                        </button>
                      </div>
                    )}
                  </div>
                  {isUser && (
                    <div className="w-8 h-8 rounded-lg bg-slate-200 dark:bg-slate-800 text-slate-700 dark:text-slate-300 flex items-center justify-center shrink-0 mt-0.5">
                      <User className="w-4 h-4" />
                    </div>
                  )}
                </div>
              );
            })
          )}

          {sending && (
            <div className="flex items-center gap-3">
              <div className="w-8 h-8 rounded-lg bg-blue-600 text-white flex items-center justify-center shrink-0">
                <Loader2 className="w-4 h-4 animate-spin" />
              </div>
              <div className="text-sm text-slate-500 dark:text-slate-400">
                AI Director is writing your script and planning filmable stock scenes...
              </div>
            </div>
          )}
          <div ref={endRef} />
        </div>

        {/* Composer */}
        <form
          onSubmit={handleSubmit}
          className="p-4 border-t border-slate-200 dark:border-slate-800 flex items-end gap-3"
        >
          <textarea
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                handleSubmit();
              }
            }}
            rows={2}
            placeholder="Write a story idea, paste a script, or ask changes (e.g. 'Make it 9:16 Shorts' or 'Translate to Urdu')..."
            className="flex-1 resize-none rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3.5 py-2.5 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500"
          />
          <button
            type="submit"
            disabled={!input.trim() || sending}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-sm font-semibold transition-colors whitespace-nowrap shrink-0"
          >
            <Send className="w-4 h-4" />
            Send
          </button>
        </form>
      </section>

      {/* Right: Structured Video Blueprint Inspector */}
      <aside className="xl:col-span-5 flex flex-col bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl min-h-[620px] max-h-[calc(100vh-140px)]">
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Production Blueprint
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Generated script, visual queries, and recommended studio settings
            </p>
          </div>
        </div>

        {!activeBlueprint ? (
          <div className="flex-1 flex flex-col items-center justify-center p-8 text-center">
            <Film className="w-9 h-9 text-slate-300 dark:text-slate-700 mb-3" />
            <div className="text-sm font-semibold text-slate-800 dark:text-slate-200">
              No blueprint yet
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 max-w-xs leading-relaxed">
              Send a story prompt or paste a script on the left. The AI Director will assemble a full scene-by-scene blueprint here.
            </p>
          </div>
        ) : (
          <>
            <div className="flex-1 overflow-y-auto px-5 py-4 space-y-5">
              {/* Summary Header */}
              <div className="space-y-1.5">
                <h3 className="text-base font-bold text-slate-900 dark:text-slate-100">
                  {activeBlueprint.title}
                </h3>
                <div className="text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                  {activeBlueprint.aspectRatio} · {activeBlueprint.language.toUpperCase()} ·{" "}
                  {activeBlueprint.scenes.length} scenes · ~{Math.round(totalSec)}s
                </div>
                <div className="text-xs text-slate-600 dark:text-slate-400 pt-1">
                  Style: <span className="font-medium text-slate-900 dark:text-slate-200">{getStyleById(activeBlueprint.recommendedStyleId).name}</span>
                  {" · "}
                  Caption: <span className="font-medium text-slate-900 dark:text-slate-200">{getCaptionById(activeBlueprint.recommendedCaptionId).name}</span>
                  {" · "}
                  Voice: <span className="font-medium text-slate-900 dark:text-slate-200">{getElevenVoiceById(activeBlueprint.recommendedVoiceId, elevenVoices).name}</span>
                </div>
              </div>

              {/* Script */}
              <div className="pt-4 border-t border-slate-200 dark:border-slate-800 space-y-1.5">
                <div className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Narration Script
                </div>
                <div className="text-sm text-slate-700 dark:text-slate-300 bg-slate-50 dark:bg-slate-950 rounded-lg p-3 border border-slate-200/80 dark:border-slate-800 max-h-36 overflow-y-auto whitespace-pre-wrap leading-relaxed">
                  {activeBlueprint.script}
                </div>
              </div>

              {/* Scene Breakdown */}
              <div className="pt-4 border-t border-slate-200 dark:border-slate-800 space-y-2.5">
                <div className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Smart Scene Breakdown ({activeBlueprint.scenes.length})
                </div>
                <div className="divide-y divide-slate-200 dark:divide-slate-800">
                  {activeBlueprint.scenes.map((sc, i) => (
                    <div key={i} className="py-3 first:pt-0 space-y-1">
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-semibold text-slate-900 dark:text-slate-100">
                          Scene {i + 1}
                        </span>
                        <span className="font-mono tabular-nums text-slate-500 dark:text-slate-400">
                          {sc.durationSec}s · {sc.mood}
                        </span>
                      </div>
                      <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                        {sc.narration}
                      </p>
                      <div className="text-[11px] font-mono text-blue-600 dark:text-blue-400">
                        Search: {sc.primaryQuery} <span className="text-slate-400">/ Backup: {sc.backupQuery}</span>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>

            {/* Action Footer */}
            <div className="p-4 border-t border-slate-200 dark:border-slate-800 flex items-center gap-2.5">
              <button
                type="button"
                onClick={() => onLoadBlueprint(activeBlueprint, false)}
                className="flex-1 px-4 py-2.5 text-sm font-semibold rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-700 transition-colors whitespace-nowrap"
              >
                Edit in Studio
              </button>
              <button
                type="button"
                onClick={() => onLoadBlueprint(activeBlueprint, true)}
                className="flex-1 inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-semibold rounded-lg bg-blue-600 hover:bg-blue-700 text-white transition-colors whitespace-nowrap"
              >
                <Sparkles className="w-4 h-4" />
                Auto-Build Full Video
              </button>
            </div>
          </>
        )}
      </aside>
    </div>
  );
}

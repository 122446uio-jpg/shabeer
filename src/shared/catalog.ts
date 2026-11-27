export type AspectRatio = "16:9" | "9:16";
export type VideoQuality = "test" | "final";
export type CaptionMode = "template" | "custom";
export type WaveformDesign = "style" | "off" | "classic" | "gradient" | "line" | "vertical" | "dotted";
export type VoiceEngine = "eleven_official";
export type PremiumStockSource = "mixkit" | "artgrid" | "artlist" | "storyblocks";
export type BackgroundMode = "auto" | "images_10s" | "stock" | "uploaded";
export type StyleNicheCategory =
  | "Raven Stories"
  | "Navy & Maritime"
  | "Military & Tactical"
  | "News & Broadcast"
  | "AI Story & Doc";

export type VoiceBarPosition =
  | "bottom-left"
  | "bottom-center"
  | "bottom-right"
  | "top-left"
  | "top-center"
  | "top-right"
  | "custom";

export interface VoiceBarConfig {
  design: WaveformDesign;
  position: VoiceBarPosition;
  xPct: number; // 0-90
  yPct: number; // 0-90
  widthPct: number; // 15-92
  heightPct: number; // 4-16
  color: string;
  bgEnabled: boolean;
  opacity: number; // 0.3-1
}

export interface CaptionOverlayConfig {
  enabled: boolean;
  fontScale: number; // 0.75 - 1.5
  marginVPct: number; // 4 - 45 (vertical offset from edge)
  boldBox: boolean;
}

export interface TimedCaptionCue {
  startSec: number;
  endSec: number;
  text: string;
}

export interface SubscribeTemplateSpec {
  id: string;
  name: string;
  category: "YouTube" | "Story" | "News" | "Tactical" | "Minimal";
  position: "top-left" | "top-right" | "bottom-left" | "bottom-right" | "top-center" | "bottom-center";
  bgHex: string;
  accentHex: string;
  textHex: string;
  label: string;
  subLabel?: string;
  hasBell?: boolean;
  isTicker?: boolean;
}

export const SUBSCRIBE_TEMPLATES: SubscribeTemplateSpec[] = [
  {
    id: "none",
    name: "None (Off)",
    category: "Minimal",
    position: "top-left",
    bgHex: "#0F172A",
    accentHex: "#DC2626",
    textHex: "#FFFFFF",
    label: "",
  },
  {
    id: "sub_youtube_red_pill",
    name: "Classic Red Subscribe",
    category: "YouTube",
    position: "top-left",
    bgHex: "#DC2626",
    accentHex: "#FFFFFF",
    textHex: "#FFFFFF",
    label: "SUBSCRIBE",
    subLabel: "TURN ON BELL",
    hasBell: true,
  },
  {
    id: "sub_glass_bar_top",
    name: "Frosted Glass Bar",
    category: "YouTube",
    position: "top-left",
    bgHex: "#0F172A",
    accentHex: "#EF4444",
    textHex: "#F8FAFC",
    label: "SUBSCRIBE",
    subLabel: "NEW STORIES DAILY",
    hasBell: true,
  },
  {
    id: "sub_breaking_ticker",
    name: "Breaking News Ticker",
    category: "News",
    position: "top-center",
    bgHex: "#991B1B",
    accentHex: "#FACC15",
    textHex: "#FFFFFF",
    label: "LIVE REPORT · SUBSCRIBE FOR UPDATES",
    isTicker: true,
  },
  {
    id: "sub_gold_vip_card",
    name: "Royal Gold Story Badge",
    category: "Story",
    position: "top-right",
    bgHex: "#111827",
    accentHex: "#D97706",
    textHex: "#FEF3C7",
    label: "SUBSCRIBE",
    subLabel: "RAVEN STORIES",
    hasBell: true,
  },
  {
    id: "sub_minimal_corner_right",
    name: "Minimal Corner Tag",
    category: "Minimal",
    position: "top-right",
    bgHex: "#18181B",
    accentHex: "#E11D48",
    textHex: "#FFFFFF",
    label: "SUBSCRIBE +",
  },
  {
    id: "sub_like_share_stack",
    name: "Like · Subscribe · Share",
    category: "YouTube",
    position: "top-left",
    bgHex: "#B91C1C",
    accentHex: "#FDE047",
    textHex: "#FFFFFF",
    label: "LIKE · SUBSCRIBE · SHARE",
    hasBell: true,
  },
  {
    id: "sub_navy_command_badge",
    name: "Navy Fleet Dispatch",
    category: "Tactical",
    position: "top-left",
    bgHex: "#0C4A6E",
    accentHex: "#38BDF8",
    textHex: "#F0F9FF",
    label: "NAVY DISPATCH",
    subLabel: "SUBSCRIBE FOR OPS",
  },
  {
    id: "sub_military_stencil",
    name: "Military Tactical Plate",
    category: "Tactical",
    position: "top-right",
    bgHex: "#1C2E20",
    accentHex: "#84CC16",
    textHex: "#ECFCCB",
    label: "TACTICAL BRIEF",
    subLabel: "SUBSCRIBE NOW",
  },
  {
    id: "sub_raven_noir_bar",
    name: "Raven Noir Crimson",
    category: "Story",
    position: "top-left",
    bgHex: "#09090B",
    accentHex: "#DC2626",
    textHex: "#FFFFFF",
    label: "RAVEN STORIES",
    subLabel: "SUBSCRIBE",
    hasBell: true,
  },
  {
    id: "sub_arctic_cyan_cta",
    name: "Arctic Cyan Callout",
    category: "YouTube",
    position: "top-right",
    bgHex: "#083344",
    accentHex: "#06B6D4",
    textHex: "#ECFEFF",
    label: "SUBSCRIBE",
    subLabel: "HIT THE BELL",
    hasBell: true,
  },
  {
    id: "sub_verified_creator",
    name: "Verified Creator Bar",
    category: "YouTube",
    position: "top-left",
    bgHex: "#FFFFFF",
    accentHex: "#DC2626",
    textHex: "#0F172A",
    label: "SUBSCRIBE",
    subLabel: "OFFICIAL CHANNEL",
    hasBell: true,
  },
  {
    id: "sub_compact_bell_cta",
    name: "Compact Bell Alert",
    category: "Minimal",
    position: "top-center",
    bgHex: "#1E293B",
    accentHex: "#F59E0B",
    textHex: "#FFFFFF",
    label: "DON'T MISS PART 2 · SUBSCRIBE",
    hasBell: true,
  },
  {
    id: "sub_news_desk_ribbon",
    name: "Broadcast Desk Ribbon",
    category: "News",
    position: "top-right",
    bgHex: "#1E3A8A",
    accentHex: "#EF4444",
    textHex: "#FFFFFF",
    label: "NEWS DESK · SUBSCRIBE",
  },
  {
    id: "sub_emerald_join_bar",
    name: "Emerald Join & Subscribe",
    category: "Story",
    position: "top-left",
    bgHex: "#064E3B",
    accentHex: "#10B981",
    textHex: "#ECFDF5",
    label: "JOIN & SUBSCRIBE",
    subLabel: "FULL EPISODES",
    hasBell: true,
  },
];

export const DEFAULT_VOICE_BAR: VoiceBarConfig = {
  design: "style",
  position: "bottom-left",
  xPct: 4,
  yPct: 72,
  widthPct: 28,
  heightPct: 8,
  color: "#38BDF8",
  bgEnabled: true,
  opacity: 0.9,
};

export const DEFAULT_CAPTION_OVERLAY: CaptionOverlayConfig = {
  enabled: true,
  fontScale: 1.05,
  marginVPct: 8,
  boldBox: true,
};

export interface VideoStyleSpec {
  id: number;
  name: string;
  category: StyleNicheCategory;
  faceless: boolean;
  layoutType:
    | "center-narrator"
    | "photo-card"
    | "right-narrator"
    | "split-right"
    | "split-left"
    | "left-narrator"
    | "top-portrait"
    | "faceless";
  defaultCaptionId: string;
  defaultWave: Exclude<WaveformDesign, "style">;
  defaultSubscribeId?: string;
  defaultThemeHint?: string;
  darkBg?: boolean;
  hasPills?: boolean;
  hasSubscribeBar?: "left" | "right";
  hasChannelPlate?: boolean;
  hasNewsBanner?: boolean;
  hasTacticalHud?: boolean;
  sampleBackdrop: string;
  description: string;
}

export interface CaptionTemplateSpec {
  id: string;
  name: string;
  mode: "pill" | "box" | "word" | "underline" | "band" | "glowband" | "phrasebox" | "plain";
  textColor: string;
  highlightColor?: string;
  activeTextColor?: string;
  strokeColor?: string;
  position: "bottom-center" | "bottom-left" | "bottom-right" | "top-center" | "center-right" | "left-middle";
  uppercase?: boolean;
  goldEdge?: boolean;
  bigCard?: boolean;
}

export interface ElevenOfficialVoice {
  voiceId: string;
  name: string;
  category: string;
  accent?: string;
  gender?: string;
  description?: string;
  previewUrl?: string;
  isCloned?: boolean;
}

export interface DiscoveredStockClip {
  source: PremiumStockSource;
  title: string;
  pageUrl: string;
  directMp4Url?: string;
}

export interface ElevenPoolAccountPublic {
  id: string;
  label: string;
  maskedKey: string;
  status: "active" | "low_credits" | "exhausted" | "error";
  creditsRemaining: number | null;
  creditsLimit: number | null;
  requestsCount: number;
  lastUsedAt: number | null;
  lastError?: string;
  addedAt: number;
}

export interface ElevenPoolSummary {
  baseUrl: string;
  stockEndpointPath: string;
  totalAccounts: number;
  activeAccounts: number;
  exhaustedAccounts: number;
  errorAccounts: number;
  totalCreditsRemaining: number;
  accounts: ElevenPoolAccountPublic[];
}

export interface PinterestConfigPublic {
  connected: boolean;
  mode: "public_live" | "api_v5" | "session_cookie";
  hasAccessToken: boolean;
  hasSessionCookie: boolean;
  defaultBoardUrl: string;
  prioritizePinterest: boolean;
}

export type StockProviderId =
  | "Pinterest"
  | "Pixabay"
  | "Wikimedia"
  | "Archive.org"
  | "Artgrid"
  | "Artlist"
  | "Mixkit"
  | "Storyblocks";

export interface StockCandidate {
  id: string;
  title: string;
  provider: StockProviderId;
  url: string;
  mediaType?: "video" | "image";
  poster?: string;
  duration: number;
  width: number;
  height: number;
}

export interface ElevenStockSourceSpec {
  id: "artgrid" | "artlist" | "mixkit" | "storyblocks";
  name: string;
  domain: string;
  url: string;
  description: string;
  singleCredits: number;
  multiCredits: number;
}

export const ELEVEN_STOCK_SOURCES: ElevenStockSourceSpec[] = [
  {
    id: "artgrid",
    name: "Artgrid",
    domain: "artgrid.io",
    url: "https://artgrid.io",
    description: "Cinematic 4K story-driven footage from world-class filmmakers.",
    singleCredits: 500,
    multiCredits: 1000,
  },
  {
    id: "artlist",
    name: "Artlist",
    domain: "artlist.io",
    url: "https://artlist.io/stock-footage",
    description: "Premium 4K footage and dramatic story clips from top creators worldwide.",
    singleCredits: 500,
    multiCredits: 1000,
  },
  {
    id: "mixkit",
    name: "Mixkit",
    domain: "mixkit.co",
    url: "https://mixkit.co/free-stock-video/",
    description: "HD stock video and motion backgrounds without watermarks.",
    singleCredits: 100,
    multiCredits: 200,
  },
  {
    id: "storyblocks",
    name: "Storyblocks",
    domain: "storyblocks.com",
    url: "https://www.storyblocks.com/video",
    description: "Unlimited royalty-free B-roll, cinematic interiors, and storytelling shots.",
    singleCredits: 500,
    multiCredits: 1000,
  },
];

export const DEFAULT_ELEVEN_VOICES: ElevenOfficialVoice[] = [
  { voiceId: "pNInz6obpgDQGcFmaJgB", name: "Adam — Deep Story Narrator", category: "premade", accent: "Multilingual", gender: "Male", description: "Deep, authoritative cinematic storytelling voice (Urdu, Hindi, English)" },
  { voiceId: "ErXwobaYiN019PkySvjV", name: "Antoni — Calm Documentary", category: "premade", accent: "Multilingual", gender: "Male", description: "Well-rounded, warm documentary and educational narrator" },
  { voiceId: "VR6AewLTigWG4xSOukaG", name: "Arnold — Crisp Suspense", category: "premade", accent: "Multilingual", gender: "Male", description: "Crisp, intense thriller and mystery narrator" },
  { voiceId: "EXAVITQu4vr4xnSDxMaL", name: "Bella — Warm Emotional", category: "premade", accent: "Multilingual", gender: "Female", description: "Soft, heartfelt storytelling voice for emotional scripts" },
  { voiceId: "TxGEqnHWrfWFTfGW9XjX", name: "Josh — Energetic Shorts", category: "premade", accent: "Multilingual", gender: "Male", description: "Young, punchy voice ideal for viral Shorts and Reels" },
  { voiceId: "21m00Tcm4TlvDq8ikWAM", name: "Rachel — Clear Storyteller", category: "premade", accent: "Multilingual", gender: "Female", description: "Calm, clear, broadcast-grade narrative voice" },
  { voiceId: "yoZ06aMxZJJ28mfd3POQ", name: "Sam — Dramatic Revenge", category: "premade", accent: "Multilingual", gender: "Male", description: "Raspy, grounded voice for dramatic revenge and justice stories" },
  { voiceId: "AZnzlk1XvdvUeBnXmlld", name: "Domi — Strong Narrative", category: "premade", accent: "Multilingual", gender: "Female", description: "Strong, confident, assertive voice for gripping stories" },
  { voiceId: "MF3mGyEYCl7XYWbV9V6O", name: "Elli — Expressive Youth", category: "premade", accent: "Multilingual", gender: "Female", description: "Emotional and expressive voice for personal tales" },
  { voiceId: "onwK4e9ZLuTAKqWW03F9", name: "Daniel — Deep British", category: "premade", accent: "British", gender: "Male", description: "Deep, authoritative news and documentary narrator" },
  { voiceId: "N2lVS1w4EtoT3dr4eOWO", name: "Callum — Gritty Thriller", category: "premade", accent: "Multilingual", gender: "Male", description: "Hoarse, intense character voice for suspense stories" },
  { voiceId: "IKne3meq5aSn9XLyUdCD", name: "Charlie — Casual Natural", category: "premade", accent: "Australian", gender: "Male", description: "Natural conversational voice for relatable storytelling" },
  { voiceId: "XB0fDUnXU5powFXDhCwa", name: "Charlotte — Seductive Drama", category: "premade", accent: "Swedish", gender: "Female", description: "Smooth, dramatic voice for cinematic mystery and fiction" },
  { voiceId: "JBFqnCBsd6RMkjVDRZzb", name: "George — Warm Raspy", category: "premade", accent: "British", gender: "Male", description: "Warm, raspy storyteller tone for long-form YouTube videos" },
  { voiceId: "nPczCjzI2devNBz1zQrb", name: "Brian — Deep Cinematic", category: "premade", accent: "American", gender: "Male", description: "Classic deep trailer and epic narrative voice" },
  { voiceId: "pqHfZKP75CvOlQylNhV4", name: "Bill — Trustworthy Elder", category: "premade", accent: "American", gender: "Male", description: "Steady, trustworthy documentary and historical voice" },
  { voiceId: "Xb7hH8MSUJpSbSDYk0k2", name: "Alice — Confident Host", category: "premade", accent: "British", gender: "Female", description: "Confident, articulate presenter for explainers and stories" },
  { voiceId: "cgSgspJ2msm6clMCkdW9", name: "Jessica — Expressive Modern", category: "premade", accent: "American", gender: "Female", description: "Lively, expressive conversational voice for Shorts and Reels" },
];

export interface SceneItem {
  index: number;
  startSec: number;
  endSec: number;
  durationSec: number;
  narration: string;
  primaryQuery: string;
  backupQuery: string;
  imagePrompt?: string;
  mood: string;
  provider: string;
  clipTitle: string;
  clipUrl: string;
  previewFile?: string;
  width: number;
  height: number;
  isFallback: boolean;
  isAiImage?: boolean;
  candidates: StockCandidate[];
}

export interface VideoBlueprint {
  title: string;
  language: "ur" | "hi" | "en";
  aspectRatio: AspectRatio;
  recommendedStyleId: number;
  recommendedCaptionId: string;
  recommendedVoiceId: string;
  theme: string;
  script: string;
  scenes: Array<{
    narration: string;
    durationSec: number;
    primaryQuery: string;
    backupQuery: string;
    imagePrompt?: string;
    mood: string;
  }>;
}

export interface BotMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  blueprint?: VideoBlueprint;
  createdAt: number;
}

export interface RenderJob {
  id: string;
  title: string;
  kind: "preview" | "video";
  state: "queued" | "preparing" | "preview_ready" | "rendering" | "done" | "error";
  progress: number;
  stage: string;
  aspectRatio: AspectRatio;
  quality: VideoQuality;
  styleId: number;
  captionId: string;
  captionMode: CaptionMode;
  captionConfig?: CaptionOverlayConfig;
  waveform: WaveformDesign;
  voiceBar?: VoiceBarConfig;
  subscribeTemplateId?: string;
  subscribeCustomText?: string;
  bgMode?: BackgroundMode;
  voiceEngine: VoiceEngine;
  elevenVoiceId: string;
  channelName: string;
  audioFile?: string;
  outputFile?: string;
  error?: string;
  logs: string[];
  scenes: SceneItem[];
  timedCaptions?: TimedCaptionCue[];
  createdAt: number;
  updatedAt: number;
  approved?: boolean;
  prepDurationSec?: number;
  renderDurationSec?: number;
  totalRenderDurationSec?: number;
  outputSizeBytes?: number;
}

export interface DownloadMetricRecord {
  id: string;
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
  timestamp: number;
}

export interface SavedAsset {
  name: string;
  url: string;
  sizeBytes: number;
  createdAt: number;
}

export interface StudioConfig {
  title: string;
  inputMode: "script" | "audio";
  script: string;
  uploadedAudioFile: string | null;
  uploadedAudioName: string | null;
  elevenVoiceId: string;
  aspectRatio: AspectRatio;
  quality: VideoQuality;
  styleId: number;
  captionMode: CaptionMode;
  captionId: string;
  captionConfig: CaptionOverlayConfig;
  waveform: WaveformDesign;
  voiceBar: VoiceBarConfig;
  subscribeTemplateId: string;
  subscribeCustomText: string;
  channelName: string;
  characterAsset: string | null;
  bgMode: BackgroundMode;
  selectedStockFile: string | null;
  uploadedBgFile: string | null;
  autoTheme: string;
  sceneSeconds: number;
  autoRender: boolean;
  prioritizePinterest: boolean;
  premiumStockSources: PremiumStockSource[];
  personalElevenToken?: string;
  adminToken?: string;
  preplannedScenes?: VideoBlueprint["scenes"];
}

export const STUDIO_SAMPLE_ASSETS = {
  rainCity: "/src/assets/images/studio_backdrop_rain_city_1795776837401.jpg",
  scenicMist: "/src/assets/images/studio_backdrop_scenic_mist_1795776839257.jpg",
  officeDrama: "/src/assets/images/studio_backdrop_office_drama_1795776840040.jpg",
  narratorPortrait: "/src/assets/images/studio_narrator_portrait_1795776839898.jpg",
} as const;

export const STYLE_NICHE_CATEGORIES: StyleNicheCategory[] = [
  "Raven Stories",
  "Navy & Maritime",
  "Military & Tactical",
  "News & Broadcast",
  "AI Story & Doc",
];

export const VIDEO_STYLES: VideoStyleSpec[] = [
  // ---- 1 to 13: Raven Stories Styles ----
  {
    id: 1,
    name: "Raven Center Stage",
    category: "Raven Stories",
    faceless: false,
    layoutType: "center-narrator",
    defaultCaptionId: "cap_blue_pill_karaoke",
    defaultWave: "classic",
    defaultSubscribeId: "sub_raven_noir_bar",
    defaultThemeHint: "dark moody cinematic story",
    darkBg: true,
    sampleBackdrop: STUDIO_SAMPLE_ASSETS.rainCity,
    description: "Darkened cinematic backdrop with centered narrator silhouette and high-contrast pill karaoke.",
  },
  {
    id: 2,
    name: "Raven Photo Card",
    category: "Raven Stories",
    faceless: false,
    layoutType: "photo-card",
    defaultCaptionId: "cap_blue_box_karaoke",
    defaultWave: "classic",
    defaultSubscribeId: "sub_like_share_stack",
    defaultThemeHint: "dramatic family courtroom office",
    hasPills: true,
    sampleBackdrop: STUDIO_SAMPLE_ASSETS.officeDrama,
    description: "Framed white story photo card centerpiece with subscribe callout and adjustable bottom voice bar.",
  },
  {
    id: 3,
    name: "Raven Scenic Corner",
    category: "Raven Stories",
    faceless: false,
    layoutType: "right-narrator",
    defaultCaptionId: "cap_pink_glow_sentence",
    defaultWave: "classic",
    defaultThemeHint: "misty mountains scenic dusk",
    sampleBackdrop: STUDIO_SAMPLE_ASSETS.scenicMist,
    description: "Right-aligned narrator portrait over atmospheric matchstock footage with glowing sentence captions.",
  },
  {
    id: 4,
    name: "Raven Full Band",
    category: "Raven Stories",
    faceless: false,
    layoutType: "right-narrator",
    defaultCaptionId: "cap_band_sentence",
    defaultWave: "classic",
    defaultThemeHint: "night city neon street rain",
    sampleBackdrop: STUDIO_SAMPLE_ASSETS.rainCity,
    description: "Full-bleed dynamic backdrop with lower corner portrait and bold full-width caption band.",
  },
  {
    id: 5,
    name: "Raven Split Wave",
    category: "Raven Stories",
    faceless: false,
    layoutType: "split-right",
    defaultCaptionId: "cap_soft_box_sentence",
    defaultWave: "vertical",
    defaultThemeHint: "dramatic home interior dusk",
    sampleBackdrop: STUDIO_SAMPLE_ASSETS.officeDrama,
    description: "68/32 vertical split layout divided by a live audio waveform bar and left reading captions.",
  },
  {
    id: 6,
    name: "Raven Black Box",
    category: "Raven Stories",
    faceless: false,
    layoutType: "right-narrator",
    defaultCaptionId: "cap_black_box_sentence",
    defaultWave: "classic",
    defaultSubscribeId: "sub_glass_bar_top",
    hasSubscribeBar: "left",
    sampleBackdrop: STUDIO_SAMPLE_ASSETS.rainCity,
    description: "Tall right-side narrator with top subscribe header and ultra-legible black box captions.",
  },
  {
    id: 7,
    name: "Raven Channel Plate",
    category: "Raven Stories",
    faceless: false,
    layoutType: "right-narrator",
    defaultCaptionId: "cap_outline_sentence",
    defaultWave: "off",
    hasChannelPlate: true,
    sampleBackdrop: STUDIO_SAMPLE_ASSETS.officeDrama,
    description: "Top-right narrator cutout paired with a custom channel nameplate and bold outline captions.",
  },
  {
    id: 8,
    name: "Raven Side Karaoke",
    category: "Raven Stories",
    faceless: false,
    layoutType: "split-left",
    defaultCaptionId: "cap_yellow_karaoke_pop",
    defaultWave: "gradient",
    defaultSubscribeId: "sub_minimal_corner_right",
    hasSubscribeBar: "right",
    sampleBackdrop: STUDIO_SAMPLE_ASSETS.rainCity,
    description: "Left portrait panel paired with gradient voice bars and punchy yellow karaoke word pop.",
  },
  {
    id: 9,
    name: "Raven Gold Edge",
    category: "Raven Stories",
    faceless: false,
    layoutType: "left-narrator",
    defaultCaptionId: "cap_gold_edge_box",
    defaultWave: "dotted",
    defaultSubscribeId: "sub_gold_vip_card",
    sampleBackdrop: STUDIO_SAMPLE_ASSETS.officeDrama,
    description: "Left narrator framing with gold-accented caption plate and dotted voice wave.",
  },
  {
    id: 10,
    name: "Raven Reading Card",
    category: "Raven Stories",
    faceless: false,
    layoutType: "top-portrait",
    defaultCaptionId: "cap_big_card_bold",
    defaultWave: "line",
    sampleBackdrop: STUDIO_SAMPLE_ASSETS.rainCity,
    description: "Upper centered narrator frame, horizon line wave, and large lower-half reading card.",
  },
  {
    id: 11,
    name: "Raven Panel Wave",
    category: "Raven Stories",
    faceless: false,
    layoutType: "split-right",
    defaultCaptionId: "cap_slim_band_sentence",
    defaultWave: "classic",
    sampleBackdrop: STUDIO_SAMPLE_ASSETS.scenicMist,
    description: "Wide right-side narrator panel with prominent waveform and clean slim caption band.",
  },
  {
    id: 12,
    name: "Raven Faceless Emerald",
    category: "Raven Stories",
    faceless: true,
    layoutType: "faceless",
    defaultCaptionId: "cap_lime_sentence",
    defaultWave: "classic",
    defaultSubscribeId: "sub_emerald_join_bar",
    sampleBackdrop: STUDIO_SAMPLE_ASSETS.scenicMist,
    description: "100% faceless Matchstock cinema with crisp lime-highlighted subtitles and live voice bar.",
  },
  {
    id: 13,
    name: "Raven Stories Signature",
    category: "Raven Stories",
    faceless: true,
    layoutType: "faceless",
    defaultCaptionId: "cap_sunset_pop_karaoke",
    defaultWave: "gradient",
    defaultSubscribeId: "sub_raven_noir_bar",
    defaultThemeHint: "dark dramatic storytelling cinematic",
    darkBg: true,
    sampleBackdrop: STUDIO_SAMPLE_ASSETS.rainCity,
    description: "Flagship Raven Stories faceless template with word-locked Matchstock visuals and bold pop captions.",
  },

  // ---- 14 to 15: Navy & Maritime Niche ----
  {
    id: 14,
    name: "Navy Fleet Command",
    category: "Navy & Maritime",
    faceless: true,
    layoutType: "faceless",
    defaultCaptionId: "cap_ocean_teal_karaoke",
    defaultWave: "gradient",
    defaultSubscribeId: "sub_navy_command_badge",
    defaultThemeHint: "US Navy aircraft carrier warship ocean deck",
    hasTacticalHud: true,
    darkBg: true,
    sampleBackdrop: STUDIO_SAMPLE_ASSETS.scenicMist,
    description: "Naval documentary framing for aircraft carriers, SEAL missions, and ocean stories with Matchstock B-roll.",
  },
  {
    id: 15,
    name: "Deep Sea Rescue Ops",
    category: "Navy & Maritime",
    faceless: false,
    layoutType: "right-narrator",
    defaultCaptionId: "cap_electric_cyan",
    defaultWave: "line",
    defaultSubscribeId: "sub_navy_command_badge",
    defaultThemeHint: "navy coast guard ship storm sea rescue",
    hasTacticalHud: true,
    sampleBackdrop: STUDIO_SAMPLE_ASSETS.rainCity,
    description: "Maritime story layout pairing narrator inset with high-contrast arctic cyan captions.",
  },

  // ---- 16 to 17: Military & Tactical Niche ----
  {
    id: 16,
    name: "Tactical Spec-Ops Brief",
    category: "Military & Tactical",
    faceless: true,
    layoutType: "faceless",
    defaultCaptionId: "cap_yellow_karaoke_pop",
    defaultWave: "classic",
    defaultSubscribeId: "sub_military_stencil",
    defaultThemeHint: "military soldiers helicopter desert tactical base",
    hasTacticalHud: true,
    darkBg: true,
    sampleBackdrop: STUDIO_SAMPLE_ASSETS.rainCity,
    description: "High-intensity military story template engineered for combat, K9, and veteran narratives.",
  },
  {
    id: 17,
    name: "Veteran Honor Story",
    category: "Military & Tactical",
    faceless: true,
    layoutType: "faceless",
    defaultCaptionId: "cap_royal_gold_karaoke",
    defaultWave: "dotted",
    defaultSubscribeId: "sub_military_stencil",
    defaultThemeHint: "veteran soldier homecoming ranch emotional",
    sampleBackdrop: STUDIO_SAMPLE_ASSETS.officeDrama,
    description: "Warm dramatic military storytelling template with royal gold word highlights and tribute framing.",
  },

  // ---- 18 to 20: Breaking News & Investigations ----
  {
    id: 18,
    name: "Breaking News Desk",
    category: "News & Broadcast",
    faceless: true,
    layoutType: "faceless",
    defaultCaptionId: "cap_classic_news_band",
    defaultWave: "line",
    defaultSubscribeId: "sub_breaking_ticker",
    defaultThemeHint: "breaking news press conference city emergency",
    hasNewsBanner: true,
    sampleBackdrop: STUDIO_SAMPLE_ASSETS.officeDrama,
    description: "Broadcast newsroom layout with top breaking banner, authoritative crimson caption band, and live voice wave.",
  },
  {
    id: 19,
    name: "Investigative Dossier",
    category: "News & Broadcast",
    faceless: true,
    layoutType: "faceless",
    defaultCaptionId: "cap_ivory_clean",
    defaultWave: "classic",
    defaultSubscribeId: "sub_news_desk_ribbon",
    defaultThemeHint: "courtroom investigation documents police lights night",
    darkBg: true,
    sampleBackdrop: STUDIO_SAMPLE_ASSETS.rainCity,
    description: "Clean investigative journalism presentation with razor-sharp white reading plates.",
  },
  {
    id: 20,
    name: "Live Wire Anchor",
    category: "News & Broadcast",
    faceless: false,
    layoutType: "split-right",
    defaultCaptionId: "cap_cherry_red_pill",
    defaultWave: "gradient",
    defaultSubscribeId: "sub_breaking_ticker",
    defaultThemeHint: "world news studio skyline parliament finance",
    hasNewsBanner: true,
    sampleBackdrop: STUDIO_SAMPLE_ASSETS.officeDrama,
    description: "Split-screen news anchor framing with Matchstock evidence clips and bold red karaoke captions.",
  },

  // ---- 21 to 22: AI Story & Documentary ----
  {
    id: 21,
    name: "Cinematic Story Reels",
    category: "AI Story & Doc",
    faceless: true,
    layoutType: "faceless",
    defaultCaptionId: "cap_royal_gold_karaoke",
    defaultWave: "classic",
    defaultSubscribeId: "sub_gold_vip_card",
    defaultThemeHint: "cinematic ultra detailed dramatic film still",
    darkBg: false,
    sampleBackdrop: STUDIO_SAMPLE_ASSETS.scenicMist,
    description: "Built for Matchstock cinematic story reels with royal gold captions and smooth framing.",
  },
  {
    id: 22,
    name: "Documentary Deep Dive",
    category: "AI Story & Doc",
    faceless: true,
    layoutType: "faceless",
    defaultCaptionId: "cap_underline_pop",
    defaultWave: "line",
    defaultSubscribeId: "sub_verified_creator",
    defaultThemeHint: "historical documentary cinematic aerial",
    sampleBackdrop: STUDIO_SAMPLE_ASSETS.rainCity,
    description: "Clean widescreen documentary aesthetic with crisp underline karaoke and subtle bottom audio bar.",
  },
];

export const CAPTION_TEMPLATES: CaptionTemplateSpec[] = [
  { id: "cap_blue_pill_karaoke", name: "Blue Pill Karaoke", mode: "pill", textColor: "#FFFFFF", highlightColor: "#3B82F6", activeTextColor: "#FFFFFF", strokeColor: "#000000", position: "bottom-center", uppercase: false },
  { id: "cap_blue_box_karaoke", name: "Blue Box Karaoke", mode: "box", textColor: "#FFFFFF", highlightColor: "#38BDF8", activeTextColor: "#FFFFFF", strokeColor: "#000000", position: "bottom-center", uppercase: false },
  { id: "cap_pink_glow_sentence", name: "Pink Glow Sentence", mode: "glowband", textColor: "#FFFFFF", highlightColor: "#DB2777", strokeColor: "#000000", position: "bottom-center", uppercase: false },
  { id: "cap_band_sentence", name: "Band Sentence", mode: "band", textColor: "#FFFFFF", highlightColor: "#0F172A", strokeColor: "#000000", position: "bottom-center", uppercase: false },
  { id: "cap_black_box_sentence", name: "Black Box Sentence", mode: "phrasebox", textColor: "#FFFFFF", highlightColor: "#09090B", strokeColor: "#000000", position: "bottom-left", uppercase: false },
  { id: "cap_outline_sentence", name: "Outline Sentence", mode: "plain", textColor: "#FFFFFF", strokeColor: "#000000", position: "bottom-center", uppercase: true },
  { id: "cap_yellow_karaoke_pop", name: "Yellow Karaoke Pop", mode: "word", textColor: "#FFFFFF", highlightColor: "#FACC15", strokeColor: "#000000", position: "bottom-center", uppercase: true },
  { id: "cap_gold_edge_box", name: "Gold Edge Box", mode: "phrasebox", textColor: "#F8FAFC", highlightColor: "#111827", strokeColor: "#000000", position: "bottom-center", goldEdge: true },
  { id: "cap_slim_band_sentence", name: "Slim Band Sentence", mode: "band", textColor: "#F8FAFC", highlightColor: "#1E293B", strokeColor: "#000000", position: "bottom-left" },
  { id: "cap_lime_sentence", name: "Lime Sentence", mode: "word", textColor: "#FFFFFF", highlightColor: "#84CC16", strokeColor: "#000000", position: "bottom-center", uppercase: false },
  { id: "cap_blue_outline_sentence", name: "Blue Outline Sentence", mode: "plain", textColor: "#FFFFFF", highlightColor: "#38BDF8", strokeColor: "#0C4A6E", position: "bottom-center" },
  { id: "cap_soft_box_sentence", name: "Soft Box Sentence", mode: "phrasebox", textColor: "#FFFFFF", highlightColor: "#1E293B", strokeColor: "#000000", position: "left-middle" },
  { id: "cap_big_card_bold", name: "Big Card Bold", mode: "phrasebox", textColor: "#FFFFFF", highlightColor: "#0F172A", strokeColor: "#000000", position: "bottom-center", bigCard: true },
  { id: "cap_sunset_pop_karaoke", name: "Sunset Pop Karaoke", mode: "pill", textColor: "#FFFFFF", highlightColor: "#FB923C", activeTextColor: "#FFFFFF", strokeColor: "#000000", position: "bottom-center", uppercase: true },
  { id: "cap_royal_gold_karaoke", name: "Royal Gold Karaoke", mode: "box", textColor: "#FFFFFF", highlightColor: "#FACC15", activeTextColor: "#FACC15", strokeColor: "#000000", position: "bottom-center", uppercase: true },
  { id: "cap_emerald_karaoke", name: "Emerald Karaoke", mode: "pill", textColor: "#FFFFFF", highlightColor: "#34D399", activeTextColor: "#FFFFFF", strokeColor: "#000000", position: "bottom-center" },
  { id: "cap_cherry_red_pill", name: "Cherry Red Pill", mode: "pill", textColor: "#FFFFFF", highlightColor: "#F87171", activeTextColor: "#FFFFFF", strokeColor: "#000000", position: "bottom-center", uppercase: true },
  { id: "cap_ocean_teal_karaoke", name: "Ocean Teal Karaoke", mode: "box", textColor: "#FFFFFF", highlightColor: "#2DD4BF", activeTextColor: "#FFFFFF", strokeColor: "#000000", position: "bottom-center" },
  { id: "cap_classic_news_band", name: "Classic News Band", mode: "band", textColor: "#FFFFFF", highlightColor: "#991B1B", strokeColor: "#000000", position: "bottom-center", uppercase: true },
  { id: "cap_golden_hour_band", name: "Golden Hour Band", mode: "band", textColor: "#111827", highlightColor: "#F59E0B", strokeColor: "#000000", position: "bottom-center" },
  { id: "cap_ivory_clean", name: "Ivory Clean", mode: "phrasebox", textColor: "#0F172A", highlightColor: "#F8FAFC", strokeColor: "#000000", position: "bottom-center" },
  { id: "cap_underline_pop", name: "Underline Pop", mode: "underline", textColor: "#FFFFFF", highlightColor: "#38BDF8", strokeColor: "#000000", position: "bottom-center", uppercase: true },
  { id: "cap_electric_cyan", name: "Arctic Cyan Word", mode: "word", textColor: "#FFFFFF", highlightColor: "#22D3EE", strokeColor: "#000000", position: "bottom-center", uppercase: true },
  { id: "cap_ruby_glow", name: "Ruby Glow", mode: "plain", textColor: "#FFFFFF", highlightColor: "#FB7185", strokeColor: "#4C0519", position: "bottom-center" },
];

export const WAVEFORM_OPTIONS: Array<{ id: WaveformDesign; label: string }> = [
  { id: "style", label: "Style Default" },
  { id: "classic", label: "Classic Bars" },
  { id: "gradient", label: "Gradient Bars" },
  { id: "line", label: "Waveform Line" },
  { id: "vertical", label: "Vertical Divider" },
  { id: "dotted", label: "Minimal Dotted" },
  { id: "off", label: "Hidden (Off)" },
];

export function getStyleById(id: number): VideoStyleSpec {
  return VIDEO_STYLES.find((s) => s.id === id) || VIDEO_STYLES[0];
}

export function getCaptionById(id: string): CaptionTemplateSpec {
  return CAPTION_TEMPLATES.find((c) => c.id === id) || CAPTION_TEMPLATES[0];
}

export function getSubscribeTemplateById(id?: string): SubscribeTemplateSpec {
  return SUBSCRIBE_TEMPLATES.find((s) => s.id === id) || SUBSCRIBE_TEMPLATES[0];
}

export function getElevenVoiceById(
  id: string,
  voices: ElevenOfficialVoice[] = DEFAULT_ELEVEN_VOICES
): ElevenOfficialVoice {
  return (
    voices.find((v) => v.voiceId === id) ||
    DEFAULT_ELEVEN_VOICES.find((v) => v.voiceId === id) ||
    voices[0] ||
    DEFAULT_ELEVEN_VOICES[0]
  );
}

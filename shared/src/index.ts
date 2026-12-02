// Types and rules shared by the Worker, the desktop app and the dashboard.
// Nothing secret lives here.

export type Tier = "free" | "pro";

export type SignalType =
  | "volume_spike"
  | "price_move"
  | "new_pool"
  | "liquidity_drop"
  | "risk_flag";

export const ALL_SIGNAL_TYPES: SignalType[] = [
  "volume_spike",
  "price_move",
  "new_pool",
  "liquidity_drop",
  "risk_flag",
];

export type RiskFlag = "thin_pool" | "new_pool" | "one_big_trade";

export type Preset = "calm" | "balanced" | "eager";

/** Radar sensitivity presets from the build plan: volume multiple and 1h price move. */
export const PRESETS: Record<Preset, { volumeMultiple: number; movePct: number }> = {
  calm: { volumeMultiple: 5, movePct: 25 },
  balanced: { volumeMultiple: 3, movePct: 15 },
  eager: { volumeMultiple: 2, movePct: 8 },
};

export interface TierLimits {
  watchlist: number;
  /** Minutes a signal is held back before this tier may read it. */
  delayMinutes: number;
  signalTypes: SignalType[];
  chatPerDay: number;
  quietWindows: number;
  wallets: number;
  presets: Preset[];
  customFilters: boolean;
  /** Minimum minutes allowed between two balloons. */
  minGapMinutes: number;
}

export const LIMITS: Record<Tier, TierLimits> = {
  free: {
    watchlist: 5,
    delayMinutes: 20,
    signalTypes: ["volume_spike", "price_move"],
    chatPerDay: 5,
    quietWindows: 1,
    wallets: 1,
    presets: ["balanced"],
    customFilters: false,
    minGapMinutes: 15,
  },
  pro: {
    watchlist: 50,
    delayMinutes: 0,
    signalTypes: ALL_SIGNAL_TYPES,
    chatPerDay: 100,
    quietWindows: 4,
    wallets: 5,
    presets: ["calm", "balanced", "eager"],
    customFilters: true,
    minGapMinutes: 2,
  },
};

/** Prepaid plans. Prices are in USD; the Worker converts to SOL at invoice time. */
export type PlanId = "1m" | "3m" | "12m";
export const PLANS: Record<PlanId, { usd: number; days: number; label: string }> = {
  "1m": { usd: 7, days: 30, label: "1 month" },
  "3m": { usd: 19, days: 90, label: "3 months" },
  "12m": { usd: 60, days: 365, label: "12 months" },
};

export interface QuietWindow {
  start: string; // "22:00" local time on the user's machine
  end: string; // "07:00"
  days: number[]; // 0 = Sunday
}

export type NewsCategory = "tokens" | "solana" | "market" | "tech" | "macro" | "stocks";
export const NEWS_CATEGORIES: { id: NewsCategory; label: string; hint: string }[] = [
  { id: "tokens", label: "Your tokens", hint: "News about tokens on your watchlist. Always first in line." },
  { id: "solana", label: "Solana", hint: "Solana and its main apps." },
  { id: "market", label: "Crypto market", hint: "Bitcoin, Ethereum, ETFs and the wider market." },
  { id: "tech", label: "Tech and AI", hint: "AI, chips and big tech." },
  { id: "macro", label: "US and macro", hint: "Rates, inflation, tariffs and US policy." },
  { id: "stocks", label: "Stocks", hint: "Stock market and company earnings." },
];
export const DEFAULT_NEWS_CATEGORIES: Record<NewsCategory, boolean> = { tokens: true, solana: true, market: true, tech: true, macro: true, stocks: false };

export interface NewsSettings {
  enabled: boolean;
  categories: Record<NewsCategory, boolean>;
  /** Minimum minutes between two headlines that are not about your tokens. */
  gapMinutes: number;
}

export function sanitizeNews(input: unknown): NewsSettings {
  const n = (input && typeof input === "object" ? input : {}) as Partial<NewsSettings>;
  const c = (n.categories && typeof n.categories === "object" ? n.categories : {}) as Partial<Record<NewsCategory, unknown>>;
  const categories = { ...DEFAULT_NEWS_CATEGORIES };
  for (const k of Object.keys(categories) as NewsCategory[]) if (typeof c[k] === "boolean") categories[k] = c[k] as boolean;
  return { enabled: n.enabled !== false, categories, gapMinutes: num(n.gapMinutes, 30, 240, 45) };
}

export interface Settings {
  version: number;
  preset: Preset;
  /** Minimum minutes between balloons. */
  gapMinutes: number;
  maxPerHour: number;
  quietWindows: QuietWindow[];
  muteFullscreen: boolean;
  watchlist: string[]; // token mint addresses
  alertTypes: SignalType[];
  minLiquidityUsd: number;
  minMarketCapUsd: number;
  personality: "cheerful" | "calm" | "dry";
  voice: boolean;
  moodReactions: boolean;
  news: NewsSettings;
  outfit: string;
  quickBuy: { amountSol: number; presetsSol: number[]; slippageBps: number; maxPerTradeSol: number };
  updatedAt: number;
}

/** Version 2: every alert type is on by default. Version 1 only had volume spikes and price moves on. */
export const SETTINGS_VERSION = 2;
const OLD_DEFAULT_TYPES: SignalType[] = ["volume_spike", "price_move"];

export const DEFAULT_SETTINGS: Settings = {
  version: SETTINGS_VERSION,
  preset: "balanced",
  gapMinutes: 20,
  maxPerHour: 3,
  quietWindows: [{ start: "23:00", end: "07:00", days: [0, 1, 2, 3, 4, 5, 6] }],
  muteFullscreen: true,
  watchlist: [],
  alertTypes: [...ALL_SIGNAL_TYPES],
  minLiquidityUsd: 250_000,
  minMarketCapUsd: 0,
  personality: "cheerful",
  voice: false,
  moodReactions: true,
  news: { enabled: true, categories: { ...DEFAULT_NEWS_CATEGORIES }, gapMinutes: 45 },
  outfit: "default",
  quickBuy: { amountSol: 0.1, presetsSol: [0.05, 0.1, 0.25], slippageBps: 100, maxPerTradeSol: 1 },
  updatedAt: 0,
};

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
const MINT = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

function num(v: unknown, lo: number, hi: number, d: number): number {
  const n = typeof v === "number" && Number.isFinite(v) ? v : d;
  return Math.min(hi, Math.max(lo, n));
}

/**
 * Clean untrusted settings and clamp them to what the tier allows.
 * Used by the Worker on every write and by the app before it applies synced settings.
 */
export function sanitizeSettings(input: unknown, tier: Tier): Settings {
  const lim = LIMITS[tier];
  const s = (input && typeof input === "object" ? input : {}) as Partial<Settings>;
  const d = DEFAULT_SETTINGS;
  const preset: Preset = lim.presets.includes(s.preset as Preset) ? (s.preset as Preset) : lim.presets.includes(d.preset) ? d.preset : lim.presets[0];
  const windows = (Array.isArray(s.quietWindows) ? s.quietWindows : d.quietWindows)
    .filter((w) => w && HHMM.test(w.start) && HHMM.test(w.end))
    .map((w) => ({
      start: w.start,
      end: w.end,
      days: (Array.isArray(w.days) ? w.days : [0, 1, 2, 3, 4, 5, 6]).filter((x) => Number.isInteger(x) && x >= 0 && x <= 6),
    }))
    .slice(0, lim.quietWindows);
  const watch = Array.from(new Set((Array.isArray(s.watchlist) ? s.watchlist : []).filter((m) => typeof m === "string" && MINT.test(m)))).slice(0, lim.watchlist);
  let wanted: SignalType[] = Array.isArray(s.alertTypes) ? s.alertTypes : d.alertTypes;
  // Settings saved before version 2 that still hold the old two-type default never chose that: turn the rest on.
  const old = typeof s.version !== "number" || s.version < 2;
  if (old && wanted.length === 2 && OLD_DEFAULT_TYPES.every((t) => wanted.includes(t))) wanted = [...ALL_SIGNAL_TYPES];
  const types = wanted.filter((t) => lim.signalTypes.includes(t));
  const qb = (s.quickBuy ?? d.quickBuy) as Settings["quickBuy"];
  return {
    version: SETTINGS_VERSION,
    preset,
    gapMinutes: num(s.gapMinutes, lim.minGapMinutes, 240, d.gapMinutes),
    maxPerHour: num(s.maxPerHour, 1, 4, d.maxPerHour),
    quietWindows: windows,
    muteFullscreen: s.muteFullscreen !== false,
    watchlist: watch,
    alertTypes: types.length ? types : lim.signalTypes.slice(0, 2),
    minLiquidityUsd: lim.customFilters ? num(s.minLiquidityUsd, 0, 1e9, d.minLiquidityUsd) : [100_000, 250_000, 1_000_000].includes(s.minLiquidityUsd as number) ? (s.minLiquidityUsd as number) : d.minLiquidityUsd,
    minMarketCapUsd: lim.customFilters ? num(s.minMarketCapUsd, 0, 1e12, 0) : [0, 1_000_000, 10_000_000].includes(s.minMarketCapUsd as number) ? (s.minMarketCapUsd as number) : 0,
    personality: ["cheerful", "calm", "dry"].includes(s.personality as string) ? (s.personality as Settings["personality"]) : d.personality,
    voice: s.voice === true,
    moodReactions: s.moodReactions !== false,
    news: sanitizeNews(s.news),
    outfit: tier === "pro" && typeof s.outfit === "string" && /^[a-z0-9-]{1,24}$/.test(s.outfit) ? s.outfit : "default",
    quickBuy: {
      amountSol: num(qb.amountSol, 0.001, 100, d.quickBuy.amountSol),
      presetsSol: (Array.isArray(qb.presetsSol) ? qb.presetsSol : d.quickBuy.presetsSol).slice(0, 3).map((x) => num(x, 0.001, 100, 0.1)),
      slippageBps: num(qb.slippageBps, 10, 500, d.quickBuy.slippageBps),
      maxPerTradeSol: num(qb.maxPerTradeSol, 0.001, 1000, d.quickBuy.maxPerTradeSol),
    },
    updatedAt: typeof s.updatedAt === "number" ? s.updatedAt : 0,
  };
}

/** A radar signal as served to clients. */
export interface Signal {
  id: string;
  type: SignalType;
  detectedAt: number; // ms epoch
  pool: string;
  mint: string;
  symbol: string;
  name: string;
  priceUsd: number;
  change1hPct: number;
  volume1hUsd: number;
  volumeMultiple: number;
  liquidityUsd: number;
  marketCapUsd: number | null;
  poolAgeHours: number | null;
  trades1h: number;
  flags: RiskFlag[];
  spark: number[]; // small closing-price series, oldest first
  dex: string | null;
}

export interface TokenInfo {
  mint: string;
  symbol: string;
  name: string;
  pool: string;
  priceUsd: number;
  change1hPct: number;
  change24hPct: number;
  volume24hUsd: number;
  liquidityUsd: number;
  marketCapUsd: number | null;
  flags: RiskFlag[];
  spark: number[];
}

/** A news item as served by /v1/news. */
export interface NewsItem {
  id: string;
  title: string;
  url: string;
  image: string | null;
  source: string;
  author: string | null;
  postedAt: number; // ms epoch
  coinIds: string[];
  /** Watchlist mints this item is about (when the caller sent `mints`). */
  mints: string[];
  category: NewsCategory;
}

export type Mood = "up" | "down" | "flat";

export const SOL_MINT = "So11111111111111111111111111111111111111112";
export const USDC_MINT = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";

/** True when `now` falls inside any quiet window (local time of the caller). */
export function inQuietHours(windows: QuietWindow[], now: Date): boolean {
  const mins = now.getHours() * 60 + now.getMinutes();
  const day = now.getDay();
  const toMin = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
  for (const w of windows) {
    const a = toMin(w.start);
    const b = toMin(w.end);
    if (a === b) continue;
    if (a < b) {
      if (w.days.includes(day) && mins >= a && mins < b) return true;
    } else {
      // crosses midnight: evening part belongs to `day`, morning part to the day before
      if (w.days.includes(day) && mins >= a) return true;
      if (w.days.includes((day + 6) % 7) && mins < b) return true;
    }
  }
  return false;
}

export function jupiterSwapUrl(mint: string): string {
  return `https://jup.ag/swap/SOL-${mint}`;
}

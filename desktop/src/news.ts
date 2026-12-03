import { NEWS_CATEGORIES, type NewsCategory, type NewsItem, type Settings } from "../../shared/src/index";
import { blockedReason } from "./radar";
import type { RuntimeState } from "./store";

/** Headlines older than this are not worth a balloon. */
const MAX_AGE_MS = 12 * 3600_000;
/** When several broader headlines are waiting, this is the order Tomo prefers. */
const PRIORITY: NewsCategory[] = ["solana", "market", "macro", "tech", "stocks"];

export const CATEGORY_LABEL: Record<NewsCategory, string> = Object.fromEntries(NEWS_CATEGORIES.map((c) => [c.id, c.label])) as Record<NewsCategory, string>;

export const enabledCategories = (s: Settings): NewsCategory[] => NEWS_CATEGORIES.map((c) => c.id).filter((id) => s.news.categories[id]);

/**
 * Pick the one headline to show, or null. Rules:
 * - News must be on, and the normal balloon gate applies (quiet hours, gap, hourly cap, muted, asleep).
 * - News about your own tokens always goes first.
 * - Any other headline also waits for the news gap, so it never spams.
 */
export function pickNews(items: NewsItem[], s: Settings, rt: RuntimeState, now: Date, asleep = false): NewsItem | null {
  if (!s.news.enabled) return null;
  if (blockedReason(s, rt, now, asleep)) return null;
  const t = now.getTime();
  const seen = new Set(rt.newsSeen);
  const watched = new Set(s.watchlist);
  const fresh = items.filter((n) => !seen.has(n.id) && n.postedAt > t - MAX_AGE_MS && s.news.categories[n.category]);
  const mine = fresh.filter((n) => n.category === "tokens" && n.mints.some((m) => watched.has(m))).sort((a, b) => b.postedAt - a.postedAt);
  if (mine.length) return mine[0];
  if (t - rt.lastNewsAt < s.news.gapMinutes * 60_000) return null;
  const rest = fresh.filter((n) => n.category !== "tokens");
  rest.sort((a, b) => PRIORITY.indexOf(a.category) - PRIORITY.indexOf(b.category) || b.postedAt - a.postedAt);
  return rest[0] ?? null;
}

export function markNewsShown(rt: RuntimeState, n: NewsItem, now = Date.now()): void {
  rt.shownAt.push(now);
  rt.newsSeen.push(n.id);
  if (n.category !== "tokens") rt.lastNewsAt = now;
}

/** "5 min ago", "2 hours ago", "yesterday". */
export function timeAgo(ms: number, now = Date.now()): string {
  const m = Math.max(0, Math.round((now - ms) / 60_000));
  if (m < 1) return "just now";
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} hour${h === 1 ? "" : "s"} ago`;
  const d = Math.round(h / 24);
  return d === 1 ? "yesterday" : `${d} days ago`;
}

/** Thumbnails load only from CoinGecko's own image host. */
export function safeThumb(url: string | null): string | null {
  if (!url) return null;
  try {
    const u = new URL(url);
    return u.protocol === "https:" && (u.hostname === "coingecko.com" || u.hostname.endsWith(".coingecko.com")) ? u.toString() : null;
  } catch {
    return null;
  }
}


/** Latest fitting headline, skipping the usual quiet-hours and gap rules (user asked for news). */
export function pickNewsOnDemand(items: NewsItem[], s: Settings, now: Date): NewsItem | null {
  if (!s.news.enabled) return null;
  const t = now.getTime();
  const watched = new Set(s.watchlist);
  const fresh = items.filter((n) => n.postedAt > t - MAX_AGE_MS && s.news.categories[n.category]);
  const mine = fresh.filter((n) => n.category === "tokens" && n.mints.some((m) => watched.has(m))).sort((a, b) => b.postedAt - a.postedAt);
  if (mine.length) return mine[0];
  const rest = fresh.filter((n) => n.category !== "tokens");
  rest.sort((a, b) => PRIORITY.indexOf(a.category) - PRIORITY.indexOf(b.category) || b.postedAt - a.postedAt);
  return rest[0] ?? fresh.sort((a, b) => b.postedAt - a.postedAt)[0] ?? null;
}

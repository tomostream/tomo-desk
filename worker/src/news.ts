import { DEFAULT_NEWS_CATEGORIES, type NewsCategory, type NewsItem } from "../../shared/src/index";
import { cacheGet, cacheSet } from "./cache";
import type { Env } from "./env";
import { HttpError } from "./env";

/**
 * CoinGecko news (GET /api/v3/news). One shared copy is cached for ten minutes in the same cache
 * table the market data uses, so every app and the dashboard read from it and CoinGecko is hit at
 * most twice per ten minutes. Data by Coingecko API.
 */
const NEWS_TTL_SEC = 600;
const COIN_TTL_SEC = 7 * 24 * 3600;
const SOLANA_WORDS = /\b(solana|jupiter|raydium|pump\.?fun|phantom wallet|jito|meteora|marinade|firedancer|drift protocol|bonk|dogwifhat)\b/i;
const MACRO_WORDS = /\b(fed|federal reserve|fomc|powell|inflation|cpi|ppi|rate cuts?|rate hikes?|interest rates?|tariffs?|treasury|white house|congress|senate|trump|jobs report|unemployment|gdp|recession|sanctions?|lawmakers|stimulus|shutdown|dollar index|bond yields?|sec |cftc)\b/i;
const STOCK_WORDS = /\b(stocks?|nasdaq|s&p|dow jones|shares|earnings|ipo|wall street|equities|stock market|microstrategy|strategy inc|coinbase stock|etf flows?)\b/i;
const TECH_WORDS = /\b(ai|a\.i\.|artificial intelligence|openai|anthropic|nvidia|chips?|semiconductors?|google|apple|microsoft|meta|amazon|tesla|software|quantum|robot(ics|s)?|cybersecurity|data centers?|gpu|chatgpt)\b/i;
const CRYPTO_WORDS = /\b(bitcoin|btc|ethereum|eth|crypto(currency)?|etfs?|defi|tokens?|stablecoins?|altcoins?|memecoins?|exchange|blockchain|web3|nft|binance|coinbase|ripple|xrp)\b/i;

/** Sort an article into one of the broader news categories, or null when it is not relevant. */
export function classify(title: string, coinIds: string[]): Exclude<NewsCategory, "tokens"> | null {
  if (coinIds.includes("solana") || SOLANA_WORDS.test(title)) return "solana";
  if (MACRO_WORDS.test(title + " ")) return "macro";
  if (STOCK_WORDS.test(title)) return "stocks";
  if (TECH_WORDS.test(title)) return "tech";
  if (coinIds.length || CRYPTO_WORDS.test(title)) return "market";
  return null;
}

export function coreTarget(env: Env): { base: string; headers: Record<string, string> } | null {
  const key = env.COINGECKO_API_KEY?.trim();
  if (!key) return null;
  const headers: Record<string, string> = { accept: "application/json" };
  if (env.COINGECKO_PLAN === "pro") {
    headers["x-cg-pro-api-key"] = key;
    return { base: "https://pro-api.coingecko.com/api/v3", headers };
  }
  headers["x-cg-demo-api-key"] = key;
  return { base: "https://api.coingecko.com/api/v3", headers };
}

const httpsUrl = (v: unknown): string | null => {
  if (typeof v !== "string" || v.length > 800) return null;
  try {
    const u = new URL(v);
    return u.protocol === "https:" ? u.toString() : null;
  } catch {
    return null;
  }
};

/** Small stable id from the article URL. */
export function newsId(url: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < url.length; i++) {
    h ^= url.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(36);
}

/** Turn the raw CoinGecko list into clean items. Drops anything without a title or an https link. */
export function normalizeNews(raw: unknown): NewsItem[] {
  if (!Array.isArray(raw)) return [];
  const out: NewsItem[] = [];
  for (const r of raw) {
    const title = typeof r?.title === "string" ? r.title.replace(/\s+/g, " ").trim().slice(0, 220) : "";
    const url = httpsUrl(r?.url);
    if (!title || !url) continue;
    const t = Date.parse(r?.posted_at);
    const ids: string[] = (Array.isArray(r?.related_coin_ids) ? r.related_coin_ids : []).filter((x: unknown) => typeof x === "string" && /^[a-z0-9-]{1,80}$/.test(x)).slice(0, 12);
    out.push({
      id: newsId(url),
      title,
      url,
      image: httpsUrl(r?.image),
      source: (typeof r?.source_name === "string" && r.source_name.trim() ? r.source_name : typeof r?.author === "string" ? r.author : "News").slice(0, 60),
      author: typeof r?.author === "string" ? r.author.slice(0, 80) : null,
      postedAt: Number.isFinite(t) ? t : 0,
      coinIds: ids,
      mints: [],
      category: classify(title, ids) ?? "market",
    });
  }
  return out.sort((a, b) => b.postedAt - a.postedAt);
}

/**
 * Pick the items a caller cares about. `coinToMints` maps CoinGecko coin ids to the caller's watchlist mints.
 * Items about the caller's tokens come first, then everything else newest first.
 */
export function selectNews(items: NewsItem[], coinToMints: Map<string, string[]>, opts: { cats: Set<NewsCategory>; since?: number; limit: number }): NewsItem[] {
  const mine: NewsItem[] = [];
  const rest: NewsItem[] = [];
  for (const it of items) {
    if (opts.since && it.postedAt <= opts.since) continue;
    const mints = Array.from(new Set(it.coinIds.flatMap((c) => coinToMints.get(c) ?? [])));
    if (mints.length && opts.cats.has("tokens")) {
      mine.push({ ...it, mints, category: "tokens" });
      continue;
    }
    const cat = classify(it.title, it.coinIds);
    if (cat && opts.cats.has(cat)) rest.push({ ...it, mints: [], category: cat });
  }
  return [...mine, ...rest].slice(0, opts.limit);
}

export async function loadNews(env: Env): Promise<NewsItem[]> {
  const ck = "news:v1";
  const hit = await cacheGet<NewsItem[]>(env, ck);
  if (hit) return hit;
  const t = coreTarget(env);
  if (!t) return (await cacheGet<NewsItem[]>(env, ck, true)) ?? [];
  try {
    const pages = await Promise.all([1, 2].map((page) => fetch(`${t.base}/news?per_page=20&page=${page}`, { headers: t.headers })));
    const ok = pages.filter((r) => r.ok);
    if (!ok.length) throw new HttpError(503, "upstream_busy");
    const raw = (await Promise.all(ok.map((r) => r.json()))).flat();
    const items = normalizeNews(raw);
    const seen = new Set<string>();
    const unique = items.filter((i) => (seen.has(i.id) ? false : (seen.add(i.id), true)));
    await cacheSet(env, ck, unique, NEWS_TTL_SEC);
    return unique;
  } catch {
    return (await cacheGet<NewsItem[]>(env, ck, true)) ?? [];
  }
}

/** CoinGecko coin id for a Solana token mint, or null when CoinGecko does not list it. Cached for a week. */
export async function coinIdForMint(env: Env, mint: string): Promise<string | null> {
  const ck = "cid:" + mint;
  const hit = await cacheGet<{ id: string | null }>(env, ck);
  if (hit) return hit.id;
  const t = coreTarget(env);
  if (!t) return null;
  try {
    const res = await fetch(`${t.base}/coins/solana/contract/${mint}`, { headers: t.headers });
    if (res.status === 404) {
      await cacheSet(env, ck, { id: null }, 24 * 3600);
      return null;
    }
    if (!res.ok) return (await cacheGet<{ id: string | null }>(env, ck, true))?.id ?? null;
    const j = (await res.json()) as { id?: unknown };
    const id = typeof j.id === "string" && /^[a-z0-9-]{1,80}$/.test(j.id) ? j.id : null;
    await cacheSet(env, ck, { id }, id ? COIN_TTL_SEC : 24 * 3600);
    return id;
  } catch {
    return (await cacheGet<{ id: string | null }>(env, ck, true))?.id ?? null;
  }
}

export const NEWS_CATEGORY_IDS = Object.keys(DEFAULT_NEWS_CATEGORIES) as NewsCategory[];

export async function newsFor(env: Env, mints: string[], opts: { cats: NewsCategory[]; since?: number; limit: number }): Promise<NewsItem[]> {
  const cats = new Set(opts.cats);
  const wantMints = cats.has("tokens") ? mints : [];
  const [items, ids] = await Promise.all([loadNews(env), Promise.all(wantMints.map((m) => coinIdForMint(env, m)))]);
  const map = new Map<string, string[]>();
  wantMints.forEach((m, i) => {
    const id = ids[i];
    if (id) map.set(id, [...(map.get(id) ?? []), m]);
  });
  return selectNews(items, map, { cats, since: opts.since, limit: opts.limit });
}

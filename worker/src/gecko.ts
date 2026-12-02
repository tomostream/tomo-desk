import type { Env } from "./env";
import { HttpError } from "./env";
import { cacheGet, cacheSet } from "./cache";

/**
 * CoinGecko onchain (GeckoTerminal data) client.
 * With COINGECKO_API_KEY set it uses the CoinGecko API; without one it falls back to the
 * public GeckoTerminal API, which serves the same data at a lower rate limit.
 */
export function geckoTarget(env: Env): { base: string; headers: Record<string, string>; source: "coingecko-demo" | "coingecko-pro" | "geckoterminal-public" } {
  const headers: Record<string, string> = { accept: "application/json;version=20230302" };
  const key = env.COINGECKO_API_KEY?.trim();
  if (key) {
    if (env.COINGECKO_PLAN === "pro") {
      headers["x-cg-pro-api-key"] = key;
      return { base: "https://pro-api.coingecko.com/api/v3/onchain", headers, source: "coingecko-pro" };
    }
    headers["x-cg-demo-api-key"] = key;
    return { base: "https://api.coingecko.com/api/v3/onchain", headers, source: "coingecko-demo" };
  }
  return { base: "https://api.geckoterminal.com/api/v2", headers, source: "geckoterminal-public" };
}

/** GET a path with a shared D1 cache. Falls back to a stale copy if upstream limits us. */
export async function gecko<T = any>(env: Env, path: string, ttlSec: number): Promise<T> {
  const ck = "g:" + path;
  const hit = await cacheGet<T>(env, ck);
  if (hit) return hit;
  const t = geckoTarget(env);
  let res: Response;
  try {
    res = await fetch(t.base + path, { headers: t.headers });
  } catch {
    const stale = await cacheGet<T>(env, ck, true);
    if (stale) return stale;
    throw new HttpError(502, "upstream_unreachable");
  }
  if (!res.ok) await cacheSet(env, "gecko:err", { status: res.status, path: path.split("?")[0], at: Date.now() }, 3600).catch(() => undefined);
  if (res.status === 429 || res.status >= 500) {
    const stale = await cacheGet<T>(env, ck, true);
    if (stale) return stale;
    throw new HttpError(503, "upstream_busy", "The market data provider is busy. Try again in a minute.");
  }
  if (res.status === 404) throw new HttpError(404, "not_found");
  if (!res.ok) throw new HttpError(502, "upstream_error", `status ${res.status}`);
  const json = (await res.json()) as T;
  await cacheSet(env, ck, json, ttlSec);
  return json;
}

// ---- Parsing -------------------------------------------------------------

export interface PoolInfo {
  pool: string;
  mint: string;
  symbol: string;
  name: string;
  dex: string | null;
  priceUsd: number;
  change5mPct: number;
  change1hPct: number;
  change24hPct: number;
  volume1hUsd: number;
  volume24hUsd: number;
  liquidityUsd: number;
  marketCapUsd: number | null;
  fdvUsd: number | null;
  createdAt: number | null; // ms
  trades1h: number;
}

const n = (v: unknown, d = 0): number => {
  const x = typeof v === "string" ? Number(v) : (v as number);
  return typeof x === "number" && Number.isFinite(x) ? x : d;
};

/** Turn a pool resource (plus its `included` tokens) into a flat record. Returns null if it is not a usable Solana pool. */
export function parsePool(p: any, included: any[] = []): PoolInfo | null {
  const a = p?.attributes;
  if (!a || !p.id) return null;
  const baseId: string | undefined = p.relationships?.base_token?.data?.id;
  if (!baseId || !baseId.startsWith("solana_")) return null;
  const mint = baseId.slice("solana_".length);
  const tok = included.find((i) => i?.id === baseId)?.attributes;
  const name: string = tok?.name ?? String(a.name ?? "").split(" / ")[0];
  const symbol: string = tok?.symbol ?? String(a.name ?? "").split(" / ")[0];
  const txH1 = a.transactions?.h1 ?? {};
  const created = a.pool_created_at ? Date.parse(a.pool_created_at) : NaN;
  return {
    pool: a.address ?? p.id.replace(/^solana_/, ""),
    mint,
    symbol,
    name,
    dex: p.relationships?.dex?.data?.id ?? null,
    priceUsd: n(a.base_token_price_usd),
    change5mPct: n(a.price_change_percentage?.m5),
    change1hPct: n(a.price_change_percentage?.h1),
    change24hPct: n(a.price_change_percentage?.h24),
    volume1hUsd: n(a.volume_usd?.h1),
    volume24hUsd: n(a.volume_usd?.h24),
    liquidityUsd: n(a.reserve_in_usd),
    marketCapUsd: a.market_cap_usd != null ? n(a.market_cap_usd) : a.fdv_usd != null ? n(a.fdv_usd) : null,
    fdvUsd: a.fdv_usd != null ? n(a.fdv_usd) : null,
    createdAt: Number.isFinite(created) ? created : null,
    trades1h: n(txH1.buys) + n(txH1.sells),
  };
}

export function parsePools(json: any): PoolInfo[] {
  const included = json?.included ?? [];
  const out: PoolInfo[] = [];
  for (const p of json?.data ?? []) {
    const info = parsePool(p, included);
    if (info) out.push(info);
  }
  return out;
}

/** Fetch a small closing-price series (about 6 hours in 15 minute steps). */
export async function fetchSpark(env: Env, pool: string): Promise<number[]> {
  try {
    const j = await gecko<any>(env, `/networks/solana/pools/${pool}/ohlcv/minute?aggregate=15&limit=24&currency=usd`, 300);
    const list: number[][] = j?.data?.attributes?.ohlcv_list ?? [];
    return list
      .slice()
      .sort((x, y) => x[0] - y[0])
      .map((r) => n(r[4]))
      .filter((v) => v > 0);
  } catch {
    return [];
  }
}

/** Largest single trade as a share of the last hour's traded volume (0..1), or null if unknown. */
export async function fetchBigTradeShare(env: Env, pool: string): Promise<number | null> {
  try {
    const j = await gecko<any>(env, `/networks/solana/pools/${pool}/trades`, 120);
    const cutoff = Date.now() - 3600_000;
    const vols: number[] = [];
    for (const t of j?.data ?? []) {
      const ts = Date.parse(t?.attributes?.block_timestamp ?? "");
      if (Number.isFinite(ts) && ts >= cutoff) vols.push(n(t.attributes.volume_in_usd));
    }
    const total = vols.reduce((s, v) => s + v, 0);
    if (!vols.length || total <= 0) return null;
    return Math.max(...vols) / total;
  } catch {
    return null;
  }
}

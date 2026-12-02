import { LIMITS, PRESETS, SOL_MINT, USDC_MINT, type Mood, type Preset, type RiskFlag, type Signal, type SignalType, type Tier } from "../../shared/src/index";
import type { Env } from "./env";
import { cacheGet, cacheSet } from "./cache";
import { fetchBigTradeShare, fetchSpark, gecko, parsePools, type PoolInfo } from "./gecko";
import { sha256hex } from "./util";

// Loosest thresholds. The scan stores everything above these, and each request narrows it
// again with the caller's own preset, so one scan serves every user.
const SCAN_VOLUME_MULTIPLE = PRESETS.eager.volumeMultiple;
const SCAN_MOVE_PCT = PRESETS.eager.movePct;
const MIN_TRADES_1H = 200; // quality rule from the build plan
const MIN_SCAN_LIQ = 20_000;
const BIG_TRADE_SHARE = 0.3;
const THIN_POOL_USD = 100_000;
const NEW_POOL_HOURS = 24;

const MAJORS = new Set([SOL_MINT, USDC_MINT, "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB", "mSoLzYCxHdYgdzU16g5QSh3i5K3z3KZK7ytfqcJm7So", "J1toso1uCk3RLmjorhTtrVwY9HJ7X8V9yYac6Y7kGCPn", "7vfCXTUXx5WJV5JADk17DUJ4ksgau7utNKj4b963voxs"]);

/** Raw numbers behind a signal, before any tier or user filtering. */
export function flagsFor(p: PoolInfo, bigShare: number | null, nowMs = Date.now()): RiskFlag[] {
  const flags: RiskFlag[] = [];
  if (p.liquidityUsd < THIN_POOL_USD) flags.push("thin_pool");
  if (p.createdAt != null && nowMs - p.createdAt < NEW_POOL_HOURS * 3600_000) flags.push("new_pool");
  if (bigShare != null && bigShare > BIG_TRADE_SHARE) flags.push("one_big_trade");
  return flags;
}

export function volumeMultiple(p: PoolInfo): number {
  const trailingHourly = Math.max(p.volume24hUsd - p.volume1hUsd, 0) / 23;
  if (trailingHourly < 50) return p.volume1hUsd > 5000 ? 99 : 0;
  return p.volume1hUsd / trailingHourly;
}

export function poolAgeHours(p: PoolInfo, nowMs = Date.now()): number | null {
  return p.createdAt == null ? null : (nowMs - p.createdAt) / 3600_000;
}

function toSignal(type: SignalType, p: PoolInfo, flags: RiskFlag[], spark: number[], nowMs: number, id: string): Signal {
  return {
    id,
    type,
    detectedAt: nowMs,
    pool: p.pool,
    mint: p.mint,
    symbol: p.symbol,
    name: p.name,
    priceUsd: p.priceUsd,
    change1hPct: p.change1hPct,
    volume1hUsd: p.volume1hUsd,
    volumeMultiple: Math.round(volumeMultiple(p) * 10) / 10,
    liquidityUsd: p.liquidityUsd,
    marketCapUsd: p.marketCapUsd,
    poolAgeHours: poolAgeHours(p, nowMs) == null ? null : Math.round(poolAgeHours(p, nowMs)! * 10) / 10,
    trades1h: p.trades1h,
    flags,
    spark,
    dex: p.dex,
  };
}

export interface Candidate {
  type: SignalType;
  pool: PoolInfo;
}

/**
 * Decide which signal types a pool qualifies for. Pure, so it is easy to test.
 * `prevLiquidity` comes from an earlier snapshot of the same pool.
 */
export function detect(p: PoolInfo, prevLiquidity: number | null, nowMs = Date.now()): SignalType[] {
  if (MAJORS.has(p.mint) || p.priceUsd <= 0) return [];
  const out: SignalType[] = [];
  const age = poolAgeHours(p, nowMs);
  const isNew = age != null && age < NEW_POOL_HOURS;
  const vm = volumeMultiple(p);
  const liqOk = p.liquidityUsd >= MIN_SCAN_LIQ;
  const mature = !isNew && p.trades1h >= MIN_TRADES_1H;
  if (liqOk && mature && vm >= SCAN_VOLUME_MULTIPLE) out.push("volume_spike");
  if (liqOk && mature && Math.abs(p.change1hPct) >= SCAN_MOVE_PCT && vm >= 1.5) out.push("price_move");
  if (isNew && liqOk && p.volume1hUsd >= 10_000) out.push("new_pool");
  if (prevLiquidity && prevLiquidity > MIN_SCAN_LIQ && p.liquidityUsd < prevLiquidity * 0.7) out.push("liquidity_drop");
  return out;
}

/** Market mood from the pools we just scanned: how many are green and the median 1h move. */
export function computeMood(pools: PoolInfo[]): { mood: Mood; medianPct: number; greenShare: number; sample: number } {
  const usable = pools.filter((p) => p.liquidityUsd >= 50_000 && p.volume1hUsd > 1000);
  if (usable.length < 5) return { mood: "flat", medianPct: 0, greenShare: 0.5, sample: usable.length };
  const ch = usable.map((p) => p.change1hPct).sort((a, b) => a - b);
  const median = ch[Math.floor(ch.length / 2)];
  const green = usable.filter((p) => p.change1hPct > 0).length / usable.length;
  let mood: Mood = "flat";
  if (median >= 1.5 || green >= 0.62) mood = "up";
  else if (median <= -1.5 || green <= 0.38) mood = "down";
  return { mood, medianPct: Math.round(median * 10) / 10, greenShare: Math.round(green * 100) / 100, sample: usable.length };
}

async function signalId(type: string, pool: string, nowMs: number): Promise<string> {
  const bucket = Math.floor(nowMs / (2 * 3600_000));
  return (await sha256hex(`${type}|${pool}|${bucket}`)).slice(0, 20);
}

/**
 * Turn a list of pools into stored signals. Dedupes the same pool and type within two hours.
 * Enrichment calls (price series, big-trade check) are capped per run to protect the API quota.
 */
export async function ingestPools(env: Env, pools: PoolInfo[], maxEnrich = 6): Promise<Signal[]> {
  const nowMs = Date.now();
  const created: Signal[] = [];
  let enrich = 0;
  for (const p of pools) {
    const snap = await env.DB.prepare("SELECT liquidity, t FROM snapshots WHERE pool = ?").bind(p.pool).first<{ liquidity: number; t: number }>();
    const prevLiq = snap && nowMs - snap.t >= 10 * 60_000 && nowMs - snap.t <= 3 * 3600_000 ? snap.liquidity : null;
    const types = detect(p, prevLiq, nowMs);
    if (!snap || nowMs - snap.t > 10 * 60_000) {
      await env.DB.prepare("INSERT INTO snapshots (pool, liquidity, price, t) VALUES (?1, ?2, ?3, ?4) ON CONFLICT(pool) DO UPDATE SET liquidity = ?2, price = ?3, t = ?4")
        .bind(p.pool, p.liquidityUsd, p.priceUsd, nowMs)
        .run();
    }
    if (!types.length) continue;
    // Is the move clean? Check for one trade dominating the hour (only for mover signals).
    let big: number | null = null;
    const isMover = types.includes("volume_spike") || types.includes("price_move");
    const fresh: SignalType[] = [];
    for (const t of types) {
      const id = await signalId(t, p.pool, nowMs);
      const exists = await env.DB.prepare("SELECT 1 FROM signals WHERE id = ?").bind(id).first();
      if (!exists) fresh.push(t);
    }
    if (!fresh.length) continue;
    if (isMover && enrich < maxEnrich) {
      big = await fetchBigTradeShare(env, p.pool);
      enrich++;
    }
    const flags = flagsFor(p, big, nowMs);
    let spark: number[] = [];
    if (enrich < maxEnrich) {
      spark = await fetchSpark(env, p.pool);
      enrich++;
    }
    for (const t of fresh) {
      let type = t;
      // A mover where one trade dominates is not a clean signal. It becomes a risk flag instead.
      if ((t === "volume_spike" || t === "price_move") && flags.includes("one_big_trade")) type = "risk_flag";
      const id = await signalId(type, p.pool, nowMs);
      const sig = toSignal(type, p, flags, spark, nowMs, id);
      const r = await env.DB.prepare("INSERT OR IGNORE INTO signals (id, detected_at, type, pool, mint, json) VALUES (?1, ?2, ?3, ?4, ?5, ?6)")
        .bind(id, nowMs, type, p.pool, p.mint, JSON.stringify(sig))
        .run();
      if (r.meta.changes) created.push(sig);
    }
    // A thin pool that is also moving is worth a risk flag on its own for Pro users.
    if (isMover && flags.includes("thin_pool") && !flags.includes("one_big_trade")) {
      const id = await signalId("risk_flag", p.pool, nowMs);
      const sig = toSignal("risk_flag", p, flags, spark, nowMs, id);
      const r = await env.DB.prepare("INSERT OR IGNORE INTO signals (id, detected_at, type, pool, mint, json) VALUES (?1, ?2, ?3, ?4, ?5, ?6)")
        .bind(id, nowMs, "risk_flag", p.pool, p.mint, JSON.stringify(sig))
        .run();
      if (r.meta.changes) created.push(sig);
    }
  }
  return created;
}

/** One shared scan of the Solana long tail. Runs from the cron trigger, or lazily on request. */
export async function runScan(env: Env): Promise<{ scanned: number; created: number }> {
  const [trending, fresh] = await Promise.all([
    gecko<any>(env, "/networks/solana/trending_pools?include=base_token&duration=1h&page=1", 50),
    gecko<any>(env, "/networks/solana/new_pools?include=base_token&page=1", 50),
  ]);
  const seen = new Set<string>();
  const pools = [...parsePools(trending), ...parsePools(fresh)].filter((p) => (seen.has(p.pool) ? false : (seen.add(p.pool), true)));
  const created = await ingestPools(env, pools);
  await cacheSet(env, "mood", { ...computeMood(pools), at: Date.now() }, 600);
  await cacheSet(env, "scan:last", { at: Date.now(), scanned: pools.length }, 3600);
  await env.DB.prepare("DELETE FROM signals WHERE detected_at < ?").bind(Date.now() - 48 * 3600_000).run();
  return { scanned: pools.length, created: created.length };
}

export async function ensureFreshScan(env: Env, ctx: { waitUntil(p: Promise<unknown>): void }, maxAgeMs = 90_000): Promise<void> {
  const last = await cacheGet<{ at: number }>(env, "scan:last", true);
  if (last && Date.now() - last.at < maxAgeMs) return;
  const lock = await cacheGet(env, "scan:lock");
  if (lock) return;
  await cacheSet(env, "scan:lock", 1, 25);
  ctx.waitUntil(runScan(env).catch(() => undefined));
}

export interface SignalQuery {
  tier: Tier;
  preset?: Preset;
  minLiquidityUsd?: number;
  minMarketCapUsd?: number;
  types?: SignalType[];
  mints?: string[]; // watchlist: skip the liquidity filter for these tokens
  since?: number;
  limit?: number;
}

/** Read stored signals through the tier gate. This is where the free delay is enforced. */
export async function querySignals(env: Env, q: SignalQuery, delayMinutes?: number): Promise<Signal[]> {
  const lim = LIMITS[q.tier];
  const delay = q.tier === "free" ? Math.max(lim.delayMinutes, delayMinutes ?? 0) : 0;
  const cutoff = Date.now() - delay * 60_000;
  const rows = await env.DB.prepare("SELECT json FROM signals WHERE detected_at <= ?1 AND detected_at > ?2 ORDER BY detected_at DESC LIMIT 200")
    .bind(cutoff, Math.max(q.since ?? 0, Date.now() - 24 * 3600_000))
    .all<{ json: string }>();
  const preset: Preset = q.preset && lim.presets.includes(q.preset) ? q.preset : lim.presets.includes("balanced") ? "balanced" : lim.presets[0];
  const th = PRESETS[preset];
  const allowedTypes = (q.types?.length ? q.types : lim.signalTypes).filter((t) => lim.signalTypes.includes(t));
  const minLiq = lim.customFilters ? (q.minLiquidityUsd ?? 250_000) : [100_000, 250_000, 1_000_000].includes(q.minLiquidityUsd ?? 250_000) ? (q.minLiquidityUsd ?? 250_000) : 250_000;
  const minCap = lim.customFilters ? (q.minMarketCapUsd ?? 0) : [0, 1_000_000, 10_000_000].includes(q.minMarketCapUsd ?? 0) ? (q.minMarketCapUsd ?? 0) : 0;
  const watch = new Set(q.mints ?? []);
  const out: Signal[] = [];
  for (const r of rows.results ?? []) {
    const s = JSON.parse(r.json) as Signal;
    if (!allowedTypes.includes(s.type)) continue;
    const watched = watch.has(s.mint);
    if (!watched) {
      if (s.liquidityUsd < minLiq) continue;
      if (minCap && (s.marketCapUsd ?? 0) < minCap) continue;
    }
    if (s.type === "volume_spike" && s.volumeMultiple < th.volumeMultiple) continue;
    if (s.type === "price_move" && Math.abs(s.change1hPct) < th.movePct) continue;
    if (q.tier === "free") s.flags = []; // risk flags are a Pro feature
    out.push(s);
    if (out.length >= (q.limit ?? 20)) break;
  }
  return out;
}

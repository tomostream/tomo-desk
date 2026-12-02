import type { TokenInfo, Tier } from "../../shared/src/index";
import type { Env } from "./env";
import { HttpError } from "./env";
import { fetchBigTradeShare, fetchSpark, gecko, parsePool, parsePools, type PoolInfo } from "./gecko";
import { flagsFor, ingestPools } from "./signals";
import { isMint } from "./util";

export function toTokenInfo(p: PoolInfo, spark: number[], big: number | null = null): TokenInfo {
  return {
    mint: p.mint,
    symbol: p.symbol,
    name: p.name,
    pool: p.pool,
    priceUsd: p.priceUsd,
    change1hPct: p.change1hPct,
    change24hPct: p.change24hPct,
    volume24hUsd: p.volume24hUsd,
    liquidityUsd: p.liquidityUsd,
    marketCapUsd: p.marketCapUsd,
    flags: flagsFor(p, big),
    spark,
  };
}

/** Best pool for a token: the one with the deepest liquidity. */
export async function topPoolForMint(env: Env, mint: string): Promise<PoolInfo> {
  if (!isMint(mint)) throw new HttpError(400, "bad_mint");
  const j = await gecko<any>(env, `/networks/solana/tokens/${mint}/pools?include=base_token&page=1`, 60);
  const pools = parsePools(j).filter((p) => p.mint === mint);
  if (!pools.length) throw new HttpError(404, "token_not_found");
  pools.sort((a, b) => b.liquidityUsd - a.liquidityUsd);
  return pools[0];
}

export async function tokenInfo(env: Env, mint: string, withFlags = true): Promise<TokenInfo> {
  const p = await topPoolForMint(env, mint);
  const [spark, big] = await Promise.all([fetchSpark(env, p.pool), withFlags ? fetchBigTradeShare(env, p.pool) : Promise.resolve(null)]);
  return toTokenInfo(p, spark, big);
}

export async function searchToken(env: Env, query: string): Promise<TokenInfo | null> {
  const q = query.trim().replace(/^\$/, "");
  if (!q) return null;
  if (isMint(q)) return tokenInfo(env, q).catch(() => null);
  const j = await gecko<any>(env, `/search/pools?query=${encodeURIComponent(q)}&network=solana&include=base_token&page=1`, 120);
  const pools = parsePools(j).filter((p) => p.symbol.toLowerCase() === q.toLowerCase() || p.name.toLowerCase() === q.toLowerCase());
  if (!pools.length) return null;
  // Pick by traded volume: search results can include look-alike tokens with inflated liquidity.
  pools.sort((a, b) => b.volume24hUsd - a.volume24hUsd);
  const p = pools[0];
  return toTokenInfo(p, await fetchSpark(env, p.pool));
}

/**
 * Watchlist refresh. Free accounts are served from a 10 minute cache, Pro from a 90 second one,
 * so Pro refreshes more often without costing free users anything extra. Batches up to 30 tokens a call.
 */
export async function watchlist(env: Env, mints: string[], tier: Tier): Promise<TokenInfo[]> {
  const list = Array.from(new Set(mints.filter(isMint))).slice(0, 50);
  if (!list.length) return [];
  const ttl = tier === "pro" ? 90 : 600;
  const out: TokenInfo[] = [];
  const pools: PoolInfo[] = [];
  for (let i = 0; i < list.length; i += 30) {
    const chunk = list.slice(i, i + 30);
    const j = await gecko<any>(env, `/networks/solana/tokens/multi/${chunk.join(",")}?include=top_pools`, ttl);
    const included: any[] = j?.included ?? [];
    for (const poolRes of included.filter((x) => x?.type === "pool")) {
      const info = parsePool(poolRes, []);
      if (info) pools.push(info);
    }
    for (const tok of j?.data ?? []) {
      const mint: string = tok?.attributes?.address;
      const topId: string | undefined = tok?.relationships?.top_pools?.data?.[0]?.id;
      const p = pools.find((x) => x.mint === mint && (x.pool === topId?.replace(/^solana_/, "") || !topId)) ?? pools.find((x) => x.mint === mint);
      if (p) {
        p.symbol = tok.attributes.symbol ?? p.symbol;
        p.name = tok.attributes.name ?? p.name;
        out.push(toTokenInfo(p, []));
      }
    }
  }
  // Feed the radar with what we just learned about watched tokens.
  await ingestPools(env, pools.filter((p) => list.includes(p.mint)), 2).catch(() => undefined);
  return out;
}

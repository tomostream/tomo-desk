import { inQuietHours, type Settings, type Signal } from "../../shared/src/index";
import type { RuntimeState } from "./store";

const COOLDOWN_MS = 2 * 3600_000;

/** Why a balloon may not show right now, or null when it may. Pure so it is easy to test. */
export function blockedReason(s: Settings, rt: RuntimeState, now: Date, asleep: boolean): string | null {
  if (asleep) return "asleep";
  if (rt.muted) return "muted";
  if (inQuietHours(s.quietWindows, now)) return "quiet_hours";
  const t = now.getTime();
  const lastHour = rt.shownAt.filter((x) => t - x < 3600_000);
  if (lastHour.length >= s.maxPerHour) return "hourly_cap";
  const last = Math.max(0, ...rt.shownAt);
  if (t - last < s.gapMinutes * 60_000) return "gap";
  return null;
}

export function score(sig: Signal, watched: Set<string>): number {
  const base = sig.type === "risk_flag" ? 4 : sig.type === "liquidity_drop" ? 5 : sig.type === "new_pool" ? 3 : 0;
  return base + Math.min(sig.volumeMultiple, 20) + Math.min(Math.abs(sig.change1hPct), 100) / 5 + (watched.has(sig.mint) ? 10 : 0);
}

/** Pick the best signal that passes the user's settings, or null. */
export function pickSignal(signals: Signal[], s: Settings, rt: RuntimeState, now: Date, asleep = false): Signal | null {
  if (blockedReason(s, rt, now, asleep)) return null;
  const seen = new Set(rt.seen);
  const watched = new Set(s.watchlist);
  const t = now.getTime();
  const ok = signals.filter((x) => {
    if (seen.has(x.id)) return false;
    if (!s.alertTypes.includes(x.type)) return false;
    if (t - (rt.lastByMint[x.mint] ?? 0) < COOLDOWN_MS) return false;
    if (!watched.has(x.mint)) {
      if (x.liquidityUsd < s.minLiquidityUsd) return false;
      if (s.minMarketCapUsd && (x.marketCapUsd ?? 0) < s.minMarketCapUsd) return false;
    }
    return true;
  });
  if (!ok.length) return null;
  return ok.sort((a, b) => score(b, watched) - score(a, watched))[0];
}

export function markShown(rt: RuntimeState, sig: Signal, now = Date.now()): void {
  rt.shownAt.push(now);
  rt.lastByMint[sig.mint] = now;
  rt.seen.push(sig.id);
}

export function describe(sig: Signal): string {
  const sym = sig.symbol;
  const flags = sig.flags.map((f) => f.replace(/_/g, " ")).join(", ");
  switch (sig.type) {
    case "volume_spike":
      return `${sym} is trading ${sig.volumeMultiple}x its usual hourly volume.`;
    case "price_move":
      return `${sym} is ${sig.change1hPct >= 0 ? "up" : "down"} ${Math.abs(sig.change1hPct).toFixed(1)}% in the last hour.`;
    case "new_pool":
      return `${sym} just got a new pool and the first real trades are coming in.`;
    case "liquidity_drop":
      return `${sym} lost a chunk of its liquidity. Look before you trade.`;
    case "risk_flag":
      return `${sym} is moving, but it looks risky${flags ? ": " + flags : ""}.`;
  }
}

export const SIGNAL_LABEL: Record<Signal["type"], string> = {
  volume_spike: "Volume spike",
  price_move: "Price move",
  new_pool: "New pool",
  liquidity_drop: "Liquidity drop",
  risk_flag: "Risk flag",
};

export const FLAG_LABEL: Record<string, string> = { thin_pool: "Thin pool", new_pool: "New pool", one_big_trade: "One big trade" };

export const AMBIENT: Record<"up" | "down" | "flat", string[]> = {
  up: ["Most small tokens are green right now.", "The market feels warm today."],
  down: ["A lot of small tokens are red right now.", "The market feels heavy today."],
  flat: ["Quiet market. Nothing is stirring.", "Not much is moving right now."],
};
export const TIPS = ["Click me and ask about any token.", "Right-click me for the menu.", "Add tokens to your watchlist and I will watch them for you."];

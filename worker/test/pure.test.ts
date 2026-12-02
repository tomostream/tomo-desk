import { describe, expect, it } from "vitest";
import { checkTransfer } from "../src/billing";
import { extractCandidates, cleanAnswer, fmtUsd } from "../src/chat";
import { detect, computeMood, flagsFor, volumeMultiple } from "../src/signals";
import { parsePool } from "../src/gecko";
import { sanitizeSettings, inQuietHours, DEFAULT_SETTINGS } from "../../shared/src/index";
import { pool } from "./helpers";

const mk = (o: Record<string, any> = {}) => {
  const p = pool(o);
  return parsePool(p.data, [p.token])!;
};

describe("signal detection", () => {
  it("flags a mature pool with 3x volume", () => {
    const p = mk({ v1: 400000, v24: 1400000, h1: 4 });
    expect(volumeMultiple(p)).toBeGreaterThan(5);
    expect(detect(p, null)).toContain("volume_spike");
  });
  it("flags a 22 percent move with volume behind it", () => {
    expect(detect(mk({ h1: 22 }), null)).toContain("price_move");
  });
  it("ignores quiet pools", () => {
    expect(detect(mk({ h1: 1, v1: 50000, v24: 1200000 }), null)).toEqual([]);
  });
  it("ignores pools with fewer than 200 trades an hour", () => {
    expect(detect(mk({ buys: 40, sells: 30 }), null)).toEqual([]);
  });
  it("sees a new pool, and gives it the new_pool flag", () => {
    const p = mk({ ageHours: 3, v1: 30000, v24: 30000, liq: 90000 });
    expect(detect(p, null)).toContain("new_pool");
    expect(flagsFor(p, null)).toEqual(expect.arrayContaining(["new_pool", "thin_pool"]));
  });
  it("sees a liquidity drop against an earlier snapshot", () => {
    expect(detect(mk({ liq: 300000, h1: 0, v1: 1000, v24: 24000 }), 900000)).toContain("liquidity_drop");
  });
  it("skips majors", () => {
    expect(detect(mk({ mint: "So11111111111111111111111111111111111111112" }), null)).toEqual([]);
  });
  it("flags one big trade", () => {
    expect(flagsFor(mk(), 0.45)).toContain("one_big_trade");
    expect(flagsFor(mk(), 0.1)).not.toContain("one_big_trade");
  });
});

describe("mood", () => {
  const ps = (h: number[]) => h.map((x, i) => mk({ h1: x, pool: "P" + i }));
  it("green when most pools are up", () => expect(computeMood(ps([3, 2, 4, 1, 5, 2, -1])).mood).toBe("up"));
  it("red when most pools are down", () => expect(computeMood(ps([-3, -2, -4, -1, -5, 2, -1])).mood).toBe("down"));
  it("flat with too little data", () => expect(computeMood(ps([3, 2])).mood).toBe("flat"));
});

describe("on-chain payment check", () => {
  const ref = "RefKey111111111111111111111111111111111111";
  const treasury = "Treasury1111111111111111111111111111111111";
  const USDC = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
  const inv = (o: any = {}) => ({ currency: "USDC" as const, amount_atomic: "7000000", reference: ref, treasury, created_at: Date.now() - 1000, ...o });
  const usdcTx = (post: string, pre = "0", extraKey = ref) => ({
    blockTime: Math.floor(Date.now() / 1000),
    meta: { err: null, preBalances: [], postBalances: [], preTokenBalances: [{ mint: USDC, owner: treasury, uiTokenAmount: { amount: pre } }], postTokenBalances: [{ mint: USDC, owner: treasury, uiTokenAmount: { amount: post } }] },
    transaction: { message: { accountKeys: [{ pubkey: "payer" }, { pubkey: treasury }, { pubkey: extraKey }] } },
  });
  it("accepts the exact USDC amount", () => expect(checkTransfer(usdcTx("7000000"), inv()).ok).toBe(true));
  it("accepts when the treasury already held a balance", () => expect(checkTransfer(usdcTx("57000000", "50000000"), inv()).ok).toBe(true));
  it("rejects too little", () => expect(checkTransfer(usdcTx("6999999"), inv()).reason).toBe("amount_too_low"));
  it("rejects when the reference is missing", () => expect(checkTransfer(usdcTx("7000000", "0", "other"), inv()).reason).toBe("no_reference"));
  it("rejects a failed transaction", () => expect(checkTransfer({ ...usdcTx("7000000"), meta: { err: {} } }, inv()).ok).toBe(false));
  it("rejects a transaction older than the invoice", () => {
    const t = usdcTx("7000000");
    t.blockTime -= 3600;
    expect(checkTransfer(t, inv()).reason).toBe("too_old");
  });
  it("checks SOL by balance change, with 1 percent room", () => {
    const tx = (delta: number) => ({ blockTime: Math.floor(Date.now() / 1000), meta: { err: null, preBalances: [5e9, 1e9, 0], postBalances: [5e9 - delta, 1e9 + delta, 0] }, transaction: { message: { accountKeys: ["payer", treasury, ref] } } });
    const sol = inv({ currency: "SOL", amount_atomic: "50000000" });
    expect(checkTransfer(tx(50_000_000), sol).ok).toBe(true);
    expect(checkTransfer(tx(49_600_000), sol).ok).toBe(true);
    expect(checkTransfer(tx(40_000_000), sol).ok).toBe(false);
  });
});

describe("settings rules", () => {
  it("clamps a free account", () => {
    const s = sanitizeSettings({ watchlist: Array.from({ length: 9 }, (_, i) => "So1111111111111111111111111111111111111111" + i), preset: "eager", alertTypes: ["risk_flag", "volume_spike"], minLiquidityUsd: 5000 }, "free");
    expect(s.watchlist.length).toBe(5);
    expect(s.preset).toBe("balanced");
    expect(s.alertTypes).not.toContain("risk_flag");
    expect(s.minLiquidityUsd).toBeGreaterThanOrEqual(100000);
  });
  it("lets Pro keep its choices", () => {
    const s = sanitizeSettings({ preset: "eager", alertTypes: ["risk_flag"] }, "pro");
    expect(s.preset).toBe("eager");
    expect(s.alertTypes).toContain("risk_flag");
  });
  it("handles garbage", () => expect(sanitizeSettings("nope", "free")).toEqual(sanitizeSettings(DEFAULT_SETTINGS, "free")));
  it("quiet hours wrap past midnight", () => {
    const w = [{ start: "23:00", end: "07:00", days: [0, 1, 2, 3, 4, 5, 6] }];
    expect(inQuietHours(w as any, new Date("2026-12-02T02:00:00"))).toBe(true);
    expect(inQuietHours(w as any, new Date("2026-12-02T12:00:00"))).toBe(false);
  });
});

describe("chat helpers", () => {
  it("finds a ticker and a mint", () => {
    expect(extractCandidates("how is $BONK doing?")[0]).toBe("BONK");
    expect(extractCandidates("what about WIF today")).toContain("WIF");
    expect(extractCandidates("check DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263")[0]).toBe("DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263");
  });
  it("keeps dashes out of answers", () => expect(cleanAnswer("up \u2014 a lot")).toBe("up , a lot"));
  it("formats money", () => {
    expect(fmtUsd(1_250_000)).toBe("$1.25M");
    expect(fmtUsd(0.00001234)).toBe("$0.0000123");
  });
});

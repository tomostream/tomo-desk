import { describe, expect, it } from "vitest";
import { checkTransfer } from "../src/billing";
import { extractCandidates, cleanAnswer, fmtUsd } from "../src/chat";
import { matchKnowledge, BUNDLED_PACK, guardCopy } from "../src/knowledge";
import { formatUnits, parseUnits } from "../src/swap";
import { detect, computeMood, flagsFor, volumeMultiple } from "../src/signals";
import { parsePool } from "../src/gecko";
import { sanitizeSettings, inQuietHours, DEFAULT_SETTINGS, ALL_SIGNAL_TYPES } from "../../shared/src/index";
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
  it("turns every alert type on by default and upgrades the old two-type default", () => {
    expect(sanitizeSettings(undefined, "pro").alertTypes).toEqual(ALL_SIGNAL_TYPES);
    expect(sanitizeSettings({ version: 1, alertTypes: ["volume_spike", "price_move"] }, "pro").alertTypes).toEqual(ALL_SIGNAL_TYPES);
    expect(sanitizeSettings({ alertTypes: ["price_move", "volume_spike"] }, "pro").alertTypes).toEqual(ALL_SIGNAL_TYPES);
    // a real choice made on version 2 is kept
    expect(sanitizeSettings({ version: 2, alertTypes: ["volume_spike", "price_move"] }, "pro").alertTypes).toEqual(["volume_spike", "price_move"]);
    expect(sanitizeSettings({ version: 1, alertTypes: ["risk_flag"] }, "pro").alertTypes).toEqual(["risk_flag"]);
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

describe("knowledge pack", () => {
  it("answers who Tomo is, the token CA, Awakening, and a bare CA question", () => {
    expect(matchKnowledge("who are you")?.id).toBe("about");
    expect(matchKnowledge("what is Tomo")?.id).toBe("about");
    expect(matchKnowledge("what is Tomo Desk")?.id).toBe("desk");
    expect(matchKnowledge("what is $TOMO")?.id).toBe("token");
    expect(matchKnowledge("what is Awakening")?.id).toBe("awakening");
    expect(matchKnowledge("CA?")?.id).toBe("token");
    expect(matchKnowledge("contract address")?.answer).toContain("EMQGeopasoZZUqiPDErvSL1QqvGr5WfZ1hbcvmAf8C3Y");
  });
  it("leaves coin tickers to CoinGecko", () => {
    expect(matchKnowledge("how is $BONK doing?")).toBeNull();
    expect(matchKnowledge("what is the price of WIF")).toBeNull();
    expect(matchKnowledge("how is $TOMO doing?")).toBeNull();
  });
  it("covers Voice, Studio, Desk, TV and socials", () => {
    expect(matchKnowledge("what is Tomo Voice")?.id).toBe("voice");
    expect(matchKnowledge("Grok Bot Studio")?.id).toBe("studio");
    expect(matchKnowledge("what is Tomo Desk")?.id).toBe("desk");
    expect(matchKnowledge("where can I watch Tomo TV")?.id).toBe("tv");
    expect(matchKnowledge("what's your twitter")?.id).toBe("socials");
  });
  it("strips forbidden words and dashes", () => {
    expect(guardCopy("hello from Jakarta — OpenPets")).toBe("hello from ,");
  });
  it("has a pack with links and no banned place names in copy", () => {
    const blob = JSON.stringify(BUNDLED_PACK);
    expect(blob).not.toMatch(/WIB|Jakarta|Indonesia|OpenPets|mopen|—/);
    expect(BUNDLED_PACK.topics.every((t) => t.links.length && t.answer.length)).toBe(true);
  });
});

import { classify, normalizeNews, selectNews, newsId } from "../src/news";

describe("news", () => {
  const raw = [
    { title: "  Bonk rallies   on new listing ", url: "https://news.test/a", image: "https://img.test/a.png", author: "Ann", posted_at: "2026-12-02T10:00:00Z", source_name: "The Block", related_coin_ids: ["bonk"] },
    { title: "Solana network upgrade ships", url: "https://news.test/b", image: "http://insecure.test/b.png", author: "Bo", posted_at: "2026-12-02T11:00:00Z", source_name: "", related_coin_ids: ["solana", "BAD ID"] },
    { title: "Bitcoin holds 100k as the Fed holds rates", url: "https://news.test/c", image: null, author: null, posted_at: "2026-12-02T09:00:00Z", source_name: "CoinDesk", related_coin_ids: ["bitcoin"] },
    { title: "Nvidia shares jump on AI demand", url: "https://news.test/e", posted_at: "2026-12-02T08:00:00Z", source_name: "Reuters", related_coin_ids: [] },
    { title: "Local bakery wins award", url: "https://news.test/f", posted_at: "2026-12-02T07:00:00Z", source_name: "Daily", related_coin_ids: [] },
    { title: "No link", url: "javascript:alert(1)", posted_at: "2026-12-02T09:00:00Z" },
    { url: "https://news.test/d" },
  ];
  it("cleans items, drops unsafe links and sorts newest first", () => {
    const n = normalizeNews(raw);
    expect(n.map((i) => i.url.slice(-1))).toEqual(["b", "a", "c", "e", "f"]);
    expect(n[1].title).toBe("Bonk rallies on new listing");
    expect(n[0].image).toBeNull();
    expect(n[0].source).toBe("Bo");
    expect(n[0].coinIds).toEqual(["solana"]);
    expect(n[1].id).toBe(newsId("https://news.test/a"));
    expect(normalizeNews({ not: "a list" })).toEqual([]);
  });
  it("classifies headlines into categories", () => {
    expect(classify("Solana network upgrade ships", [])).toBe("solana");
    expect(classify("Bitcoin holds 100k as the Fed holds rates", ["bitcoin"])).toBe("macro");
    expect(classify("Nvidia shares jump on AI demand", [])).toBe("stocks");
    expect(classify("OpenAI ships a new model", [])).toBe("tech");
    expect(classify("Bitcoin ETF sees record inflows", ["bitcoin"])).toBe("market");
    expect(classify("Local bakery wins award", [])).toBeNull();
  });
  it("puts your tokens first, then the categories you turned on", () => {
    const items = normalizeNews(raw);
    const map = new Map([["bonk", ["BonkMint"]]]);
    const all = new Set(["tokens", "solana", "market", "tech", "macro", "stocks"] as const);
    const sel = selectNews(items, map, { cats: all as any, limit: 10 });
    expect(sel.map((i) => [i.url.slice(-1), i.category, i.mints.length])).toEqual([["a", "tokens", 1], ["b", "solana", 0], ["c", "macro", 0], ["e", "stocks", 0]]);
    expect(selectNews(items, map, { cats: new Set(["tokens"]) as any, limit: 10 }).map((i) => i.category)).toEqual(["tokens"]);
    expect(selectNews(items, map, { cats: new Set(["solana", "macro"]) as any, limit: 10 }).map((i) => i.url.slice(-1))).toEqual(["b", "a", "c"]);
    expect(selectNews(items, map, { cats: all as any, limit: 2 })).toHaveLength(2);
    expect(selectNews(items, map, { cats: all as any, since: Date.parse("2026-12-02T10:30:00Z"), limit: 10 }).map((i) => i.category)).toEqual(["solana"]);
  });
  it("defaults news on with Stocks off, and clamps the settings", () => {
    expect(DEFAULT_SETTINGS.news.enabled).toBe(true);
    expect(DEFAULT_SETTINGS.news.categories.stocks).toBe(false);
    expect(sanitizeSettings({}, "free").news).toEqual(DEFAULT_SETTINGS.news);
    const s = sanitizeSettings({ news: { enabled: false, categories: { tech: false, stocks: true, bogus: true }, gapMinutes: 5 } }, "pro").news;
    expect(s.enabled).toBe(false);
    expect(s.categories.tech).toBe(false);
    expect(s.categories.stocks).toBe(true);
    expect(s.gapMinutes).toBe(30);
    expect(Object.keys(s.categories)).toHaveLength(6);
  });
});

describe("swap amounts", () => {
  it("converts UI amounts to native units and back", () => {
    expect(parseUnits("0.1", 9)).toBe("100000000");
    expect(parseUnits("1", 9)).toBe("1000000000");
    expect(formatUnits("100000000", 9)).toBe("0.1");
    expect(formatUnits("336253899512", 5)).toBe("3362538.99512");
  });
});

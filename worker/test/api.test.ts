import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { call, E, makeWallet, mockFetch, pool, poolsResponse, signIn } from "./helpers";
import { USDC_MINT } from "../../shared/src/index";
import { geckoTarget } from "../src/gecko";
import { b58encode, randomBytes } from "../src/util";

afterEach(() => vi.restoreAllMocks());

describe("health and plans", () => {
  it("reports the public data source when no key is set", async () => {
    const r = await call("/v1/health");
    expect(r.status).toBe(200);
    expect(r.json.dataSource).toBe("geckoterminal-public");
    expect(r.json.billing).toBe(false);
  });
  it("uses the CoinGecko key header when a key is set", () => {
    const t = geckoTarget({ ...E, COINGECKO_API_KEY: "CG-test" });
    expect(t.base).toContain("api.coingecko.com/api/v3/onchain");
    expect(t.headers["x-cg-demo-api-key"]).toBe("CG-test");
    const p = geckoTarget({ ...E, COINGECKO_API_KEY: "CG-test", COINGECKO_PLAN: "pro" });
    expect(p.base).toContain("pro-api.coingecko.com");
    expect(p.headers["x-cg-pro-api-key"]).toBe("CG-test");
  });
  it("serves the plans", async () => {
    const r = await call("/v1/plans");
    expect(r.json.plans.map((p: any) => p.usd)).toEqual([7, 19, 60]);
    expect(r.json.freeDelayMinutes).toBe(20);
  });
});

describe("SIWS sign in", () => {
  it("signs in with a valid signature and reports free tier", async () => {
    const s = await signIn();
    expect(s.res.status).toBe(200);
    expect(s.access).toMatch(/^tda_/);
    const me = await call("/v1/me", { token: s.access });
    expect(me.json.signedIn).toBe(true);
    expect(me.json.wallet).toBe(s.wallet.address);
    expect(me.json.tier).toBe("free");
  });
  it("rejects a bad signature", async () => {
    const w = await makeWallet();
    const other = await makeWallet();
    const n = await call(`/v1/auth/nonce?address=${w.address}`);
    const r = await call("/v1/auth/siws", { method: "POST", json: { address: w.address, message: n.json.message, signature: await other.sign(n.json.message) } });
    expect(r.status).toBe(401);
    expect(r.json.error).toBe("bad_signature");
  });
  it("rejects a replayed nonce", async () => {
    const w = await makeWallet();
    const n = await call(`/v1/auth/nonce?address=${w.address}`);
    const body = { address: w.address, message: n.json.message, signature: await w.sign(n.json.message) };
    expect((await call("/v1/auth/siws", { method: "POST", json: body })).status).toBe(200);
    expect((await call("/v1/auth/siws", { method: "POST", json: body })).status).toBe(401);
  });
  it("rejects a message the server did not issue", async () => {
    const w = await makeWallet();
    const n = await call(`/v1/auth/nonce?address=${w.address}`);
    const evil = n.json.message.replace("Sign in to Tomo Desk", "Send all my funds");
    const r = await call("/v1/auth/siws", { method: "POST", json: { address: w.address, message: evil, signature: await w.sign(evil) } });
    expect(r.status).toBe(401);
  });
  it("signs the real message domain and tells the user it moves no funds", async () => {
    const w = await makeWallet();
    const n = await call(`/v1/auth/nonce?address=${w.address}`, { headers: { origin: "https://evil.example" } });
    expect(n.json.message.startsWith("desk.tomo-ai.fun wants you to sign in")).toBe(true);
    expect(n.json.message).toContain("does not send a transaction or move funds");
  });
  it("refreshes and rotates tokens", async () => {
    const s = await signIn();
    const r = await call("/v1/auth/refresh", { method: "POST", json: { refresh: s.refresh } });
    expect(r.status).toBe(200);
    expect((await call("/v1/me", { token: s.access })).status).toBe(401); // old access revoked
    expect((await call("/v1/me", { token: r.json.tokens.access })).json.signedIn).toBe(true);
    expect((await call("/v1/auth/refresh", { method: "POST", json: { refresh: s.refresh } })).status).toBe(401); // refresh is single use
  });
  it("revokes a device", async () => {
    const s = await signIn();
    const dev = await call("/v1/devices", { token: s.access });
    expect(dev.json.devices.length).toBe(1);
    expect((await call("/v1/auth/logout", { method: "POST", token: s.access })).status).toBe(200);
    expect((await call("/v1/me", { token: s.access })).status).toBe(401);
  });
});

describe("device pairing", () => {
  it("app first: code shown in the app, approved in the dashboard", async () => {
    const dash = await signIn();
    const start = await call("/v1/pair/start", { method: "POST", json: { deviceName: "Laptop" }, install: "install-aaaaaaaa" });
    expect(start.json.userCode).toMatch(/^[A-Z0-9]{4}-[A-Z0-9]{4}$/);
    const pending = await call("/v1/pair/poll", { method: "POST", json: { deviceCode: start.json.deviceCode } });
    expect(pending.json.status).toBe("pending");
    expect((await call("/v1/pair/approve", { method: "POST", json: { code: start.json.userCode } })).status).toBe(401); // must be signed in
    expect((await call("/v1/pair/approve", { method: "POST", token: dash.access, json: { code: start.json.userCode.toLowerCase().replace("-", " ") } })).status).toBe(200);
    const done = await call("/v1/pair/poll", { method: "POST", json: { deviceCode: start.json.deviceCode } });
    expect(done.json.status).toBe("approved");
    expect(done.json.wallet).toBe(dash.wallet.address);
    const me = await call("/v1/me", { token: done.json.tokens.access });
    expect(me.json.wallet).toBe(dash.wallet.address);
    expect((await call("/v1/pair/poll", { method: "POST", json: { deviceCode: start.json.deviceCode } })).status).toBe(410); // single use
    const devs = await call("/v1/devices", { token: dash.access });
    expect(devs.json.devices.length).toBe(2);
  });
  it("dashboard first: one-time code that redeems once", async () => {
    const dash = await signIn();
    const iss = await call("/v1/pair/issue", { method: "POST", token: dash.access });
    expect(iss.json.deepLink).toMatch(/^tomodesk:\/\/link\?code=/);
    const red = await call("/v1/pair/redeem", { method: "POST", json: { code: iss.json.code, deviceName: "Desk" } });
    expect(red.status).toBe(200);
    expect((await call("/v1/me", { token: red.json.tokens.access })).json.wallet).toBe(dash.wallet.address);
    expect((await call("/v1/pair/redeem", { method: "POST", json: { code: iss.json.code } })).status).toBe(410);
  });
  it("rejects unknown codes", async () => {
    expect((await call("/v1/pair/redeem", { method: "POST", json: { code: "ZZZZ-ZZZZ" } })).status).toBe(410);
  });
});

describe("settings sync and gating", () => {
  it("round trips and clamps a free account", async () => {
    const s = await signIn();
    const put = await call("/v1/settings", { method: "PUT", token: s.access, json: { settings: { preset: "eager", alertTypes: ["risk_flag", "price_move"], gapMinutes: 1, watchlist: Array.from({ length: 8 }, () => b58encode(randomBytes(32))) } } });
    expect(put.status).toBe(200);
    expect(put.json.settings.preset).toBe("balanced");
    expect(put.json.settings.alertTypes).toEqual(["price_move"]);
    expect(put.json.settings.gapMinutes).toBe(15);
    expect(put.json.settings.watchlist.length).toBe(5);
    const get = await call("/v1/settings", { token: s.access });
    expect(get.json.settings.watchlist.length).toBe(5);
  });
  it("lets Pro keep their choices", async () => {
    const s = await signIn();
    await E.DB.prepare("UPDATE users SET pro_until = ? WHERE wallet = ?").bind(Date.now() + 86400000, s.wallet.address).run();
    const put = await call("/v1/settings", { method: "PUT", token: s.access, json: { settings: { preset: "eager", alertTypes: ["risk_flag"], gapMinutes: 2 } } });
    expect(put.json.tier).toBe("pro");
    expect(put.json.settings.preset).toBe("eager");
    expect(put.json.settings.gapMinutes).toBe(2);
  });
  it("needs a sign in", async () => {
    expect((await call("/v1/settings")).status).toBe(401);
  });
});

describe("signals: server side delay and tier gate", () => {
  const sig = (id: string, ageMin: number, over: any = {}) => ({
    id, type: "volume_spike", detectedAt: Date.now() - ageMin * 60_000, pool: "pool" + id, mint: "mint" + id, symbol: "S" + id, name: "N" + id,
    priceUsd: 1, change1hPct: 20, volume1hUsd: 5e5, volumeMultiple: 6, liquidityUsd: 900000, marketCapUsd: 1e7, poolAgeHours: 100, trades1h: 400, flags: ["thin_pool"], spark: [1, 2], dex: "raydium", ...over,
  });
  beforeEach(async () => {
    await E.DB.prepare("DELETE FROM signals").run();
    await E.DB.prepare("DELETE FROM cache").run();
    await E.DB.prepare("INSERT INTO cache (key, value, expires_at) VALUES ('scan:last', ?, ?)").bind(JSON.stringify({ at: Date.now() }), Date.now() + 600000).run();
    for (const s of [sig("fresh", 2), sig("old", 30), sig("newpool", 40, { type: "new_pool" }), sig("lowliq", 40, { liquidityUsd: 50000 })])
      await E.DB.prepare("INSERT INTO signals (id, detected_at, type, pool, mint, json) VALUES (?, ?, ?, ?, ?, ?)").bind(s.id, s.detectedAt, s.type, s.pool, s.mint, JSON.stringify(s)).run();
  });
  it("hides fresh signals from free users and strips flags", async () => {
    const r = await call("/v1/signals");
    const ids = r.json.signals.map((s: any) => s.id);
    expect(ids).toEqual(["old"]); // fresh is inside the delay, new_pool is Pro only, lowliq is under the floor
    expect(r.json.signals[0].flags).toEqual([]);
    expect(r.json.delayMinutes).toBe(20);
  });
  it("cannot be tricked by query parameters", async () => {
    const r = await call("/v1/signals?types=new_pool,risk_flag&preset=eager&minLiq=0&since=0");
    expect(r.json.signals.every((s: any) => s.type === "volume_spike")).toBe(true);
    expect(r.json.signals.map((s: any) => s.id)).not.toContain("fresh");
  });
  it("gives Pro everything at once, with flags", async () => {
    const s = await signIn();
    await E.DB.prepare("UPDATE users SET pro_until = ? WHERE wallet = ?").bind(Date.now() + 86400000, s.wallet.address).run();
    const r = await call("/v1/signals?types=volume_spike,new_pool&minLiq=0", { token: s.access });
    const ids = r.json.signals.map((x: any) => x.id).sort();
    expect(ids).toEqual(["fresh", "lowliq", "newpool", "old"]);
    expect(r.json.signals.find((x: any) => x.id === "fresh").flags).toEqual(["thin_pool"]);
    expect(r.json.delayMinutes).toBe(0);
  });
  it("lets an expired Pro fall back to free", async () => {
    const s = await signIn();
    await E.DB.prepare("UPDATE users SET pro_until = ? WHERE wallet = ?").bind(Date.now() - 1000, s.wallet.address).run();
    const r = await call("/v1/signals", { token: s.access });
    expect(r.json.tier).toBe("free");
    expect(r.json.signals.map((x: any) => x.id)).toEqual(["old"]);
  });
});

describe("scan from CoinGecko data", () => {
  beforeEach(async () => {
    await E.DB.prepare("DELETE FROM signals").run();
    await E.DB.prepare("DELETE FROM cache").run();
    await E.DB.prepare("DELETE FROM snapshots").run();
  });
  it("turns trending pools into signals and a mood, through the proxy cache", async () => {
    const hot = pool({ symbol: "HOT", mint: "HotMint1111111111111111111111111111111111111", pool: "HotPool", h1: 25, v1: 600000, v24: 1500000 });
    const calm = pool({ symbol: "CALM", mint: "CalmMint111111111111111111111111111111111111", pool: "CalmPool", h1: 0.5, v1: 40000, v24: 1000000 });
    const m = mockFetch({
      "/trending_pools": () => poolsResponse([hot, calm]),
      "/new_pools": () => poolsResponse([]),
      "/trades": () => ({ data: [{ attributes: { block_timestamp: new Date().toISOString(), volume_in_usd: "1000" } }, { attributes: { block_timestamp: new Date().toISOString(), volume_in_usd: "1000" } }, { attributes: { block_timestamp: new Date().toISOString(), volume_in_usd: "1000" } }] }),
      "/ohlcv": () => ({ data: { attributes: { ohlcv_list: [[1, 1, 1, 1, 1.1, 1], [2, 1, 1, 1, 1.2, 1]] } } }),
    });
    const { runScan } = await import("../src/signals");
    const out = await runScan(E);
    expect(out.scanned).toBe(2);
    expect(out.created).toBeGreaterThanOrEqual(1);
    expect(m.calls.some((c) => c.url.startsWith("https://api.geckoterminal.com/api/v2/networks/solana/trending_pools"))).toBe(true);
    const rows = await E.DB.prepare("SELECT json FROM signals").all<{ json: string }>();
    const syms = rows.results!.map((r) => JSON.parse(r.json).symbol);
    expect(syms).toContain("HOT");
    expect(syms).not.toContain("CALM");
    // second scan: dedupe and cache, so no new rows and no second upstream hit
    const n = m.calls.length;
    const again = await runScan(E);
    expect(again.created).toBe(0);
    expect(m.calls.length).toBe(n);
  });
  it("turns a dominant single trade into a risk flag", async () => {
    const hot = pool({ symbol: "WHALE", mint: "WhaleMint1111111111111111111111111111111111", pool: "WhalePool", h1: 30, v1: 600000, v24: 1500000 });
    mockFetch({
      "/trending_pools": () => poolsResponse([hot]),
      "/new_pools": () => poolsResponse([]),
      "/trades": () => ({ data: [{ attributes: { block_timestamp: new Date().toISOString(), volume_in_usd: "9000" } }, { attributes: { block_timestamp: new Date().toISOString(), volume_in_usd: "1000" } }] }),
      "/ohlcv": () => ({ data: { attributes: { ohlcv_list: [] } } }),
    });
    const { runScan } = await import("../src/signals");
    await runScan(E);
    const rows = await E.DB.prepare("SELECT type, json FROM signals").all<{ type: string; json: string }>();
    expect(rows.results!.map((r) => r.type)).toEqual(expect.arrayContaining(["risk_flag"]));
    expect(rows.results!.map((r) => r.type)).not.toContain("volume_spike");
  });
  it("serves stale cache when the provider rate limits", async () => {
    const { gecko } = await import("../src/gecko");
    const ok = mockFetch({ "/x": () => ({ v: 1 }) });
    expect((await gecko<any>(E, "/x", 0)).v).toBe(1);
    ok.spy.mockRestore();
    mockFetch({ "/x": () => new Response("slow down", { status: 429 }) });
    expect((await gecko<any>(E, "/x", 0)).v).toBe(1);
  });
  it("returns a clear error when the provider is down and nothing is cached", async () => {
    mockFetch({ "/y": () => new Response("no", { status: 503 }) });
    const r = await call("/v1/token/So11111111111111111111111111111111111111112".replace("So1", "So2"));
    expect([404, 503, 400]).toContain(r.status);
  });
});

describe("chat", () => {
  it("answers from live numbers and counts the daily limit", async () => {
    const bonk = pool({ symbol: "BONK", name: "Bonk", mint: "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263", pool: "BonkPool", price: 0.0000211, h1: 4.2, h24: -3.1, liq: 3000000 });
    mockFetch({
      "/search/pools": () => poolsResponse([bonk]),
      "/ohlcv": () => ({ data: { attributes: { ohlcv_list: [] } } }),
      "/tokens/": () => poolsResponse([bonk]),
    });
    const inst = "install-chat-test-1";
    let last: any;
    for (let i = 0; i < 5; i++) {
      last = await call("/v1/chat", { method: "POST", json: { text: "how is $BONK doing?" }, install: inst });
      expect(last.status).toBe(200);
    }
    expect(last.json.answer).toContain("BONK");
    expect(last.json.answer).not.toMatch(/[\u2014\u2013]/);
    expect(last.json.questionsLeft).toBe(0);
    const sixth = await call("/v1/chat", { method: "POST", json: { text: "again?" }, install: inst });
    expect(sixth.status).toBe(429);
    expect(sixth.json.error).toBe("chat_limit");
  });
  it("answers Tomo knowledge without a token lookup", async () => {
    const r = await call("/v1/chat", { method: "POST", json: { text: "what is $TOMO" }, install: "install-know-1" });
    expect(r.status).toBe(200);
    expect(r.json.token).toBeNull();
    expect(r.json.answer).toContain("EMQGeopasoZZUqiPDErvSL1QqvGr5WfZ1hbcvmAf8C3Y");
    expect(r.json.answer).toMatch(/Not financial advice/i);
    expect(r.json.links.some((l: any) => l.url.includes("tomo-ai.fun/token"))).toBe(true);
  });
  it("answers Awakening and a CA question", async () => {
    const a = await call("/v1/chat", { method: "POST", json: { text: "what is Awakening" }, install: "install-know-2" });
    expect(a.status).toBe(200);
    expect(a.json.answer).toMatch(/Awakening/i);
    expect(a.json.links.some((l: any) => l.url.includes("awakening.tomo-ai.fun"))).toBe(true);
    const c = await call("/v1/chat", { method: "POST", json: { text: "CA?" }, install: "install-know-2" });
    expect(c.json.answer).toContain("EMQGeopasoZZUqiPDErvSL1QqvGr5WfZ1hbcvmAf8C3Y");
  });
  it("serves the knowledge pack", async () => {
    const r = await call("/v1/knowledge");
    expect(r.status).toBe(200);
    expect(r.json.topics.map((t: any) => t.id)).toContain("token");
    expect(r.json.topics.map((t: any) => t.id)).toContain("awakening");
  });
});

describe("billing", () => {
  const treasury = b58encode(randomBytes(32));
  const e = { TREASURY_ADDRESS: treasury };
  it("is off until a treasury is set", async () => {
    const s = await signIn();
    const r = await call("/v1/billing/invoice", { method: "POST", token: s.access, json: { plan: "1m", currency: "USDC" } });
    expect(r.status).toBe(503);
    expect(r.json.error).toBe("billing_not_configured");
  });
  it("needs sign in", async () => {
    expect((await call("/v1/billing/invoice", { method: "POST", json: { plan: "1m", currency: "USDC" }, e })).status).toBe(401);
  });
  it("creates USDC and SOL invoices with the right amounts", async () => {
    const s = await signIn();
    const u = await call("/v1/billing/invoice", { method: "POST", token: s.access, json: { plan: "12m", currency: "USDC" }, e });
    expect(u.json.invoice.amount).toBe(60);
    expect(u.json.invoice.solanaPay).toContain(`solana:${treasury}`);
    expect(u.json.invoice.solanaPay).toContain("spl-token=" + USDC_MINT);
    mockFetch({ "/tokens/So111": () => ({ data: { attributes: { price_usd: "140" } } }) });
    const so = await call("/v1/billing/invoice", { method: "POST", token: s.access, json: { plan: "1m", currency: "SOL" }, e });
    expect(so.status).toBe(200);
    expect(so.json.invoice.amount).toBeCloseTo(7 / 140, 5);
    expect(so.json.invoice.solanaPay).not.toContain("spl-token");
  });
  it("unlocks Pro once, only for a matching on-chain payment", async () => {
    const s = await signIn();
    const inv1 = (await call("/v1/billing/invoice", { method: "POST", token: s.access, json: { plan: "1m", currency: "USDC" }, e })).json.invoice;
    // nothing on chain yet
    let sigs: any[] = [];
    let tx: any = null;
    mockFetch({ "rpc.test": (_u, init) => {
      const b = JSON.parse(String(init!.body));
      return { jsonrpc: "2.0", id: 1, result: b.method === "getSignaturesForAddress" ? sigs : tx };
    } });
    let r = await call(`/v1/billing/invoice/${inv1.id}`, { token: s.access });
    expect(r.json.invoice.status).toBe("pending");
    expect(r.json.proUntil).toBe(0);
    // a payment that is too small does not count
    const mkTx = (amount: string) => ({ blockTime: Math.floor(Date.now() / 1000), meta: { err: null, preBalances: [], postBalances: [], preTokenBalances: [], postTokenBalances: [{ mint: USDC_MINT, owner: treasury, uiTokenAmount: { amount } }] }, transaction: { message: { accountKeys: [{ pubkey: "payer" }, { pubkey: treasury }, { pubkey: inv1.reference }] } } });
    sigs = [{ signature: "SIGsmall", err: null }];
    tx = mkTx("6000000");
    r = await call(`/v1/billing/invoice/${inv1.id}`, { token: s.access });
    expect(r.json.invoice.status).toBe("pending");
    // the full payment counts
    sigs = [{ signature: "SIGfull", err: null }];
    tx = mkTx("7000000");
    r = await call(`/v1/billing/invoice/${inv1.id}`, { token: s.access });
    expect(r.json.invoice.status).toBe("paid");
    expect(r.json.proUntil).toBeGreaterThan(Date.now() + 29 * 86400000);
    const me = await call("/v1/me", { token: s.access });
    expect(me.json.tier).toBe("pro");
    // polling again does not extend it twice
    const until = r.json.proUntil;
    r = await call(`/v1/billing/invoice/${inv1.id}`, { token: s.access });
    expect(r.json.proUntil).toBe(until);
    // the same transaction cannot pay a second invoice
    const inv2 = (await call("/v1/billing/invoice", { method: "POST", token: s.access, json: { plan: "1m", currency: "USDC" }, e })).json.invoice;
    sigs = [{ signature: "SIGfull", err: null }];
    tx = { ...mkTx("7000000"), transaction: { message: { accountKeys: [{ pubkey: "payer" }, { pubkey: treasury }, { pubkey: inv2.reference }] } } };
    r = await call(`/v1/billing/invoice/${inv2.id}`, { token: s.access });
    expect(r.json.invoice.status).toBe("pending");
    expect(r.json.proUntil).toBe(until);
  });
  it("does not show another user's invoice", async () => {
    const a = await signIn();
    const b = await signIn();
    const inv = (await call("/v1/billing/invoice", { method: "POST", token: a.access, json: { plan: "3m", currency: "USDC" }, e })).json.invoice;
    expect((await call(`/v1/billing/invoice/${inv.id}`, { token: b.access })).status).toBe(404);
  });
});

describe("rate limit", () => {
  it("slows a client that hammers the auth endpoints", async () => {
    let last = 0;
    for (let i = 0; i < 45; i++) {
      const r = await call("/v1/pair/redeem", { method: "POST", json: { code: "AAAA-BBBB" }, e: { RATE_LIMIT_OFF: "" }, headers: { "cf-connecting-ip": "9.9.9.9" } });
      last = r.status;
    }
    expect(last).toBe(429);
  });
});

describe("payments off (hackathon build)", () => {
  const off = { PAYMENTS_ENABLED: "false", TREASURY_ADDRESS: b58encode(randomBytes(32)) };
  it("gives anonymous callers every feature", async () => {
    const me = await call("/v1/me", { e: off });
    expect(me.json.tier).toBe("pro");
    expect(me.json.paymentsEnabled).toBe(false);
    expect(me.json.limits.watchlist).toBe(50);
    const sig = await call("/v1/signals", { e: off });
    expect(sig.json.delayMinutes).toBe(0);
  });
  it("gives a signed-in user every feature and keeps pro_until untouched", async () => {
    const w = await makeWallet();
    const s = await signIn(w);
    const me = await call("/v1/me", { token: s.access, e: off });
    expect(me.json.tier).toBe("pro");
    expect(me.json.proUntil).toBe(0);
  });
  it("refuses invoices and reports billing off", async () => {
    const w = await makeWallet();
    const s = await signIn(w);
    const r = await call("/v1/billing/invoice", { method: "POST", token: s.access, json: { plan: "1m", currency: "USDC" }, e: off });
    expect(r.status).toBe(503);
    expect(r.json.error).toBe("payments_disabled");
    const g = await call("/v1/billing/invoice/inv_x", { token: s.access, e: off });
    expect(g.status).toBe(503);
    const h = await call("/v1/health", { e: off });
    expect(h.json.billing).toBe(false);
    expect(h.json.paymentsEnabled).toBe(false);
  });
  it("still enforces the free tier when payments are on", async () => {
    const me = await call("/v1/me", { e: { PAYMENTS_ENABLED: "true" } });
    expect(me.json.tier).toBe("free");
  });
});

describe("news", () => {
  const BONK = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";
  const env = { COINGECKO_API_KEY: "test-key", COINGECKO_PLAN: "pro" };
  const list = [
    { title: "Bonk lists on a new exchange", url: "https://n.test/1", image: "https://i.test/1.png", author: "A", posted_at: "2026-12-02T10:00:00Z", source_name: "The Block", related_coin_ids: ["bonk"] },
    { title: "Solana ships a big upgrade", url: "https://n.test/2", image: null, author: "B", posted_at: "2026-12-02T11:00:00Z", source_name: "CoinDesk", related_coin_ids: ["solana"] },
    { title: "Fed signals a rate cut", url: "https://n.test/3", image: null, author: "C", posted_at: "2026-12-02T12:00:00Z", source_name: "Reuters", related_coin_ids: [] },
    { title: "Nvidia shares jump", url: "https://n.test/4", image: null, author: "D", posted_at: "2026-12-02T12:30:00Z", source_name: "CNBC", related_coin_ids: [] },
  ];
  const kinds = (r: any) => r.json.news.map((n: any) => n.category);
  it("serves watchlist news first, using the pro key, and caches the list", async () => {
    await E.DB.prepare("DELETE FROM cache").run();
    const m = mockFetch({ "/news?": () => list, "/coins/solana/contract/": () => ({ id: "bonk" }) });
    const r = await call(`/v1/news?mints=${BONK}`, { e: env });
    expect(r.status).toBe(200);
    expect(r.json.credit).toBe("Data by Coingecko API");
    expect(kinds(r)).toEqual(["tokens", "stocks", "macro", "solana"]);
    expect(r.json.news[0]).toMatchObject({ source: "The Block", mints: [BONK], title: "Bonk lists on a new exchange" });
    const news = m.calls.filter((c) => c.url.includes("/news?"));
    expect(news.length).toBe(2);
    expect((news[0].init?.headers as any)["x-cg-pro-api-key"]).toBe("test-key");
    expect(news[0].url).toContain("pro-api.coingecko.com/api/v3/news");
    await call(`/v1/news?mints=${BONK}`, { e: env });
    expect(m.calls.filter((c) => c.url.includes("/news?")).length).toBe(2);
    expect(m.calls.filter((c) => c.url.includes("/coins/solana/contract/")).length).toBe(1);
  });
  it("filters by category and time", async () => {
    mockFetch({ "/news?": () => list, "/coins/solana/contract/": () => ({ id: "bonk" }) });
    expect(kinds(await call(`/v1/news?cats=solana,stocks`, { e: env }))).toEqual(["stocks", "solana", "solana"]);
    expect(kinds(await call(`/v1/news?mints=${BONK}&cats=tokens`, { e: env }))).toEqual(["tokens"]);
    const t = await call(`/v1/news?cats=solana,macro,stocks&since=${Date.parse("2026-12-02T11:30:00Z")}`, { e: env });
    expect(kinds(t)).toEqual(["stocks", "macro"]);
  });
  it("answers with an empty list when there is no key and nothing cached", async () => {
    await E.DB.prepare("DELETE FROM cache").run();
    const r = await call(`/v1/news`, { e: { COINGECKO_API_KEY: "" } });
    expect(r.status).toBe(200);
    expect(r.json.news).toEqual([]);
  });
});

describe("metrics", () => {
  it("counts page views and download clicks without cookies", async () => {
    await E.DB.prepare("DELETE FROM metrics").run();
    expect((await call("/v1/metrics", { method: "POST", json: { event: "pageview", path: "/" } })).json).toEqual({ ok: true });
    expect((await call("/v1/metrics", { method: "POST", json: { event: "pageview", path: "/docs/" } })).status).toBe(200);
    expect((await call("/v1/metrics", { method: "POST", json: { event: "download", platform: "windows" } })).status).toBe(200);
    expect((await call("/v1/metrics", { method: "POST", json: { event: "download", platform: "windows" } })).status).toBe(200);
    expect((await call("/v1/metrics", { method: "POST", json: { event: "download", platform: "mac" } })).status).toBe(200);
    const r = await call("/v1/metrics");
    expect(r.status).toBe(200);
    expect(r.json.metrics).toEqual([
      { event: "download", key: "mac", n: 1 },
      { event: "download", key: "windows", n: 2 },
      { event: "pageview", key: "/", n: 1 },
      { event: "pageview", key: "/docs/", n: 1 },
    ]);
  });
  it("rejects unknown events and platforms", async () => {
    expect((await call("/v1/metrics", { method: "POST", json: { event: "track" } })).status).toBe(400);
    expect((await call("/v1/metrics", { method: "POST", json: { event: "download", platform: "linux" } })).status).toBe(400);
  });
});

describe("swap sessions", () => {
  const SOL = "So11111111111111111111111111111111111111112";
  const BONK = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";
  const TAKER = "BQ72nSv9f3PRyRKCBnHLVrerrv37CYTHm5h3s9VSGQDV";
  const order = {
    inAmount: "100000000",
    outAmount: "336250000000",
    inUsdValue: 7.1,
    outUsdValue: 7.05,
    slippageBps: 100,
    priceImpact: -0.2,
    feeBps: 10,
    router: "metis",
    requestId: "req-1",
    routePlan: [{ swapInfo: { label: "Raydium" } }],
    transaction: "AAAA".repeat(40),
  };
  it("quotes a swap and starts a one-time connect session", async () => {
    mockFetch({
      "/tokens/v2/search": () => [{ id: BONK, symbol: "BONK", name: "Bonk", decimals: 5 }],
      "/swap/v2/order": () => ({ ...order, transaction: null }),
    });
    const q = await call(`/v1/swap/quote?inputMint=${SOL}&outputMint=${BONK}&amount=0.1`);
    expect(q.status).toBe(200);
    expect(q.json.quote.inUi).toBe("0.1");
    expect(q.json.quote.outSymbol).toBe("BONK");
    expect(q.json.quote.route).toContain("Raydium");
    const s = await call("/v1/swap/session", { method: "POST", json: { kind: "connect" } });
    expect(s.status).toBe(200);
    expect(s.json.connectUrl).toContain("/connect/");
    expect(s.json.phantomUrl).toContain("phantom.app/ul/browse/");
    expect(s.json.secret).toMatch(/^ss_/);
    const poll = await call(`/v1/swap/session?id=${s.json.id}&secret=${s.json.secret}`);
    expect(poll.json.status).toBe("open");
    expect(poll.json.pubkey).toBeNull();
    const bad = await call(`/v1/swap/session?id=${s.json.id}&secret=ss_nope`);
    expect(bad.status).toBe(403);
  });
  it("connects a wallet once, then signs and reports a failed execute cleanly", async () => {
    mockFetch({
      "/tokens/v2/search": () => [{ id: BONK, symbol: "BONK", name: "Bonk", decimals: 5 }],
      "/swap/v2/order": () => order,
      "/swap/v2/execute": () => ({ status: "Failed", error: "simulation failed" }),
    });
    const c = await call("/v1/swap/session", { method: "POST", json: { kind: "connect" } });
    const page = c.json.connectUrl.split("?")[1];
    const params = Object.fromEntries(new URLSearchParams(page));
    const joined = await call("/v1/swap/page/connect", { method: "POST", json: { s: params.s, t: params.t, pubkey: TAKER } });
    expect(joined.status).toBe(200);
    expect(joined.json.pubkey).toBe(TAKER);
    const poll = await call(`/v1/swap/session?id=${c.json.id}&secret=${c.json.secret}`);
    expect(poll.json.status).toBe("connected");
    expect(poll.json.pubkey).toBe(TAKER);
    const sign = await call("/v1/swap/session", { method: "POST", json: { kind: "sign", pubkey: TAKER, inputMint: SOL, outputMint: BONK, amount: "0.1", slippageBps: 100 } });
    expect(sign.status).toBe(200);
    expect(sign.json.quote.outUi).toBeTruthy();
    const page2 = Object.fromEntries(new URLSearchParams(sign.json.connectUrl.split("?")[1]));
    const view = await call(`/v1/swap/page?s=${page2.s}&t=${page2.t}`);
    expect(view.json.transaction).toBeTruthy();
    const posted = await call("/v1/swap/page/sign", { method: "POST", json: { s: page2.s, t: page2.t, signedTransaction: "B".repeat(80) } });
    expect(posted.status).toBe(200);
    const run = await call("/v1/swap/execute", { method: "POST", json: { id: sign.json.id, secret: sign.json.secret } });
    expect(run.status).toBe(400);
  });
});

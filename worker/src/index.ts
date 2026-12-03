import { Hono } from "hono";
import { cors } from "hono/cors";
import { ALL_SIGNAL_TYPES, DEFAULT_SETTINGS, LIMITS, PLANS, sanitizeSettings, type PlanId, type Preset, type SignalType } from "../../shared/src/index";
import { ACCESS_TTL_MS, authenticate, issueNonce, issueTokens, createDevice, pairApprove, pairIssue, pairPoll, pairRedeem, pairStart, refreshTokens, requireUser, revokeDevice, upsertUser, verifySiws, type AuthCtx } from "./auth";
import { createInvoice, refreshInvoice, type Currency } from "./billing";
import { cacheGet, cacheSweep } from "./cache";
import { answer, useChat } from "./chat";
import { loadPack } from "./knowledge";
import { buildQuote, createConnectSession, createSignSession, executeSession, pageConnect, pageSign, pageState, parseUnits, pollSession, tokenMeta } from "./swap";
import type { Env } from "./env";
import { HttpError, paymentsOn } from "./env";
import { geckoTarget } from "./gecko";
import { NEWS_CATEGORY_IDS, newsFor } from "./news";
import { ensureFreshScan, querySignals, runScan } from "./signals";
import { searchToken, tokenInfo, watchlist } from "./tokens";
import { isMint } from "./util";

type App = { Bindings: Env; Variables: { auth: AuthCtx } };
const app = new Hono<App>();

app.use("*", cors({ origin: "*", allowHeaders: ["authorization", "content-type", "x-install-id"], allowMethods: ["GET", "POST", "PUT", "DELETE", "OPTIONS"], maxAge: 86400 }));

// Small per-isolate rate limit. A shield against loops and scrapers, not a billing control.
const hits = new Map<string, { n: number; t: number }>();
app.use("/v1/*", async (c, next) => {
  if (c.env.RATE_LIMIT_OFF) return next();
  const ip = c.req.header("cf-connecting-ip") ?? "local";
  const strict = /^\/v1\/(auth|pair|billing)/.test(c.req.path);
  const key = ip + (strict ? "|s" : "|g");
  const cap = strict ? 40 : 240;
  const t = Date.now();
  const h = hits.get(key);
  if (!h || t - h.t > 60_000) hits.set(key, { n: 1, t });
  else if (++h.n > cap) throw new HttpError(429, "rate_limited", "Slow down a little.");
  if (hits.size > 5000) hits.clear();
  await next();
});

app.use("/v1/*", async (c, next) => {
  if (c.req.method === "OPTIONS") return next();
  c.set("auth", await authenticate(c));
  await next();
});

app.onError((err, c) => {
  if (err instanceof HttpError) return c.json({ error: err.code, message: err.message }, err.status as 400);
  console.error(err);
  return c.json({ error: "server_error" }, 500);
});
app.notFound((c) => c.json({ error: "not_found" }, 404));

const body = async (c: { req: { json(): Promise<any> } }) => {
  try {
    const b = await c.req.json();
    return b && typeof b === "object" ? b : {};
  } catch {
    throw new HttpError(400, "bad_json");
  }
};
const str = (v: unknown, max = 200): string => (typeof v === "string" ? v.slice(0, max) : "");

// ---- Public ---------------------------------------------------------------

app.get("/", (c) => c.json({ name: "Tomo Desk API", docs: "https://desk.tomo-ai.fun" }));

app.get("/v1/health", async (c) => {
  const t = geckoTarget(c.env);
  const last = await cacheGet<{ at: number; scanned: number }>(c.env, "scan:last", true).catch(() => null);
  const lastError = await cacheGet<{ status: number; path: string; at: number }>(c.env, "gecko:err", true).catch(() => null);
  return c.json({ ok: true, dataSource: t.source, lastUpstreamError: lastError, billing: paymentsOn(c.env) && !!c.env.TREASURY_ADDRESS, paymentsEnabled: paymentsOn(c.env), ai: !!c.env.AI, lastScan: last?.at ?? null, now: Date.now() });
});

// Cookie-free page-view and download counters. Used for installer clicks; page views also go to Cloudflare Web Analytics.
app.post("/v1/metrics", async (c) => {
  const b = await body(c);
  const event = str(b.event, 32);
  if (event !== "pageview" && event !== "download") throw new HttpError(400, "bad_event");
  const key = event === "download" ? str(b.platform, 16) : (str(b.path, 120) || "/");
  if (event === "download" && key !== "windows" && key !== "mac") throw new HttpError(400, "bad_platform");
  await c.env.DB.prepare("CREATE TABLE IF NOT EXISTS metrics (event TEXT NOT NULL, key TEXT NOT NULL, n INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (event, key))").run();
  await c.env.DB.prepare("INSERT INTO metrics(event, key, n) VALUES(?1, ?2, 1) ON CONFLICT(event, key) DO UPDATE SET n = n + 1").bind(event, key).run();
  return c.json({ ok: true });
});
app.get("/v1/metrics", async (c) => {
  const rows = await c.env.DB.prepare("SELECT event, key, n FROM metrics ORDER BY event, key").all();
  return c.json({ metrics: rows.results ?? [] });
});

app.get("/v1/plans", (c) =>
  c.json({
    paymentsEnabled: paymentsOn(c.env),
    plans: Object.entries(PLANS).map(([id, p]) => ({ id, ...p })),
    limits: LIMITS,
    freeDelayMinutes: Math.max(LIMITS.free.delayMinutes, Number(c.env.FREE_DELAY_MINUTES ?? 0) || 0),
  }),
);

// ---- Auth -----------------------------------------------------------------

app.get("/v1/auth/nonce", async (c) => {
  const address = str(c.req.query("address"), 60);
  const host = new URL(c.req.header("origin") ?? "https://x").host;
  return c.json(await issueNonce(c.env, address, host));
});

app.post("/v1/auth/siws", async (c) => {
  const b = await body(c);
  const address = str(b.address, 60);
  await verifySiws(c.env, address, str(b.message, 1000), str(b.signature, 200));
  const user = await upsertUser(c.env, address);
  const deviceId = await createDevice(c.env, user.id, c.get("auth").installId, str(b.deviceName, 60) || "Dashboard");
  return c.json({ tokens: await issueTokens(c.env, user.id, deviceId), wallet: address, newUser: user.created });
});

app.post("/v1/auth/refresh", async (c) => {
  const b = await body(c);
  return c.json({ tokens: await refreshTokens(c.env, str(b.refresh, 100)) });
});

app.post("/v1/auth/logout", async (c) => {
  const a = c.get("auth");
  requireUser(a);
  await revokeDevice(c.env, a.userId, a.deviceId);
  return c.json({ ok: true });
});

app.get("/v1/me", (c) => {
  const a = c.get("auth");
  return c.json({ signedIn: !!a.userId, wallet: a.wallet, tier: a.tier, proUntil: a.proUntil, limits: LIMITS[a.tier], paymentsEnabled: paymentsOn(c.env) });
});

app.get("/v1/devices", async (c) => {
  const a = c.get("auth");
  requireUser(a);
  const rows = await c.env.DB.prepare("SELECT id, name, created_at, last_seen FROM devices WHERE user_id = ? AND revoked = 0 ORDER BY last_seen DESC").bind(a.userId).all();
  return c.json({ devices: (rows.results ?? []).map((r: any) => ({ id: r.id, name: r.name, createdAt: r.created_at, lastSeen: r.last_seen, current: r.id === a.deviceId })) });
});

app.delete("/v1/devices/:id", async (c) => {
  const a = c.get("auth");
  requireUser(a);
  if (!(await revokeDevice(c.env, a.userId, c.req.param("id")))) throw new HttpError(404, "device_not_found");
  return c.json({ ok: true });
});

// ---- Pairing --------------------------------------------------------------

app.post("/v1/pair/start", async (c) => {
  const b = await body(c);
  return c.json(await pairStart(c.env, c.get("auth").installId, str(b.deviceName, 60) || null, c.env.DASHBOARD_URL ?? "https://desk.tomo-ai.fun"));
});
app.post("/v1/pair/poll", async (c) => c.json(await pairPoll(c.env, str((await body(c)).deviceCode, 100))));
app.post("/v1/pair/approve", async (c) => {
  const a = c.get("auth");
  requireUser(a);
  await pairApprove(c.env, a.userId, str((await body(c)).code, 20));
  return c.json({ ok: true });
});
app.post("/v1/pair/issue", async (c) => {
  const a = c.get("auth");
  requireUser(a);
  return c.json(await pairIssue(c.env, a.userId));
});
app.post("/v1/pair/redeem", async (c) => {
  const b = await body(c);
  return c.json(await pairRedeem(c.env, str(b.code, 20), c.get("auth").installId, str(b.deviceName, 60) || null));
});

// ---- Settings -------------------------------------------------------------

app.get("/v1/settings", async (c) => {
  const a = c.get("auth");
  requireUser(a);
  const row = await c.env.DB.prepare("SELECT json, updated_at FROM settings WHERE user_id = ?").bind(a.userId).first<{ json: string; updated_at: number }>();
  const settings = row ? sanitizeSettings(JSON.parse(row.json), a.tier) : DEFAULT_SETTINGS;
  return c.json({ settings, updatedAt: row?.updated_at ?? 0, tier: a.tier });
});

app.put("/v1/settings", async (c) => {
  const a = c.get("auth");
  requireUser(a);
  const b = await body(c);
  const clean = sanitizeSettings(b.settings, a.tier);
  const t = Date.now();
  await c.env.DB.prepare("INSERT INTO settings (user_id, json, updated_at) VALUES (?1, ?2, ?3) ON CONFLICT(user_id) DO UPDATE SET json = ?2, updated_at = ?3").bind(a.userId, JSON.stringify(clean), t).run();
  return c.json({ settings: clean, updatedAt: t, tier: a.tier });
});

// ---- Market data ----------------------------------------------------------

const csv = (v: string | undefined, max: number): string[] => (v ? v.split(",").map((s) => s.trim()).filter(Boolean).slice(0, max) : []);

app.get("/v1/signals", async (c) => {
  const a = c.get("auth");
  const q = c.req.query();
  const mints = csv(q.watch, LIMITS[a.tier].watchlist).filter(isMint);
  await ensureFreshScan(c.env, c.executionCtx);
  if (mints.length) await watchlist(c.env, mints, a.tier).catch(() => undefined);
  const types = csv(q.types, 5).filter((t): t is SignalType => (ALL_SIGNAL_TYPES as string[]).includes(t));
  const num = (v?: string) => (v && Number.isFinite(Number(v)) ? Number(v) : undefined);
  const signals = await querySignals(
    c.env,
    { tier: a.tier, preset: q.preset as Preset | undefined, minLiquidityUsd: num(q.minLiq), minMarketCapUsd: num(q.minCap), types, mints, since: num(q.since), limit: Math.min(num(q.limit) ?? 20, 50) },
    Number(c.env.FREE_DELAY_MINUTES ?? 0) || 0,
  );
  return c.json({ signals, tier: a.tier, delayMinutes: a.tier === "free" ? Math.max(LIMITS.free.delayMinutes, Number(c.env.FREE_DELAY_MINUTES ?? 0) || 0) : 0, now: Date.now() });
});

app.get("/v1/mood", async (c) => {
  await ensureFreshScan(c.env, c.executionCtx);
  const m = await cacheGet<{ mood: string; medianPct: number; greenShare: number; sample: number; at: number }>(c.env, "mood", true);
  return c.json(m ?? { mood: "flat", medianPct: 0, greenShare: 0.5, sample: 0, at: 0 });
});

app.get("/v1/token/:mint", async (c) => {
  const t = await tokenInfo(c.env, c.req.param("mint"), c.get("auth").tier === "pro");
  return c.json({ token: t });
});

app.get("/v1/search", async (c) => {
  const t = await searchToken(c.env, str(c.req.query("q"), 60));
  return c.json({ token: t });
});

app.get("/v1/watchlist", async (c) => {
  const a = c.get("auth");
  const mints = csv(c.req.query("mints"), LIMITS[a.tier].watchlist);
  return c.json({ tokens: await watchlist(c.env, mints, a.tier) });
});

app.get("/v1/knowledge", async (c) => {
  const pack = await loadPack(c.env);
  return c.json({ version: pack.version, updatedAt: pack.updatedAt, topics: pack.topics });
});

// In-app Jupiter swaps. The desktop app shows the quote; the user signs in their own wallet
// on /connect (browser extension or Phantom on a phone). No private keys reach the Worker.
app.get("/v1/swap/quote", async (c) => {
  const inputMint = str(c.req.query("inputMint"), 44);
  const outputMint = str(c.req.query("outputMint"), 44);
  const amountUi = str(c.req.query("amount"), 24);
  const taker = str(c.req.query("taker"), 44) || undefined;
  const slippageBps = Number(c.req.query("slippageBps"));
  const inn = await tokenMeta(c.env, inputMint);
  const amount = parseUnits(amountUi, inn.decimals);
  const { quote } = await buildQuote(c.env, inputMint, outputMint, amount, taker, Number.isFinite(slippageBps) ? slippageBps : undefined);
  return c.json({ quote });
});
app.post("/v1/swap/session", async (c) => {
  const b = await body(c);
  const kind = str(b.kind, 12);
  if (kind === "connect") return c.json(await createConnectSession(c.env));
  if (kind === "sign") {
    const inputMint = str(b.inputMint, 44);
    const amountUi = str(b.amount, 24);
    const inn = await tokenMeta(c.env, inputMint);
    const amount = parseUnits(amountUi, inn.decimals);
    const slip = typeof b.slippageBps === "number" ? b.slippageBps : undefined;
    return c.json(await createSignSession(c.env, str(b.pubkey, 44), inputMint, str(b.outputMint, 44), amount, slip));
  }
  throw new HttpError(400, "bad_kind");
});
app.get("/v1/swap/session", async (c) => c.json(await pollSession(c.env, str(c.req.query("id"), 80), str(c.req.query("secret"), 80))));
app.post("/v1/swap/execute", async (c) => {
  const b = await body(c);
  return c.json(await executeSession(c.env, str(b.id, 80), str(b.secret, 80)));
});
app.get("/v1/swap/page", async (c) => c.json(await pageState(c.env, str(c.req.query("s"), 80), str(c.req.query("t"), 80))));
app.post("/v1/swap/page/connect", async (c) => {
  const b = await body(c);
  return c.json(await pageConnect(c.env, str(b.s, 80), str(b.t, 80), str(b.pubkey, 44)));
});
app.post("/v1/swap/page/sign", async (c) => {
  const b = await body(c);
  return c.json(await pageSign(c.env, str(b.s, 80), str(b.t, 80), str(b.signedTransaction, 20000)));
});


app.get("/v1/news", async (c) => {
  const a = c.get("auth");
  const q = c.req.query();
  const mints = csv(q.mints, LIMITS[a.tier].watchlist).filter(isMint);
  const cats = q.cats === undefined ? NEWS_CATEGORY_IDS : csv(q.cats, 6).filter((x): x is (typeof NEWS_CATEGORY_IDS)[number] => (NEWS_CATEGORY_IDS as string[]).includes(x));
  const n = Number(q.limit);
  const since = Number(q.since);
  const news = await newsFor(c.env, mints, { cats, since: Number.isFinite(since) && since > 0 ? since : undefined, limit: Math.min(Number.isFinite(n) && n > 0 ? n : 10, 20) });
  return c.json({ news, now: Date.now(), credit: "Data by Coingecko API" });
});

app.post("/v1/chat", async (c) => {
  const a = c.get("auth");
  const b = await body(c);
  const text = str(b.text, 300).trim();
  if (!text) throw new HttpError(400, "empty");
  const who = a.userId ?? c.req.header("cf-connecting-ip") ?? a.installId ?? "anon";
  const left = await useChat(c.env, who, a.tier);
  const r = await answer(c.env, a.tier, text, str(b.mint, 60) || undefined);
  return c.json({ ...r, questionsLeft: left });
});

// ---- Billing --------------------------------------------------------------

// Payments ship off. The routes stay so they can be switched on with PAYMENTS_ENABLED=true.
app.use("/v1/billing/*", async (c, next) => {
  if (c.req.method === "OPTIONS") return next();
  if (!paymentsOn(c.env)) throw new HttpError(503, "payments_disabled", "Pro is not on sale yet.");
  await next();
});

app.post("/v1/billing/invoice", async (c) => {
  const a = c.get("auth");
  requireUser(a);
  const b = await body(c);
  const plan = str(b.plan, 4) as PlanId;
  const currency = str(b.currency, 4).toUpperCase() as Currency;
  if (!(plan in PLANS)) throw new HttpError(400, "bad_plan");
  if (currency !== "USDC" && currency !== "SOL") throw new HttpError(400, "bad_currency");
  return c.json({ invoice: await createInvoice(c.env, a.userId, plan, currency) });
});

app.get("/v1/billing/invoice/:id", async (c) => {
  const a = c.get("auth");
  requireUser(a);
  return c.json(await refreshInvoice(c.env, c.req.param("id"), a.userId));
});

export default {
  fetch: app.fetch,
  async scheduled(_e: ScheduledController, env: Env, ctx: ExecutionContext) {
    ctx.waitUntil(
      (async () => {
        await runScan(env).catch((e) => console.error("scan failed", e));
        if (new Date().getUTCMinutes() % 30 === 0) await cacheSweep(env);
      })(),
    );
  },
};
export { app };

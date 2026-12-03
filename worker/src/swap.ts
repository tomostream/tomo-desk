import type { Env } from "./env";
import { HttpError } from "./env";
import { cacheGet, cacheSet } from "./cache";
import { isMint, randomToken } from "./util";

const JUP = "https://lite-api.jup.ag/swap/v2";
const JUP_TOKENS = "https://lite-api.jup.ag/tokens/v2/search";
const SESSION_TTL_MS = 10 * 60_000;
export const SOL_MINT = "So11111111111111111111111111111111111111112";
export const USDC_MINT = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";

export interface TokenMeta {
  mint: string;
  symbol: string;
  name: string;
  decimals: number;
}

export interface SwapQuote {
  inputMint: string;
  outputMint: string;
  inAmount: string;
  outAmount: string;
  inUi: string;
  outUi: string;
  inUsd: number | null;
  outUsd: number | null;
  inSymbol: string;
  outSymbol: string;
  inDecimals: number;
  outDecimals: number;
  slippageBps: number;
  priceImpactPct: number;
  feeBps: number;
  route: string[];
  router: string | null;
  requestId: string | null;
}

interface SessionRow {
  id: string;
  secret: string;
  page_token: string;
  pubkey: string | null;
  status: string;
  kind: string;
  request_id: string | null;
  tx_b64: string | null;
  signed_b64: string | null;
  signature: string | null;
  error: string | null;
  in_mint: string | null;
  out_mint: string | null;
  in_amount: string | null;
  summary: string | null;
  created_at: number;
  expires_at: number;
}

export function formatUnits(raw: string, decimals: number): string {
  const neg = raw.startsWith("-");
  const s = (neg ? raw.slice(1) : raw).replace(/[^\d]/g, "") || "0";
  const pad = s.padStart(decimals + 1, "0");
  const whole = pad.slice(0, pad.length - decimals).replace(/^0+(?=\d)/, "");
  const frac = pad.slice(pad.length - decimals).replace(/0+$/, "");
  return (neg ? "-" : "") + (frac ? `${whole}.${frac}` : whole);
}

export function parseUnits(ui: string, decimals: number): string {
  const m = String(ui).trim().match(/^(\d+)(?:\.(\d+))?$/);
  if (!m) throw new HttpError(400, "bad_amount", "Enter a valid amount.");
  const frac = (m[2] || "").slice(0, decimals).padEnd(decimals, "0");
  const raw = (m[1] + frac).replace(/^0+(?=\d)/, "");
  if (raw === "0") throw new HttpError(400, "bad_amount", "Enter an amount greater than zero.");
  return raw;
}

function impactPercent(order: Record<string, unknown>): number {
  const pct = Number(order.priceImpact);
  if (Number.isFinite(pct)) return pct;
  const frac = Number(order.priceImpactPct);
  return Number.isFinite(frac) ? frac * 100 : 0;
}

function routeLabels(order: Record<string, unknown>): string[] {
  const plan = Array.isArray(order.routePlan) ? order.routePlan : [];
  const labels: string[] = [];
  for (const step of plan) {
    const label = step && step.swapInfo && typeof step.swapInfo.label === "string" ? step.swapInfo.label : null;
    if (label && !labels.includes(label)) labels.push(label);
  }
  return labels;
}

export async function tokenMeta(env: Env, mint: string): Promise<TokenMeta> {
  if (mint === SOL_MINT) return { mint, symbol: "SOL", name: "Solana", decimals: 9 };
  if (mint === USDC_MINT) return { mint, symbol: "USDC", name: "USD Coin", decimals: 6 };
  const cached = await cacheGet<TokenMeta>(env, "tok:" + mint, true);
  if (cached && cached.decimals >= 0) return cached;
  const r = await fetch(JUP_TOKENS + "?query=" + encodeURIComponent(mint));
  if (!r.ok) throw new HttpError(502, "token_lookup", "I could not look up that token right now.");
  const list = (await r.json()) as { id?: string; symbol?: string; name?: string; decimals?: number }[];
  const hit = Array.isArray(list) ? list.find((t) => t.id === mint) || list[0] : null;
  if (!hit || typeof hit.decimals !== "number") throw new HttpError(400, "unknown_token", "I could not find that token.");
  const meta: TokenMeta = {
    mint,
    symbol: String(hit.symbol || "TOKEN").replace(/^\$/, ""),
    name: String(hit.name || hit.symbol || "Token"),
    decimals: hit.decimals,
  };
  await cacheSet(env, "tok:" + mint, meta, 6 * 3600);
  return meta;
}

async function jupiterOrder(inputMint: string, outputMint: string, amount: string, taker?: string, slippageBps?: number): Promise<Record<string, unknown>> {
  const p = new URLSearchParams({ inputMint, outputMint, amount });
  if (taker) p.set("taker", taker);
  if (slippageBps && slippageBps > 0) p.set("slippageBps", String(slippageBps));
  const r = await fetch(`${JUP}/order?${p}`);
  if (!r.ok) throw new HttpError(502, "quote_failed", "Jupiter did not return a quote. Try again in a moment.");
  const order = (await r.json()) as Record<string, unknown>;
  if (order.errorMessage) throw new HttpError(400, "quote_failed", String(order.errorMessage));
  return order;
}

export async function buildQuote(env: Env, inputMint: string, outputMint: string, amount: string, taker?: string, slippageBps?: number): Promise<{ quote: SwapQuote; transaction: string | null; requestId: string | null }> {
  if (!isMint(inputMint) || !isMint(outputMint)) throw new HttpError(400, "bad_mint");
  if (inputMint === outputMint) throw new HttpError(400, "same_mint", "Pick two different tokens.");
  if (!/^[1-9]\d{0,18}$/.test(amount)) throw new HttpError(400, "bad_amount");
  const [inn, out, order] = await Promise.all([
    tokenMeta(env, inputMint),
    tokenMeta(env, outputMint),
    jupiterOrder(inputMint, outputMint, amount, taker, slippageBps),
  ]);
  const inAmount = String(order.inAmount ?? amount);
  const outAmount = String(order.outAmount ?? "0");
  const quote: SwapQuote = {
    inputMint,
    outputMint,
    inAmount,
    outAmount,
    inUi: formatUnits(inAmount, inn.decimals),
    outUi: formatUnits(outAmount, out.decimals),
    inUsd: Number.isFinite(Number(order.inUsdValue)) ? Number(order.inUsdValue) : null,
    outUsd: Number.isFinite(Number(order.outUsdValue)) ? Number(order.outUsdValue) : null,
    inSymbol: inn.symbol,
    outSymbol: out.symbol,
    inDecimals: inn.decimals,
    outDecimals: out.decimals,
    slippageBps: Number(order.slippageBps) || slippageBps || 0,
    priceImpactPct: impactPercent(order),
    feeBps: Number(order.feeBps) || 0,
    route: routeLabels(order),
    router: typeof order.router === "string" ? order.router : null,
    requestId: typeof order.requestId === "string" ? order.requestId : null,
  };
  const tx = typeof order.transaction === "string" && order.transaction ? order.transaction : null;
  return { quote, transaction: tx, requestId: quote.requestId };
}

function siteBase(env: Env): string {
  return (env.DASHBOARD_URL ?? "https://desk.tomo-ai.fun").replace(/\/$/, "");
}

export function connectUrls(env: Env, id: string, pageToken: string): { connectUrl: string; phantomUrl: string; deepLink: string } {
  const connectUrl = `${siteBase(env)}/connect/?s=${encodeURIComponent(id)}&t=${encodeURIComponent(pageToken)}`;
  const phantomUrl = `https://phantom.app/ul/browse/${encodeURIComponent(connectUrl)}?ref=${encodeURIComponent(siteBase(env))}`;
  return { connectUrl, phantomUrl, deepLink: `tomodesk://swap?s=${encodeURIComponent(id)}` };
}

async function sweep(env: Env): Promise<void> {
  await env.DB.prepare("DELETE FROM swap_sessions WHERE expires_at < ?").bind(Date.now()).run();
}

async function getRow(env: Env, id: string): Promise<SessionRow> {
  const row = await env.DB.prepare("SELECT * FROM swap_sessions WHERE id = ?").bind(id).first<SessionRow>();
  if (!row) throw new HttpError(404, "no_session", "That session expired. Ask Tomo for a new one.");
  if (row.expires_at < Date.now()) throw new HttpError(410, "expired", "That session expired. Ask Tomo for a new one.");
  return row;
}

export async function createConnectSession(env: Env): Promise<{ id: string; secret: string } & ReturnType<typeof connectUrls>> {
  await sweep(env);
  const id = randomToken("sw_");
  const secret = randomToken("ss_");
  const pageToken = randomToken("pt_");
  const now = Date.now();
  await env.DB.prepare(
    "INSERT INTO swap_sessions (id, secret, page_token, pubkey, status, kind, created_at, expires_at) VALUES (?1, ?2, ?3, NULL, 'open', 'connect', ?4, ?5)",
  )
    .bind(id, secret, pageToken, now, now + SESSION_TTL_MS)
    .run();
  return { id, secret, ...connectUrls(env, id, pageToken) };
}

export async function createSignSession(
  env: Env,
  pubkey: string,
  inputMint: string,
  outputMint: string,
  amount: string,
  slippageBps?: number,
): Promise<{ id: string; secret: string; quote: SwapQuote } & ReturnType<typeof connectUrls>> {
  if (!isMint(pubkey) && !/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(pubkey)) throw new HttpError(400, "bad_pubkey");
  await sweep(env);
  const { quote, transaction, requestId } = await buildQuote(env, inputMint, outputMint, amount, pubkey, slippageBps);
  if (!transaction || !requestId) throw new HttpError(400, "no_transaction", "Jupiter did not return a transaction to sign. Check the amount and try again.");
  const id = randomToken("sw_");
  const secret = randomToken("ss_");
  const pageToken = randomToken("pt_");
  const now = Date.now();
  const summary = JSON.stringify(quote);
  await env.DB.prepare(
    `INSERT INTO swap_sessions (id, secret, page_token, pubkey, status, kind, request_id, tx_b64, in_mint, out_mint, in_amount, summary, created_at, expires_at)
     VALUES (?1, ?2, ?3, ?4, 'pending_sign', 'sign', ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)`,
  )
    .bind(id, secret, pageToken, pubkey, requestId, transaction, inputMint, outputMint, amount, summary, now, now + SESSION_TTL_MS)
    .run();
  return { id, secret, quote, ...connectUrls(env, id, pageToken) };
}

export async function pageState(env: Env, id: string, pageToken: string): Promise<Record<string, unknown>> {
  const row = await getRow(env, id);
  if (row.page_token !== pageToken) throw new HttpError(403, "bad_token");
  const quote = row.summary ? (JSON.parse(row.summary) as SwapQuote) : null;
  return {
    kind: row.kind,
    status: row.status,
    pubkey: row.pubkey,
    quote,
    transaction: row.kind === "sign" && row.status === "pending_sign" ? row.tx_b64 : null,
    signature: row.signature,
    error: row.error,
  };
}

export async function pageConnect(env: Env, id: string, pageToken: string, pubkey: string): Promise<{ ok: true; pubkey: string; deepLink: string }> {
  const row = await getRow(env, id);
  if (row.page_token !== pageToken) throw new HttpError(403, "bad_token");
  if (row.kind !== "connect") throw new HttpError(400, "not_connect");
  if (row.status !== "open" && row.status !== "connected") throw new HttpError(409, "used");
  if (!/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(pubkey)) throw new HttpError(400, "bad_pubkey");
  await env.DB.prepare("UPDATE swap_sessions SET pubkey = ?, status = 'connected' WHERE id = ?").bind(pubkey, id).run();
  return { ok: true, pubkey, deepLink: `tomodesk://swap?s=${encodeURIComponent(id)}` };
}

export async function pageSign(env: Env, id: string, pageToken: string, signedTransaction: string): Promise<{ ok: true; deepLink: string }> {
  const row = await getRow(env, id);
  if (row.page_token !== pageToken) throw new HttpError(403, "bad_token");
  if (row.kind !== "sign" || row.status !== "pending_sign") throw new HttpError(409, "not_pending");
  if (!signedTransaction || signedTransaction.length < 80 || signedTransaction.length > 20_000) throw new HttpError(400, "bad_tx");
  await env.DB.prepare("UPDATE swap_sessions SET signed_b64 = ?, status = 'signed' WHERE id = ?").bind(signedTransaction, id).run();
  return { ok: true, deepLink: `tomodesk://swap?s=${encodeURIComponent(id)}` };
}

function publicSession(row: SessionRow) {
  const quote = row.summary ? (JSON.parse(row.summary) as SwapQuote) : null;
  const sig = row.signature;
  return {
    id: row.id,
    status: row.status,
    kind: row.kind,
    pubkey: row.pubkey,
    quote,
    signature: sig,
    solscan: sig ? `https://solscan.io/tx/${sig}` : null,
    error: row.error,
  };
}

export async function pollSession(env: Env, id: string, secret: string) {
  const row = await getRow(env, id);
  if (row.secret !== secret) throw new HttpError(403, "bad_secret");
  return publicSession(row);
}

export async function executeSession(env: Env, id: string, secret: string) {
  const row = await getRow(env, id);
  if (row.secret !== secret) throw new HttpError(403, "bad_secret");
  if (row.status === "executed" && row.signature) return publicSession(row);
  if (row.status !== "signed" || !row.signed_b64 || !row.request_id) throw new HttpError(409, "not_signed", "The wallet has not approved this swap yet.");
  const r = await fetch(`${JUP}/execute`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ signedTransaction: row.signed_b64, requestId: row.request_id }),
  });
  const body = (await r.json().catch(() => ({}))) as { status?: string; signature?: string; error?: string; code?: number };
  const sig = typeof body.signature === "string" && body.signature ? body.signature : null;
  const ok = r.ok && (body.status === "Success" || !!sig);
  if (!ok || !sig) {
    const err = body.error || "The swap did not land. Nothing should have left your wallet, but check it to be sure.";
    await env.DB.prepare("UPDATE swap_sessions SET status = 'failed', error = ?, signed_b64 = NULL WHERE id = ?").bind(String(err).slice(0, 300), id).run();
    throw new HttpError(400, "execute_failed", err);
  }
  await env.DB.prepare("UPDATE swap_sessions SET status = 'executed', signature = ?, signed_b64 = NULL, tx_b64 = NULL WHERE id = ?").bind(sig, id).run();
  const done = await getRow(env, id);
  return publicSession(done);
}

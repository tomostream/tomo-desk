import type { Context } from "hono";
import { LIMITS, type Tier } from "../../shared/src/index";
import type { Env } from "./env";
import { HttpError, paymentsOn } from "./env";
import { b58decode, b58encode, b64decode, isMint, normalizeCode, randomBytes, randomCode, randomToken, sha256hex } from "./util";

export const ACCESS_TTL_MS = 60 * 60_000;
export const REFRESH_TTL_MS = 60 * 24 * 3600_000;
const NONCE_TTL_MS = 10 * 60_000;
const PAIR_TTL_MS = 5 * 60_000;

export interface AuthCtx {
  userId: string | null;
  deviceId: string | null;
  installId: string | null;
  tier: Tier;
  wallet: string | null;
  proUntil: number;
}

export function tierFor(proUntil: number, nowMs = Date.now()): Tier {
  return proUntil > nowMs ? "pro" : "free";
}

/**
 * The tier a caller is entitled to. While payments are off (the hackathon build) everyone gets every
 * feature, and the usual rate limits are the fair-use control. Flip PAYMENTS_ENABLED to start charging.
 */
export function entitledTier(env: Env, proUntil: number, nowMs = Date.now()): Tier {
  return paymentsOn(env) ? tierFor(proUntil, nowMs) : "pro";
}

// ---- SIWS ----------------------------------------------------------------

export function siwsDomains(env: Env): string[] {
  return (env.SIWS_DOMAINS ?? "desk.tomo-ai.fun").split(",").map((s) => s.trim()).filter(Boolean);
}

export function buildSiwsMessage(domain: string, address: string, nonce: string, issuedAt: Date, expiresAt: Date): string {
  return [
    `${domain} wants you to sign in with your Solana account:`,
    address,
    "",
    "Sign in to Tomo Desk. This does not send a transaction or move funds.",
    "",
    `URI: https://${domain}`,
    "Version: 1",
    "Chain ID: mainnet",
    `Nonce: ${nonce}`,
    `Issued At: ${issuedAt.toISOString()}`,
    `Expiration Time: ${expiresAt.toISOString()}`,
  ].join("\n");
}

export async function verifyEd25519(address: string, message: string, signatureB64: string): Promise<boolean> {
  try {
    const pub = b58decode(address);
    if (pub.length !== 32) return false;
    const sig = b64decode(signatureB64);
    if (sig.length !== 64) return false;
    const key = await crypto.subtle.importKey("raw", pub, { name: "Ed25519" }, false, ["verify"]);
    return await crypto.subtle.verify({ name: "Ed25519" }, key, sig, new TextEncoder().encode(message));
  } catch {
    return false;
  }
}

export async function issueNonce(env: Env, address: string, host: string | null): Promise<{ nonce: string; message: string; domain: string; expiresAt: number }> {
  if (!isMint(address) || b58decode(address).length !== 32) throw new HttpError(400, "bad_address");
  const domains = siwsDomains(env);
  const domain = host && domains.includes(host) ? host : domains[0];
  const nonce = b58encode(randomBytes(12));
  const issued = new Date();
  const expires = new Date(issued.getTime() + NONCE_TTL_MS);
  const message = buildSiwsMessage(domain, address, nonce, issued, expires);
  await env.DB.prepare("INSERT INTO nonces (nonce, address, message, expires_at) VALUES (?, ?, ?, ?)").bind(nonce, address, message, expires.getTime()).run();
  await env.DB.prepare("DELETE FROM nonces WHERE expires_at < ?").bind(Date.now() - 3600_000).run();
  return { nonce, message, domain, expiresAt: expires.getTime() };
}

export async function verifySiws(env: Env, address: string, message: string, signature: string): Promise<void> {
  const m = /Nonce: ([1-9A-HJ-NP-Za-km-z]+)/.exec(message);
  if (!m) throw new HttpError(400, "bad_message");
  const row = await env.DB.prepare("SELECT address, message, expires_at, used FROM nonces WHERE nonce = ?").bind(m[1]).first<{ address: string; message: string; expires_at: number; used: number }>();
  if (!row || row.used || row.expires_at < Date.now()) throw new HttpError(401, "nonce_invalid");
  if (row.address !== address || row.message !== message) throw new HttpError(401, "message_mismatch");
  if (!(await verifyEd25519(address, message, signature))) throw new HttpError(401, "bad_signature");
  const upd = await env.DB.prepare("UPDATE nonces SET used = 1 WHERE nonce = ? AND used = 0").bind(m[1]).run();
  if (!upd.meta.changes) throw new HttpError(401, "nonce_invalid");
}

// ---- Users, devices, tokens ---------------------------------------------

export async function upsertUser(env: Env, wallet: string): Promise<{ id: string; proUntil: number; created: boolean }> {
  const row = await env.DB.prepare("SELECT id, pro_until FROM users WHERE wallet = ?").bind(wallet).first<{ id: string; pro_until: number }>();
  if (row) return { id: row.id, proUntil: row.pro_until, created: false };
  const id = "u_" + b58encode(randomBytes(10));
  await env.DB.batch([
    env.DB.prepare("INSERT INTO users (id, wallet, pro_until, created_at) VALUES (?, ?, 0, ?)").bind(id, wallet, Date.now()),
    env.DB.prepare("INSERT INTO wallets (user_id, address, created_at) VALUES (?, ?, ?)").bind(id, wallet, Date.now()),
  ]);
  return { id, proUntil: 0, created: true };
}

export async function createDevice(env: Env, userId: string, installId: string | null, name: string | null): Promise<string> {
  const id = "d_" + b58encode(randomBytes(10));
  const t = Date.now();
  await env.DB.prepare("INSERT INTO devices (id, user_id, install_id, name, created_at, last_seen) VALUES (?, ?, ?, ?, ?, ?)").bind(id, userId, installId, (name ?? "").slice(0, 60) || null, t, t).run();
  return id;
}

export interface TokenPair {
  access: string;
  refresh: string;
  expiresIn: number;
  deviceId: string;
}

export async function issueTokens(env: Env, userId: string, deviceId: string): Promise<TokenPair> {
  const access = randomToken("tda_");
  const refresh = randomToken("tdr_");
  const t = Date.now();
  await env.DB.batch([
    env.DB.prepare("INSERT INTO tokens (hash, kind, user_id, device_id, expires_at) VALUES (?, 'access', ?, ?, ?)").bind(await sha256hex(access), userId, deviceId, t + ACCESS_TTL_MS),
    env.DB.prepare("INSERT INTO tokens (hash, kind, user_id, device_id, expires_at) VALUES (?, 'refresh', ?, ?, ?)").bind(await sha256hex(refresh), userId, deviceId, t + REFRESH_TTL_MS),
  ]);
  return { access, refresh, expiresIn: Math.floor(ACCESS_TTL_MS / 1000), deviceId };
}

export async function refreshTokens(env: Env, refresh: string): Promise<TokenPair> {
  const h = await sha256hex(refresh);
  const row = await env.DB.prepare("SELECT user_id, device_id, expires_at, revoked FROM tokens WHERE hash = ? AND kind = 'refresh'").bind(h).first<{ user_id: string; device_id: string; expires_at: number; revoked: number }>();
  if (!row || row.revoked || row.expires_at < Date.now()) throw new HttpError(401, "refresh_invalid");
  const dev = await env.DB.prepare("SELECT revoked FROM devices WHERE id = ?").bind(row.device_id).first<{ revoked: number }>();
  if (!dev || dev.revoked) throw new HttpError(401, "device_revoked");
  // Rotate: the old refresh token and any old access tokens of this device stop working.
  await env.DB.prepare("UPDATE tokens SET revoked = 1 WHERE device_id = ?").bind(row.device_id).run();
  return issueTokens(env, row.user_id, row.device_id);
}

export async function revokeDevice(env: Env, userId: string, deviceId: string): Promise<boolean> {
  const r = await env.DB.prepare("UPDATE devices SET revoked = 1 WHERE id = ? AND user_id = ?").bind(deviceId, userId).run();
  if (!r.meta.changes) return false;
  await env.DB.prepare("UPDATE tokens SET revoked = 1 WHERE device_id = ?").bind(deviceId).run();
  return true;
}

/** Resolve who is calling. Anonymous callers get the default tier (free once payments are on), identified only by their install ID. */
export async function authenticate(c: Context<any>): Promise<AuthCtx> {
  const installId = c.req.header("x-install-id") ?? null;
  const authz = c.req.header("authorization");
  const anon: AuthCtx = { userId: null, deviceId: null, installId: installId && /^[A-Za-z0-9-]{8,64}$/.test(installId) ? installId : null, tier: "free", wallet: null, proUntil: 0 };
  anon.tier = entitledTier(c.env, 0);
  if (!authz?.startsWith("Bearer ")) return anon;
  const token = authz.slice(7).trim();
  const h = await sha256hex(token);
  const env: Env = c.env;
  const row = await env.DB.prepare(
    `SELECT t.user_id, t.device_id, t.expires_at, t.revoked, t.kind, u.wallet, u.pro_until, d.revoked AS dev_revoked
     FROM tokens t JOIN users u ON u.id = t.user_id JOIN devices d ON d.id = t.device_id WHERE t.hash = ?`,
  ).bind(h).first<{ user_id: string; device_id: string; expires_at: number; revoked: number; kind: string; wallet: string; pro_until: number; dev_revoked: number }>();
  if (!row || row.kind !== "access" || row.revoked || row.dev_revoked || row.expires_at < Date.now()) throw new HttpError(401, "token_invalid");
  c.executionCtx?.waitUntil?.(env.DB.prepare("UPDATE devices SET last_seen = ? WHERE id = ?").bind(Date.now(), row.device_id).run());
  return { userId: row.user_id, deviceId: row.device_id, installId: anon.installId, tier: entitledTier(env, row.pro_until), wallet: row.wallet, proUntil: row.pro_until };
}

export function requireUser(a: AuthCtx): asserts a is AuthCtx & { userId: string; deviceId: string } {
  if (!a.userId || !a.deviceId) throw new HttpError(401, "sign_in_required");
}

export function limitsFor(tier: Tier) {
  return LIMITS[tier];
}

// ---- Pairing -------------------------------------------------------------

/** App-first flow: the app shows a code, the user approves it in the browser while signed in. */
export async function pairStart(env: Env, installId: string | null, deviceName: string | null, dashboardUrl: string) {
  const deviceCode = randomToken("tdc_");
  const userCode = randomCode();
  const t = Date.now();
  await env.DB.prepare("INSERT INTO pair_codes (hash, kind, user_code, install_id, device_name, status, created_at, expires_at) VALUES (?, 'device', ?, ?, ?, 'pending', ?, ?)")
    .bind(await sha256hex(deviceCode), userCode, installId, (deviceName ?? "").slice(0, 60) || null, t, t + PAIR_TTL_MS)
    .run();
  await env.DB.prepare("DELETE FROM pair_codes WHERE expires_at < ?").bind(t - 3600_000).run();
  return { deviceCode, userCode, expiresIn: PAIR_TTL_MS / 1000, verifyUrl: `${dashboardUrl}/link/?code=${encodeURIComponent(userCode)}`, interval: 2 };
}

export async function pairApprove(env: Env, userId: string, userCodeRaw: string): Promise<void> {
  const code = normalizeCode(userCodeRaw);
  if (!code) throw new HttpError(400, "bad_code");
  const r = await env.DB.prepare("UPDATE pair_codes SET status = 'approved', user_id = ? WHERE kind = 'device' AND user_code = ? AND status = 'pending' AND expires_at > ?").bind(userId, code, Date.now()).run();
  if (!r.meta.changes) throw new HttpError(404, "code_not_found");
}

export async function pairPoll(env: Env, deviceCode: string): Promise<{ status: "pending" } | { status: "approved"; tokens: TokenPair; wallet: string }> {
  const h = await sha256hex(deviceCode);
  const row = await env.DB.prepare("SELECT status, user_id, install_id, device_name, expires_at FROM pair_codes WHERE hash = ? AND kind = 'device'").bind(h).first<{ status: string; user_id: string | null; install_id: string | null; device_name: string | null; expires_at: number }>();
  if (!row || row.expires_at < Date.now()) throw new HttpError(410, "code_expired");
  if (row.status === "pending") return { status: "pending" };
  if (row.status !== "approved" || !row.user_id) throw new HttpError(410, "code_used");
  const claim = await env.DB.prepare("UPDATE pair_codes SET status = 'done' WHERE hash = ? AND status = 'approved'").bind(h).run();
  if (!claim.meta.changes) throw new HttpError(410, "code_used");
  const deviceId = await createDevice(env, row.user_id, row.install_id, row.device_name);
  const u = await env.DB.prepare("SELECT wallet FROM users WHERE id = ?").bind(row.user_id).first<{ wallet: string }>();
  return { status: "approved", tokens: await issueTokens(env, row.user_id, deviceId), wallet: u?.wallet ?? "" };
}

/** Dashboard-first flow: the signed-in dashboard issues a one-time code that opens tomodesk://link?code=... */
export async function pairIssue(env: Env, userId: string) {
  const code = randomCode();
  const t = Date.now();
  await env.DB.prepare("INSERT INTO pair_codes (hash, kind, user_id, status, created_at, expires_at) VALUES (?, 'issued', ?, 'approved', ?, ?)").bind(await sha256hex(code), userId, t, t + PAIR_TTL_MS).run();
  return { code, deepLink: `tomodesk://link?code=${encodeURIComponent(code)}`, expiresIn: PAIR_TTL_MS / 1000 };
}

export async function pairRedeem(env: Env, codeRaw: string, installId: string | null, deviceName: string | null) {
  const code = normalizeCode(codeRaw);
  if (!code) throw new HttpError(400, "bad_code");
  const h = await sha256hex(code);
  const row = await env.DB.prepare("SELECT user_id, expires_at FROM pair_codes WHERE hash = ? AND kind = 'issued' AND status = 'approved'").bind(h).first<{ user_id: string; expires_at: number }>();
  if (!row || row.expires_at < Date.now()) throw new HttpError(410, "code_expired");
  const claim = await env.DB.prepare("UPDATE pair_codes SET status = 'done' WHERE hash = ? AND status = 'approved'").bind(h).run();
  if (!claim.meta.changes) throw new HttpError(410, "code_used");
  const deviceId = await createDevice(env, row.user_id, installId, deviceName);
  const u = await env.DB.prepare("SELECT wallet FROM users WHERE id = ?").bind(row.user_id).first<{ wallet: string }>();
  return { tokens: await issueTokens(env, row.user_id, deviceId), wallet: u?.wallet ?? "" };
}

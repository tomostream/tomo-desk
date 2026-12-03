import type { NewsItem, Settings, Signal, TokenInfo, Tier, PlanId } from "../../shared/src/index";
import { API_BASE } from "./config";
import { secretDelete, secretGet, secretSet } from "./native";
import { installId } from "./store";

export interface Tokens {
  access: string;
  refresh: string;
  expiresAt: number;
  deviceId: string;
}
export class ApiError extends Error {
  constructor(public status: number, public code: string, message?: string) {
    super(message ?? code);
  }
}

let tokens: Tokens | null = null;
let loaded = false;

export async function loadTokens(): Promise<Tokens | null> {
  if (loaded) return tokens;
  loaded = true;
  const raw = await secretGet("session");
  try {
    tokens = raw ? (JSON.parse(raw) as Tokens) : null;
  } catch {
    tokens = null;
  }
  return tokens;
}
export async function reloadTokens(): Promise<Tokens | null> {
  loaded = false;
  tokens = null;
  return loadTokens();
}
export async function storeTokens(t: { access: string; refresh: string; expiresIn: number; deviceId: string } | null): Promise<void> {
  loaded = true;
  if (!t) {
    tokens = null;
    await secretDelete("session");
    return;
  }
  tokens = { access: t.access, refresh: t.refresh, deviceId: t.deviceId, expiresAt: Date.now() + t.expiresIn * 1000 - 30_000 };
  await secretSet("session", JSON.stringify(tokens));
}
export const signedIn = (): boolean => !!tokens;

async function refreshIfNeeded(): Promise<void> {
  if (!tokens || Date.now() < tokens.expiresAt) return;
  const res = await fetch(API_BASE + "/v1/auth/refresh", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ refresh: tokens.refresh }) });
  if (!res.ok) {
    await storeTokens(null);
    window.dispatchEvent(new Event("tomo-signed-out"));
    return;
  }
  await storeTokens((await res.json()).tokens);
}

async function req<T>(method: string, path: string, body?: unknown): Promise<T> {
  await loadTokens();
  await refreshIfNeeded();
  const headers: Record<string, string> = { "x-install-id": installId() };
  if (body !== undefined) headers["content-type"] = "application/json";
  if (tokens) headers.authorization = "Bearer " + tokens.access;
  let res: Response;
  try {
    res = await fetch(API_BASE + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  } catch {
    throw new ApiError(0, "offline", "Can't reach Tomo's server.");
  }
  const json = (await res.json().catch(() => ({}))) as { error?: string; message?: string } & T;
  if (!res.ok) {
    if (res.status === 401 && tokens && json.error === "token_invalid") {
      await storeTokens(null);
      window.dispatchEvent(new Event("tomo-signed-out"));
    }
    throw new ApiError(res.status, json.error ?? "error", json.message);
  }
  return json;
}

export interface Me {
  signedIn: boolean;
  wallet: string | null;
  tier: Tier;
  proUntil: number;
  paymentsEnabled?: boolean;
}
export interface Device {
  id: string;
  name: string | null;
  createdAt: number;
  lastSeen: number;
  current: boolean;
}

export const api = {
  me: () => req<Me>("GET", "/v1/me"),
  mood: () => req<{ mood: "up" | "down" | "flat"; medianPct: number; greenShare: number; at: number }>("GET", "/v1/mood"),
  signals: (q: Record<string, string | number | undefined>) => {
    const p = new URLSearchParams();
    for (const [k, v] of Object.entries(q)) if (v !== undefined && v !== "") p.set(k, String(v));
    return req<{ signals: Signal[]; tier: Tier; delayMinutes: number }>("GET", "/v1/signals?" + p.toString());
  },
  news: (q: { mints?: string[]; cats?: string[]; limit?: number }) => {
    const p = new URLSearchParams();
    if (q.mints?.length) p.set("mints", q.mints.join(","));
    p.set("cats", (q.cats ?? []).join(","));
    p.set("limit", String(q.limit ?? 20));
    return req<{ news: NewsItem[]; now: number; credit: string }>("GET", "/v1/news?" + p.toString());
  },
  search: (q: string) => req<{ token: TokenInfo | null }>("GET", "/v1/search?q=" + encodeURIComponent(q)),
  watchlist: (mints: string[]) => req<{ tokens: TokenInfo[] }>("GET", "/v1/watchlist?mints=" + mints.join(",")),
  chat: (text: string, mint?: string) => req<{ answer: string; token: TokenInfo | null; questionsLeft: number; links?: { label: string; url: string }[] }>("POST", "/v1/chat", { text, mint }),
  getSettings: () => req<{ settings: Settings; updatedAt: number; tier: Tier }>("GET", "/v1/settings"),
  putSettings: (settings: Settings) => req<{ settings: Settings; updatedAt: number; tier: Tier }>("PUT", "/v1/settings", { settings }),
  pairStart: (deviceName: string) => req<{ deviceCode: string; userCode: string; expiresIn: number; verifyUrl: string; interval: number }>("POST", "/v1/pair/start", { deviceName }),
  pairPoll: (deviceCode: string) => req<{ status: "pending" } | { status: "approved"; tokens: { access: string; refresh: string; expiresIn: number; deviceId: string }; wallet: string }>("POST", "/v1/pair/poll", { deviceCode }),
  pairRedeem: (code: string, deviceName: string) => req<{ tokens: { access: string; refresh: string; expiresIn: number; deviceId: string }; wallet: string }>("POST", "/v1/pair/redeem", { code, deviceName }),
  devices: () => req<{ devices: Device[] }>("GET", "/v1/devices"),
  revokeDevice: (id: string) => req<{ ok: true }>("DELETE", "/v1/devices/" + id),
  logout: () => req<{ ok: true }>("POST", "/v1/auth/logout"),
  plans: () => req<{ plans: { id: PlanId; usd: number; days: number; label: string }[]; freeDelayMinutes: number }>("GET", "/v1/plans"),
  swapQuote: (q: { inputMint: string; outputMint: string; amount: string; taker?: string; slippageBps?: number }) => {
    const p = new URLSearchParams({ inputMint: q.inputMint, outputMint: q.outputMint, amount: q.amount });
    if (q.taker) p.set("taker", q.taker);
    if (q.slippageBps) p.set("slippageBps", String(q.slippageBps));
    return req<{ quote: import("./buy").SwapQuote }>("GET", "/v1/swap/quote?" + p.toString());
  },
  swapSession: (body: Record<string, unknown>) => req<import("./buy").SwapSession>("POST", "/v1/swap/session", body),
  swapPoll: (id: string, secret: string) => req<import("./buy").SwapSession>("GET", "/v1/swap/session?id=" + encodeURIComponent(id) + "&secret=" + encodeURIComponent(secret)),
  swapExecute: (id: string, secret: string) => req<import("./buy").SwapSession>("POST", "/v1/swap/execute", { id, secret }),
};

import { env } from "cloudflare:workers";
import { vi } from "vitest";
import { app } from "../src/index";
import type { Env } from "../src/env";
import { b58encode } from "../src/util";

export const E = env as unknown as Env;

export async function call(path: string, init: RequestInit & { token?: string; json?: unknown; e?: Partial<Env>; install?: string } = {}) {
  const headers = new Headers(init.headers);
  if (init.token) headers.set("authorization", "Bearer " + init.token);
  if (init.install) headers.set("x-install-id", init.install);
  let body = init.body;
  if (init.json !== undefined) {
    body = JSON.stringify(init.json);
    headers.set("content-type", "application/json");
  }
  const res = await app.request("http://api.test" + path, { ...init, headers, body }, { ...E, RATE_LIMIT_OFF: "1", ...(init.e ?? {}) } as Env, { waitUntil() {}, passThroughOnException() {} } as any);
  const text = await res.text();
  let json: any = null;
  try {
    json = JSON.parse(text);
  } catch {}
  return { status: res.status, json, text };
}

export interface Wallet {
  address: string;
  sign(message: string): Promise<string>;
}

export async function makeWallet(): Promise<Wallet> {
  const kp = (await crypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"])) as CryptoKeyPair;
  const raw = new Uint8Array((await crypto.subtle.exportKey("raw", kp.publicKey)) as ArrayBuffer);
  const address = b58encode(raw);
  return {
    address,
    async sign(message: string) {
      const sig = new Uint8Array(await crypto.subtle.sign({ name: "Ed25519" }, kp.privateKey, new TextEncoder().encode(message)));
      let s = "";
      for (const b of sig) s += String.fromCharCode(b);
      return btoa(s);
    },
  };
}

/** Sign in a wallet through the real endpoints and return the tokens. */
export async function signIn(w?: Wallet) {
  const wallet = w ?? (await makeWallet());
  const n = await call(`/v1/auth/nonce?address=${wallet.address}`, { headers: { origin: "https://desk.tomo-ai.fun" } });
  const sig = await wallet.sign(n.json.message);
  const r = await call("/v1/auth/siws", { method: "POST", json: { address: wallet.address, message: n.json.message, signature: sig, deviceName: "test" } });
  return { wallet, res: r, access: r.json?.tokens?.access as string, refresh: r.json?.tokens?.refresh as string };
}

export function pool(over: Record<string, any> = {}) {
  const mint = over.mint ?? "TokenMint1111111111111111111111111111111111" + "";
  const attrs = {
    name: `${over.symbol ?? "TST"} / SOL`,
    address: over.pool ?? "PoolAddr11111111111111111111111111111111111",
    base_token_price_usd: String(over.price ?? 0.5),
    pool_created_at: new Date(Date.now() - (over.ageHours ?? 72) * 3600_000).toISOString(),
    reserve_in_usd: String(over.liq ?? 800000),
    market_cap_usd: String(over.cap ?? 12000000),
    fdv_usd: String(over.cap ?? 12000000),
    price_change_percentage: { m5: "1", h1: String(over.h1 ?? 22), h24: String(over.h24 ?? 30) },
    volume_usd: { h1: String(over.v1 ?? 400000), h24: String(over.v24 ?? 1400000) },
    transactions: { h1: { buys: over.buys ?? 300, sells: over.sells ?? 250 } },
  };
  return {
    data: { id: "solana_" + attrs.address, type: "pool", attributes: attrs, relationships: { base_token: { data: { id: "solana_" + mint, type: "token" } }, dex: { data: { id: "raydium" } } } },
    token: { id: "solana_" + mint, type: "token", attributes: { address: mint, symbol: over.symbol ?? "TST", name: over.name ?? "Test Token" } },
  };
}

export function poolsResponse(list: ReturnType<typeof pool>[]) {
  return { data: list.map((p) => p.data), included: list.map((p) => p.token) };
}

/** Route mocked network calls by URL substring. */
export function mockFetch(routes: Record<string, (url: string, init?: RequestInit) => any>) {
  const calls: { url: string; init?: RequestInit }[] = [];
  const spy = vi.spyOn(globalThis, "fetch").mockImplementation(async (input: any, init?: any) => {
    const url = typeof input === "string" ? input : input.url;
    calls.push({ url, init });
    for (const [k, fn] of Object.entries(routes)) {
      if (url.includes(k)) {
        const out = fn(url, init);
        if (out instanceof Response) return out;
        return new Response(JSON.stringify(out), { status: 200, headers: { "content-type": "application/json" } });
      }
    }
    return new Response("{}", { status: 404 });
  });
  return { calls, spy };
}

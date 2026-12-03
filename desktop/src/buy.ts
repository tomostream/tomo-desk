import { openUrl } from "@tauri-apps/plugin-opener";
import { SOL_MINT, USDC_MINT } from "../../shared/src/index";
import { ApiError, api } from "./api";
import { h } from "./dom";
import qrcode from "./vendor/qrcode.js";

const KEY = "tomo.swap.v1";
const USDC_PRESETS = [5, 10, 25];

export interface SavedWallet {
  pubkey: string;
  via: "browser" | "phone";
}

export function loadSwapWallet(): SavedWallet | null {
  try {
    const r = JSON.parse(localStorage.getItem(KEY) ?? "null") as Partial<SavedWallet> | null;
    if (r && typeof r.pubkey === "string" && r.pubkey.length >= 32) return { pubkey: r.pubkey, via: r.via === "phone" ? "phone" : "browser" };
  } catch { /* ignore */ }
  return null;
}
export function saveSwapWallet(pubkey: string, via: SavedWallet["via"]): void {
  localStorage.setItem(KEY, JSON.stringify({ pubkey, via }));
}
export function clearSwapWallet(): void {
  localStorage.removeItem(KEY);
}
export const shortKey = (pk: string): string => (pk.length < 10 ? pk : `${pk.slice(0, 4)}...${pk.slice(-4)}`);

export function phantomBrowse(url: string, ref = "https://desk.tomo-ai.fun"): string {
  return `https://phantom.app/ul/browse/${encodeURIComponent(url)}?ref=${encodeURIComponent(ref)}`;
}

export function formatUsd(n: number | null): string {
  if (n == null || !Number.isFinite(n)) return "";
  if (n >= 1) return `$${n.toFixed(2)}`;
  if (n >= 0.01) return `$${n.toFixed(4)}`;
  return `$${n.toPrecision(3)}`;
}

export function formatImpact(pct: number): string {
  const a = Math.abs(pct);
  return `${a < 0.01 ? a.toFixed(3) : a.toFixed(2)}%`;
}

export function drawQr(canvas: HTMLCanvasElement, text: string, ink = "#1b1405", paper = "#f4eee3"): void {
  const qr = qrcode(0, "M");
  qr.addData(text);
  qr.make();
  const n = qr.getModuleCount();
  const px = Math.max(2, Math.floor(canvas.width / (n + 4)));
  const off = Math.floor((canvas.width - px * n) / 2);
  const c = canvas.getContext("2d");
  if (!c) return;
  c.fillStyle = paper;
  c.fillRect(0, 0, canvas.width, canvas.height);
  c.fillStyle = ink;
  for (let r = 0; r < n; r++) for (let k = 0; k < n; k++) if (qr.isDark(r, k)) c.fillRect(off + k * px, off + r * px, px, px);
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

export interface SwapSession {
  id: string;
  secret: string;
  connectUrl?: string;
  phantomUrl?: string;
  deepLink?: string;
  quote?: SwapQuote;
  pubkey?: string | null;
  status?: string;
  signature?: string | null;
  solscan?: string | null;
  error?: string | null;
  kind?: string;
}

export interface BuyHooks {
  closeChat: () => void;
  mount: (el: HTMLElement, opts?: { onClose?: () => void }) => void;
  toast: (msg: string, actions?: HTMLElement[], ttl?: number, anim?: import("./sprite").AnimName, extra?: { title?: string; kind?: "ok" | "warn" }) => void;
  openPanel: (tab: string) => void;
  settings: () => { quickBuy: { amountSol: number; presetsSol: number[]; slippageBps: number; maxPerTradeSol: number } };
}

let hooks: BuyHooks | null = null;
let cancel = false;
let watch: { id: string; secret: string } | null = null;

export function bindBuy(hks: BuyHooks): void {
  hooks = hks;
}

export function onSwapDeepLink(id: string): void {
  if (watch && watch.id === id) return; // already polling
}

function stop(): void {
  cancel = true;
}

function ui(): BuyHooks {
  if (!hooks) throw new Error("buy hooks not bound");
  return hooks;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function errText(e: unknown, fallback: string): string {
  if (e instanceof ApiError && e.message) return e.message;
  if (e instanceof Error && e.message) return e.message;
  return fallback;
}

function credit(): HTMLElement {
  return h(
    "p",
    { class: "swap-credit" },
    "Quotes from Jupiter. Data by Coingecko API. Not financial advice. You sign in your own wallet. Tomo never holds a key.",
  );
}

function qrBlock(url: string, caption: string, openUrlHref: string): HTMLElement {
  const canvas = h("canvas", { class: "swap-qr", width: 108, height: 108, "aria-label": "QR code" }) as HTMLCanvasElement;
  drawQr(canvas, url);
  return h(
    "div",
    { class: "swap-qr-wrap" },
    canvas,
    h("div", { class: "swap-qr-side" },
      h("p", { class: "swap-cap" }, caption),
      h("button", { class: "btn", onclick: () => void openUrl(openUrlHref) }, "Open in browser")),
  );
}

function rowQuote(q: SwapQuote): HTMLElement {
  const inUsd = formatUsd(q.inUsd);
  const outUsd = formatUsd(q.outUsd);
  const impact = formatImpact(q.priceImpactPct);
  const hot = Math.abs(q.priceImpactPct) >= 1;
  const route = q.route.length ? q.route.join(" · ") : "Jupiter";
  const fee = q.feeBps ? `${(q.feeBps / 100).toFixed(2)}% fee · ` : "";
  return h(
    "div",
    { class: "swap-q" },
    h("div", { class: "swap-io" },
      h("div", {}, h("b", {}, q.inUi), " ", q.inSymbol, inUsd ? h("span", { class: "mu" }, "  " + inUsd) : null),
      h("span", { class: "mu" }, "→"),
      h("div", {}, h("b", {}, q.outUi), " ", q.outSymbol, outUsd ? h("span", { class: "mu" }, "  " + outUsd) : null)),
    h("p", { class: "swap-meta" },
      h("span", { class: hot ? "hot" : "" }, "Impact ", impact),
      " · Slippage ", `${(q.slippageBps / 100).toFixed(1)}%`,
      " · ", fee, route),
  );
}

interface BuyState {
  mint: string;
  symbol: string;
  inputMint: string;
  amount: string;
  quote: SwapQuote | null;
  busy: string;
  wallet: SavedWallet | null;
  session: SwapSession | null;
  phase: "quote" | "connect" | "sign" | "done" | "fail";
  error: string | null;
}

function header(st: BuyState, sub: string): HTMLElement {
  return h("div", { class: "bal-hd" }, h("span", { class: "sym" }, st.symbol), h("span", { class: "kind" }, sub));
}

interface BuyActions {
  setAmount: (v: string) => void;
  useSol: () => void;
  useUsdc: () => void;
  disconnect: () => void;
  connect: (via: SavedWallet["via"]) => void;
  approve: () => void;
  retry: () => void;
}

function render(st: BuyState, actions: BuyActions): HTMLElement {
  const body: HTMLElement[] = [header(st, st.phase === "done" ? "Bought" : "Buy")];
  if (st.busy && !st.quote) body.push(h("p", {}, st.busy));
  if (st.quote) body.push(rowQuote(st.quote));
  if (st.phase === "quote") {
    const inSol = st.inputMint === SOL_MINT;
    const presets = inSol ? ui().settings().quickBuy.presetsSol : USDC_PRESETS;
    body.push(
      h("div", { class: "swap-amt" },
        h("div", { class: "swap-tabs" },
          h("button", { class: "chip" + (inSol ? " on" : ""), onclick: () => actions.useSol() }, "SOL"),
          h("button", { class: "chip" + (!inSol ? " on" : ""), onclick: () => actions.useUsdc() }, "USDC")),
        h("input", { class: "swap-in", type: "text", inputmode: "decimal", value: st.amount, onchange: (e: Event) => actions.setAmount((e.target as HTMLInputElement).value) }),
        h("div", { class: "swap-presets" }, ...presets.map((n) => h("button", { class: "chip" + (String(n) === st.amount ? " on" : ""), onclick: () => actions.setAmount(String(n)) }, String(n))))),
    );
    if (st.wallet) {
      body.push(h("p", { class: "swap-wallet" }, "Connected as ", h("b", {}, shortKey(st.wallet.pubkey)), " ", h("button", { class: "link", onclick: () => actions.disconnect() }, "Change")));
      body.push(h("div", { class: "row" }, h("button", { class: "btn main", onclick: () => actions.approve(), disabled: !!st.busy }, st.busy || "Approve swap")));
    } else {
      body.push(h("p", {}, "Connect a wallet once. I will remember it on this computer. Approval still happens in your wallet."));
      body.push(h("div", { class: "row" },
        h("button", { class: "btn main", onclick: () => actions.connect("browser"), disabled: !!st.busy }, "Open in browser"),
        h("button", { class: "btn", onclick: () => actions.connect("phone"), disabled: !!st.busy }, "Scan with phone")));
    }
  }
  if (st.phase === "connect" && st.session) {
    const href = st.session.connectUrl || "";
    body.push(h("p", {}, "Connect your wallet in the browser, or scan this code with Phantom on your phone. I only need the public address."));
    body.push(qrBlock(st.session.phantomUrl || phantomBrowse(href), "Scan with Phantom on your phone", href));
    body.push(h("p", { class: "swap-cap" }, st.busy || "Waiting for your wallet..."));
  }
  if (st.phase === "sign" && st.session) {
    const href = st.session.connectUrl || "";
    body.push(h("p", {}, "Approve the swap in your wallet, or scan this code with Phantom on your phone."));
    body.push(qrBlock(st.session.phantomUrl || phantomBrowse(href), "Scan with Phantom on your phone", href));
    body.push(h("p", { class: "swap-cap" }, st.busy || "Waiting for approval..."));
  }
  if (st.phase === "done" && st.session?.solscan) {
    body.push(h("p", {}, "The swap landed. Here is the transaction on Solscan."));
    body.push(h("div", { class: "row" }, h("button", { class: "btn main", onclick: () => void openUrl(st.session!.solscan!) }, "View on Solscan")));
  }
  if (st.phase === "fail") {
    body.push(h("p", {}, st.error || "The swap did not land. Check your wallet to be sure nothing moved."));
    body.push(h("div", { class: "row" }, h("button", { class: "btn", onclick: () => actions.retry() }, "Try again")));
  }
  if (st.error && st.phase !== "fail") body.push(h("p", { class: "hot" }, st.error));
  body.push(credit());
  return h("div", { class: "swap-body" }, ...body);
}

async function poll(id: string, secret: string, want: string[]): Promise<SwapSession> {
  watch = { id, secret };
  for (;;) {
    if (cancel) throw new Error("cancelled");
    const s = await api.swapPoll(id, secret);
    if (s.status && want.includes(s.status)) return s;
    if (s.status === "failed") throw new Error(s.error || "The swap did not land.");
    await sleep(1200);
  }
}

export async function startBuy(mint: string, symbol: string): Promise<void> {
  const hk = ui();
  const q = hk.settings().quickBuy;
  if (q.amountSol > q.maxPerTradeSol) {
    hk.toast(`Your default ${q.amountSol} SOL is above your ${q.maxPerTradeSol} SOL limit. Change it in Settings first.`, [h("button", { class: "btn", onclick: () => hk.openPanel("buy") }, "Settings")], 9000, "think", { title: "Over your limit", kind: "warn" });
    return;
  }
  cancel = false;
  watch = null;
  hk.closeChat();
  const st: BuyState = {
    mint,
    symbol,
    inputMint: SOL_MINT,
    amount: String(q.amountSol),
    quote: null,
    busy: "Looking up a route...",
    wallet: loadSwapWallet(),
    session: null,
    phase: "quote",
    error: null,
  };

  const paint = () => hk.mount(render(st, actions), { onClose: stop });

  const requote = async () => {
    st.busy = "Looking up a route...";
    st.error = null;
    paint();
    try {
      const r = await api.swapQuote({
        inputMint: st.inputMint,
        outputMint: st.mint,
        amount: st.amount,
        taker: st.wallet?.pubkey,
        slippageBps: q.slippageBps,
      });
      if (cancel) return;
      st.quote = r.quote;
      st.busy = "";
      paint();
    } catch (e) {
      if (cancel) return;
      st.busy = "";
      st.error = errText(e, "I could not get a quote right now.");
      paint();
    }
  };

  const actions = {
    setAmount: (v: string) => {
      const t = v.trim();
      if (!t) return;
      st.amount = t;
      void requote();
    },
    useSol: () => {
      st.inputMint = SOL_MINT;
      st.amount = String(q.amountSol);
      void requote();
    },
    useUsdc: () => {
      st.inputMint = USDC_MINT;
      st.amount = String(USDC_PRESETS[1]);
      void requote();
    },
    disconnect: () => {
      clearSwapWallet();
      st.wallet = null;
      paint();
    },
    connect: (via: SavedWallet["via"]) => void connectWallet(via),
    approve: () => void approve(),
    retry: () => {
      st.phase = "quote";
      st.session = null;
      st.error = null;
      void requote();
    },
  };

  async function connectWallet(via: SavedWallet["via"]): Promise<void> {
    st.busy = "Opening a connect session...";
    st.error = null;
    paint();
    try {
      const s = await api.swapSession({ kind: "connect" });
      if (cancel) return;
      st.session = s;
      st.phase = "connect";
      st.busy = "Waiting for your wallet...";
      paint();
      if (via === "browser") {
        try { if (s.connectUrl) await openUrl(s.connectUrl); } catch { /* QR remains */ }
      }
      const done = await poll(s.id, s.secret, ["connected"]);
      if (cancel) return;
      if (!done.pubkey) throw new Error("The wallet did not send an address.");
      saveSwapWallet(done.pubkey, via);
      st.wallet = { pubkey: done.pubkey, via };
      st.session = null;
      st.phase = "quote";
      st.busy = "";
      await requote();
    } catch (e) {
      if (cancel) return;
      st.phase = "quote";
      st.busy = "";
      st.error = errText(e, "I could not connect that wallet.");
      paint();
    }
  }

  async function approve(): Promise<void> {
    if (!st.wallet) return;
    if (st.inputMint === SOL_MINT && Number(st.amount) > q.maxPerTradeSol) {
      st.error = `That is above your ${q.maxPerTradeSol} SOL limit. Change it in Settings first.`;
      paint();
      return;
    }
    st.busy = "Building the transaction...";
    st.error = null;
    paint();
    try {
      const s = await api.swapSession({
        kind: "sign",
        pubkey: st.wallet.pubkey,
        inputMint: st.inputMint,
        outputMint: st.mint,
        amount: st.amount,
        slippageBps: q.slippageBps,
      });
      if (cancel) return;
      st.session = s;
      if (s.quote) st.quote = s.quote;
      st.phase = "sign";
      st.busy = "Waiting for approval...";
      paint();
      if (st.wallet.via !== "phone") {
        try { if (s.connectUrl) await openUrl(s.connectUrl); } catch { /* QR remains */ }
      }
      await poll(s.id, s.secret, ["signed"]);
      if (cancel) return;
      st.busy = "Sending the swap...";
      paint();
      const done = await api.swapExecute(s.id, s.secret);
      if (cancel) return;
      st.session = done;
      st.phase = "done";
      st.busy = "";
      paint();
    } catch (e) {
      if (cancel) return;
      st.phase = "fail";
      st.busy = "";
      st.error = errText(e, "The swap did not land. Check your wallet to be sure nothing moved.");
      paint();
    }
  }

  paint();
  await requote();
}

import { invoke } from "@tauri-apps/api/core";
import { emit, listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { onOpenUrl, getCurrent as getCurrentLinks } from "@tauri-apps/plugin-deep-link";
import { openUrl } from "@tauri-apps/plugin-opener";
import { relaunch } from "@tauri-apps/plugin-process";
import { check as checkUpdate } from "@tauri-apps/plugin-updater";
import { jupiterSwapUrl, LIMITS, type Mood, type NewsItem, type Signal, type TokenInfo } from "../../shared/src/index";
import { ApiError, api, reloadTokens, storeTokens } from "./api";
import { fmtPct, fmtUsd, h, sparkline } from "./dom";
import { inTauri } from "./native";
import { CATEGORY_LABEL, enabledCategories, markNewsShown, pickNews, pickNewsOnDemand, safeThumb, timeAgo } from "./news";
import { AMBIENT, describe, FLAG_LABEL, markShown, pickSignal, SIGNAL_LABEL, TIPS, blockedReason } from "./radar";
import { CH, CW, FEET, FIG, Sprite, type AnimName } from "./sprite";
import { clampDeskX, isDrag, ratioToX, xToRatio } from "./desk";
import { currentTier, loadRuntime, loadSettings, saveRuntime, saveSettings, setAccount } from "./store";
import { pushSoon, refreshAccount, syncSettings } from "./sync";

const $ = (id: string) => document.getElementById(id) as HTMLElement;
const layer = $("layer");
const tomoEl = $("tomo");
const hitEl = $("tomoHit");
const sprite = new Sprite($("tomoSp"), 1);
const rt = loadRuntime();
let settings = loadSettings();

// ---- Geometry --------------------------------------------------------------
let S = 0.7; // figure about 120px tall
let X = 0; // centre of Tomo, logical px
let W = window.innerWidth;
let H = window.innerHeight;
const GROUND = 4; // feet sit this far above the bottom of the window
const figH = () => FIG * S;

function applyScale(): void {
  S = Math.max(0.55, Math.min(0.9, 120 / FIG));
  sprite.setScale(S);
  tomoEl.style.width = CW * S + "px";
  tomoEl.style.height = CH * S + "px";
  tomoEl.style.bottom = GROUND - (CH - FEET) * S + "px";
}
function place(): void {
  tomoEl.style.transform = `translateX(${X - (CW * S) / 2}px)`;
}

// ---- Click-through hit regions --------------------------------------------
let hitDirty = true;
let lastHit = "";
function reportHits(): void {
  const rects = [...document.querySelectorAll<HTMLElement>("[data-hit]")].map((el) => {
    const r = el.getBoundingClientRect();
    return { x: r.left, y: r.top, w: r.width, h: r.height };
  });
  const key = JSON.stringify(rects.map((r) => [Math.round(r.x), Math.round(r.y), Math.round(r.w), Math.round(r.h)]));
  if (key === lastHit) return;
  lastHit = key;
  if (inTauri()) void invoke("set_hit_regions", { rects });
}

// ---- Behaviour state --------------------------------------------------------
type Mode = "idle" | "walk" | "asleep" | "busy";
let mode: Mode = "idle";
let dir: -1 | 0 | 1 = 0;
let target = 0;
let nextWander = performance.now() + 8000;
let uiOpen = 0; // balloons, menus and chat that should stop him wandering

function setIdle(): void {
  dir = 0;
  mode = "idle";
  sprite.set("idle");
}
function startWalk(to: number): void {
  target = to;
  dir = to > X ? 1 : -1;
  mode = "walk";
  sprite.set(dir === 1 ? "run-right" : "run-left");
}
function wander(now: number): void {
  if (mode !== "idle" || uiOpen > 0 || dragging) return;
  if (now < nextWander) return;
  nextWander = now + 20_000 + Math.random() * 40_000;
  const margin = CW * S * 0.5 + 10;
  const dist = 140 + Math.random() * 420;
  let to = X + (Math.random() < 0.5 ? -dist : dist);
  to = Math.max(margin, Math.min(W - margin, to));
  if (Math.abs(to - X) > 60) startWalk(to);
}

let last = performance.now();
function frame(now: number): void {
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  sprite.tick(now);
  if (mode === "walk") {
    // Horizontal position change while the run rows play. Nothing else moves.
    X += dir * 150 * S * dt;
    if ((dir === 1 && X >= target) || (dir === -1 && X <= target)) {
      X = target;
      setIdle();
    }
    place();
    hitDirty = true;
    positionOverlays();
  }
  wander(now);
  if (hitDirty) {
    hitDirty = false;
    reportHits();
  }
  requestAnimationFrame(frame);
}

// ---- Overlays: balloon, chat, menu ----------------------------------------
let balloon: HTMLElement | null = null;
let balloonTimer: number | undefined;
let balloonOnClose: (() => void) | null = null;
let chatEl: HTMLElement | null = null;
let menuEl: HTMLElement | null = null;

function overlayLeft(width: number): number {
  return Math.max(8, Math.min(W - width - 8, X - width / 2));
}
function positionOverlays(): void {
  const bottom = GROUND + figH() + 16;
  for (const el of [balloon, chatEl]) {
    if (!el) continue;
    const w = el.offsetWidth || 320;
    const left = overlayLeft(w);
    el.style.left = left + "px";
    el.style.bottom = bottom + "px";
    const tail = el.querySelector<HTMLElement>(".tail");
    if (tail) tail.style.left = Math.max(22, Math.min(w - 22, X - left)) + "px";
  }
  hitDirty = true;
}

function closeBalloon(): void {
  clearTimeout(balloonTimer);
  if (balloon) {
    balloon.remove();
    balloon = null;
    uiOpen--;
  }
  const cb = balloonOnClose;
  balloonOnClose = null;
  cb?.();
  if (mode !== "asleep" && mode !== "walk") sprite.set("idle");
  hitDirty = true;
}

function showBalloon(content: HTMLElement, opts: { ttl: number; anim?: AnimName; onClose?: () => void; cls?: string }): void {
  if (chatEl) return; // never cover a conversation
  closeBalloon();
  closeMenu();
  const bal = h("div", { class: "bal" + (opts.cls ? " " + opts.cls : ""), dataset: { hit: "1" } }, content, h("i", { class: "tail" }));
  bal.append(h("button", { class: "x", "aria-label": "Close", onclick: closeBalloon }, "\u00d7"));
  layer.append(bal);
  balloon = bal;
  uiOpen++;
  balloonOnClose = opts.onClose ?? null;
  if (mode === "walk") setIdle();
  if (opts.anim === "point") sprite.set("surprised", { once: true, onend: () => sprite.set("point") });
  else if (opts.anim) sprite.set(opts.anim);
  positionOverlays();
  balloonTimer = window.setTimeout(closeBalloon, opts.ttl);
}

/** On-brand notification: accent bar, optional serif title, and a calm sprite pose. */
function toast(text: string, extra?: HTMLElement[], ttl = 7000, anim: AnimName = "wave", o: { title?: string; kind?: "ok" | "warn" } = {}): void {
  showBalloon(h("div", {}, o.title ? h("div", { class: "ttl" }, o.title) : null, h("p", {}, text), extra?.length ? h("div", { class: "acts" }, ...extra) : null), { ttl, anim, cls: "toast" + (o.kind ? " " + o.kind : "") });
}

function metric(label: string, value: string, cls = ""): HTMLElement {
  return h("div", {}, h("b", { class: cls }, value), h("span", {}, label));
}

const CG_URL = "https://www.coingecko.com/en/api?utm_source=tomo-desk&utm_medium=referral";
/** Required attribution wherever Coingecko data is shown. */
function cgCredit(): HTMLElement {
  return h("a", { class: "src", href: CG_URL, onclick: (e: Event) => { e.preventDefault(); void openUrl(CG_URL); } }, "Data by Coingecko API");
}

function buyButton(mint: string, symbol: string): HTMLElement {
  const amt = settings.quickBuy.amountSol;
  return h("button", { class: "btn main", onclick: () => buy(mint, symbol) }, `Buy ${amt} SOL`);
}

/** Buying never touches a key. Tomo opens Jupiter, and the wallet asks you to approve there. */
async function buy(mint: string, symbol: string): Promise<void> {
  const q = settings.quickBuy;
  if (q.amountSol > q.maxPerTradeSol) {
    toast(`Your default ${q.amountSol} SOL is above your ${q.maxPerTradeSol} SOL limit. Change it in Settings first.`, [h("button", { class: "btn", onclick: () => openPanel("buy") }, "Settings")], 9000, "think", { title: "Over your limit", kind: "warn" });
    return;
  }
  try {
    await openUrl(jupiterSwapUrl(mint));
    toast(`Check the route and slippage there, then approve in your wallet.`, undefined, 8000, "point", { title: `Jupiter is open for ${symbol}` });
  } catch {
    toast("Copy the token address and swap on Jupiter.", undefined, 8000, "sad", { title: "I could not open your browser", kind: "warn" });
  }
}

async function watch(mint: string): Promise<void> {
  const lim = LIMITS[currentTier()];
  if (settings.watchlist.includes(mint)) return toast("Already on your watchlist.");
  if (settings.watchlist.length >= lim.watchlist) return toast(`Your watchlist is full (${lim.watchlist}).`, [h("button", { class: "btn", onclick: () => openPanel("watchlist") }, "Open watchlist")], 8000, "think");
  settings = saveSettings({ watchlist: [...settings.watchlist, mint] });
  void emit("settings-changed");
  pushSoon();
  toast("I will keep an eye on it.", undefined, 5000, "cheer", { title: "On your list", kind: "ok" });
}

function radarBalloon(sig: Signal): void {
  const up = sig.change1hPct >= 0;
  const body = h(
    "div",
    {},
    h("div", { class: "bal-hd" }, h("span", { class: "sym" }, sig.symbol), h("span", { class: "kind" }, SIGNAL_LABEL[sig.type])),
    h("p", {}, describe(sig)),
    h("div", { class: "mv" }, metric("1h", fmtPct(sig.change1hPct), up ? "up" : "dn"), metric("Volume", `${sig.volumeMultiple}x`), metric("Liquidity", fmtUsd(sig.liquidityUsd))),
    sig.spark.length > 1 ? sparkline(sig.spark, 280, 40, sig.spark[sig.spark.length - 1] >= sig.spark[0]) : null,
    sig.flags.length ? h("div", { class: "chips" }, ...sig.flags.map((f) => h("span", { class: "chip" }, FLAG_LABEL[f] ?? f))) : null,
    h("div", { class: "acts" }, buyButton(sig.mint, sig.symbol), h("button", { class: "btn", onclick: () => void watch(sig.mint) }, "Watch"), cgCredit()),
  );
  showBalloon(body, { ttl: 75_000, anim: "point" });
}

// ---- Menu -------------------------------------------------------------------
function closeMenu(): void {
  if (menuEl) {
    menuEl.remove();
    menuEl = null;
    uiOpen--;
    hitDirty = true;
  }
}
async function openPanel(tab: string): Promise<void> {
  closeMenu();
  if (inTauri()) await invoke("open_panel", { tab });
}
function openMenu(px: number, py: number): void {
  closeMenu();
  const item = (label: string, fn: () => void) => h("button", { onclick: () => { closeMenu(); fn(); } }, label);
  const menu = h(
    "div",
    { class: "menu", dataset: { hit: "1" } },
    item(rt.muted ? "Unmute alerts" : "Mute alerts", toggleMute),
    item("Watchlist", () => void openPanel("watchlist")),
    item("Settings", () => void openPanel("alerts")),
    item(mode === "asleep" ? "Wake up" : "Sleep", () => (mode === "asleep" ? wake() : sleep())),
    h("hr"),
    item("Quit", () => (inTauri() ? void invoke("quit_app") : window.close())),
  );
  layer.append(menu);
  menuEl = menu;
  uiOpen++;
  const w = menu.offsetWidth;
  const hh = menu.offsetHeight;
  // Open beside Tomo, never on top of him: left of his box, bottom-aligned with it.
  const r = hitEl.getBoundingClientRect();
  const left = r.left - w - 10 >= 8 ? r.left - w - 10 : r.right + 10;
  menu.style.left = Math.max(8, Math.min(W - w - 8, left)) + "px";
  menu.style.top = Math.max(8, Math.min(H - hh - 8, r.bottom - hh)) + "px";
  void px; void py;
  hitDirty = true;
}
function toggleMute(): void {
  rt.muted = !rt.muted;
  saveRuntime(rt);
  closeBalloon();
  toast(rt.muted ? "I will stay quiet until you unmute me." : "I will tap you when something moves.", undefined, 4500, rt.muted ? "idle" : "wave", { title: rt.muted ? "Muted" : "Alerts are back", kind: rt.muted ? undefined : "ok" });
}
function sleep(): void {
  closeBalloon();
  closeChat();
  mode = "asleep";
  dir = 0;
  sprite.set("sleep");
}
function wake(): void {
  mode = "idle";
  sprite.set("wave", { once: true, onend: () => sprite.set("idle") });
}

// ---- Chat -------------------------------------------------------------------
function closeChat(): void {
  if (!chatEl) return;
  chatEl.remove();
  chatEl = null;
  uiOpen--;
  if (mode !== "asleep") sprite.set("idle");
  hitDirty = true;
}
function linkRow(links: { label: string; url: string }[]): HTMLElement | null {
  if (!links.length) return null;
  return h(
    "div",
    { class: "klinks" },
    ...links.map((l) =>
      h("button", {
        class: "klink",
        type: "button",
        onclick: () => {
          void openUrl(l.url).catch(() => undefined);
        },
      }, l.label),
    ),
  );
}

function openChat(opts: { hint?: string; placeholder?: string } = {}): void {
  if (chatEl) return closeChat();
  closeBalloon();
  closeMenu();
  if (mode === "walk") setIdle();
  const ans = h("div", { class: "ans" }, opts.hint ?? "Ask me about a coin, or about $TOMO, Tomo TV, Voice, or the rest of my site.");
  const left = h("div", { class: "left" }, `${LIMITS[currentTier()].chatPerDay} questions a day`);
  const input = h("input", { type: "text", placeholder: opts.placeholder ?? "Ask me anything", maxLength: 200, "aria-label": "Ask Tomo" });
  const cardSlot = h("div", {});
  const form = h(
    "form",
    {
      onsubmit: async (e: Event) => {
        e.preventDefault();
        const text = input.value.trim();
        if (!text) return;
        input.value = "";
        ans.textContent = "Let me look.";
        cardSlot.replaceChildren();
        sprite.set("think");
        try {
          const r = await api.chat(text);
          ans.textContent = r.answer;
          left.textContent = `${r.questionsLeft} question${r.questionsLeft === 1 ? "" : "s"} left today`;
          const bits: HTMLElement[] = [];
          if (r.token) bits.push(tokenCard(r.token));
          const links = linkRow(r.links ?? []);
          if (links) bits.push(links);
          if (bits.length) cardSlot.replaceChildren(...bits);
          sprite.set(r.token && r.token.change1hPct > 3 ? "cheer" : "point");
        } catch (err) {
          const e2 = err as ApiError;
          ans.textContent = e2.code === "offline" ? "I can't reach the market data right now." : e2.message || "Something went wrong. Try again in a minute.";
          sprite.set(e2.code === "chat_limit" ? "sad" : "idle");
          if (e2.code === "chat_limit") left.textContent = "No questions left today";
        }
        positionOverlays();
      },
    },
    input,
    h("button", { class: "btn main", type: "submit" }, "Ask"),
  );
  const el = h("div", { class: "chat", dataset: { hit: "1" } }, h("button", { class: "x", style: "position:absolute;right:8px;top:6px;width:24px;height:24px;color:#c4bbac", "aria-label": "Close", onclick: closeChat, type: "button" }, "\u00d7"), ans, cardSlot, form, left, h("i", { class: "tail" }));
  layer.append(el);
  chatEl = el;
  uiOpen++;
  sprite.set("waiting");
  positionOverlays();
  if (inTauri()) void getCurrentWindow().setFocus();
  setTimeout(() => input.focus(), 50);
}

const GREETS: { hi: string; line: string }[] = [
  { hi: "Hi, I'm Tomo!", line: "I watch the coins on your list, and I can look up a ticker or talk about the things I built." },
  { hi: "Hey, I'm Tomo.", line: "Ask me about a coin, or about $TOMO, Tomo TV, Voice, or the Awakening game." },
  { hi: "Hi, I'm Tomo.", line: "I live on your desktop and keep an eye on the market. I can also walk you through my site if you want." },
  { hi: "Hello. I'm Tomo.", line: "Tap a chip if you want to ask me something, check a coin, or hear a headline." },
];
let greetI = 0;

function showGreeting(): void {
  if (chatEl) return;
  const g = GREETS[greetI % GREETS.length];
  greetI++;
  const chip = (label: string, fn: () => void) => h("button", { class: "qchip", type: "button", onclick: fn }, label);
  const body = h(
    "div",
    {},
    h("div", { class: "ttl" }, g.hi),
    h("p", {}, g.line),
    h(
      "div",
      { class: "acts qacts" },
      chip("Ask me anything", () => openChat()),
      chip("Check a coin", () => openChat({ hint: "Name a ticker and I will look it up.", placeholder: "How is BONK doing?" })),
      chip("News", () => { void showNewsOnDemand(); }),
    ),
  );
  showBalloon(body, { ttl: 90_000, cls: "greet" });
  sprite.set("wave", { once: true, onend: () => sprite.set("idle") });
}

async function showNewsOnDemand(): Promise<void> {
  closeBalloon();
  settings = loadSettings();
  if (!settings.news.enabled) {
    toast("News balloons are off. You can turn them on in Settings.", [h("button", { class: "btn", onclick: () => openPanel("alerts") }, "Settings")], 7000, "think");
    return;
  }
  if (!newsPool.length) await pollNews();
  const pick = pickNewsOnDemand(newsPool, settings, new Date());
  if (!pick) {
    toast("I don't have a headline handy. Try again in a bit.", undefined, 6000, "think");
    return;
  }
  markNewsShown(rt, pick);
  saveRuntime(rt);
  newsBalloon(pick);
}


// ---- Drag along the bottom edge -------------------------------------------
let dragging = false;
let dragArmed = false;
let dragStartX = 0;
let dragStartClientX = 0;
let dragStartClientY = 0;
let ignoreClick = false;
let deskMonitor: string | null = rt.deskMonitor;
let lastDockAt = 0;

function persistDesk(): void {
  rt.deskXRatio = xToRatio(X, W);
  rt.deskMonitor = deskMonitor;
  saveRuntime(rt);
  if (inTauri()) void invoke("save_desk_pos", { monitor: deskMonitor, x_ratio: rt.deskXRatio });
}

async function dockTo(opts: { monitorName?: string | null; followCursor?: boolean }): Promise<{ monitor: string | null; cursorX: number | null; changed: boolean } | null> {
  if (!inTauri()) return null;
  try {
    const info = await invoke<{ monitor: string | null; width: number; height: number; cursorX: number | null; changed: boolean }>("dock_strip", {
      monitor_name: opts.monitorName ?? null,
      follow_cursor: !!opts.followCursor,
    });
    if (info.monitor) deskMonitor = info.monitor;
    return info;
  } catch {
    return null;
  }
}

function endDrag(): void {
  if (!dragging && !dragArmed) return;
  const wasDrag = dragging;
  dragging = false;
  dragArmed = false;
  hitEl.style.cursor = "";
  if (wasDrag) {
    ignoreClick = true;
    X = clampDeskX(X, W, CW * S);
    place();
    positionOverlays();
    persistDesk();
    if (mode !== "asleep") setIdle();
    nextWander = performance.now() + 8000;
    hitDirty = true;
  }
}

function onTomoPointerDown(e: PointerEvent): void {
  if (e.button !== 0) return;
  if (mode === "asleep") return;
  ignoreClick = false;
  dragArmed = true;
  dragging = false;
  dragStartX = X;
  dragStartClientX = e.clientX;
  dragStartClientY = e.clientY;
  try { hitEl.setPointerCapture(e.pointerId); } catch { /* browser preview without capture is fine */ }
}

function onTomoPointerMove(e: PointerEvent): void {
  if (!dragArmed && !dragging) return;
  const dx = e.clientX - dragStartClientX;
  const dy = e.clientY - dragStartClientY;
  if (!dragging) {
    if (!isDrag(dx, dy)) return;
    dragging = true;
    closeMenu();
    if (mode === "walk") { dir = 0; }
    mode = "busy";
    sprite.set("idle");
    hitEl.style.cursor = "grabbing";
  }
  e.preventDefault();
  X = clampDeskX(dragStartX + dx, W, CW * S);
  place();
  positionOverlays();
  hitDirty = true;
  // If the cursor has crossed onto another display, dock the strip there and keep Tomo under the pointer.
  if (inTauri() && e.timeStamp - lastDockAt > 80) {
    lastDockAt = e.timeStamp;
    void (async () => {
      const info = await dockTo({ followCursor: true });
      if (info?.changed) {
        W = window.innerWidth;
        H = window.innerHeight;
        if (info.cursorX != null) X = clampDeskX(info.cursorX, W, CW * S);
        dragStartX = X;
        dragStartClientX = e.clientX;
        dragStartClientY = e.clientY;
        place();
        positionOverlays();
        hitDirty = true;
      }
    })();
  }
}

function onTomoPointerUp(e: PointerEvent): void {
  if (e.button !== 0 && e.type !== "pointercancel") return;
  endDrag();
}

function onTomoClick(): void {
  if (ignoreClick) { ignoreClick = false; return; }
  if (dragging) return;
  if (mode === "asleep") return wake();
  closeMenu();
  if (chatEl) return closeChat();
  if (balloon?.classList.contains("greet")) return openChat();
  showGreeting();
}
function tokenCard(t: TokenInfo): HTMLElement {
  return h(
    "div",
    { class: "card" },
    h("div", { class: "mv" }, metric(t.symbol, fmtUsd(t.priceUsd)), metric("1h", fmtPct(t.change1hPct), t.change1hPct >= 0 ? "up" : "dn"), metric("24h", fmtPct(t.change24hPct), t.change24hPct >= 0 ? "up" : "dn")),
    t.spark.length > 1 ? sparkline(t.spark, 280, 36, t.spark[t.spark.length - 1] >= t.spark[0]) : null,
    t.flags.length ? h("div", { class: "chips" }, ...t.flags.map((f) => h("span", { class: "chip" }, FLAG_LABEL[f] ?? f))) : null,
    h("div", { class: "acts" }, buyButton(t.mint, t.symbol), h("button", { class: "btn", type: "button", onclick: () => void watch(t.mint) }, "Watch"), cgCredit()),
  );
}

// ---- Polling: radar, mood, ambient -----------------------------------------
let cachedMood: Mood = "flat";

async function pollRadar(): Promise<void> {
  settings = loadSettings();
  if (blockedReason(settings, rt, new Date(), mode === "asleep")) return;
  if (balloon || chatEl) return;
  try {
    const r = await api.signals({ preset: settings.preset, minLiq: settings.minLiquidityUsd, minCap: settings.minMarketCapUsd || undefined, types: settings.alertTypes.join(","), watch: settings.watchlist.join(","), limit: 20 });
    const pick = pickSignal(r.signals, settings, rt, new Date(), mode === "asleep");
    if (!pick) return;
    markShown(rt, pick);
    saveRuntime(rt);
    radarBalloon(pick);
  } catch {
    /* offline or busy: try again next round */
  }
}

let newsPool: NewsItem[] = [];

/** Fetch the latest headlines (the Worker caches them for ten minutes). */
async function pollNews(): Promise<void> {
  settings = loadSettings();
  if (!settings.news.enabled) {
    newsPool = [];
    return;
  }
  try {
    const r = await api.news({ mints: settings.watchlist, cats: enabledCategories(settings), limit: 20 });
    newsPool = r.news;
  } catch {
    /* offline or busy: keep the last list */
  }
}

/** Show at most one headline, only when Tomo is idle and the normal balloon rules allow it. */
function tryNews(): void {
  if (mode !== "idle" || balloon || chatEl || menuEl) return;
  settings = loadSettings();
  const pick = pickNews(newsPool, settings, rt, new Date(), false);
  if (!pick) return;
  markNewsShown(rt, pick);
  saveRuntime(rt);
  newsBalloon(pick);
}

function newsBalloon(n: NewsItem): void {
  const thumb = safeThumb(n.image);
  const read = () => {
    void openUrl(n.url).catch(() => undefined);
    closeBalloon();
  };
  const body = h(
    "div",
    { class: "news" },
    h("div", { class: "bal-hd" }, h("span", { class: "ntag" }, CATEGORY_LABEL[n.category]), h("span", { class: "kind" }, timeAgo(n.postedAt))),
    h("div", { class: "nrow" }, thumb ? h("img", { class: "nimg", src: thumb, alt: "", referrerPolicy: "no-referrer", loading: "lazy" }) : null, h("p", { class: "nt" }, n.title)),
    h("div", { class: "acts" }, h("button", { class: "btn main", type: "button", onclick: read }, "Read"), h("button", { class: "btn", type: "button", onclick: closeBalloon }, "Later"), h("span", { class: "src" }, n.source, h("br"), cgCredit())),
  );
  showBalloon(body, { ttl: 20_000, anim: n.category === "tokens" ? "point" : "idle", cls: "newsb" });
}

async function pollMood(): Promise<void> {
  try {
    const m = await api.mood();
    cachedMood = m.mood;
    const now = Date.now();
    if (settings.moodReactions && m.mood !== "flat" && m.mood !== rt.lastMood && now - rt.lastMoodAnim > 30 * 60_000 && mode === "idle" && !balloon && !chatEl) {
      rt.lastMoodAnim = now;
      sprite.set(m.mood === "up" ? "cheer" : "sad", { once: true, onend: () => (mode === "idle" ? sprite.set("idle") : undefined) });
    }
    rt.lastMood = m.mood;
    saveRuntime(rt);
  } catch {
    /* ignore */
  }
}

function ambient(): void {
  const now = Date.now();
  if (rt.muted || mode !== "idle" || balloon || chatEl || menuEl) return;
  if (blockedReason(settings, { ...rt, shownAt: [] }, new Date(), false)) return;
  if (now - rt.lastAmbient < 30 * 60_000) return;
  rt.lastAmbient = now;
  saveRuntime(rt);
  const pool = Math.random() < 0.3 ? TIPS : AMBIENT[cachedMood];
  showBalloon(h("div", {}, h("p", {}, pool[Math.floor(Math.random() * pool.length)])), { ttl: 9000, anim: cachedMood === "up" ? "cheer" : cachedMood === "down" ? "sad" : "idle" });
}

// ---- Account, deep link, updates -------------------------------------------
async function handleLink(url: string): Promise<void> {
  try {
    const u = new URL(url);
    if (u.protocol !== "tomodesk:" || u.hostname !== "link") return;
    const code = u.searchParams.get("code");
    if (!code) return;
    const r = await api.pairRedeem(code, "Desktop");
    await storeTokens(r.tokens);
    await refreshAccount();
    await syncSettings();
    settings = loadSettings();
    void emit("auth-changed");
    toast(`Signed in as ${r.wallet.slice(0, 4)}...${r.wallet.slice(-4)}. Your settings now follow you.`, [h("button", { class: "btn", onclick: () => void openPanel("account") }, "Account")], 8000, "cheer", { title: "Linked", kind: "ok" });
  } catch (e) {
    toast(e instanceof ApiError && (e.status === 410 || e.status === 400) ? "That link code expired. Ask the dashboard for a new one." : "Try again in a moment.", undefined, 8000, "sad", { title: "Could not link this computer", kind: "warn" });
  }
}

async function checkForUpdate(): Promise<void> {
  if (!inTauri()) return;
  try {
    const up = await checkUpdate();
    if (!up) return;
    toast("Install it now and I will restart.", [
      h("button", { class: "btn main", onclick: async () => {
        toast("Downloading the update...", undefined, 60_000, "working");
        await up.downloadAndInstall();
        await relaunch();
      } }, "Install"),
      h("button", { class: "btn", onclick: closeBalloon }, "Later"),
    ], 60_000, "wave", { title: `Tomo Desk ${up.version} is ready` });
  } catch {
    /* no update server yet, or offline */
  }
}

// ---- Start ------------------------------------------------------------------
async function main(): Promise<void> {
  applyScale();
  W = window.innerWidth;
  H = window.innerHeight;
  if (inTauri()) {
    try {
      const saved = await invoke<{ monitor: string | null; x_ratio: number }>("load_desk_pos");
      if (typeof saved?.x_ratio === "number") rt.deskXRatio = saved.x_ratio;
      if (saved?.monitor) { rt.deskMonitor = saved.monitor; deskMonitor = saved.monitor; }
    } catch { /* first run, or an older build */ }
    await dockTo({ monitorName: deskMonitor });
    W = window.innerWidth;
    H = window.innerHeight;
  }
  X = ratioToX(rt.deskXRatio, W, CW * S);
  place();
  sprite.set("wave", { once: true, onend: () => sprite.set("idle") });

  hitEl.addEventListener("click", onTomoClick);
  hitEl.addEventListener("pointerdown", onTomoPointerDown);
  hitEl.addEventListener("pointermove", onTomoPointerMove);
  hitEl.addEventListener("pointerup", onTomoPointerUp);
  hitEl.addEventListener("pointercancel", onTomoPointerUp);
  hitEl.addEventListener("contextmenu", (e) => {
    e.preventDefault();
    openMenu(e.clientX, e.clientY);
  });
  document.addEventListener("pointerdown", (e) => {
    if (menuEl && !(e.target as HTMLElement).closest(".menu")) closeMenu();
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      closeMenu();
      closeChat();
      closeBalloon();
    }
  });
  window.addEventListener("resize", () => {
    W = window.innerWidth;
    H = window.innerHeight;
    if (!dragging) X = clampDeskX(X, W, CW * S);
    place();
    positionOverlays();
  });
  window.addEventListener("tomo-signed-out", () => {
    setAccount(null);
    settings = loadSettings();
    void emit("auth-changed");
  });

  if (inTauri()) {
    await listen("settings-changed", () => {
      settings = loadSettings();
      pushSoon();
    });
    await listen("auth-changed", async () => {
      await reloadTokens();
      await refreshAccount();
      await syncSettings();
      settings = loadSettings();
    });
    await listen("sleep-toggle", () => (mode === "asleep" ? wake() : sleep()));
    try {
      for (const u of (await getCurrentLinks()) ?? []) void handleLink(u);
      await onOpenUrl((urls) => urls.forEach((u) => void handleLink(u)));
    } catch {
      /* deep links are not available in a plain browser */
    }
  }

  requestAnimationFrame(frame);

  await refreshAccount();
  await syncSettings();
  settings = loadSettings();
  void pollMood();
  setTimeout(() => void pollNews(), 25_000);
  setInterval(() => void pollNews(), 10 * 60_000);
  setInterval(tryNews, 60_000);
  const radarEvery = () => (currentTier() === "pro" ? 60_000 : 120_000);
  const loop = () => {
    void pollRadar();
    setTimeout(loop, radarEvery());
  };
  setTimeout(loop, 8000);
  setInterval(() => void pollMood(), 5 * 60_000);
  setInterval(ambient, 60_000);
  setInterval(() => void refreshAccount().then(syncSettings), 5 * 60_000);
  setTimeout(() => void checkForUpdate(), 20_000);

  // First run: the panel opens on the Welcome screen. Afterwards Tomo says he is ready.
  if (!localStorage.getItem("tomo.welcomed")) {
    setTimeout(() => void openPanel("welcome"), 1200);
  }
  if (inTauri()) {
    await listen("welcome-done", () => {
      toast("I will tap you when something moves. Click me any time to ask about a token.", undefined, 9000, "cheer", { title: "All set", kind: "ok" });
    });
  }
}

void main();

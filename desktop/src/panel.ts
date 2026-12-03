import { emit, listen } from "@tauri-apps/api/event";
import { disable as disableAutostart, enable as enableAutostart, isEnabled as autostartEnabled } from "@tauri-apps/plugin-autostart";
import { openUrl } from "@tauri-apps/plugin-opener";
import { relaunch } from "@tauri-apps/plugin-process";
import { check as checkUpdate } from "@tauri-apps/plugin-updater";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { LIMITS, NEWS_CATEGORIES, type NewsCategory, type Preset, type QuietWindow, type SignalType, type TokenInfo } from "../../shared/src/index";
import { ApiError, api, reloadTokens, signedIn, storeTokens } from "./api";
import { APP_VERSION, DASHBOARD_URL } from "./config";
import { fmtPct, fmtUsd, h } from "./dom";
import { inTauri } from "./native";
import { SIGNAL_LABEL } from "./radar";
import { ANIM, CH, CW, SHEET } from "./sprite";
import { currentTier, getAccount, loadSettings, paymentsEnabled, saveSettings } from "./store";
import { refreshAccount, syncSettings } from "./sync";

const app = document.getElementById("app") as HTMLElement;
const TABS: [string, string][] = [["watchlist", "Watchlist"], ["alerts", "Alerts"], ["buy", "Buying"], ["tomo", "Tomo"], ["account", "Account"], ["about", "About"]];
let tab = "alerts";
let main: HTMLElement;
const saved = h("div", { class: "saved" }, "Saved");

function flash(): void {
  saved.classList.add("on");
  setTimeout(() => saved.classList.remove("on"), 1100);
}
function save(patch: Parameters<typeof saveSettings>[0]): void {
  saveSettings(patch);
  void emit("settings-changed");
  flash();
}
const pro = () => currentTier() === "pro";
const proTag = () => h("span", { class: "pill" }, "Pro");

function render(): void {
  document.body.classList.toggle("welcome", tab === "welcome");
  if (tab === "welcome") return renderWelcome();
  const nav = h("nav", {}, h("h1", {}, "Tomo ", h("span", {}, "Desk")), ...TABS.map(([id, label]) => h("button", { class: id === tab ? "on" : "", onclick: () => { tab = id; render(); } }, label)));
  main = h("main", {});
  app.replaceChildren(nav, main, saved);
  const fn: Record<string, () => void | Promise<void>> = { watchlist: renderWatchlist, alerts: renderAlerts, buy: renderBuy, tomo: renderTomo, account: renderAccount, about: renderAbout };
  void fn[tab]();
}

const section = (title: string, sub?: string): HTMLElement[] => [h("h2", {}, title), ...(sub ? [h("p", { class: "sub" }, sub)] : [])];

function row(label: string, control: HTMLElement, hint?: string, badge = false): HTMLElement {
  return h("div", { class: "row" }, h("label", {}, label, badge ? proTag() : null, hint ? h("small", {}, hint) : null), control);
}

// ---- Watchlist -------------------------------------------------------------
async function renderWatchlist(): Promise<void> {
  const s = loadSettings();
  const lim = LIMITS[currentTier()];
  const list = h("div", {});
  const msg = h("p", { class: "msg" }, "");
  const input = h("input", { type: "text", placeholder: "Name, ticker or mint address", style: "flex:1" });
  const add = async () => {
    const q = input.value.trim();
    if (!q) return;
    msg.textContent = "Looking it up...";
    try {
      const r = await api.search(q);
      if (!r.token) return void (msg.textContent = "I could not find that token on Solana.");
      const cur = loadSettings();
      if (cur.watchlist.includes(r.token.mint)) return void (msg.textContent = `${r.token.symbol} is already on the list.`);
      if (cur.watchlist.length >= lim.watchlist) return void (msg.textContent = `Your plan holds ${lim.watchlist} tokens.`);
      save({ watchlist: [...cur.watchlist, r.token.mint] });
      input.value = "";
      msg.textContent = `Added ${r.token.symbol}.`;
      void renderWatchlist();
    } catch (e) {
      msg.textContent = (e as ApiError).code === "offline" ? "Can't reach the market data." : "That did not work. Try again in a minute.";
    }
  };
  main.replaceChildren(
    ...section("Watchlist", `${s.watchlist.length} of ${lim.watchlist} tokens. Tomo watches these even when they are small.`),
    h("div", { class: "card" }, h("div", { style: "display:flex;gap:10px" }, input, h("button", { class: "b", onclick: add }, "Add")), msg),
    h("div", { class: "card" }, list),
  );
  input.addEventListener("keydown", (e) => e.key === "Enter" && void add());
  if (!s.watchlist.length) return void list.replaceChildren(h("p", { class: "sub" }, "Nothing here yet. Add a token above."));
  list.replaceChildren(h("p", { class: "sub" }, "Loading prices..."));
  let tokens: TokenInfo[] = [];
  try {
    tokens = (await api.watchlist(s.watchlist)).tokens;
  } catch {
    /* show mints only */
  }
  list.replaceChildren(
    ...s.watchlist.map((mint) => {
      const t = tokens.find((x) => x.mint === mint);
      return h(
        "div",
        { class: "tok" },
        h("b", {}, t?.symbol ?? mint.slice(0, 6) + "..."),
        h("span", { class: "grow" }, t ? `${fmtUsd(t.priceUsd)}  ·  liquidity ${fmtUsd(t.liquidityUsd)}` : "No data yet"),
        t ? h("span", { class: t.change1hPct >= 0 ? "up" : "dn" }, fmtPct(t.change1hPct)) : null,
        h("button", { class: "b ghost", onclick: () => { save({ watchlist: loadSettings().watchlist.filter((m) => m !== mint) }); void renderWatchlist(); } }, "Remove"),
      );
    }),
  );
}

// ---- Alerts ----------------------------------------------------------------
function renderAlerts(): void {
  const s = loadSettings();
  const lim = LIMITS[currentTier()];
  const preset = h("select", { onchange: (e: Event) => save({ preset: (e.target as HTMLSelectElement).value as Preset }) },
    ...(["calm", "balanced", "eager"] as Preset[]).map((p) => {
      const o = h("option", { value: p, selected: s.preset === p, disabled: !lim.presets.includes(p) }, { calm: "Calm: 5x volume, 25% move", balanced: "Balanced: 3x volume, 15% move", eager: "Eager: 2x volume, 8% move" }[p] + (lim.presets.includes(p) ? "" : " (Pro)"));
      return o;
    }));
  const gap = h("input", { type: "number", min: lim.minGapMinutes, max: 240, value: s.gapMinutes, onchange: (e: Event) => { save({ gapMinutes: Number((e.target as HTMLInputElement).value) }); renderAlerts(); } });
  const perHour = h("input", { type: "number", min: 1, max: 4, value: s.maxPerHour, onchange: (e: Event) => save({ maxPerHour: Number((e.target as HTMLInputElement).value) }) });
  const types = h("div", { class: "card" }, h("h3", {}, "Alert types"),
    ...(["volume_spike", "price_move", "new_pool", "liquidity_drop", "risk_flag"] as SignalType[]).map((t) => {
      const allowed = lim.signalTypes.includes(t);
      const cb = h("input", { type: "checkbox", checked: s.alertTypes.includes(t), disabled: !allowed, onchange: () => {
        const cur = loadSettings().alertTypes;
        save({ alertTypes: cb.checked ? [...new Set([...cur, t])] : cur.filter((x) => x !== t) });
      } });
      return row(SIGNAL_LABEL[t], cb, undefined, !allowed);
    }));
  const saveNews = (patch: Partial<ReturnType<typeof loadSettings>["news"]>) => save({ news: { ...loadSettings().news, ...patch } });
  const newsCard = h("div", { class: "card" }, h("h3", {}, "News"),
    row("News balloons", h("input", { type: "checkbox", checked: s.news.enabled, onchange: (e: Event) => { saveNews({ enabled: (e.target as HTMLInputElement).checked }); renderAlerts(); } }), "Tomo pops up a headline now and then. News about your own tokens comes first."),
    ...NEWS_CATEGORIES.map((c) => row(c.label, h("input", { type: "checkbox", checked: s.news.categories[c.id], disabled: !s.news.enabled, onchange: (e: Event) => saveNews({ categories: { ...loadSettings().news.categories, [c.id]: (e.target as HTMLInputElement).checked } as Record<NewsCategory, boolean> }) }), c.hint)),
    row("Minutes between other headlines", h("input", { type: "number", min: 30, max: 240, value: s.news.gapMinutes, disabled: !s.news.enabled, onchange: (e: Event) => { saveNews({ gapMinutes: Number((e.target as HTMLInputElement).value) }); renderAlerts(); } }), "Headlines about your tokens ignore this. At least 30."),
    h("p", { class: "msg" }, "News from CoinGecko. Data by Coingecko API."));
  const liqOpts = lim.customFilters ? null : [100_000, 250_000, 1_000_000];
  const capOpts = lim.customFilters ? null : [0, 1_000_000, 10_000_000];
  const numOrSelect = (opts: number[] | null, value: number, onSet: (v: number) => void, zeroLabel?: string): HTMLElement =>
    opts
      ? h("select", { onchange: (e: Event) => onSet(Number((e.target as HTMLSelectElement).value)) }, ...opts.map((v) => h("option", { value: v, selected: v === value }, v === 0 ? (zeroLabel ?? "Off") : fmtUsd(v))))
      : h("input", { type: "number", min: 0, step: 10000, value, onchange: (e: Event) => onSet(Number((e.target as HTMLInputElement).value)) });

  const windows = h("div", { class: "card" }, h("h3", {}, `Quiet hours (${s.quietWindows.length} of ${lim.quietWindows} windows)`));
  s.quietWindows.forEach((w, i) => windows.append(windowEditor(w, i)));
  if (s.quietWindows.length < lim.quietWindows) windows.append(h("button", { class: "b ghost", style: "margin-top:10px", onclick: () => { save({ quietWindows: [...loadSettings().quietWindows, { start: "13:00", end: "14:00", days: [1, 2, 3, 4, 5] }] }); renderAlerts(); } }, "Add a window"));
  else if (!pro()) windows.append(h("p", { class: "msg" }, "Pro gives you four windows."));

  main.replaceChildren(
    ...section("Alerts", "How often Tomo taps you, and what counts."),
    h("div", { class: "card" }, h("h3", {}, "Frequency"),
      row("Sensitivity", preset, "How big a move has to be.", false),
      row("Gap between balloons (minutes)", gap, `Your plan allows ${lim.minGapMinutes} or more.`),
      row("Most balloons per hour", perHour)),
    types,
    newsCard,
    h("div", { class: "card" }, h("h3", {}, "Filters"),
      row("Minimum liquidity", numOrSelect(liqOpts, s.minLiquidityUsd, (v) => save({ minLiquidityUsd: v })), "Tokens on your watchlist skip this.", !lim.customFilters),
      row("Minimum market cap", numOrSelect(capOpts, s.minMarketCapUsd, (v) => save({ minMarketCapUsd: v })), undefined, !lim.customFilters)),
    windows,
  );
}

function windowEditor(w: QuietWindow, i: number): HTMLElement {
  const upd = (patch: Partial<QuietWindow>) => {
    const list = loadSettings().quietWindows.map((x, j) => (j === i ? { ...x, ...patch } : x));
    save({ quietWindows: list });
  };
  const names = ["S", "M", "T", "W", "T", "F", "S"];
  return h("div", { class: "row" },
    h("input", { type: "time", value: w.start, onchange: (e: Event) => upd({ start: (e.target as HTMLInputElement).value }) }),
    h("span", {}, "to"),
    h("input", { type: "time", value: w.end, onchange: (e: Event) => upd({ end: (e.target as HTMLInputElement).value }) }),
    h("div", { class: "days" }, ...names.map((n, d) => h("label", {}, h("input", { type: "checkbox", checked: w.days.includes(d), onchange: (e: Event) => upd({ days: (e.target as HTMLInputElement).checked ? [...new Set([...w.days, d])] : w.days.filter((x) => x !== d) }) }), n))),
    h("button", { class: "b ghost", onclick: () => { save({ quietWindows: loadSettings().quietWindows.filter((_, j) => j !== i) }); renderAlerts(); } }, "Remove"),
  );
}

// ---- Buying -----------------------------------------------------------------
function renderBuy(): void {
  const q = loadSettings().quickBuy;
  const set = (patch: Partial<typeof q>) => save({ quickBuy: { ...loadSettings().quickBuy, ...patch } });
  const num = (v: number, min: number, max: number, step: number, on: (n: number) => void) => h("input", { type: "number", min, max, step, value: v, onchange: (e: Event) => on(Number((e.target as HTMLInputElement).value)) });
  main.replaceChildren(
    ...section("Buying", "Tomo quotes a swap in the balloon. You connect a wallet once, then approve each trade in your wallet in the browser or by scanning a QR with Phantom on your phone. Tomo never holds a key."),
    h("div", { class: "card" },
      row("Default amount (SOL)", num(q.amountSol, 0.001, 100, 0.01, (n) => set({ amountSol: n })), "Shown on the Buy button."),
      row("Maximum per trade (SOL)", num(q.maxPerTradeSol, 0.001, 1000, 0.1, (n) => set({ maxPerTradeSol: n })), "Tomo warns you before building a swap if the default is above this."),
      row("Slippage (%)", num(q.slippageBps / 100, 0.1, 5, 0.1, (n) => set({ slippageBps: Math.round(n * 100) })), "Used on the quote Tomo shows you. You still confirm the exact value in your wallet.")),
  );
}

// ---- Tomo -------------------------------------------------------------------
async function renderTomo(): Promise<void> {
  const s = loadSettings();
  let auto = false;
  try {
    auto = inTauri() ? await autostartEnabled() : false;
  } catch {
    /* ignore */
  }
  main.replaceChildren(
    ...section("Tomo"),
    h("div", { class: "card" },
      row("Mood reactions", h("input", { type: "checkbox", checked: s.moodReactions, onchange: (e: Event) => save({ moodReactions: (e.target as HTMLInputElement).checked }) }), "He cheers when the market is green and looks sad when it is red."),
      row("Start Tomo when I sign in", h("input", { type: "checkbox", checked: auto, onchange: async (e: Event) => { const on = (e.target as HTMLInputElement).checked; try { on ? await enableAutostart() : await disableAutostart(); flash(); } catch { /* ignore */ } } }))),
  );
}

// ---- Account ----------------------------------------------------------------
async function renderAccount(): Promise<void> {
  await reloadTokens();
  await refreshAccount();
  const acc = getAccount();
  if (!signedIn() || !acc) return renderSignedOut();
  const until = !paymentsEnabled() ? "Early access, every feature is open" : acc.proUntil > Date.now() ? `Pro until ${new Date(acc.proUntil).toLocaleDateString()}` : "Free plan";
  const devices = h("div", {}, h("p", { class: "sub" }, "Loading..."));
  main.replaceChildren(
    ...section("Account"),
    h("div", { class: "card" },
      row("Wallet", h("code", {}, `${acc.wallet.slice(0, 6)}...${acc.wallet.slice(-6)}`)),
      row("Plan", h("span", {}, until)),
      row("Dashboard", h("button", { class: "b", onclick: () => void openUrl(DASHBOARD_URL) }, "Open dashboard"))),
    h("div", { class: "card" }, h("h3", {}, "Paired computers"), devices),
    h("div", { class: "card" }, h("button", { class: "b danger", onclick: async () => {
      try { await api.logout(); } catch { /* already gone */ }
      await storeTokens(null);
      localStorage.removeItem("tomo.account.v1");
      await emit("auth-changed");
      void renderAccount();
    } }, "Sign out of this computer")),
  );
  try {
    const d = await api.devices();
    devices.replaceChildren(...d.devices.map((x) => h("div", { class: "tok" }, h("b", {}, x.name ?? "Computer"), h("span", { class: "grow" }, x.current ? "This computer" : `Last seen ${new Date(x.lastSeen).toLocaleDateString()}`), x.current ? null : h("button", { class: "b ghost", onclick: async () => { await api.revokeDevice(x.id); void renderAccount(); } }, "Sign out"))));
  } catch {
    devices.replaceChildren(h("p", { class: "sub" }, "Could not load your devices."));
  }
}

function renderSignedOut(): void {
  const out = h("div", {});
  const codeIn = h("input", { type: "text", placeholder: "ABCD-EFGH", maxLength: 9, style: "text-transform:uppercase" });
  let polling = 0;
  const finish = async (r: { tokens: { access: string; refresh: string; expiresIn: number; deviceId: string } }) => {
    await storeTokens(r.tokens);
    await refreshAccount();
    await syncSettings();
    await emit("auth-changed");
    void renderAccount();
  };
  const start = async () => {
    out.replaceChildren(h("p", { class: "msg" }, "Getting a code..."));
    try {
      const p = await api.pairStart("Desktop");
      const id = ++polling;
      out.replaceChildren(h("div", { class: "code" }, p.userCode), h("p", { class: "sub" }, "Sign in with your wallet in the browser and approve this code. It works once and expires in 5 minutes."), h("button", { class: "b ghost", onclick: () => void openUrl(p.verifyUrl) }, "Open the link page again"));
      void openUrl(p.verifyUrl);
      const until = Date.now() + p.expiresIn * 1000;
      while (polling === id && Date.now() < until) {
        await new Promise((r) => setTimeout(r, p.interval * 1000));
        try {
          const r = await api.pairPoll(p.deviceCode);
          if (r.status === "approved") return void (await finish(r));
        } catch (e) {
          if ((e as ApiError).status === 410) break;
        }
      }
      if (polling === id) out.replaceChildren(h("p", { class: "msg" }, "That code expired. Try again."));
    } catch {
      out.replaceChildren(h("p", { class: "msg" }, "I could not reach the server. Try again in a minute."));
    }
  };
  const redeem = async () => {
    try {
      await finish(await api.pairRedeem(codeIn.value.trim(), "Desktop"));
    } catch {
      out.replaceChildren(h("p", { class: "msg" }, "That code did not work. It may have expired."));
    }
  };
  main.replaceChildren(
    ...section("Account", "Optional. Link this computer to sync your settings with the dashboard. Tomo works without it."),
    h("div", { class: "card" }, h("h3", {}, "Link from here"), h("button", { class: "b", onclick: start }, "Link this computer"), out),
    h("div", { class: "card" }, h("h3", {}, "Have a code from the dashboard?"), h("div", { style: "display:flex;gap:10px" }, codeIn, h("button", { class: "b", onclick: redeem }, "Use code"))),
  );
}

// ---- About ------------------------------------------------------------------
function renderAbout(): void {
  const msg = h("p", { class: "msg" }, "");
  main.replaceChildren(
    ...section("About"),
    h("div", { class: "card" },
      row("Version", h("span", {}, APP_VERSION)),
      row("Updates", h("button", { class: "b", onclick: async () => {
        msg.textContent = "Checking...";
        try {
          const up = await checkUpdate();
          if (!up) return void (msg.textContent = "You are on the latest version.");
          msg.textContent = `Version ${up.version} found. Installing...`;
          await up.downloadAndInstall();
          await relaunch();
        } catch {
          msg.textContent = "I could not check for updates right now.";
        }
      } }, "Check for updates")),
      msg),
    h("div", { class: "card" }, h("h3", {}, "Data and safety"),
      h("p", {}, "Data by ", h("a", { href: "#", onclick: (e: Event) => { e.preventDefault(); void openUrl("https://www.coingecko.com/en/api?utm_source=tomo-desk&utm_medium=referral"); } }, "Coingecko API"), ". Swaps are quoted by Jupiter inside Tomo Desk and signed in your own wallet, in the browser or with Phantom on your phone. Tomo never holds a private key and does not give financial advice.")),
  );
}

// ---- Welcome (first run) ----------------------------------------------------
let waveTimer = 0;
function welcomeSprite(el: HTMLElement): void {
  el.style.width = `${CW}px`;
  el.style.height = `${CH}px`;
  el.style.backgroundImage = `url(${SHEET.url})`;
  el.style.backgroundSize = `${SHEET.w}px ${SHEET.h}px`;
  const show = (row: number, i: number) => (el.style.backgroundPosition = `${-i * CW}px ${-row * CH}px`);
  const wave = ANIM.wave;
  const play = (i = 0) => {
    show(wave.row, i);
    if (i + 1 < wave.n) waveTimer = window.setTimeout(() => play(i + 1), wave.d[i]);
    else waveTimer = window.setTimeout(() => { show(0, 0); waveTimer = window.setTimeout(() => play(0), 6000); }, wave.d[i]);
  };
  clearTimeout(waveTimer);
  play();
}

const WELCOME_PICKS: [string, string][] = [["BONK", "Bonk"], ["WIF", "dogwifhat"], ["JUP", "Jupiter"], ["POPCAT", "Popcat"]];

function finishWelcome(next: string, announce: boolean): void {
  localStorage.setItem("tomo.welcomed", "1");
  clearTimeout(waveTimer);
  tab = next;
  render();
  if (announce) void emit("welcome-done");
  if (announce && inTauri()) void getCurrentWindow().hide();
}

function renderWelcome(): void {
  const sp = h("div", { class: "wl-sp", role: "img", "aria-label": "Tomo waving hello" });
  welcomeSprite(sp);
  const s0 = loadSettings();
  const lim = LIMITS[currentTier()];
  const msg = h("p", { class: "msg" }, "");
  const picked = new Map<string, string>();
  const chips = WELCOME_PICKS.map(([sym, name]) => {
    const b = h("button", { class: "chipb", type: "button", title: name }, sym);
    b.addEventListener("click", async () => {
      if (picked.has(sym)) {
        const mint = picked.get(sym)!;
        picked.delete(sym);
        b.classList.remove("on");
        save({ watchlist: loadSettings().watchlist.filter((m) => m !== mint) });
        return;
      }
      b.disabled = true;
      try {
        const r = await api.search(sym);
        if (!r.token) { msg.textContent = `I could not find ${sym} right now.`; return; }
        const cur = loadSettings();
        if (cur.watchlist.length >= lim.watchlist) { msg.textContent = `Your list holds ${lim.watchlist} tokens.`; return; }
        if (!cur.watchlist.includes(r.token.mint)) save({ watchlist: [...cur.watchlist, r.token.mint] });
        picked.set(sym, r.token.mint);
        b.classList.add("on");
        msg.textContent = "";
      } catch {
        msg.textContent = "Can't reach the market data. You can add tokens later from the watchlist.";
      } finally {
        b.disabled = false;
      }
    });
    return b;
  });
  const presets = (["calm", "balanced", "eager"] as Preset[]).map((p) => {
    const b = h("button", { class: "chipb" + (s0.preset === p ? " on" : ""), type: "button" }, p);
    b.addEventListener("click", () => {
      if (!LIMITS[currentTier()].presets.includes(p)) return;
      save({ preset: p });
      presets.forEach((x) => x.classList.toggle("on", x === b));
    });
    return b;
  });
  app.replaceChildren(
    h("div", { class: "wl" }, h("div", { class: "wl-in" },
      h("div", { class: "wl-l" }, sp, h("h1", {}, "Hi, I'm ", h("em", {}, "Tomo"), "."),
        h("p", { class: "lead" }, "I live on your desktop, keep an eye on small Solana tokens and tap you when one moves. A minute of setup and I am ready.")),
      h("div", { class: "wl-r" },
        h("div", { class: "step" }, h("h3", {}, "Pick a few tokens to watch"), h("p", {}, "Tap any that you like. You can search for others in the watchlist later."), h("div", { class: "chips" }, ...chips), msg),
        h("div", { class: "step" }, h("h3", {}, "How chatty should I be?"), h("p", {}, "Calm waits for big moves. Eager taps you sooner. Change it any time."), h("div", { class: "chips" }, ...presets)),
        h("div", { class: "step" }, h("h3", {}, "Link your account"), h("p", {}, "Optional. Sign in with your wallet to keep your settings on every computer."),
          h("button", { class: "b ghost", type: "button", onclick: () => finishWelcome("account", false) }, "Link account")),
        h("div", { class: "go" }, h("button", { class: "b acc", type: "button", onclick: () => finishWelcome("watchlist", true) }, "Start watching"), h("button", { class: "skip", type: "button", onclick: () => finishWelcome("alerts", true) }, "Skip for now")),
      ),
    )),
    saved,
  );
}

// ---- Boot -------------------------------------------------------------------
async function boot(): Promise<void> {
  const want = new URLSearchParams(location.search).get("tab");
  if (want) tab = want;
  else if (!localStorage.getItem("tomo.welcomed")) tab = "welcome";
  if (inTauri()) {
    await listen<string>("panel-tab", (e) => {
      tab = e.payload || tab;
      render();
    });
    await listen("auth-changed", () => tab === "account" && render());
  }
  render();
}
void boot();

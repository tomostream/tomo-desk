(function () {
  "use strict";
  var T = window.TomoApi;
  var root = document.getElementById("root");
  var CG = "https://www.coingecko.com/en/api?utm_source=tomo-desk&utm_medium=referral";

  // ---- tiny DOM helper (text only, nothing from the network goes through innerHTML) ----
  function h(tag, attrs) {
    var el = document.createElement(tag);
    if (attrs) for (var k in attrs) {
      var v = attrs[k];
      if (v == null || v === false) continue;
      if (k === "class") el.className = v;
      else if (k.slice(0, 2) === "on") el.addEventListener(k.slice(2), v);
      else if (k === "value") el.value = v;
      else if (k === "checked" || k === "disabled" || k === "selected") el[k] = !!v;
      else el.setAttribute(k, v === true ? "" : v);
    }
    for (var i = 2; i < arguments.length; i++) add(el, arguments[i]);
    return el;
  }
  function add(el, c) {
    if (c == null || c === false) return;
    if (Array.isArray(c)) c.forEach(function (x) { add(el, x); });
    else el.appendChild(typeof c === "string" || typeof c === "number" ? document.createTextNode(String(c)) : c);
  }
  function credit() { return h("a", { class: "cg", href: CG, target: "_blank", rel: "noopener" }, "Data by Coingecko API"); }

  var S = { me: null, settings: null, plans: null, health: null, tab: "profile", devices: null, saving: "", watchTokens: {} };

  var NEWS_CATS = [
    ["tokens", "Your tokens", "News about tokens on your watchlist. Always first in line."],
    ["solana", "Solana", "Solana and its main apps."],
    ["market", "Crypto market", "Bitcoin, Ethereum, ETFs and the wider market."],
    ["tech", "Tech and AI", "AI, chips and big tech."],
    ["macro", "US and macro", "Rates, inflation, tariffs and US policy."],
    ["stocks", "Stocks", "Stock market and company earnings."]
  ];
  var NEWS_DEFAULT = { enabled: true, categories: { tokens: true, solana: true, market: true, tech: true, macro: true, stocks: false }, gapMinutes: 45 };
  function newsOf(s) {
    var n = s.news || {};
    var c = n.categories || {};
    var out = { enabled: n.enabled !== false, categories: {}, gapMinutes: typeof n.gapMinutes === "number" ? n.gapMinutes : 45 };
    NEWS_CATS.forEach(function (k) { out.categories[k[0]] = typeof c[k[0]] === "boolean" ? c[k[0]] : NEWS_DEFAULT.categories[k[0]]; });
    return out;
  }

  var TABS = [
    ["profile", "Profile"], ["alerts", "Alerts"], ["watchlist", "Watchlist"], ["buy", "Quick buy"], ["devices", "Devices"], ["upgrade", "Upgrade"]
  ];

  // ---- boot ----
  function boot() {
    if (!T.signedIn) return renderSignIn();
    root.replaceChildren(h("p", { class: "lead" }, "Loading..."));
    Promise.all([T.api("GET", "/v1/me"), T.api("GET", "/v1/settings"), T.api("GET", "/v1/plans"), T.raw("GET", "/v1/health")]).then(function (r) {
      if (!r[0].signedIn) throw new Error("signed_out");
      S.me = r[0]; S.settings = r[1].settings; S.plans = r[2]; S.health = r[3];
      var t = (location.hash || "").slice(1);
      if (TABS.some(function (x) { return x[0] === t; })) S.tab = t;
      render();
    }).catch(function (e) {
      if (!T.signedIn || e.message === "signed_out") return renderSignIn();
      root.replaceChildren(h("div", { class: "panel" }, h("h2", null, "Could not load"), h("p", null, T.explain(e)), h("button", { class: "btn pri", onclick: boot }, "Try again")));
    });
  }

  // ---- signed out ----
  function renderSignIn(msg) {
    var status = h("p", { class: "status err", role: "status", "aria-live": "polite" }, msg || "");
    function go(id) {
      status.className = "status";
      status.textContent = "Waiting for your wallet...";
      T.signIn(id, "Dashboard").then(function () { status.textContent = ""; boot(); }).catch(function (e) {
        status.className = "status err";
        if (e.code === "no_wallet") {
          status.textContent = "";
          status.append(document.createTextNode((e.wallet ? e.wallet.name : "That wallet") + " was not found in this browser. "));
          if (e.wallet && e.wallet.url) status.append(h("a", { href: e.wallet.url, target: "_blank", rel: "noopener" }, "Install " + e.wallet.name));
        } else status.textContent = T.explain(e);
      });
    }
    var other = T.wallets.other.get() && !T.wallets.phantom.get() && !T.wallets.solflare.get();
    root.replaceChildren(h("div", { class: "signin" },
      h("h1", null, "Sign in"),
      h("p", { class: "lead" }, "Connect your Solana wallet and sign one message. Signing is free. It does not send a transaction, and Tomo never sees your keys."),
      h("div", { class: "wallets" },
        h("button", { class: "btn pri", onclick: function () { go("phantom"); } }, "Phantom"),
        h("button", { class: "btn pri", onclick: function () { go("solflare"); } }, "Solflare"),
        other ? h("button", { class: "btn pri", onclick: function () { go("other"); } }, "Browser wallet") : null),
      status,
      h("p", { class: "fine" }, "Your wallet address is your account. There is no password and no email.")));
  }

  // ---- shell ----
  function render() {
    var nav = h("nav", { class: "dtabs", "aria-label": "Dashboard" }, TABS.map(function (t) {
      return h("a", { href: "#" + t[0], class: S.tab === t[0] ? "cur" : "", "aria-current": S.tab === t[0] ? "page" : null, onclick: function (e) { e.preventDefault(); go(t[0]); } }, t[1]);
    }));
    var view = ({ profile: vProfile, alerts: vAlerts, watchlist: vWatch, buy: vBuy, devices: vDevices, upgrade: vUpgrade })[S.tab]();
    root.replaceChildren(h("div", { class: "dgrid" }, h("aside", { class: "dside" }, nav, h("div", { class: "savestate", id: "saveState", role: "status", "aria-live": "polite" }, S.saving)), h("section", { class: "dmain" }, view)));
  }
  function go(tab) { S.tab = tab; history.replaceState(null, "", "#" + tab); render(); window.scrollTo(0, 0); }
  function isPro() { return S.me && S.me.tier === "pro"; }
  function lim() { return S.me.limits; }
  function proTag() { return h("span", { class: "pill" }, "Pro"); }
  function setSaving(t) { S.saving = t; var el = document.getElementById("saveState"); if (el) el.textContent = t; }

  // ---- settings autosave ----
  var saveTimer = null, saveSeq = 0;
  function change(fn, rerender) {
    fn(S.settings);
    setSaving("Saving...");
    clearTimeout(saveTimer);
    saveTimer = setTimeout(save, 500);
    if (rerender) render();
  }
  function save() {
    var seq = ++saveSeq;
    T.api("PUT", "/v1/settings", { settings: S.settings }).then(function (r) {
      if (seq !== saveSeq) return;
      S.settings = r.settings;
      setSaving("Saved. Tomo picks it up within a minute.");
    }).catch(function (e) { setSaving("Not saved. " + T.explain(e)); });
  }

  // ---- form pieces ----
  function field(label, control, hint) { return h("label", { class: "field" }, h("span", { class: "fl" }, label), control, hint ? h("span", { class: "hint" }, hint) : null); }
  function numInput(v, min, max, step, on, dis) {
    return h("input", { type: "number", value: v, min: min, max: max, step: step, disabled: dis, onchange: function (e) {
      var n = Number(e.target.value); if (!isFinite(n)) return;
      n = Math.min(max, Math.max(min, n)); e.target.value = n; on(n);
    } });
  }
  function toggle(label, hint, on, set, dis) {
    return h("label", { class: "toggle" + (dis ? " off" : "") }, h("input", { type: "checkbox", checked: on, disabled: dis, onchange: function (e) { set(e.target.checked); } }), h("span", { class: "tbox", "aria-hidden": "true" }), h("span", { class: "tl" }, label, hint ? h("small", null, hint) : null));
  }
  function usd(n) { return n >= 1e6 ? "$" + (n / 1e6) + "M" : n >= 1e3 ? "$" + (n / 1e3) + "K" : "$" + n; }
  function money(n) {
    if (n == null) return "n/a";
    if (n >= 1) return "$" + n.toLocaleString(undefined, { maximumFractionDigits: 2 });
    return "$" + n.toPrecision(3);
  }
  function pct(n) { return (n >= 0 ? "+" : "") + n.toFixed(1) + "%"; }

  // ---- news balloons ----
  function vNews(s) {
    var n = newsOf(s);
    s.news = n;
    return h("div", { class: "panel", id: "newsPanel" }, h("h2", null, "News"),
      h("p", { class: "hint" }, "Tomo pops up a headline now and then. News about your own tokens comes first and ignores the gap below."),
      toggle("News balloons", "Turn all headline balloons on or off.", n.enabled, function (on) { change(function (x) { x.news = newsOf(x); x.news.enabled = on; }, true); }),
      h("div", { class: "newscats" }, NEWS_CATS.map(function (k) {
        return toggle(k[1], k[2], n.categories[k[0]], function (on) { change(function (x) { x.news = newsOf(x); x.news.categories[k[0]] = on; }); }, !n.enabled);
      })),
      h("div", { class: "row2" }, field("Minutes between other headlines", numInput(n.gapMinutes, 30, 240, 5, function (v) { change(function (x) { x.news = newsOf(x); x.news.gapMinutes = v; }); }, !n.enabled), "At least 30 and at most 240. The default is 45.")),
      h("p", { class: "hint" }, "News from CoinGecko. ", credit()));
  }

  // ---- profile ----
  function vProfile() {
    var m = S.me, l = lim();
    var until = m.proUntil && m.proUntil > Date.now() ? new Date(m.proUntil).toLocaleDateString(undefined, { year: "numeric", month: "long", day: "numeric" }) : null;
    return h("div", null,
      h("h1", null, "Profile"),
      h("div", { class: "panel prof" },
        h("div", { class: "who" },
          h("code", { class: "addr", title: m.wallet }, T.short(m.wallet)),
          h("button", { class: "btn ghost sm", onclick: function (e) { navigator.clipboard && navigator.clipboard.writeText(m.wallet).then(function () { e.target.textContent = "Copied"; setTimeout(function () { e.target.textContent = "Copy address"; }, 1500); }); } }, "Copy address")),
        h("div", { class: "plan-line" }, h("span", { class: "badge " + (m.paymentsEnabled ? m.tier : "early") }, m.paymentsEnabled ? (m.tier === "pro" ? "Pro" : "Free") : "Early access"), m.paymentsEnabled ? (until ? h("span", null, "Active until " + until) : h("span", null, "Free plan")) : h("span", null, "Every feature is open to you.")),
        isPro() ? null : h("button", { class: "btn pri", onclick: function () { go("upgrade"); } }, "Upgrade to Pro")),
      h("div", { class: "panel" },
        h("h2", null, S.me.paymentsEnabled ? "What your plan includes" : "What you get"),
        h("dl", { class: "facts" },
          fact("Watchlist", "Up to " + l.watchlist + " tokens"),
          fact("Alert timing", l.delayMinutes ? "About " + l.delayMinutes + " minutes behind live" : "Live"),
          fact("Alert types", l.signalTypes.length + " of 5"),
          fact("Chat questions", l.chatPerDay + " a day"),
          fact("Quiet hour windows", String(l.quietWindows)),
          fact("Fastest alert gap", l.minGapMinutes + " minutes"),
          fact("Sensitivity presets", l.presets.length === 3 ? "Calm, Balanced, Eager" : "Balanced"))),
      h("div", { class: "panel" }, h("h2", null, "Sign out"), h("p", null, "This signs out this browser only. Your devices stay linked."),
        h("button", { class: "btn ghost", onclick: function () { T.signOut().then(function () { S = { me: null, settings: null, plans: null, health: null, tab: "profile", devices: null, saving: "", watchTokens: {} }; renderSignIn(); }); } }, "Sign out of the dashboard")));
  }
  function fact(k, v) { return h("div", null, h("dt", null, k), h("dd", null, v)); }

  // ---- alerts ----
  var TYPE_LABEL = { volume_spike: ["Volume spike", "Trading volume jumps well above normal."], price_move: ["Price move", "The price moves fast in an hour."], new_pool: ["New pool", "A fresh pool opens with real liquidity."], liquidity_drop: ["Liquidity drop", "A pool loses a large share of its liquidity."], risk_flag: ["Risk flag", "A token on your list picks up a warning."] };
  var PRESET = { calm: ["Calm", "5x volume and a 25% move"], balanced: ["Balanced", "3x volume and a 15% move"], eager: ["Eager", "2x volume and an 8% move"] };
  var DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

  function vAlerts() {
    var s = S.settings, l = lim();
    var presets = h("div", { class: "cards3", role: "radiogroup", "aria-label": "Sensitivity" }, ["calm", "balanced", "eager"].map(function (p) {
      var ok = l.presets.indexOf(p) > -1;
      return h("label", { class: "opt" + (s.preset === p ? " on" : "") + (ok ? "" : " off") },
        h("input", { type: "radio", name: "preset", checked: s.preset === p, disabled: !ok, onchange: function () { change(function (x) { x.preset = p; }, true); } }),
        h("b", null, PRESET[p][0], ok ? null : proTag()), h("span", null, PRESET[p][1]));
    }));
    var types = h("div", { class: "checks" }, Object.keys(TYPE_LABEL).map(function (t) {
      var ok = l.signalTypes.indexOf(t) > -1;
      return toggle(TYPE_LABEL[t][0], TYPE_LABEL[t][1] + (ok ? "" : " Pro only."), s.alertTypes.indexOf(t) > -1 && ok, function (on) {
        change(function (x) { var set = x.alertTypes.filter(function (y) { return y !== t; }); if (on) set.push(t); x.alertTypes = set.length ? set : [t]; }, true);
      }, !ok);
    }));
    var windows = h("div", { class: "wins" }, s.quietWindows.map(function (w, i) {
      return h("div", { class: "win" },
        h("div", { class: "times" },
          field("From", h("input", { type: "time", value: w.start, onchange: function (e) { if (e.target.value) change(function (x) { x.quietWindows[i].start = e.target.value; }); } })),
          field("Until", h("input", { type: "time", value: w.end, onchange: function (e) { if (e.target.value) change(function (x) { x.quietWindows[i].end = e.target.value; }); } }))),
        h("div", { class: "days", role: "group", "aria-label": "Days" }, DAYS.map(function (d, di) {
          var on = w.days.indexOf(di) > -1;
          return h("button", { type: "button", class: "dchip" + (on ? " on" : ""), "aria-pressed": on, onclick: function () { change(function (x) { var dd = x.quietWindows[i].days; x.quietWindows[i].days = dd.indexOf(di) > -1 ? dd.filter(function (y) { return y !== di; }) : dd.concat(di).sort(); }, true); } }, d);
        })),
        h("button", { type: "button", class: "btn ghost sm", onclick: function () { change(function (x) { x.quietWindows.splice(i, 1); }, true); } }, "Remove"));
    }));
    var canAdd = s.quietWindows.length < l.quietWindows;
    var addBtn = h("button", { type: "button", class: "btn ghost sm", disabled: !canAdd, onclick: function () { change(function (x) { x.quietWindows.push({ start: "13:00", end: "14:00", days: [0, 1, 2, 3, 4, 5, 6] }); }, true); } }, "Add quiet hours");

    var liq, cap;
    if (l.customFilters) {
      liq = numInput(s.minLiquidityUsd, 0, 1e9, 10000, function (n) { change(function (x) { x.minLiquidityUsd = n; }); });
      cap = numInput(s.minMarketCapUsd, 0, 1e12, 100000, function (n) { change(function (x) { x.minMarketCapUsd = n; }); });
    } else {
      liq = h("select", { onchange: function (e) { change(function (x) { x.minLiquidityUsd = Number(e.target.value); }); } }, [100000, 250000, 1000000].map(function (v) { return h("option", { value: v, selected: s.minLiquidityUsd === v }, usd(v)); }));
      cap = h("select", { onchange: function (e) { change(function (x) { x.minMarketCapUsd = Number(e.target.value); }); } }, [0, 1000000, 10000000].map(function (v) { return h("option", { value: v, selected: s.minMarketCapUsd === v }, v ? usd(v) : "No minimum"); }));
    }
    return h("div", null,
      h("h1", null, "Alerts"),
      h("div", { class: "panel" }, h("h2", null, "Sensitivity"), presets),
      h("div", { class: "panel" }, h("h2", null, "What Tomo watches for"), types),
      h("div", { class: "panel" }, h("h2", null, "How often"),
        h("div", { class: "row2" },
          field("Minutes between balloons", numInput(s.gapMinutes, l.minGapMinutes, 240, 1, function (n) { change(function (x) { x.gapMinutes = n; }); }), "At least " + l.minGapMinutes + " minutes on your plan."),
          field("Most balloons per hour", numInput(s.maxPerHour, 1, 4, 1, function (n) { change(function (x) { x.maxPerHour = n; }); }))),
        toggle("Stay quiet over fullscreen apps", "No balloons during games, video calls or presentations.", s.muteFullscreen, function (on) { change(function (x) { x.muteFullscreen = on; }); })),
      h("div", { class: "panel" }, h("h2", null, "Quiet hours"), h("p", { class: "hint" }, "Times use the clock of the computer running Tomo."), windows, addBtn,
        canAdd ? null : h("p", { class: "hint" }, isPro() ? "You have the most windows your plan allows." : "Free includes " + l.quietWindows + " window. Pro includes 4.")),
      h("div", { class: "panel" }, h("h2", null, "Filters", l.customFilters ? null : proTag()),
        h("div", { class: "row2" }, field("Minimum liquidity", liq, "Tokens with less liquidity are skipped."), field("Minimum market cap", cap)),
        l.customFilters ? null : h("p", { class: "hint" }, "Free offers fixed steps. Pro lets you type any value.")),
      vNews(s),
      h("div", { class: "panel" }, h("h2", null, "Tomo"),
        field("Personality", h("select", { onchange: function (e) { change(function (x) { x.personality = e.target.value; }); } }, [["cheerful", "Cheerful"], ["calm", "Calm"], ["dry", "Dry"]].map(function (o) { return h("option", { value: o[0], selected: s.personality === o[0] }, o[1]); }))),
        toggle("React to the market", "Cheers on green days, sulks on red ones.", s.moodReactions, function (on) { change(function (x) { x.moodReactions = on; }); }),
        toggle("Voice", "Reads balloons aloud on supported systems.", s.voice, function (on) { change(function (x) { x.voice = on; }); })));
  }

  // ---- watchlist ----
  function vWatch() {
    var s = S.settings, l = lim();
    var out = h("div", { class: "found", "aria-live": "polite" });
    var q = h("input", { type: "search", placeholder: "Token name, ticker or address", autocomplete: "off", "aria-label": "Search tokens" });
    var form = h("form", { class: "search", onsubmit: function (e) {
      e.preventDefault();
      var v = q.value.trim(); if (!v) return;
      out.replaceChildren(h("p", { class: "hint" }, "Searching..."));
      T.api("GET", "/v1/search?q=" + encodeURIComponent(v)).then(function (r) {
        var t = r.token; var has = s.watchlist.indexOf(t.mint) > -1; var full = s.watchlist.length >= l.watchlist;
        out.replaceChildren(h("div", { class: "trow" }, tokBody(t), h("button", { class: "btn pri sm", disabled: has || full, onclick: function () { S.watchTokens[t.mint] = t; change(function (x) { x.watchlist.push(t.mint); }, true); } }, has ? "On your list" : full ? "List is full" : "Add")), credit());
      }).catch(function (er) { out.replaceChildren(h("p", { class: "status err" }, T.explain(er))); });
    } }, q, h("button", { class: "btn pri", type: "submit" }, "Search"));

    var list = h("div", { class: "wl" });
    if (!s.watchlist.length) list.append(h("p", { class: "hint" }, "Nothing here yet. Search for a token to add it."));
    else {
      var missing = s.watchlist.filter(function (m) { return !S.watchTokens[m]; });
      s.watchlist.forEach(function (m) {
        var t = S.watchTokens[m];
        list.append(h("div", { class: "trow", "data-mint": m }, t ? tokBody(t) : h("div", { class: "tb" }, h("b", null, T.short(m)), h("span", { class: "hint" }, "Loading...")),
          h("button", { class: "btn ghost sm", onclick: function () { change(function (x) { x.watchlist = x.watchlist.filter(function (y) { return y !== m; }); }, true); } }, "Remove")));
      });
      if (missing.length) T.api("GET", "/v1/watchlist?mints=" + missing.join(",")).then(function (r) {
        (r.tokens || []).forEach(function (t) { S.watchTokens[t.mint] = t; });
        if (S.tab === "watchlist" && document.querySelector(".wl")) { var y = window.scrollY; render(); window.scrollTo(0, y); }
      }).catch(function () {});
    }
    return h("div", null,
      h("h1", null, "Watchlist"),
      h("div", { class: "panel" }, h("h2", null, "Add a token"), form, out),
      h("div", { class: "panel" }, h("h2", null, "Your list ", h("span", { class: "count" }, s.watchlist.length + " of " + l.watchlist)), list, s.watchlist.length ? credit() : null,
        isPro() || s.watchlist.length < l.watchlist ? null : h("p", { class: "hint" }, "Pro watches up to 50 tokens.")));
  }
  function tokBody(t) {
    var up = t.change24hPct >= 0;
    return h("div", { class: "tb" }, h("b", null, t.symbol), h("span", { class: "tn" }, t.name),
      h("span", { class: "tp" }, money(t.priceUsd), " ", h("em", { class: up ? "up" : "dn" }, t.change24hPct == null ? "" : pct(t.change24hPct) + " 24h")),
      h("span", { class: "hint" }, "Liquidity " + (t.liquidityUsd != null ? usd(Math.round(t.liquidityUsd / 1000) * 1000) : "n/a")));
  }

  // ---- quick buy ----
  function vBuy() {
    var q = S.settings.quickBuy;
    return h("div", null,
      h("h1", null, "Quick buy"),
      h("div", { class: "panel" },
        h("p", null, "The Buy button on a balloon quotes a Jupiter route in Tomo. You connect a wallet once, then approve each trade in your browser or by scanning a QR with Phantom on your phone. Tomo never holds a key."),
        h("div", { class: "row3" },
          field("Default amount (SOL)", numInput(q.amountSol, 0.001, 100, 0.01, function (n) { change(function (x) { x.quickBuy.amountSol = n; }, true); }), "Shown on the Buy button."),
          field("Slippage (%)", numInput(q.slippageBps / 100, 0.1, 5, 0.1, function (n) { change(function (x) { x.quickBuy.slippageBps = Math.round(n * 100); }); }), "Used on the quote Tomo shows you. You still confirm the exact value in your wallet."),
          field("Maximum per trade (SOL)", numInput(q.maxPerTradeSol, 0.001, 1000, 0.1, function (n) { change(function (x) { x.quickBuy.maxPerTradeSol = n; }, true); }), "Tomo warns you above this.")),
        q.amountSol > q.maxPerTradeSol ? h("p", { class: "status err" }, "Your default amount is above your maximum. Tomo will warn before building a swap.") : null));
  }

  // ---- devices ----
  function vDevices() {
    var wrap = h("div", null, h("h1", null, "Devices"));
    var list = h("div", { class: "panel" }, h("h2", null, "Signed in on"), h("p", { class: "hint" }, "Loading..."));
    var link = h("div", { class: "panel" }, h("h2", null, "Link Tomo Desk on this computer"),
      h("p", null, "Install Tomo Desk, then press the button to open it with a one-time code. You can also use Link account inside the app and enter its code on the ", h("a", { href: "/link/" }, "link page"), "."));
    var codeOut = h("div", { class: "codeout", "aria-live": "polite" });
    link.append(h("button", { class: "btn pri", onclick: function (e) {
      e.target.disabled = true;
      T.api("POST", "/v1/pair/issue").then(function (r) {
        var until = Date.now() + r.expiresIn * 1000;
        var left = h("span", null);
        codeOut.replaceChildren(h("div", { class: "code" }, r.code), h("a", { class: "btn pri", href: r.deepLink }, "Open Tomo Desk"), h("p", { class: "hint" }, "Works once. Expires in ", left, "."));
        (function tick() { var s = Math.max(0, Math.round((until - Date.now()) / 1000)); left.textContent = Math.floor(s / 60) + ":" + String(s % 60).padStart(2, "0"); if (s > 0 && left.isConnected) setTimeout(tick, 1000); else if (s === 0) codeOut.replaceChildren(h("p", { class: "hint" }, "That code expired. Make a new one.")); })();
      }).catch(function (er) { codeOut.replaceChildren(h("p", { class: "status err" }, T.explain(er))); }).then(function () { e.target.disabled = false; });
    } }, "Make a link code"), codeOut);
    wrap.append(list, link);
    function load() {
      T.api("GET", "/v1/devices").then(function (r) {
        S.devices = r.devices;
        var rows = r.devices.map(function (d) {
          return h("div", { class: "dev" }, h("div", { class: "tb" }, h("b", null, d.name || "Unnamed device", d.current ? h("span", { class: "pill mint" }, "This browser") : null),
            h("span", { class: "hint" }, "Last seen " + ago(d.lastSeen))),
            h("button", { class: "btn ghost sm", onclick: function (e) {
              e.target.disabled = true;
              T.api("DELETE", "/v1/devices/" + encodeURIComponent(d.id)).then(function () {
                if (d.current) return T.signOut().then(function () { renderSignIn(); });
                load();
              }).catch(function () { e.target.disabled = false; });
            } }, "Sign out"));
        });
        list.replaceChildren(h("h2", null, "Signed in on"));
        if (rows.length) rows.forEach(function (r) { list.append(r); }); else list.append(h("p", { class: "hint" }, "No devices yet."));
      }).catch(function (er) { list.replaceChildren(h("h2", null, "Signed in on"), h("p", { class: "status err" }, T.explain(er))); });
    }
    load();
    return wrap;
  }
  function ago(t) {
    var s = Math.max(0, Math.round((Date.now() - t) / 1000));
    if (s < 90) return "just now";
    if (s < 3600) return Math.round(s / 60) + " minutes ago";
    if (s < 86400) return Math.round(s / 3600) + " hours ago";
    return Math.round(s / 86400) + " days ago";
  }

  // ---- upgrade ----
  var upState = { plan: "12m", cur: "USDC", inv: null, timer: null };
  function vUpgrade() { return S.me.paymentsEnabled ? vUpgradePay() : vUpgradeSoon(); }
  function vUpgradePay() {
    var billing = S.health && S.health.billing;
    var wrap = h("div", null, h("h1", null, isPro() ? "Your plan" : "Upgrade to Pro"));
    if (isPro()) wrap.append(h("div", { class: "panel" }, h("p", null, "Pro is active until " + new Date(S.me.proUntil).toLocaleDateString(undefined, { year: "numeric", month: "long", day: "numeric" }) + ". Paying again adds time on top of what you have left.")));
    var plans = S.plans.plans;
    var cards = h("div", { class: "cards3", role: "radiogroup", "aria-label": "Plan length" }, plans.map(function (p) {
      var per = p.id === "12m" ? "$5 a month" : p.id === "3m" ? "$6.33 a month" : "$7 a month";
      return h("label", { class: "opt" + (upState.plan === p.id ? " on" : "") },
        h("input", { type: "radio", name: "plan", checked: upState.plan === p.id, onchange: function () { upState.plan = p.id; render(); } }),
        h("b", null, p.label), h("span", { class: "big" }, "$" + p.usd), h("span", null, per));
    }));
    var curs = h("div", { class: "seg", role: "radiogroup", "aria-label": "Pay with" }, ["USDC", "SOL"].map(function (c) {
      return h("button", { type: "button", class: upState.cur === c ? "on" : "", "aria-pressed": upState.cur === c, onclick: function () { upState.cur = c; render(); } }, c);
    }));
    var out = h("div", { class: "invoice", "aria-live": "polite" });
    var pay = h("button", { class: "btn pri", disabled: !billing, onclick: function (e) {
      e.target.disabled = true;
      T.api("POST", "/v1/billing/invoice", { plan: upState.plan, currency: upState.cur }).then(function (r) { upState.inv = r.invoice; showInvoice(out); }).catch(function (er) { out.replaceChildren(h("p", { class: "status err" }, T.explain(er))); }).then(function () { e.target.disabled = !billing; });
    } }, "Get payment details");
    wrap.append(h("div", { class: "panel" },
      h("h2", null, "Pro includes"),
      h("ul", { class: "incl" }, ["Live alerts, no 20 minute wait", "Up to 50 tokens on your watchlist", "All five alert types and risk flags", "Your own filters, all three presets and 4 quiet windows", "100 chat questions a day"].map(function (x) { return h("li", null, x); }))),
      h("div", { class: "panel" }, h("h2", null, "Choose a length"), cards, h("h2", { class: "sp" }, "Pay with"), curs,
        h("p", { class: "hint" }, "Paid once, no auto-renew. Payments settle on Solana and the Worker checks them on chain."),
        billing ? null : h("p", { class: "note" }, "Payments are not switched on yet. Check back soon."),
        pay, out));
    if (upState.inv) showInvoice(out);
    return wrap;
  }
  function vUpgradeSoon() {
    var feats = ["Live alerts, no 20 minute wait", "Up to 50 tokens on your watchlist", "All five alert types and risk flags", "Your own filters, all three presets and 4 quiet windows", "100 chat questions a day"];
    return h("div", null,
      h("h1", null, "Pro"),
      h("div", { class: "panel" },
        h("div", { class: "soon-card" },
          h("div", { class: "soon-hd" }, h("h2", null, "Tomo Pro"), h("div", { class: "soon-price" }, h("b", null, "$7"), h("span", null, "a month, or $60 a year"))),
          h("ul", { class: "incl" }, feats.map(function (x) { return h("li", null, x); })),
          h("button", { type: "button", class: "btn pri soon", disabled: true, "aria-disabled": "true" }, "Pro coming soon"),
          h("p", { class: "hint" }, "Pro is announced and not on sale yet. Every feature is open to you during early access, with fair-use limits."))));
  }
  function showInvoice(out) {
    var inv = upState.inv;
    clearTimeout(upState.timer);
    var amt = inv.amount.toLocaleString(undefined, { maximumFractionDigits: 6 }) + " " + inv.currency;
    if (inv.status === "paid") {
      out.replaceChildren(h("div", { class: "done" }, h("h3", null, "Payment received"), h("p", null, "Pro is on. It can take a moment to show in the app.")));
      return;
    }
    if (inv.status === "expired") {
      out.replaceChildren(h("p", { class: "status err" }, "This invoice expired before a payment arrived. Get new payment details to try again."));
      return;
    }
    var canvas = h("canvas", { class: "qr", width: 220, height: 220, role: "img", "aria-label": "Solana Pay QR code for " + amt });
    drawQr(canvas, inv.solanaPay);
    var left = h("span", null);
    out.replaceChildren(h("div", { class: "inv" },
      canvas,
      h("div", { class: "invtx" },
        h("div", { class: "amt" }, amt),
        h("p", { class: "hint" }, "About $" + inv.amountUsd + " for " + (S.plans.plans.filter(function (p) { return p.id === inv.plan; })[0] || {}).label + "."),
        h("a", { class: "btn pri", href: inv.solanaPay }, "Open in wallet"),
        h("p", { class: "hint" }, "Scan with a Solana Pay wallet, or press the button. Pay from the link so Tomo can match the payment."),
        h("p", { class: "hint" }, "Sending to ", h("code", null, T.short(inv.treasury)), ". Quote holds for ", left, "."),
        h("p", { class: "status", id: "invStatus" }, "Waiting for payment..."))));
    (function tick() { var s = Math.max(0, Math.round((inv.expiresAt - Date.now()) / 1000)); left.textContent = Math.floor(s / 60) + ":" + String(s % 60).padStart(2, "0"); if (s > 0 && left.isConnected) setTimeout(tick, 1000); })();
    (function poll() {
      T.api("GET", "/v1/billing/invoice/" + encodeURIComponent(inv.id)).then(function (r) {
        upState.inv = r.invoice;
        if (r.invoice.status !== "pending") {
          if (r.invoice.status === "paid") { S.me.tier = "pro"; S.me.proUntil = r.proUntil; T.api("GET", "/v1/me").then(function (m) { S.me = m; }).catch(function () {}); }
          if (S.tab === "upgrade" && out.isConnected) showInvoice(out);
          return;
        }
        if (S.tab === "upgrade" && out.isConnected) upState.timer = setTimeout(poll, 4000);
      }).catch(function () { if (out.isConnected) upState.timer = setTimeout(poll, 8000); });
    })();
  }
  function drawQr(canvas, text) {
    try {
      var qr = qrcode(0, "M"); qr.addData(text); qr.make();
      var n = qr.getModuleCount(), px = Math.floor(canvas.width / (n + 4)), off = Math.floor((canvas.width - px * n) / 2);
      var c = canvas.getContext("2d"); c.fillStyle = "#fff"; c.fillRect(0, 0, canvas.width, canvas.height); c.fillStyle = "#142320";
      for (var r = 0; r < n; r++) for (var k = 0; k < n; k++) if (qr.isDark(r, k)) c.fillRect(off + k * px, off + r * px, px, px);
    } catch (e) { /* the link button still works */ }
  }

  window.addEventListener("hashchange", function () {
    var t = location.hash.slice(1);
    if (S.me && t !== S.tab && TABS.some(function (x) { return x[0] === t; })) { S.tab = t; render(); }
  });
  boot();
})();

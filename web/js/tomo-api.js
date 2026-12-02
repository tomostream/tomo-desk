// Shared by the dashboard (/app) and the link page (/link): API client, session and wallet sign-in.
(function () {
  "use strict";
  var API = ((window.TOMO_DESK && window.TOMO_DESK.api) || "").replace(/\/$/, "");
  var KEY = "tomo.session.v1";

  function load() { try { return JSON.parse(localStorage.getItem(KEY)) || null; } catch (e) { return null; } }
  function store(s) {
    if (s) localStorage.setItem(KEY, JSON.stringify(s)); else localStorage.removeItem(KEY);
    try { window.dispatchEvent(new Event("tomo-session")); } catch (e) {}
  }

  var session = load();
  var refreshing = null;

  function raw(method, path, body, token) {
    var headers = {};
    if (body !== undefined) headers["content-type"] = "application/json";
    if (token) headers.authorization = "Bearer " + token;
    return fetch(API + path, { method: method, headers: headers, body: body === undefined ? undefined : JSON.stringify(body) }).then(function (res) {
      return res.json().catch(function () { return {}; }).then(function (data) {
        if (!res.ok) { var e = new Error(data.error || "request_failed"); e.status = res.status; e.code = data.error || "request_failed"; throw e; }
        return data;
      });
    });
  }

  function setTokens(tokens, wallet) {
    session = { access: tokens.access, refresh: tokens.refresh, exp: Date.now() + tokens.expiresIn * 1000 - 30000, wallet: wallet || (session && session.wallet) || "" };
    store(session);
  }

  function refresh() {
    if (!session) return Promise.reject(new Error("signed_out"));
    if (!refreshing) {
      refreshing = raw("POST", "/v1/auth/refresh", { refresh: session.refresh }).then(function (r) { setTokens(r.tokens); }).catch(function (e) {
        if (e.status === 401 || e.status === 400) { session = null; store(null); }
        throw e;
      }).then(function (v) { refreshing = null; return v; }, function (e) { refreshing = null; throw e; });
    }
    return refreshing;
  }

  function api(method, path, body) {
    if (!session) return raw(method, path, body);
    var go = function () { return raw(method, path, body, session && session.access); };
    var ready = session.exp < Date.now() ? refresh() : Promise.resolve();
    return ready.then(go).catch(function (e) {
      if (e.status === 401 && session) return refresh().then(go);
      throw e;
    });
  }

  var WALLETS = {
    phantom: { name: "Phantom", url: "https://phantom.app/download", get: function () { return window.phantom && window.phantom.solana && window.phantom.solana.isPhantom ? window.phantom.solana : (window.solana && window.solana.isPhantom ? window.solana : null); } },
    solflare: { name: "Solflare", url: "https://solflare.com/download", get: function () { return window.solflare && window.solflare.isSolflare ? window.solflare : null; } },
    other: { name: "Other wallet", url: "", get: function () { return window.solana && typeof window.solana.signMessage === "function" ? window.solana : null; } }
  };

  function b64(bytes) { var s = ""; for (var i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]); return btoa(s); }

  /** Connect the chosen wallet, sign a SIWS message (free, no transaction) and store the session. */
  function signIn(walletId, deviceName) {
    var w = WALLETS[walletId];
    var p = w && w.get();
    if (!p) { var e = new Error("no_wallet"); e.code = "no_wallet"; e.wallet = w; return Promise.reject(e); }
    var address;
    return p.connect().then(function (c) {
      address = String(c && c.publicKey ? c.publicKey : p.publicKey);
      return raw("GET", "/v1/auth/nonce?address=" + encodeURIComponent(address));
    }).then(function (n) {
      return p.signMessage(new TextEncoder().encode(n.message), "utf8").then(function (signed) {
        return raw("POST", "/v1/auth/siws", { address: address, message: n.message, signature: b64(signed.signature || signed), deviceName: deviceName || "Dashboard" });
      });
    }).then(function (r) { setTokens(r.tokens, address); return session; });
  }

  function signOut() {
    var done = session ? raw("POST", "/v1/auth/logout", undefined, session.access).catch(function () {}) : Promise.resolve();
    return done.then(function () { session = null; store(null); });
  }

  function short(a) { return a ? a.slice(0, 4) + "..." + a.slice(-4) : ""; }

  var MESSAGES = {
    code_not_found: "That code was not found. Check the app for the current one.",
    bad_code: "That code is not valid. Check the app for the current one.",
    code_used: "That code was already used. Ask the app for a new one.",
    code_expired: "That code has expired. Ask the app for a new one.",
    nonce_invalid: "The sign-in request expired. Try again.",
    bad_signature: "The wallet signature did not verify. Try again.",
    pro_required: "That needs Pro.",
    billing_not_configured: "Payments are not switched on yet.",
    rate_limited: "Too many requests. Wait a moment and try again.",
    upstream_unreachable: "The data service is not answering. Try again in a minute.",
    not_found: "Nothing found for that."
  };
  function explain(e) {
    var m = e && (e.code || e.message);
    if (MESSAGES[m]) return MESSAGES[m];
    if (e && /reject|denied|cancel|declin/i.test(String(e.message))) return "Signing was cancelled.";
    return "Something went wrong. Try again.";
  }

  window.TomoApi = {
    api: api, signIn: signIn, signOut: signOut, short: short, explain: explain, wallets: WALLETS,
    get session() { return session; },
    get signedIn() { return !!session; },
    raw: raw
  };
})();

(function () {
  const cfg = window.TOMO_DESK || {};
  const API = String(cfg.api || "https://tomo-desk-api.gooddevweb3.workers.dev").replace(/\/$/, "");
  const params = new URLSearchParams(location.search);
  const sid = params.get("s") || "";
  const token = params.get("t") || "";
  const root = document.getElementById("root");

  function el(tag, attrs, kids) {
    const n = document.createElement(tag);
    if (attrs) for (const [k, v] of Object.entries(attrs)) {
      if (v == null || v === false) continue;
      if (k === "class") n.className = v;
      else if (k.slice(0, 2) === "on" && typeof v === "function") n.addEventListener(k.slice(2).toLowerCase(), v);
      else if (k === "text") n.textContent = v;
      else n.setAttribute(k, String(v));
    }
    (kids || []).forEach((c) => { if (c) n.append(c); });
    return n;
  }

  async function api(path, body) {
    const r = await fetch(API + path, {
      method: body ? "POST" : "GET",
      headers: body ? { "content-type": "application/json" } : undefined,
      body: body ? JSON.stringify(body) : undefined,
    });
    const data = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(data.message || data.error || "Something went wrong.");
    return data;
  }

  function wallets() {
    const found = [];
    const phantom = (window.phantom && window.phantom.solana) || (window.solana && window.solana.isPhantom ? window.solana : null);
    const solflare = window.solflare || null;
    const backpack = window.backpack || null;
    if (phantom) found.push({ name: "Phantom", provider: phantom });
    if (solflare && solflare !== phantom) found.push({ name: "Solflare", provider: solflare });
    if (backpack && backpack !== phantom && backpack !== solflare) found.push({ name: "Backpack", provider: backpack });
    if (window.solana && !found.some((w) => w.provider === window.solana)) found.push({ name: "Browser wallet", provider: window.solana });
    return found;
  }

  function bytesToB64(bytes) {
    let bin = "";
    const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    for (let i = 0; i < arr.length; i++) bin += String.fromCharCode(arr[i]);
    return btoa(bin);
  }

  async function signTx(provider, b64) {
    const mod = await import("https://esm.sh/@solana/web3.js@1.98.4");
    const raw = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
    const tx = mod.VersionedTransaction.deserialize(raw);
    const signed = await provider.signTransaction(tx);
    return bytesToB64(signed.serialize());
  }

  function appLink() {
    return "tomodesk://swap?s=" + encodeURIComponent(sid);
  }

  function backToApp(deepLink) {
    const href = deepLink || appLink();
    const a = el("a", { class: "btn ghost", href: href, text: "Back to Tomo Desk" });
    setTimeout(function () { try { location.href = href; } catch (e) { /* stay */ } }, 400);
    return a;
  }

  function formatUsd(n) {
    if (n == null || !isFinite(n)) return "";
    return n >= 1 ? "$" + n.toFixed(2) : "$" + n.toPrecision(3);
  }

  function draw(state, msg, err) {
    root.innerHTML = "";
    const title = el("h1", { text: state.kind === "sign" ? "Approve this swap" : "Connect your wallet" });
    const lead = el("p", { class: "lead", text: msg || (state.kind === "sign"
      ? "Check the route, then approve in your wallet. Tomo never holds your key."
      : "Connect once. Tomo Desk will remember this address on your computer and ask you to approve each trade.") });
    root.append(title, lead);

    if (state.quote) {
      const q = state.quote;
      const usdIn = formatUsd(q.inUsd);
      const usdOut = formatUsd(q.outUsd);
      const card = el("div", { class: "connect-card" }, [
        el("h2", { text: "Quote" }),
        el("p", { class: "connect-quote", text: (q.inUi + " " + q.inSymbol + (usdIn ? "  " + usdIn : "") + "  \u2192  " + q.outUi + " " + q.outSymbol + (usdOut ? "  " + usdOut : "")) }),
        el("p", { class: "connect-meta", text: "Impact " + Math.abs(q.priceImpactPct).toFixed(2) + "% \u00b7 Slippage " + ((q.slippageBps || 0) / 100).toFixed(1) + "% \u00b7 " + ((q.route && q.route.length) ? q.route.join(" \u00b7 ") : "Jupiter") }),
      ]);
      root.append(card);
    }

    if (state.status === "connected") {
      const pk = String(state.pubkey || "");
      root.append(el("p", { class: "lead", text: "Wallet connected as " + pk.slice(0, 4) + "..." + pk.slice(-4) + ". You can go back to Tomo Desk." }));
      root.append(backToApp());
    } else if (state.status === "signed" || state.status === "executed") {
      root.append(el("p", { class: "lead", text: state.status === "executed" ? "The swap was sent. Check Tomo Desk for the Solscan link." : "Approved. Sending you back to Tomo Desk." }));
      root.append(backToApp());
    } else if (state.status === "failed") {
      root.append(el("p", { class: "connect-err", text: state.error || "The swap did not land." }));
    } else {
      const list = wallets();
      const actions = el("div", { class: "connect-actions" });
      if (!list.length) {
        actions.append(el("p", { text: "I cannot see a Solana wallet in this browser. Install Phantom, Solflare, or Backpack, then refresh. If you opened this from a QR on your phone, open it in the Phantom in-app browser." }));
      } else {
        list.forEach(function (w) {
          actions.append(el("button", { class: "btn pri", text: (state.kind === "sign" ? "Approve with " : "Connect ") + w.name, onclick: function () { act(w.provider, state); } }));
        });
      }
      root.append(actions);
    }

    if (err) root.append(el("p", { class: "connect-err", text: err }));
    const note = el("p", { class: "connect-note" });
    note.append(document.createTextNode("Quotes from Jupiter. Data by Coingecko API. This is not financial advice. "));
    note.append(el("a", { href: "/", text: "Tomo Desk" }));
    note.append(document.createTextNode(" never holds a private key."));
    root.append(note);
  }

  async function act(provider, state) {
    try {
      draw(state, "Check the wallet popup...", "");
      if (provider.connect) await provider.connect();
      const pkObj = provider.publicKey;
      const pubkey = String((pkObj && (pkObj.toBase58 ? pkObj.toBase58() : pkObj.toString())) || "");
      if (!pubkey) throw new Error("The wallet did not share an address.");
      if (state.kind === "connect") {
        const r = await api("/v1/swap/page/connect", { s: sid, t: token, pubkey: pubkey });
        draw({ kind: state.kind, status: "connected", pubkey: r.pubkey, quote: state.quote }, "", "");
        return;
      }
      if (!state.transaction) throw new Error("There is no transaction to sign. Ask Tomo for a new quote.");
      const signed = await signTx(provider, state.transaction);
      await api("/v1/swap/page/sign", { s: sid, t: token, signedTransaction: signed });
      draw({ kind: state.kind, status: "signed", quote: state.quote }, "", "");
    } catch (e) {
      const raw = (e && e.message) || "The wallet request failed.";
      const msg = /rejected|denied|User/i.test(raw) ? "You declined in the wallet. Nothing was sent." : raw;
      draw(state, "", msg);
    }
  }

  async function boot() {
    if (!sid || !token) {
      root.innerHTML = "";
      root.append(el("h1", { text: "This link is incomplete" }), el("p", { class: "lead", text: "Open the connect page from Tomo Desk. The link only works for a few minutes." }));
      return;
    }
    try {
      const state = await api("/v1/swap/page?s=" + encodeURIComponent(sid) + "&t=" + encodeURIComponent(token));
      draw(state, "", "");
    } catch (e) {
      root.innerHTML = "";
      root.append(el("h1", { text: "This session expired" }), el("p", { class: "lead", text: (e && e.message) || "Ask Tomo for a new connect or approve link." }));
    }
  }

  boot();
})();

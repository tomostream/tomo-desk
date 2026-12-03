// Account control in the nav: Sign in, or an account menu. Shared by every page through TomoApi's session.
(function () {
  "use strict";
  var T = window.TomoApi;
  var navR = document.querySelector(".nav-r");
  var mnav = document.getElementById("mnav");
  if (!T || !navR) return;

  function h(tag, attrs) {
    var el = document.createElement(tag);
    if (attrs) for (var k in attrs) {
      var v = attrs[k];
      if (v == null || v === false) continue;
      if (k === "class") el.className = v;
      else if (k.slice(0, 2) === "on") el.addEventListener(k.slice(2), v);
      else el.setAttribute(k, v === true ? "" : v);
    }
    for (var i = 2; i < arguments.length; i++) add(el, arguments[i]);
    return el;
  }

  function add(el, c) {
    if (c == null) return;
    if (Array.isArray(c)) c.forEach(function (x) { add(el, x); });
    else el.appendChild(typeof c === "string" ? document.createTextNode(c) : c);
  }

  var me = null;
  var box = h("div", { class: "acct", id: "acct" });
  var burger = navR.querySelector(".burger");
  navR.insertBefore(box, burger || null);
  var mbox = h("div", { class: "m-acct", id: "mAcct" });
  if (mnav) mnav.appendChild(mbox);

  function planLabel() {
    if (!me) return "";
    if (!me.paymentsEnabled) return "Early access";
    return me.tier === "pro" ? "Pro" : "Free";
  }
  function closeMenu() { var m = document.getElementById("acctMenu"), b = document.getElementById("acctBtn"); if (m) m.hidden = true; if (b) b.setAttribute("aria-expanded", "false"); }
  function afterChange() {
    if (/^\/app\/?$/.test(location.pathname)) location.reload(); else { me = null; render(); load(); }
  }
  function doSignOut() { closeMenu(); T.signOut().then(function () { me = null; if (/^\/app\/?$/.test(location.pathname)) location.reload(); else render(); }); }

  // ---- sign-in dialog ----
  var modal = null, lastFocus = null;
  function openSignIn() {
    if (modal) return;
    lastFocus = document.activeElement;
    var status = h("p", { class: "acct-status", role: "status", "aria-live": "polite" });
    function go(id) {
      status.className = "acct-status"; status.textContent = "Waiting for your wallet...";
      T.signIn(id, "Website").then(function () { closeModal(); afterChange(); }).catch(function (e) {
        status.className = "acct-status err";
        if (e.code === "no_wallet") {
          status.textContent = (e.wallet ? e.wallet.name : "That wallet") + " was not found in this browser. ";
          if (e.wallet && e.wallet.url) status.appendChild(h("a", { href: e.wallet.url, target: "_blank", rel: "noopener" }, "Install " + e.wallet.name));
        } else status.textContent = T.explain(e);
      });
    }
    var other = T.wallets.other.get() && !T.wallets.phantom.get() && !T.wallets.solflare.get();
    var card = h("div", { class: "acct-card", role: "dialog", "aria-modal": "true", "aria-labelledby": "acctTitle" },
      h("button", { class: "acct-x", type: "button", "aria-label": "Close", onclick: closeModal }, "\u00d7"),
      h("h2", { id: "acctTitle" }, "Sign in"),
      h("p", null, "Connect your Solana wallet and sign one message. Signing is free. It does not send a transaction, and Tomo never sees your keys."),
      h("div", { class: "acct-wallets" },
        h("button", { class: "btn solid", type: "button", onclick: function () { go("phantom"); } }, "Phantom"),
        h("button", { class: "btn", type: "button", onclick: function () { go("solflare"); } }, "Solflare"),
        other ? h("button", { class: "btn", type: "button", onclick: function () { go("other"); } }, "Browser wallet") : null),
      status,
      h("p", { class: "acct-fine" }, "Your wallet address is your account. There is no password and no email."));
    modal = h("div", { class: "acct-modal", onclick: function (e) { if (e.target === modal) closeModal(); } }, card);
    document.body.appendChild(modal);
    var first = card.querySelector(".btn"); if (first) first.focus();
  }
  function closeModal() { if (modal) { modal.remove(); modal = null; if (lastFocus && lastFocus.focus) lastFocus.focus(); } }
  document.addEventListener("keydown", function (e) {
    if (e.key === "Escape") { if (modal) closeModal(); else closeMenu(); }
  });
  document.addEventListener("click", function (e) { if (!e.target.closest || !e.target.closest("#acct")) closeMenu(); });

  // ---- render ----
  function render() {
    var pm = document.getElementById("acctMenu"), wasOpen = !!pm && !pm.hidden;
    box.replaceChildren(); mbox.replaceChildren();
    if (!T.signedIn) {
      box.appendChild(h("button", { class: "acct-btn", type: "button", onclick: openSignIn }, "Sign in"));
      mbox.appendChild(h("a", { href: "#", class: "m-sign", onclick: function (e) { e.preventDefault(); var n = document.getElementById("nav"); if (n) n.classList.remove("open"); openSignIn(); } }, "Sign in"));
      return;
    }
    var addr = T.short(T.session.wallet || (me && me.wallet) || "");
    var plan = planLabel();
    var items = [["Profile", "/app/#profile"], ["Dashboard", "/app/"], ["Devices", "/app/#devices"]];
    var btn = h("button", { class: "acct-btn on", id: "acctBtn", type: "button", "aria-haspopup": "menu", "aria-expanded": "false", "aria-controls": "acctMenu", onclick: function () {
      var m = document.getElementById("acctMenu"); var open = m.hidden; m.hidden = !open; btn.setAttribute("aria-expanded", String(open));
    } }, h("span", { class: "acct-dot" }), h("span", { class: "acct-addr" }, addr || "Account"), plan ? h("span", { class: "acct-plan" }, plan) : null, h("span", { class: "acct-car", "aria-hidden": "true" }));
    var menu = h("div", { class: "acct-menu", id: "acctMenu", role: "menu", hidden: true },
      h("div", { class: "acct-head" }, h("code", null, addr), plan ? h("span", { class: "acct-plan" }, plan) : null),
      items.map(function (it) { return h("a", { href: it[1], role: "menuitem" }, it[0]); }),
      h("button", { type: "button", role: "menuitem", class: "acct-out", onclick: doSignOut }, "Sign out"));
    box.appendChild(btn); box.appendChild(menu);
    if (wasOpen) { menu.hidden = false; btn.setAttribute("aria-expanded", "true"); }
    mbox.appendChild(h("div", { class: "m-who" }, h("code", null, addr), plan ? h("span", { class: "acct-plan" }, plan) : null));
    items.forEach(function (it) { mbox.appendChild(h("a", { href: it[1] }, it[0])); });
    mbox.appendChild(h("a", { href: "#", onclick: function (e) { e.preventDefault(); doSignOut(); } }, "Sign out"));
  }
  function load() {
    if (!T.signedIn) return;
    T.api("GET", "/v1/me").then(function (r) { if (r && r.signedIn) { me = r; } render(); }).catch(function () { render(); });
  }
  window.addEventListener("tomo-session", function () { me = null; render(); load(); });
  window.addEventListener("storage", function (e) { if (e.key === "tomo.session.v1") location.reload(); });
  render(); load();
})();

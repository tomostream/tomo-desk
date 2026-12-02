(function () {
  "use strict";
  var T = window.TomoApi;
  var root = document.getElementById("root");
  function h(tag, attrs) {
    var el = document.createElement(tag);
    if (attrs) for (var k in attrs) { var v = attrs[k]; if (v == null || v === false) continue; if (k === "class") el.className = v; else if (k.slice(0, 2) === "on") el.addEventListener(k.slice(2), v); else if (k === "value") el.value = v; else el.setAttribute(k, v === true ? "" : v); }
    for (var i = 2; i < arguments.length; i++) { var c = arguments[i]; if (c != null && c !== false) el.appendChild(typeof c === "string" ? document.createTextNode(c) : c); }
    return el;
  }
  var q = new URLSearchParams(location.search).get("code");
  var codeEl = h("input", { id: "code", autocomplete: "off", spellcheck: "false", maxlength: "9", placeholder: "ABCD-EFGH", value: q ? q.toUpperCase().slice(0, 9) : "" });
  var status = h("p", { class: "status", role: "status", "aria-live": "polite" });
  var actions = h("div", { class: "wallets" });

  function say(t, kind) { status.className = "status" + (kind ? " " + kind : ""); status.textContent = t; }
  function code() {
    var c = codeEl.value.trim().toUpperCase();
    return /^[A-Z0-9]{4}-?[A-Z0-9]{4}$/.test(c) ? c : null;
  }
  function approve() {
    var c = code();
    if (!c) { say("Enter the 8 character code from the app.", "err"); return Promise.resolve(); }
    say("Linking...");
    return T.api("POST", "/v1/pair/approve", { code: c }).then(function () {
      root.replaceChildren(h("div", { class: "signin" }, h("h1", null, "Linked"),
        h("p", { class: "lead" }, "The app picks it up in a few seconds. You can close this tab."),
        h("div", { class: "wallets" }, h("a", { class: "btn pri", href: "tomodesk://link" }, "Open Tomo Desk"), h("a", { class: "btn ghost", href: "/app/" }, "Go to the dashboard"))));
    }).catch(function (e) { say(T.explain(e), "err"); });
  }
  function signThenApprove(id) {
    if (!code()) return say("Enter the 8 character code from the app.", "err");
    say("Waiting for your wallet...");
    T.signIn(id, "Dashboard").then(approve).catch(function (e) {
      if (e.code === "no_wallet") say((e.wallet ? e.wallet.name : "That wallet") + " was not found in this browser.", "err");
      else say(T.explain(e), "err");
    });
  }
  function draw() {
    actions.replaceChildren();
    if (T.signedIn) {
      actions.append(h("button", { class: "btn pri", onclick: approve }, "Link this app to " + T.short(T.session.wallet)),
        h("button", { class: "btn ghost", onclick: function () { T.signOut().then(draw); } }, "Use another wallet"));
    } else {
      actions.append(h("button", { class: "btn pri", onclick: function () { signThenApprove("phantom"); } }, "Phantom"),
        h("button", { class: "btn pri", onclick: function () { signThenApprove("solflare"); } }, "Solflare"));
      if (T.wallets.other.get() && !T.wallets.phantom.get() && !T.wallets.solflare.get()) actions.append(h("button", { class: "btn pri", onclick: function () { signThenApprove("other"); } }, "Browser wallet"));
    }
  }
  draw();
  root.replaceChildren(h("div", { class: "signin" },
    h("h1", null, "Link your app"),
    h("p", { class: "lead" }, "Type the code Tomo Desk is showing, then sign in with your Solana wallet. Signing is free. It does not send a transaction."),
    h("label", { class: "field codef", for: "code" }, h("span", { class: "fl" }, "Code from the app"), codeEl),
    actions, status));
})();

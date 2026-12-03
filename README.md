# Tomo Desk

[Website](https://desk.tomo-ai.fun/) · [Tomo](https://tomo-ai.fun/) · [X](https://x.com/tomo_stream)

A small chibi companion who lives on your desktop, watches Solana tokens, and pops a balloon when one starts to move. Click him to say hello, ask about a coin, or hear the latest news. When you want to buy, the swap happens in the balloon. You approve every trade in your own wallet. Tomo never holds a key.

Market data comes from the Coingecko API. The apps show "Data by Coingecko API" wherever prices or market data appear.

<p align="center">
  <a href="https://github.com/tomostream/tomo-desk/releases/download/v0.1.3/Tomo.Desk_0.1.3_x64-setup.exe"><img src="docs/screenshots/badge-windows.svg" alt="Download for Windows"></a>
  &nbsp;
  <a href="https://github.com/tomostream/tomo-desk/releases/download/v0.1.3/Tomo.Desk_0.1.3_universal.dmg"><img src="docs/screenshots/badge-mac.svg" alt="Download for Mac"></a>
</p>

<p align="center">
  <img src="docs/screenshots/hero.webp" alt="Tomo Desk website" width="900">
</p>

<p align="center">
  <img src="docs/screenshots/desktop-scene.webp" alt="Tomo standing on a desktop in front of his room" width="900">
</p>

## What he can do

<table>
  <tr>
    <td width="50%"><img src="docs/screenshots/greeting.webp" alt="Greeting balloon with Ask me anything, Check a coin, and News"></td>
    <td width="50%"><img src="docs/screenshots/knowledge.webp" alt="Tomo answering a question about the $TOMO contract address"></td>
  </tr>
  <tr>
    <td>The first click is a hello, then you pick a chip: ask him anything, check a coin, or read the news.</td>
    <td>He knows the tomo-ai.fun world and can talk about $TOMO, Awakening, Tomo TV, and the rest, with links.</td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/screenshots/news.webp" alt="News balloon for a token on the watchlist"></td>
    <td width="50%"><img src="docs/screenshots/buy.webp" alt="In-balloon Jupiter swap with a phone QR code"></td>
  </tr>
  <tr>
    <td>News and radar alerts pop in a rounded balloon. In early access every alert type is free.</td>
    <td>Buy stays in the balloon, quoted by Jupiter. Connect a wallet once, then approve in the browser or scan a QR with Phantom on your phone.</td>
  </tr>
</table>

<p align="center">
  <img src="docs/screenshots/tomo-walk.gif" alt="Tomo walking along the bottom of the screen, then being dragged to a new spot" width="720">
</p>

<p align="center">Drag him along the bottom of the screen. He stays docked to the work area, and the spot is remembered the next time you open the app.</p>

<p align="center">
  <img src="docs/screenshots/alerts.webp" alt="Dashboard alert settings with every alert type on" width="800">
</p>

<p align="center">Set alerts and your watchlist from the dashboard at desk.tomo-ai.fun. Pro is coming soon at $7 a month or $60 a year.</p>

<p align="center">
  <img src="docs/screenshots/installer.webp" alt="Tomo Desk 0.1.3 installer" width="800">
</p>

<p align="center">
  <a href="https://github.com/tomostream/tomo-desk/releases/download/v0.1.3/Tomo.Desk_0.1.3_x64-setup.exe">Windows</a>
  ·
  <a href="https://github.com/tomostream/tomo-desk/releases/download/v0.1.3/Tomo.Desk_0.1.3_universal.dmg">Mac</a>
  ·
  <a href="https://github.com/tomostream/tomo-desk/releases/latest">All releases</a>
</p>

The Windows and Mac installers are currently unsigned. You may need to allow the app through your system on first launch.

## What is in here

| Folder | What it is |
| --- | --- |
| `worker/` | Cloudflare Worker (Hono, D1, Workers AI). Coingecko proxy with a shared cache, a tomo-ai.fun knowledge pack, wallet sign-in (SIWS), device pairing, settings sync, entitlements, and Jupiter swap sessions that never see a private key. Solana Pay billing ships switched off. |
| `desktop/` | Tauri v2 app (Rust shell, vanilla TypeScript UI). Transparent always-on-top window, click-through except over Tomo, greeting and news balloons, knowledge chat, drag along the bottom, in-balloon buy with a connect page and phone QR, `tomodesk://` deep links. |
| `web/` | The static site at desk.tomo-ai.fun: landing page, `/docs`, the dashboard at `/app`, the app link page at `/link`, and the wallet connect page at `/connect`. Plain HTML, CSS and JS. |
| `shared/` | Types and plan rules used by all three. |

## Run it locally

You need Node 22+, and Rust stable for the desktop app.

### 1. Worker

```bash
cd worker
npm install
cp .dev.vars.example .dev.vars        # then put your Coingecko key in .dev.vars
npm run db:migrate:local
npm run dev                            # http://localhost:8787
npm test                               # no network needed
```

Without a key the Worker falls back to the public GeckoTerminal API, which is slower and rate limited. With a key it uses `pro-api.coingecko.com` when `COINGECKO_PLAN` is `pro` (the default in `wrangler.jsonc`) and `api.coingecko.com` otherwise.

Check it: `curl localhost:8787/v1/health` shows `dataSource`. The radar scan runs every minute on a cron. Locally, `npx wrangler dev --test-scheduled` lets you trigger it at `/cdn-cgi/handler/scheduled`.

Deploy: `npx wrangler login`, create the D1 database (`npx wrangler d1 create tomo-desk`, put its id in `wrangler.jsonc`), `npm run db:migrate:remote`, `echo "$COINGECKO_API_KEY" | npx wrangler secret put COINGECKO_API_KEY`, then `npm run deploy`.

### 2. Website and dashboard

```bash
python3 web/serve.py 8000              # http://localhost:8000
```

The site reads `web/js/config.js` for the API URL and download links.

### 3. Desktop app

```bash
cd desktop
npm install
npm run tauri dev
```

The first click opens a greeting. Buy quotes through the Worker and opens a short-lived session on `/connect` so your wallet can approve the swap. The Tauri webview cannot see browser extensions, so approval happens in your default browser or in Phantom on your phone via the QR code.


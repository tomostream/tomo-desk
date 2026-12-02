# Tomo Desk

A small chibi companion who lives on your desktop, watches Solana tokens and pops a balloon when one starts to move. You approve every trade yourself in your own wallet through Jupiter. Tomo never holds a key.

Built for the CoinGecko Long Tail hackathon. Market data comes from the Coingecko API (onchain endpoints, Solana network). The apps show "Data by Coingecko API" wherever data appears.

## What is in here

| Folder | What it is |
| --- | --- |
| `worker/` | Cloudflare Worker (Hono, D1, Workers AI). Coingecko proxy with a shared cache, wallet sign-in (SIWS), device pairing, settings sync, entitlements, and Solana Pay billing that ships switched off. |
| `desktop/` | Tauri v2 app (Rust shell, vanilla TypeScript UI). Transparent always-on-top window, click-through except over Tomo, ambient balloons, radar alerts, chat, Jupiter buy button, `tomodesk://` deep link. |
| `web/` | The static site at desk.tomo-ai.fun: landing page, `/docs`, the dashboard at `/app` and the app link page at `/link`. Plain HTML, CSS and JS. |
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
npm test                               # 60 tests, no network needed
```

Without a key the Worker falls back to the public GeckoTerminal API, which is slower and rate limited. With a key it uses `pro-api.coingecko.com` when `COINGECKO_PLAN` is `pro` (the default in `wrangler.jsonc`) and `api.coingecko.com` otherwise.

Check it: `curl localhost:8787/v1/health` shows `dataSource`. The radar scan runs every minute on a cron. Locally, `npx wrangler dev --test-scheduled` lets you trigger it at `/cdn-cgi/handler/scheduled`.

Deploy: `npx wrangler login`, create the D1 database (`npx wrangler d1 create tomo-desk`, put its id in `wrangler.jsonc`), `npm run db:migrate:remote`, `echo "$COINGECKO_API_KEY" | npx wrangler secret put COINGECKO_API_KEY`, then `npm run deploy`.

### 2. Website and dashboard

```bash
python3 web/serve.py 8000              # http://localhost:8000
```

The dashboard talks to the API set in `web/js/config.js` (`api`). To use your local Worker, change it to `http://localhost:8787` and start the Worker with `SIWS_DOMAINS=localhost:8000` so wallet sign-in accepts the local origin (`npx wrangler dev --var SIWS_DOMAINS:localhost:8000`). You need a Solana wallet extension (Phantom or Solflare) to sign in.

### 3. Desktop app

```bash
cd desktop
npm install
npm run dev                            # UI in a browser at http://localhost:1420, no native shell
npm test                               # radar gate tests
cargo test -p tomo-core                # click-through hit testing
npm run tauri dev                      # the real app (needs the Tauri prerequisites for your OS)
npm run tauri build                    # installers
```

Set `VITE_API_BASE` (see `desktop/.env.example`) to point the app at your own Worker.

Linux builds need the GTK and WebKit packages from the Tauri docs. Windows and macOS builds run in CI.

## Releases and updates

`.github/workflows/release.yml` builds a Windows `msi` and `exe` and a universal macOS `dmg` when you push a `v*` tag, and publishes `latest.json` for the updater.

1. Generate an updater key once: `npx tauri signer generate -w ~/tomo-updater.key`. Put the public key in `desktop/src-tauri/tauri.conf.json` and the private key in the `TAURI_SIGNING_PRIVATE_KEY` repository secret.
2. The updater endpoint in `tauri.conf.json` points at `github.com/tomostream/tomo-desk`. If you fork the repo, change it to your own account.
3. Optional code signing secrets (Apple and Windows) are listed in the workflow. Without them the installers are unsigned and the OS shows a one-time warning.

`.github/workflows/ci.yml` runs the Worker tests, the desktop type check, tests and build, a Windows and macOS compile check, and a scan that fails on committed secrets.

## Accounts, plans and payments

Your wallet address is your account. You sign a free SIWS message, which cannot move funds. Pairing works both ways: the app shows a code and you approve it at `/link`, or the dashboard makes a code and opens the app with `tomodesk://link?code=...`.

The entitlement code (Free and Pro limits, the 20 minute Free delay, Solana Pay invoices with on-chain verification) is in the Worker and fully tested. It ships off: with `PAYMENTS_ENABLED=false` every caller gets every feature under fair-use rate limits and the invoice routes answer `payments_disabled`. The Pro button on the site and dashboard is disabled. Turn it on only with a data plan that allows commercial use, by setting `PAYMENTS_ENABLED=true` and `TREASURY_ADDRESS`.

## Safety

- No API key lives in this repo. Keys go in `worker/.dev.vars` (ignored by git) or Worker secrets. CI scans for key-like strings.
- Tomo opens Jupiter with a token pair. The wallet asks you to approve there. The app stores no private key.
- Text from the network is rendered as text, never as HTML.
- Tomo is not financial advice. Small tokens can drop to zero.

## Credits

Market data: Coingecko API. Swaps: Jupiter. Character art: the Tomo project.

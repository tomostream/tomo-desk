# Site and dashboard

Static files for desk.tomo-ai.fun. Serve with `python3 serve.py 8000`.

- `/` landing page, `/docs/` docs
- `/app/` dashboard (wallet sign-in, settings, watchlist, quick buy, devices, Pro status)
- `/link/` approve the code shown in the desktop app
- `js/config.js` holds the API base and download links
- `js/tomo-api.js` is the shared API client and wallet sign-in; `js/vendor/qrcode.js` (MIT) draws Solana Pay QR codes when payments are on

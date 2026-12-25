# QueueTunes

Mix Spotify podcast episodes with music: pick episodes, choose saved songs or a playlist, then **Play now** on a Spotify Connect device. This replaces your current playback.

[Open the app](https://happy-ground-0d8a70103.4.azurestaticapps.net/) — available to anyone with Spotify Premium. Sign in and connect a Spotify device to play.

Use **Log out** in the header to end your QueueTunes session on this browser. Spotify playback continues, and your Spotify browser session remains signed in.

## Run locally

Requires Node.js 22.13 or later within the 22.x series and your own Spotify Developer app.

```bash
npm --prefix frontend ci
npm --prefix backend ci
cp frontend/.env.example frontend/.env.local
cp backend/.env.example backend/.env
```

Fill in the configuration, then run `npm start` in each directory in separate terminals. Open `http://127.0.0.1:3000` and register that exact Spotify redirect URI. Never put secrets in `VITE_*` variables.

Built with React, TypeScript, Vite, Tailwind, and Express. See [setup, checks, and limitations](docs/runbook.md).

## Infrastructure

[Azure Bicep configuration](infra/README.md) models existing resources and
the staged `queuetun.es` domain setup. CI compiles the Bicep files;
infrastructure is deployed locally after a reviewed what-if. See the
adoption boundaries and cutover steps before applying.

## License

[ISC](LICENSE). Third-party notices: [frontend](frontend/public/third-party-notices.txt) · [backend](backend/THIRD_PARTY_NOTICES.txt).

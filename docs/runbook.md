# Development

## Configuration

Follow the [README](../README.md) setup using Node.js 24 (`nvm install 24`, then `nvm use`).

| File | Settings |
| --- | --- |
| `frontend/.env.local` | `VITE_SPOTIFY_CLIENT_ID`, `VITE_SPOTIFY_REDIRECT_URL`, `VITE_SPOTIFY_AUTH_URL`, `VITE_BACKEND_URL` |
| `backend/.env` | `SPOTIFY_CLIENT_ID`, `SPOTIFY_CLIENT_SECRET`, `ALLOWED_ORIGINS`, `PORT` (default `5333`) |

Use your own Spotify app's client ID in both files. Keep its secret server-side; all `VITE_*` values are public and embedded at build time. `ALLOWED_ORIGINS` is a comma-separated frontend-origin list, not authentication.

Register `http://127.0.0.1:3000` exactly. Spotify [rejects `localhost` redirects](https://developer.spotify.com/documentation/web-api/concepts/redirect_uri); production requires HTTPS. If Vite chooses another port, fix the port or update the redirect consistently.

## Checks

Run from the repository root:

```bash
npm --prefix frontend run lint
npm --prefix frontend test
npm --prefix frontend run build
node --check backend/server.js
node --check backend/episodeCache.js
node --test backend/episodeCache.test.js
node --test scripts/release-readiness.test.mjs
node scripts/generate-third-party-notices.mjs --check
npm --prefix frontend audit
npm --prefix backend audit
```

After dependency changes, install both lockfiles and run `node scripts/generate-third-party-notices.mjs`. Keep the generated notices in distributions.

## Episode requests and storage

The picker reuses its local list for one hour. On the next load or manual Refresh it reads live saved shows (50 per Spotify page) and skips empty or duplicate shows. Each page starts nonempty JSON batches of up to 25 eligible shows as it arrives, without waiting for earlier batches. The backend still limits Spotify episode lookups to five at a time. Matching episodes appear newest first as batches finish; users can select episodes and continue before loading finishes. Select all and the empty state wait until the refresh settles. Failed batches keep available results without starting a new one-hour cache window. No hourly job runs. Older clients still receive arrays, which the picker treats as incomplete because they cannot distinguish empty results from failures.

The backend compares counts with the last successful episode page. New or changed shows need a lookup. With 85 nonempty shows, expect 87 Spotify reads on a cold load, 0 on a fresh browser hit, and 2 plus changed shows on a warm update, excluding authorization and retries. Existing records without counts need a first refresh. Counts can differ by market; repeated discrepancies and failures are backed off. After seven days, unchanged shows are checked again on access. Same-count replacements can fall outside the lookback before then. Run the backend test above and `npm --prefix frontend test -- EpisodePickerStep GetShowsEpisodesBatch` to check these paths without live Spotify calls.

The shared `episodes.json` in `/home/data` (fallback `backend/data`) stores one compact list per show, normally ten episodes, not listening history. On startup and access, entries unused for 30 days are removed. The least recently used entries are evicted to keep serialized data within 25 MB. Allow another 25 MB during atomic replacement. Without persistent storage, a restart means a cold load. Use one writer per cache file.

## Spotify limitations

Login uses PKCE and browser token storage. The hosted app is approved for public use; no separate access approval is needed. Playback requires Spotify Premium and an available Spotify Connect device.

If you run your own instance, your Spotify app may have [Development Mode](https://developer.spotify.com/blog/2026-02-06-update-on-developer-access-and-platform-security) restrictions. [Newer playlist rules](https://developer.spotify.com/documentation/web-api/references/changes/february-2026) may affect the current app-token playlist proxy with new apps; fresh-app compatibility is unverified.

For 403 errors, check app access and Premium; for 429, respect `Retry-After`; for CORS errors, check `ALLOWED_ORIGINS`. Sign in again after scope changes.

## Deployment

Azure infrastructure is modeled in [infra/](../infra/README.md), including
DNS and custom-domain configuration. Bicep compilation runs in
CI on pull requests and main pushes. Infrastructure deployments use the
local Azure CLI after validation and a reviewed what-if; there is no
infrastructure deployment pipeline. Frontend resource adoption is opt-in pending deployment-policy
preservation; application settings/secrets and external registrar/Spotify
configuration remain explicit manual boundaries. The live backend uses Node 24.

Workflows target Azure Static Web Apps and App Service using your own resources and credentials. Automatic deployments require successful main-branch push CI and use its exact commit; PR previews are disabled. Manual backend deployment is main-only. Frontend output is `frontend/build/`.

The deployed frontend displays its package version with the frontend deployment workflow's run number added to the patch component: package `0.0.3` and run `42` display `v0.0.45`. New workflow runs increment the number, though skipped runs can leave gaps and reruns retain the same number. Local builds display the package version alone; the package files are not changed by deployment.

Before deploying, verify Azure uses Node 24 and configure the GitHub `Production` environment's approval/branch restrictions; these were unset at the October 1, 2026 check. Changing build/runtime configuration here does not update Azure settings. Keep `.env` files and backend cache data out of Git.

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
node --check backend/src/episodeCache.js
node --check backend/src/episodeStore.js
node --check backend/src/telemetry/episodeTelemetry.js
node --test backend/test/episodeCache.test.js
node --test scripts/release-readiness.test.mjs
node scripts/generate-third-party-notices.mjs --check
npm --prefix frontend audit
npm --prefix backend audit
```

After dependency changes, install both lockfiles and run `node scripts/generate-third-party-notices.mjs`. Keep the generated notices in distributions.

## Episode requests and storage

The picker reuses its local list for one hour. On the next load or manual Refresh it reads live saved shows (50 per Spotify page) and skips empty or duplicate shows. Each page starts nonempty JSON batches of up to 25 eligible shows as it arrives, without waiting for earlier batches. The backend still limits Spotify episode lookups to five at a time. Matching episodes appear newest first as batches finish; users can select episodes and continue before loading finishes. Select all and the empty state wait until the refresh settles. Failed batches keep available results without starting a new one-hour cache window. No hourly job runs. Older clients still receive arrays, which the picker treats as incomplete because they cannot distinguish empty results from failures.

### When episodes refresh

A rolling catalog can add an episode and remove another while staying at 600. The backend therefore rechecks shows even when the count matches. **Refresh** bypasses the browser cache and sends `manualRefresh: true` to `POST /api/shows/episodes`. It does not force a Spotify request for every show.

| Releases in the cached sample | Automatic load | Manual Refresh |
| --- | --- | --- |
| 8 or more in 7 days | 1 hour | 15 minutes |
| 4–7 in 7 days | 3 hours | 15 minutes |
| 1–3 in 7 days | 12 hours | 15 minutes |
| None in 7 days, at least one in 30 days | 24 hours | 24 hours |
| Older or no usable release dates | 7 days | 7 days |

Intervals start at the last successful Spotify episode fetch for that show, shared across listeners. A cache hit does not restart the clock. A request at or after the interval triggers a recheck; there is no scheduled fetch. For example, if a daily show was fetched at 10:00 and replaced an episode at 10:05, Refresh at 10:10 uses the cache. Refresh at 10:15 checks Spotify again.

The backend counts distinct episode IDs in the first ten cached episodes. The windows include the fetch date and the preceding 6 or 29 UTC calendar days. Anchoring them to the fetch keeps an aging entry from postponing its next check. Partial, invalid and future release dates are ignored.

New shows and requests for deeper pages need a lookup. A newly changed count uses a **one-minute** minimum, not the manual cooldown. Counts can differ by market; repeated discrepancies and failures are backed off. Without a count on either side, freshness defaults to one hour, shortened to 15 minutes for manual requests on recently active shows.

With 85 nonempty followed shows, expect 87 Spotify reads on a cold load, 0 on a fresh browser hit, and 2 saved-show reads plus one per show needing a lookup on a warm update, excluding authorization and retries. Run the backend test above and `npm --prefix frontend test -- EpisodePickerStep GetShowsEpisodesBatch` to check these paths without live Spotify calls.

The shared `episodes.json` in `/home/data` (fallback `backend/data`) stores one compact list per show, normally ten episodes, not listening history. On startup and access, entries unused for 30 days are removed. The least recently used entries are evicted to keep serialized data within 25 MB. Allow another 25 MB during atomic replacement. Without persistent storage, a restart means a cold load. Use one writer per cache file.

### Backend episode diagnostics

Filter server logs by the JSON `event` field. These fixed-field summaries contain no show or listener identifiers, paths, tokens or response bodies. They are independent of optional browser telemetry.

- `episodeRecovery` runs once at startup. `storage` is `home` (`/home/data`), `fallback` (`backend/data`) or `custom` (tests). `outcome` is `loaded`, `missing`, `invalid` or `readFailed`. Compare `fileBytes` with `restored` entries and `restoredBytes` (compact JSON including braces). `discarded` counts rejected records, including invalid, expired and size exclusions. `discardedBytes` measures their reserialized UTF-8 keys and values, excluding outer braces and separators, not bytes saved by compaction. Unknown counts or sizes are null.
- `episodeFlush` reports `written` only after atomic replacement, or `failed` with the attempted snapshot's `entries` and `bytes`. `writes`, `writeFailures`, `expired`, `capacityEvictions` and `oversized` are cumulative per store since startup, including startup pruning. Use differences, not sums. Read touches and startup compaction also schedule writes; a write is not evidence of a Spotify fetch.
- `episodeBatch` covers one backend call, not a whole picker load. Sum `hits` and `shows` separately for the hit rate. Hits include `freshHits` (age only), `guardedHits` (known market discrepancy), and otherwise matching counts. Other decisions are `cold`, `deeper`, `changed`, `recheck` (matching count, automatic or manual interval reached), `noHint` or `noTotal` (age expired), `backoff` (prior failure) and `throttled` (minimum interval). `joined` overlaps these decisions: the caller reused an in-flight page. `stale` and `errors` count returned fallback results; `refreshFailures` counts failed underlying refreshes, including token failures.
- Only the initiating batch counts actual episode `attempts`; subtract `retries` for initial reads. `rateLimited` counts all 429 responses, including terminal ones. `maxRetryAfterMs` is the longest positive numeric Retry-After converted from seconds, or null. Take the **maximum**, not sum, of `peakAttempts30s`: each batch samples the process-wide trailing 30 seconds at its own attempt starts (zero without attempts). This excludes token, saved-show and other Spotify traffic; it is not an app-wide quota. Divide summed `upstreamMs` by summed attempts for mean request latency, excluding retry sleeps. Parallel calls overlap, so this sum can exceed `durationMs`, the batch's elapsed response preparation time including queueing. Legacy `background` refreshes delay the log, not the response.

**Natural idle check (only after a separately approved deployment):** F1 has one worker and Always On off. Persistence is unverified. Use a normal picker Refresh and note the last `written` snapshot after the 500 ms debounce. Let the app idle naturally without probes or forced restarts. On the next normal visit use Refresh to bypass the browser cache. Look for a new `episodeRecovery` before the new batches; without one, a warm response does not demonstrate restart recovery. Compare storage, restored entries and bytes to the previous successful snapshot, accounting for discards and intervening traffic. A storage category alone does not prove durability. Check failures and missing or invalid files before attributing cold reads to eviction.

For 85 unchanged eligible shows before their recheck intervals expire, the mocked backend baseline is 85 initial reads cold, zero warm or after matching recovery, and one for one changed count after the minimum interval. Concurrent identical requests share reads. Compare across all batches, excluding retries and the two browser saved-show reads.

## Optional episode metrics

Off by default. The [monitoring module](../infra/modules/monitoring.bicep) models workspace-based Application Insights. Check the live resource before enabling: verify Log Analytics ingestion, IP masking, retention, costs, and that public browser ingestion with an instrumentation key is permitted. If not, leave metrics off. Follow the [reviewed infrastructure procedure](../infra/README.md) for any changes; deploying the frontend does not apply Bicep.

From Application Insights → Overview → Connection String, copy only `InstrumentationKey` into `VITE_APPINSIGHTS_KEY` and `IngestionEndpoint` into `VITE_APPINSIGHTS_ENDPOINT` (for example `https://westeurope-5.in.applicationinsights.azure.com/`). Set these public variables in GitHub's `Production` environment before building the frontend, or in `frontend/.env.local` before starting Vite. Clear either and rebuild to disable. Never provide an API key, secret or whole connection string. Browser events can be forged or blocked; they are not audit records.

The browser posts only custom events to `/v2/track`, without credentials, referrer, automatic page or error tracking, or user/session identifiers. Azure still receives normal network metadata (including source IP and browser headers) and may derive location. Review disclosure and consent requirements before rollout. Delivery is best effort, without retries. To verify, open the picker, select an episode, return and refresh. Inspect the POST bodies and responses in DevTools, then run these queries separately in **Application Insights → Logs** after ingestion:

```kusto
customEvents
| where timestamp > ago(7d) and name in ("EpisodeVisible", "EpisodeLoad", "EpisodeBatch", "EpisodeSelection")
| extend mode = tostring(customDimensions.mode), outcome = tostring(customDimensions.outcome),
    ms = todouble(customMeasurements.durationMs)
| summarize samples=count(), percentiles(ms, 50, 95) by name, mode, outcome
```

```kusto
customEvents
| where timestamp > ago(7d) and name == "EpisodeLoad"
| extend mode = tostring(customDimensions.mode)
| summarize hits=countif(mode == "cached"), eligible=countif(mode != "manual"),
    failedBatches=sum(toint(customMeasurements.failedBatches)),
    medianFollowedShows=percentile(toint(customMeasurements.followedShows), 50) by bin(timestamp, 1d)
| extend cacheHitPercent = 100.0 * hits / eligible
```

Each picker fetch (including Back or date changes that start a fetch) is `cached` for a fresh one-hour browser hit, `initial` for other automatic loads including stale fallback, or `manual` for Refresh. This is not the backend cache hit rate. `EpisodeVisible` measures the first active render with a matching card, including retained results, not image load or actual screen paint. `EpisodeSelection` measures the first addition, including Select all. Both start at fetch initiation and are absent if the milestone never happens. `EpisodeLoad` measures until the picker settles, even in the background; use `complete` for full loads. Only a live library supplies the unique followed-show count, including empty shows. `EpisodeBatch` times each request independently; a missing, stale or errored show makes that batch `incomplete` and counts once toward `failedBatches`. Events are not linked across milestones, so compare distributions, not individual users or paired durations.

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

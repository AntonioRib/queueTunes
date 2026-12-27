// episodeCache.js
// JSON-file-backed stale-while-revalidate cache for Spotify show episodes.
// Avoids native dependencies so it runs on any Node version Azure picks.
const axios = require("axios");
const { createEpisodeStore } = require("./episodeStore");
const { createBatchReporter } = require("./telemetry/episodeTelemetry");
const store = createEpisodeStore();
const startBatch = createBatchReporter();

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
const FRESH_TTL_MS = HOUR_MS;
const HARD_TTL_MS = DAY_MS;
const MANUAL_RECHECK_MS = 15 * 60 * 1000;
const MIN_INTERVAL_MS = 60000;

// Always fetch at least this many episodes so cache entries are reusable
// across requests that asked for fewer items.
const MIN_CACHE_LIMIT = 10;

// Cap how many Spotify calls we make concurrently from this process.
const MAX_CONCURRENT_FETCHES = 5;

const MAX_RETRIES = 3;

// A listener's market can disagree with the app-token catalog. Keep only
// transient retry state; never use a browser count as the stored total.
const guards = new Map();
const guard = (id, state) => {
  guards.delete(id);
  guards.set(id, state);
  if (guards.size > 10000) guards.delete(guards.keys().next().value);
};

const retryAfterMs = (err) => {
  const seconds = Number(err.response?.headers?.["retry-after"]);
  return Number.isFinite(seconds) && seconds > 0 ? seconds * 1000 : undefined;
};
const retryDelay = (err) => retryAfterMs(err) ?? 2000;

// Tiny semaphore so we never have more than MAX_CONCURRENT_FETCHES outbound
// Spotify requests in flight at the same time.
let active = 0;
const waiters = [];
const acquire = () =>
  new Promise((resolve) => {
    if (active < MAX_CONCURRENT_FETCHES) {
      active += 1;
      resolve();
    } else {
      waiters.push(resolve);
    }
  });
const release = () => {
  const next = waiters.shift();
  if (next) {
    next();
  } else {
    active -= 1;
  }
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const fetchFromSpotify = async (showId, limit, getToken, metrics) => {
  for (let attempt = 0; attempt < MAX_RETRIES; attempt += 1) {
    const token = await getToken();
    if (!token) throw new Error("No Spotify token available");
    try {
      const response = await metrics.attempt(attempt > 0, () => axios.get(
        `https://api.spotify.com/v1/shows/${showId}/episodes`,
        {
          headers: { Authorization: `Bearer ${token}` },
          params: { limit },
        },
      ));
      if (!Array.isArray(response.data.items)) throw new Error("Invalid Spotify episode page");
      return response.data;
    } catch (err) {
      if (err.response?.status !== 429) throw err;
      metrics.rateLimited(retryAfterMs(err));
      if (attempt === MAX_RETRIES - 1) throw err;
      await sleep(retryDelay(err));
    }
  }
};

// Coalesce concurrent refreshes for the same show.
const inFlight = new Map();

const refreshShow = (showId, limit, getToken, hint, metrics) => {
  const existing = inFlight.get(showId);
  if (existing) {
    if (existing.limit >= limit) {
      metrics.count("joined");
      return existing.promise;
    }
    // Wait for the smaller write before fetching deeper so it cannot overwrite us.
    return existing.promise.then(() => refreshShow(showId, limit, getToken, hint, metrics));
  }

  const promise = (async () => {
    await acquire();
    try {
      const page = await fetchFromSpotify(showId, limit, getToken, metrics);
      const total = Number.isSafeInteger(page.total) && page.total >= 0 ? page.total : undefined;
      const previous = guards.get(showId);
      guards.delete(showId);
      if (hint !== undefined && total !== undefined && hint !== total) {
        const hints = previous?.total === total ? previous.hints : new Map();
        hints.delete(hint);
        hints.set(hint, Date.now() + HARD_TTL_MS);
        if (hints.size > 8) hints.delete(hints.keys().next().value);
        guard(showId, { total, hints });
      }
      return store.set(showId, limit, page.items, total);
    } catch (err) {
      metrics.count("refreshFailures");
      const previous = guards.get(showId)?.delay || 0;
      const delay = Math.min(FRESH_TTL_MS, Math.max(MIN_INTERVAL_MS, previous * 2));
      guard(showId, { delay, until: Date.now() + Math.max(delay, retryDelay(err)) });
      throw err;
    } finally {
      release();
      inFlight.delete(showId);
    }
  })();

  inFlight.set(showId, { limit, promise });
  return promise;
};

const sliceEpisodes = (episodes, limit) =>
  Array.isArray(episodes) ? episodes.slice(0, limit) : [];

// Rolling catalogs can replace episodes without changing totals. Anchor activity
// to the fetch date so aging cached releases cannot postpone their own recheck.
const recheckAfterMs = (cached, manualRefresh) => {
  const fetchDay = Math.floor(cached.fetchedAt / DAY_MS);
  const weekly = new Set();
  let activeThisMonth = false;
  for (const { id, release_date: date } of cached.episodes.slice(0, MIN_CACHE_LIMIT)) {
    if (!id || typeof date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(date)) continue;
    const time = Date.parse(date);
    if (!Number.isFinite(time) || new Date(time).toISOString().slice(0, 10) !== date) continue;
    const daysAgo = fetchDay - time / DAY_MS;
    if (daysAgo < 0 || daysAgo >= 30) continue;
    activeThisMonth = true;
    if (daysAgo < 7) weekly.add(id);
  }
  if (manualRefresh && weekly.size) return MANUAL_RECHECK_MS;
  if (weekly.size >= 8) return HOUR_MS;
  if (weekly.size >= 4) return 3 * HOUR_MS;
  if (weekly.size) return 12 * HOUR_MS;
  return activeThisMonth ? DAY_MS : 7 * DAY_MS;
};

const resolveShow = async (showId, requestedLimit, getToken, hint, detailed, manualRefresh, metrics) => {
  const fetchLimit = Math.max(requestedLimit, MIN_CACHE_LIMIT);
  const cached = store.get(showId);
  const now = Date.now();
  const state = guards.get(showId);
  const result = (status, episodes = cached?.episodes) => ({
    status, episodes: sliceEpisodes(episodes, requestedLimit),
  });
  const fallback = () => result(cached ? "stale" : "error");
  if (state?.delay && now < state.until) {
    metrics.count("backoff");
    return fallback();
  }

  if (!cached) metrics.count("cold");
  else if (!(cached.limitUsed >= requestedLimit)) metrics.count("deeper");
  else {
    const age = now - cached.fetchedAt;
    const recheck = recheckAfterMs(cached, manualRefresh);
    if (hint !== undefined && cached.total !== undefined) {
      const checkedUntil = state?.hints?.get(hint) ?? 0;
      if (age < recheck && (hint === cached.total || now < checkedUntil)) {
        metrics.hit(hint !== cached.total ? "guardedHits" : undefined);
        return result("ok");
      }
      if (age < MIN_INTERVAL_MS) {
        metrics.count("throttled");
        return fallback();
      }
      metrics.count(hint !== cached.total ? "changed" : "recheck");
    } else if (age < Math.min(FRESH_TTL_MS, recheck)) {
      metrics.hit("freshHits");
      return result("ok");
    } else {
      metrics.count(hint === undefined ? "noHint" : "noTotal");
      if (!detailed && age < HARD_TTL_MS) {
        metrics.observe(refreshShow(showId, fetchLimit, getToken, undefined, metrics));
        return result("stale");
      }
    }
  }

  try {
    return result("ok", await refreshShow(showId, fetchLimit, getToken, hint, metrics));
  } catch {
    return fallback();
  }
};

const getEpisodesForShows = async (showIds, limit, getToken, counts = {}, detailed = false, manualRefresh = false) => {
  const metrics = startBatch(showIds.length);
  const entries = await Promise.all(showIds.map(async (id) => {
    const hint = Object.hasOwn(counts, id) ? counts[id] : undefined;
    const data = await resolveShow(id, limit, getToken, hint, detailed, manualRefresh, metrics);
    if (data.status === "stale") metrics.count("stale");
    if (data.status === "error") metrics.count("errors");
    return [id, detailed ? data : data.episodes];
  }));
  metrics.finish();
  return Object.fromEntries(entries);
};

module.exports = {
  getEpisodesForShows,
  _cachePath: store.file,
};

const fs = require("node:fs");
const path = require("node:path");
const { createStoreReporter } = require("./telemetry/episodeTelemetry");

const fallbackDir = path.join(__dirname, "..", "data");

function cachePath() {
  try {
    fs.mkdirSync("/home/data", { recursive: true });
    fs.accessSync("/home/data", fs.constants.W_OK);
    return "/home/data/episodes.json";
  } catch {
    fs.mkdirSync(fallbackDir, { recursive: true });
    return path.join(fallbackDir, "episodes.json");
  }
}

const UNUSED_MS = 30 * 24 * 60 * 60 * 1000;

// Shared between listeners: never persist user-specific playback information.
const compactEpisodes = (items) => items.filter(Boolean).map(
  ({ id, name, uri, release_date, duration_ms, images }) => ({
    id, name, uri, release_date, duration_ms,
    images: (images || []).map(({ url, width, height }) => ({ url, width, height })),
  }),
);

function createEpisodeStore(file = cachePath(), maxBytes = 25_000_000) {
  // Map insertion order tracks least to most recently used.
  const entries = new Map();
  let bytes = 2; // braces, plus one conservative comma per entry below
  let timer;
  const storage = file === "/home/data/episodes.json" ? "home"
    : file === path.join(fallbackDir, "episodes.json") ? "fallback" : "custom";
  const metrics = createStoreReporter(storage);
  const serializedBytes = () => entries.size ? bytes - 1 : 2;

  function flushSoon() {
    if (timer) return;
    timer = setTimeout(() => {
      timer = undefined;
      let outcome = "written";
      try {
        const data = Object.fromEntries(Array.from(entries, ([id, entry]) => [id, entry.value]));
        fs.writeFileSync(`${file}.tmp`, JSON.stringify(data));
        fs.renameSync(`${file}.tmp`, file);
      } catch {
        outcome = "failed";
      }
      metrics.flush(outcome, entries.size, serializedBytes());
    }, 500);
  }

  function remove(id) {
    bytes -= entries.get(id).size;
    entries.delete(id);
    flushSoon();
  }

  function prune() {
    const cutoff = Date.now() - UNUSED_MS;
    for (const [id, entry] of entries) {
      if (entry.value.lastAccessedAt > cutoff && bytes <= maxBytes) break;
      metrics.eviction(entry.value.lastAccessedAt <= cutoff ? "expired" : "capacityEvictions");
      remove(id);
    }
  }

  function put(id, value) {
    const size = Buffer.byteLength(JSON.stringify({ [id]: value })) - 1;
    if (entries.has(id)) remove(id);
    if (size + 2 > maxBytes) {
      metrics.eviction("oversized");
      return;
    }
    entries.set(id, { value, size });
    bytes += size;
    prune();
  }

  let raw;
  let data;
  let outcome = "readFailed";
  try {
    raw = fs.readFileSync(file, "utf8");
    outcome = "invalid";
    const parsed = JSON.parse(raw);
    data = Object.entries(parsed);
    const records = data
      .filter(([, v]) => Array.isArray(v?.episodes) && Number.isFinite(v.fetchedAt))
      .map(([id, v]) => [id, {
        limitUsed: v.limitUsed, fetchedAt: v.fetchedAt,
        lastAccessedAt: Number.isFinite(v.lastAccessedAt) ? v.lastAccessedAt : v.fetchedAt,
        total: v.total, episodes: compactEpisodes(v.episodes),
      }]);
    records.sort((a, b) => a[1].lastAccessedAt - b[1].lastAccessedAt);
    for (const [id, value] of records) put(id, value);
    if (typeof parsed === "object" && !Array.isArray(parsed)) outcome = "loaded";
    flushSoon();
  } catch (err) {
    data = undefined;
    if (err.code === "ENOENT") outcome = "missing";
  }
  metrics.recovery(outcome, raw, data, entries, serializedBytes());

  return {
    file,
    get(id) {
      prune();
      const entry = entries.get(id);
      if (!entry) return undefined;
      const value = entry.value;
      const delta = String(Date.now()).length - String(value.lastAccessedAt).length;
      entry.size += delta;
      bytes += delta;
      value.lastAccessedAt = Date.now();
      entries.delete(id);
      entries.set(id, entry);
      prune();
      flushSoon();
      return value;
    },
    set(id, limitUsed, items, total) {
      const episodes = compactEpisodes(items);
      const now = Date.now();
      put(id, { limitUsed, episodes, total, fetchedAt: now, lastAccessedAt: now });
      flushSoon();
      return episodes;
    },
  };
}

module.exports = { createEpisodeStore };

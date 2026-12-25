const fs = require("node:fs");
const path = require("node:path");

function cachePath() {
  try {
    fs.mkdirSync("/home/data", { recursive: true });
    fs.accessSync("/home/data", fs.constants.W_OK);
    return "/home/data/episodes.json";
  } catch {
    const dir = path.join(__dirname, "data");
    fs.mkdirSync(dir, { recursive: true });
    return path.join(dir, "episodes.json");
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

  function flushSoon() {
    if (timer) return;
    timer = setTimeout(() => {
      timer = undefined;
      try {
        const data = Object.fromEntries(Array.from(entries, ([id, entry]) => [id, entry.value]));
        fs.writeFileSync(`${file}.tmp`, JSON.stringify(data));
        fs.renameSync(`${file}.tmp`, file);
      } catch (err) {
        console.warn("Failed to flush episode cache:", err.message);
      }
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
      remove(id);
    }
  }

  function put(id, value) {
    const size = Buffer.byteLength(JSON.stringify({ [id]: value })) - 1;
    if (entries.has(id)) remove(id);
    if (size + 2 > maxBytes) return;
    entries.set(id, { value, size });
    bytes += size;
    prune();
  }

  if (fs.existsSync(file)) {
    try {
      const data = JSON.parse(fs.readFileSync(file, "utf8"));
      const records = Object.entries(data)
        .filter(([, v]) => Array.isArray(v?.episodes) && Number.isFinite(v.fetchedAt))
        .map(([id, v]) => [id, {
          limitUsed: v.limitUsed, fetchedAt: v.fetchedAt,
          lastAccessedAt: Number.isFinite(v.lastAccessedAt) ? v.lastAccessedAt : v.fetchedAt,
          total: v.total, episodes: compactEpisodes(v.episodes),
        }]);
      records.sort((a, b) => a[1].lastAccessedAt - b[1].lastAccessedAt);
      for (const [id, value] of records) put(id, value);
      flushSoon();
    } catch (err) {
      console.warn("Failed to load episode cache:", err.message);
    }
  }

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

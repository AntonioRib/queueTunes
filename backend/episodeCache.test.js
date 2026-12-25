const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const axios = require("axios");
const store = require("./episodeStore");

const hour = 3600000;
const day = 24 * hour;
const now = Date.UTC(2026, 11, 25);
const episode = {
  id: "one", name: "音楽", uri: "spotify:episode:one", release_date: "2026-12-25",
  duration_ms: 120000, images: [{ url: "art", width: 20, height: 20 }],
};

function fixture(t, initial = {}) {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "episodes-"));
  const file = path.join(dir, "episodes.json");
  t.after(() => fs.rmSync(dir, { recursive: true }));
  fs.writeFileSync(file, JSON.stringify(initial));
  return { file, saved: () => {
    t.mock.timers.tick(501);
    return JSON.parse(fs.readFileSync(file, "utf8"));
  }};
}

test("startup compacts old entries, removes unused shows and persists read-only touches", (t) => {
  const old = { limitUsed: 10, fetchedAt: now - 29 * day,
    episodes: [null, { ...episode, description: "large", resume_point: { fully_played: true } }] };
  const { file, saved } = fixture(t, { active: old, unused: { ...old, fetchedAt: now - 30 * day } });
  const cache = store.createEpisodeStore(file);
  assert.deepEqual(saved(), { active: { ...old, lastAccessedAt: old.fetchedAt, episodes: [episode] } });
  cache.get("active");
  assert.equal(saved().active.lastAccessedAt, now + 501);
  t.mock.timers.tick(2 * day);
  const restarted = store.createEpisodeStore(file);
  assert.equal(restarted.get("active").fetchedAt, old.fetchedAt);
  t.mock.timers.tick(30 * day);
  assert.equal(restarted.get("active"), undefined);
  assert.deepEqual(saved(), {});
});

test("evicts the least recently used show by UTF-8 bytes, not character count", (t) => {
  const { file, saved } = fixture(t);
  const item = { ...episode, name: "音".repeat(100) };
  const cache = store.createEpisodeStore(file, 1400);
  cache.set("a", 10, [item], 50);
  cache.set("b", 10, [item], 50);
  cache.get("a");
  cache.set("c", 10, [item], 50);
  cache.set("huge", 10, Array(10).fill(item), 50);
  assert.deepEqual(Object.keys(saved()).sort(), ["a", "c"]);
  assert.ok(fs.statSync(file).size <= 1400);
  assert.equal(cache.get("b"), undefined);
});

function spotify(t, initial) {
  const { file, saved } = fixture(t, initial);
  const create = store.createEpisodeStore;
  t.mock.method(store, "createEpisodeStore", () => create(file));
  const get = t.mock.method(axios, "get", async () => ({ data: { items: [episode], total: 20 } }));
  const restart = () => {
    delete require.cache[require.resolve("./episodeCache")];
    const { getEpisodesForShows } = require("./episodeCache");
    return (counts, detailed = true) =>
      getEpisodesForShows(Object.keys(counts), 5, async () => "mock", counts, detailed);
  };
  return { get, restart, load: restart(), saved };
}

test("unchanged shows survive hourly checks and restart, then reconcile after seven days", async (t) => {
  const { load, get, saved, restart } = spotify(t);
  const counts = Object.fromEntries(Array.from({ length: 43 }, (_, i) => [`s${i}`, 20]));
  await load(counts);
  assert.equal(get.mock.callCount(), 43);
  t.mock.timers.tick(hour + 60000);
  await load(counts);
  await new Promise(setImmediate);
  assert.equal(get.mock.callCount(), 43);
  assert.equal(saved().s0.total, 20);
  const again = restart();
  t.mock.timers.setTime(now + 6 * day);
  await again(counts);
  assert.equal(get.mock.callCount(), 43);
  t.mock.timers.setTime(now + 7 * day);
  await Promise.all([again(counts), again(counts)]);
  assert.equal(get.mock.callCount(), 86);
});

test("backfills missing totals, bounds inconsistent hints and accepts a new count", async (t) => {
  const { load, get } = spotify(t, { a: { episodes: [], limitUsed: 10, fetchedAt: now - 2 * hour } });
  const result = await load({ a: 21 });
  assert.deepEqual(result.a, { status: "ok", episodes: [episode] });
  t.mock.timers.tick(hour);
  await load({ a: 21 });
  assert.equal(get.mock.callCount(), 1);
  get.mock.mockImplementation(async () => ({ data: { items: [], total: 0 } }));
  assert.deepEqual(await load({ a: 0 }), { a: { status: "ok", episodes: [] } });
  assert.deepEqual(await load({ a: 0 }, false), { a: [] });
  assert.equal(get.mock.callCount(), 2);
});

test("distinguishes stale, failed and successful shows and retries after backoff", async (t) => {
  const { load, get } = spotify(t);
  await load({ a: 20, b: 20 });
  t.mock.timers.tick(hour);
  get.mock.mockImplementation(async () => { throw new Error("offline"); });
  const counts = { a: 19, b: 20, c: 2 };
  const data = await load(counts);
  assert.deepEqual(data.a, { status: "stale", episodes: [episode] });
  assert.equal(data.b.status, "ok");
  assert.equal(data.c.status, "error");
  await load(counts);
  assert.equal(get.mock.callCount(), 4);
  t.mock.timers.tick(60000);
  get.mock.mockImplementation(async () => ({ data: { items: [], total: 19 } }));
  assert.equal((await load(counts)).a.status, "ok");
  assert.equal(get.mock.callCount(), 6);
});

test("alternating market counts each get one lookup until their own expiry", async (t) => {
  const { get, load } = spotify(t);
  for (const hint of [21, 22, 21, 22]) {
    await load({ a: hint });
    t.mock.timers.tick(61000);
  }
  assert.equal(get.mock.callCount(), 2);
  t.mock.timers.setTime(now + day);
  await load({ a: 21 });
  assert.equal(get.mock.callCount(), 3);
});

test("a deeper concurrent request waits for a sufficient page before returning ok", async (t) => {
  const { get, load } = spotify(t);
  get.mock.mockImplementation(async (_, { params }) => ({
    data: { items: Array(params.limit).fill(episode), total: 50 },
  }));
  const { getEpisodesForShows } = require("./episodeCache");
  const deep = () => getEpisodesForShows(["a"], 50, async () => "mock", { a: 50 }, true);
  const [small, large, other] = await Promise.all([load({ a: 50 }), deep(), deep()]);
  assert.equal(small.a.episodes.length, 5);
  assert.equal(large.a.episodes.length, 50);
  assert.equal(other.a.episodes.length, 50);
  assert.equal(get.mock.callCount(), 2);
});

test("honors Retry-After beyond local failure backoff", async (t) => {
  const { load, get } = spotify(t);
  get.mock.mockImplementation(async () => {
    throw Object.assign(new Error("limited"), { response: { status: 429, headers: { "retry-after": "120" } } });
  });

  const pending = load({ a: 1 });
  for (let i = 0; i < 2; i++) {
    await new Promise(setImmediate);
    t.mock.timers.tick(120000);
  }
  await pending;
  t.mock.timers.tick(61000);
  await load({ a: 1 });
  assert.equal(get.mock.callCount(), 3);
});

for (const size of [85, 125]) {
  test(`${size} shows only fetch changed episode lists across batches`, async (t) => {
    const { get, load } = spotify(t);
    const counts = Object.fromEntries(Array.from({ length: size }, (_, i) => [`s${i}`, 20]));
    const visit = async () => {
      const entries = Object.entries(counts);
      const before = get.mock.callCount();
      await load(Object.fromEntries(entries.slice(0, 100)));
      if (size > 100) await load(Object.fromEntries(entries.slice(100)));
      return get.mock.callCount() - before;
    };
    assert.equal(await visit(), size);
    t.mock.timers.tick(2 * hour);
    assert.equal(await visit(), 0);
    counts.s0++;
    counts[`s${size - 1}`]--;
    assert.equal(await visit(), 2);
  });
}

const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const axios = require("axios");
const store = require("../src/episodeStore");

const hour = 3600000;
const day = 24 * hour;
const now = Date.UTC(2026, 11, 25);
const episode = {
  id: "one", name: "音楽", uri: "spotify:episode:one", release_date: "2026-12-25",
  duration_ms: 120000, images: [{ url: "art", width: 20, height: 20 }],
};

function fixture(t, initial = {}) {
  const logs = [];
  for (const method of ["info", "warn"]) {
    t.mock.method(console, method, (line) => logs.push(JSON.parse(line)));
  }
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "episodes-"));
  const file = path.join(dir, "episodes.json");
  t.after(() => fs.rmSync(dir, { recursive: true }));
  fs.writeFileSync(file, JSON.stringify(initial));
  return { file, logs, saved: () => {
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
  const { file, saved, logs } = fixture(t);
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
  assert.equal(logs.at(-1).capacityEvictions, 1);
  assert.equal(logs.at(-1).oversized, 1);
  assert.equal(logs.at(-1).bytes, fs.statSync(file).size);
});

test("reports recovery losses and failed writes without paths or record contents", (t) => {
  const { file, logs } = fixture(t, {
    privateShow: { episodes: [episode], fetchedAt: now },
    expired: { episodes: [], fetchedAt: now - 30 * day },
    invalid: { episodes: "privatePayload" },
  });
  store.createEpisodeStore(file);
  assert.equal(logs[0]?.restored, 1);
  assert.equal(logs[0].discarded, 2);
  assert.equal(logs[0].expired, 1);
  assert.ok(logs[0].discardedBytes > 0);
  t.mock.method(fs, "renameSync", () => { throw new Error(file); });
  t.mock.timers.tick(501);
  assert.equal(logs[1].outcome, "failed");
  assert.equal(logs[1].writeFailures, 1);
  assert.equal(logs[1].bytes, logs[0].restoredBytes);
  fs.writeFileSync(file, "privatePayload");
  store.createEpisodeStore(file);
  assert.equal(logs[2].outcome, "invalid");
  fs.unlinkSync(file);
  store.createEpisodeStore(file);
  assert.equal(logs[3].outcome, "missing");
  assert.doesNotMatch(JSON.stringify(logs), /private|episodes-|音楽/);
});

test("unmeasurable discarded data cannot prevent startup or hide restored shows", (t) => {
  const { file, logs } = fixture(t);
  const nested = "[".repeat(20000) + "0" + "]".repeat(20000);
  fs.writeFileSync(file, `{"bad":${nested},"valid":{"episodes":[],"fetchedAt":${now}}}`);
  const cache = store.createEpisodeStore(file);
  assert.deepEqual(cache.get("valid").episodes, []);
  assert.equal(logs[0].discarded, 1);
  assert.equal(logs[0].discardedBytes, null);
});

function spotify(t, initial) {
  const { file, saved, logs } = fixture(t, initial);
  const create = store.createEpisodeStore;
  t.mock.method(store, "createEpisodeStore", () => create(file));
  const get = t.mock.method(axios, "get", async () => ({ data: { items: [episode], total: 20 } }));
  const restart = () => {
    delete require.cache[require.resolve("../src/episodeCache")];
    const { getEpisodesForShows } = require("../src/episodeCache");
    return (counts, detailed = true, manualRefresh = false) =>
      getEpisodesForShows(Object.keys(counts), 5, async () => "mock", counts, detailed, manualRefresh);
  };
  return { get, restart, load: restart(), saved, logs };
}

test("85 concurrent cold lookups join once each, then warm and restored counts avoid reads", async (t) => {
  const { get, load, saved, restart, logs } = spotify(t);
  const counts = Object.fromEntries(Array.from({ length: 85 }, (_, i) => [`private${i}`, 20]));
  await Promise.all([load(counts), load(counts)]);
  assert.equal(get.mock.callCount(), 85);
  const batches = logs.filter(row => row.event === "episodeBatch");
  assert.deepEqual(batches.map(row => [row.cold, row.joined, row.attempts]).sort(),
    [[85, 0, 85], [85, 85, 0]]);
  t.mock.timers.tick(2 * hour);
  await load(counts);
  assert.equal(logs.at(-1).hits, 85);
  saved();
  assert.equal(logs.at(-1).entries, 85);
  assert.equal(logs.at(-1).writes, 2);
  const again = restart();
  assert.equal(logs.at(-1).restored, 85);
  await again(counts);
  assert.equal(logs.at(-1).attempts, 0);
  assert.equal(get.mock.callCount(), 85);
  await again({ ...counts, private0: 21 });
  assert.equal(get.mock.callCount(), 86);
  assert.equal(logs.at(-1).changed, 1);
  assert.equal(logs.at(-1).hits, 84);
  assert.equal(logs.at(-1).attempts, 1);
  assert.doesNotMatch(JSON.stringify(logs), /private|mock|音楽/);
});

test("burst peak spans batches, expires after 30 seconds and excludes token failures", async (t) => {
  const { load, logs, get } = spotify(t);
  get.mock.mockImplementation(async () => {
    t.mock.timers.tick(50);
    return { data: { items: [], total: 1 } };
  });
  await load({ a: 1 });
  await load({ b: 1 });
  assert.equal(logs.at(-1).peakAttempts30s, 2);
  assert.equal(logs.at(-1).upstreamMs, 50);
  t.mock.timers.tick(30000);
  await load({ c: 1 });
  assert.equal(logs.at(-1).peakAttempts30s, 1);
  await require("../src/episodeCache").getEpisodesForShows(["d"], 5, async () => null);
  assert.equal(logs.at(-1).attempts, 0);
  assert.equal(logs.at(-1).errors, 1);
});

test("a backward clock adjustment resets the burst window without reporting negative timings", async (t) => {
  const { load, logs, get } = spotify(t);
  get.mock.mockImplementationOnce(async () => {
    t.mock.timers.setTime(now - 1000);
    return { data: { items: [], total: 1 } };
  });
  await load({ a: 1 });
  assert.equal(logs.at(-1).upstreamMs, 0);
  assert.equal(logs.at(-1).durationMs, 0);
  await load({ b: 1 });
  assert.equal(logs.at(-1).peakAttempts30s, 1);
});

test("legacy stale responses do not wait for background attempts or expose failures", async (t) => {
  const { load, logs, get } = spotify(t, {
    privateShow: { limitUsed: 10, fetchedAt: now - 2 * hour, episodes: [episode] },
  });
  let reject;
  get.mock.mockImplementation(() => new Promise((_, fail) => { reject = fail; }));
  assert.deepEqual(await load({ privateShow: undefined }, false), { privateShow: [episode] });
  reject(new Error("privatePayload"));
  await new Promise(setImmediate);
  assert.equal(logs.at(-1).stale, 1);
  assert.equal(logs.at(-1).attempts, 1);
  assert.equal(logs.at(-1).refreshFailures, 1);
  assert.doesNotMatch(JSON.stringify(logs), /private/);
});

const history = (dates) => ({
  total: 600, fetchedAt: now, limitUsed: 10,
  episodes: dates.map((release_date, i) => ({ ...episode, id: `old${i}`, release_date })),
});

for (const [count, date, interval] of [
  [8, "2026-12-19", hour],
  [7, "2026-12-25", 3 * hour],
  [4, "2026-12-25", 3 * hour],
  [3, "2026-12-25", 12 * hour],
  [1, "2026-12-19", 12 * hour],
  [1, "2026-12-18", day],
  [1, "2026-11-26", day],
  [1, "2026-11-25", 7 * day],
]) {
  test(`${count} releases on ${date}: refresh a rolling catalog after ${interval / hour}h`, async (t) => {
    const entry = history(Array(count).fill(date));
    entry.episodes.push(entry.episodes[0]);
    const { load, get } = spotify(t, { a: entry });
    get.mock.mockImplementation(async () => ({ data: { items: [episode], total: 600 } }));
    t.mock.timers.tick(interval - 1);
    assert.equal((await load({ a: 600 })).a.episodes[0].id, "old0");
    assert.equal(get.mock.callCount(), 0);
    t.mock.timers.tick(1);
    assert.equal((await load({ a: 600 })).a.episodes[0].id, "one");
    assert.equal(get.mock.callCount(), 1);
  });
}

test("invalid, partial and future dates do not make an idle feed active", async (t) => {
  const { load, get } = spotify(t, { a: history(["2026-12", "2026-11-31", "2026-12-26", "bad"]) });
  t.mock.timers.tick(day);
  await load({ a: 600 });
  assert.equal(get.mock.callCount(), 0);
});

test("manual refresh shares a 15-minute cooldown only for active shows, including after restart", async (t) => {
  const { load, get, restart, saved } = spotify(t, {
    active: history(["2026-12-19"]), quiet: history(["2026-12-18"]),
  });
  const counts = { active: 600, quiet: 600 };
  get.mock.mockImplementation(async () => ({ data: { items: [episode], total: 600 } }));
  t.mock.timers.tick(899000);
  await load(counts, true, true);
  assert.equal(get.mock.callCount(), 0);
  t.mock.timers.tick(1000);
  const [first, second] = await Promise.all([load(counts, true, true), load(counts, true, true)]);
  assert.equal(first.active.episodes[0].id, "one");
  assert.equal(second.quiet.episodes[0].id, "old0");
  assert.equal(get.mock.callCount(), 1);
  saved();
  await restart()(counts, true, true);
  assert.equal(get.mock.callCount(), 1);
});

test("manual refresh shortens missing-count freshness but honors failure backoff", async (t) => {
  const { load, get } = spotify(t, { a: history(["2026-12-25"]) });
  t.mock.timers.tick(15 * 60000);
  get.mock.mockImplementation(async () => { throw new Error("offline"); });
  assert.equal((await load({ a: undefined }, true, true)).a.status, "stale");
  assert.equal((await load({ a: 600 }, true, true)).a.status, "stale");
  assert.equal(get.mock.callCount(), 1);
});

test("new counts use one minute; a known market mismatch uses the manual cooldown", async (t) => {
  const { load, get } = spotify(t, { a: history(["2026-12-25"]) });
  const refresh = () => load({ a: 601 }, true, true);
  t.mock.timers.tick(59999);
  assert.equal((await refresh()).a.status, "stale");
  t.mock.timers.tick(1);
  await refresh();
  assert.equal(get.mock.callCount(), 1);
  t.mock.timers.tick(14 * 60000);
  await refresh();
  assert.equal(get.mock.callCount(), 1);
  t.mock.timers.tick(60000);
  await refresh();
  assert.equal(get.mock.callCount(), 2);
});

test("inactive shows survive hourly checks and restart, then reconcile after seven days", async (t) => {
  const { load, get, saved, restart } = spotify(t);
  get.mock.mockImplementation(async () => ({
    data: { items: [{ ...episode, release_date: "2026-10-01" }], total: 20 },
  }));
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
  const { getEpisodesForShows } = require("../src/episodeCache");
  const deep = () => getEpisodesForShows(["a"], 50, async () => "mock", { a: 50 }, true);
  const [small, large, other] = await Promise.all([load({ a: 50 }), deep(), deep()]);
  assert.equal(small.a.episodes.length, 5);
  assert.equal(large.a.episodes.length, 50);
  assert.equal(other.a.episodes.length, 50);
  assert.equal(get.mock.callCount(), 2);
});

test("honors Retry-After beyond local failure backoff", async (t) => {
  const { load, get, logs } = spotify(t);
  get.mock.mockImplementation(async () => {
    throw Object.assign(new Error("limited"), { response: { status: 429, headers: { "retry-after": "120" } } });
  });

  const pending = load({ a: 1 });
  for (let i = 0; i < 2; i++) {
    await new Promise(setImmediate);
    t.mock.timers.tick(120000);
  }
  await pending;
  const row = logs.at(-1);
  assert.equal(row.attempts, 3);
  assert.equal(row.retries, 2);
  assert.equal(row.rateLimited, 3);
  assert.equal(row.maxRetryAfterMs, 120000);
  assert.equal(row.upstreamMs, 0);
  assert.equal(row.errors, 1);
  assert.equal(row.durationMs, 240000);
  t.mock.timers.tick(61000);
  await load({ a: 1 });
  assert.equal(get.mock.callCount(), 3);
  assert.equal(logs.at(-1).backoff, 1);
  assert.equal(logs.at(-1).attempts, 0);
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

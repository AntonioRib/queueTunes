const elapsed = (start) => Math.max(0, Date.now() - start);

// One rolling window per cache, shared by all batches. Bucket simultaneous starts.
function createBatchReporter() {
  const starts = new Map();
  let recent = 0;
  let last = 0;

  function recordStart(now) {
    if (now < last) {
      starts.clear();
      recent = 0;
    }
    last = now;
    for (const [time, count] of starts) {
      if (time > now - 30000) break;
      recent -= count;
      starts.delete(time);
    }
    starts.set(now, (starts.get(now) || 0) + 1);
    return ++recent;
  }

  return function startBatch(shows) {
    const start = Date.now();
    const row = {
      event: "episodeBatch", shows, hits: 0, guardedHits: 0, freshHits: 0,
      cold: 0, deeper: 0, changed: 0, recheck: 0, noHint: 0, noTotal: 0,
      backoff: 0, throttled: 0, joined: 0, attempts: 0, retries: 0, rateLimited: 0,
      maxRetryAfterMs: null, peakAttempts30s: 0, upstreamMs: 0, refreshFailures: 0,
      stale: 0, errors: 0,
    };
    const background = [];
    return {
      count(key) {
        row[key]++;
      },
      hit(kind) {
        row.hits++;
        if (kind) row[kind]++;
      },
      async attempt(retry, request) {
        const started = Date.now();
        row.peakAttempts30s = Math.max(row.peakAttempts30s, recordStart(started));
        row.attempts++;
        if (retry) row.retries++;
        try {
          return await request();
        } finally {
          row.upstreamMs += elapsed(started);
        }
      },
      rateLimited(delay) {
        row.rateLimited++;
        if (delay !== undefined) row.maxRetryAfterMs = Math.max(row.maxRetryAfterMs, delay);
      },
      observe(refresh) {
        // Handle rejections immediately; only the log waits for legacy refreshes.
        background.push(Promise.allSettled([refresh]));
      },
      finish() {
        row.durationMs = elapsed(start);
        row.background = background.length;
        Promise.all(background).then(() => console.info(JSON.stringify(row)));
      },
    };
  };
}

function discardedSize(records, entries) {
  if (!records) return null;
  let bytes = 0;
  try {
    for (const [id, value] of records) {
      if (!entries.has(id)) bytes += Buffer.byteLength(JSON.stringify({ [id]: value })) - 2;
    }
  } catch (err) {
    // JSON.parse accepts deeper records than JSON.stringify can measure.
    if (err instanceof RangeError) return null;
    throw err;
  }
  return bytes;
}

function createStoreReporter(storage) {
  const totals = { writes: 0, writeFailures: 0, expired: 0, capacityEvictions: 0, oversized: 0 };
  return {
    eviction(reason) {
      totals[reason]++;
    },
    flush(outcome, entries, bytes) {
      const failed = outcome === "failed";
      totals[failed ? "writeFailures" : "writes"]++;
      const report = failed ? console.warn : console.info;
      report(JSON.stringify({ event: "episodeFlush", storage, outcome, entries, bytes, ...totals }));
    },
    recovery(outcome, raw, records, entries, restoredBytes) {
      const report = outcome === "invalid" || outcome === "readFailed" ? console.warn : console.info;
      report(JSON.stringify({
        event: "episodeRecovery", storage, outcome,
        fileBytes: raw === undefined ? null : Buffer.byteLength(raw),
        discarded: records ? records.length - entries.size : null,
        discardedBytes: discardedSize(records, entries),
        restored: entries.size, restoredBytes, ...totals,
      }));
    },
  };
}

module.exports = { createBatchReporter, createStoreReporter };

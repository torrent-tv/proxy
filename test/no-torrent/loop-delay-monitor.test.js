import assert from "node:assert/strict";
import { syncBuiltinESMExports } from "node:module";
import perfHooks from "node:perf_hooks";
import test from "node:test";

const NS_PER_MS = 1_000_000;

test("overlapping loop-delay windows preserve their own samples", async (t) => {
  const active = new Set();
  t.mock.method(perfHooks, "monitorEventLoopDelay", () => {
    const samples = [];
    return {
      get count() { return samples.length; },
      get mean() { return samples.reduce((sum, value) => sum + value, 0) / samples.length; },
      get max() { return samples.length ? Math.max(...samples) : 0; },
      percentile(percent) {
        const sorted = samples.toSorted((a, b) => a - b);
        return sorted[Math.ceil(sorted.length * percent / 100) - 1];
      },
      reset() { samples.length = 0; },
      enable() { active.add(samples); },
      disable() { active.delete(samples); }
    };
  });
  syncBuiltinESMExports();
  t.after(() => {
    t.mock.restoreAll();
    syncBuiltinESMExports();
  });

  function record(ms) {
    for (const samples of active) {
      samples.push(ms * NS_PER_MS);
    }
  }

  const perf = await import("../../utils/perf.js");
  // Exercise the old singleton before the new factory exists so the red
  // result measures the discarded samples.
  const openWindow = perf.loopDelayMonitor ?? (() => ({
    read: perf.eventLoopDelay,
    reset: perf.resetEventLoopDelay,
    close() {}
  }));
  const first = openWindow();
  t.after(() => first.close());
  record(6);

  const second = openWindow();
  let secondClosed = false;
  t.after(() => {
    if (!secondClosed) second.close();
  });
  record(4);
  const secondBeforeReset = second.read();
  second.reset();
  record(2);

  assert.deepEqual(first.read(), { meanMs: 4, p99Ms: 6, maxMs: 6 });
  assert.deepEqual(secondBeforeReset, { meanMs: 4, p99Ms: 4, maxMs: 4 }, "a new window begins at its own start");
  assert.deepEqual(second.read(), { meanMs: 2, p99Ms: 2, maxMs: 2 });
  second.close();
  secondClosed = true;
  record(8);
  assert.equal(first.read().maxMs, 8, "closing the second window leaves the first sampling");
});

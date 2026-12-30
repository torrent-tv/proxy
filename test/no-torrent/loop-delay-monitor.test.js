/**
 * @file Every block of the event loop of at least the sampling interval is in the reading taken when it ends or in the
 * next one (torrent-tv/meta#588). The clock and the interval are moved by the test; one check uses a real worker.
 */

import assert from "node:assert/strict";
import test from "node:test";
import { Worker } from "node:worker_threads";

import { loopDelayMonitor } from "../../utils/perf.js";

const AC17 = {};
/** The sampling interval of the specification. */
const INTERVAL_MS = 20;

/**
 * A clock and timers the test moves. `pass` lets time go by with the loop blocked, so no timer fires; `fire` lets the
 * time go by and then the due interval fire once.
 *
 * @param {import("node:test").TestContext} t
 */
function movedClock(t) {
  let now = 1_000;
  t.mock.method(performance, "now", () => now);
  t.mock.method(process.hrtime, "bigint", () => BigInt(Math.round(now * 1e6)));
  t.mock.timers.enable({ apis: ["setInterval", "Date"], now: 1_000 });
  return {
    pass(ms) { now += ms; },
    fire(ms) {
      now += ms;
      t.mock.timers.tick(INTERVAL_MS);
    }
  };
}

/** A histogram of Node keeps three significant figures, so a value is compared to one part in 500. */
function near(actual, expected, what) {
  assert.ok(Math.abs(actual - expected) <= expected / 500, `${what}: ${actual} ms, expected ${expected} ms`);
}

function open(t) {
  const monitor = loopDelayMonitor();
  t.after(() => monitor.close());
  return monitor;
}

test("a block that ends just before a reading is in that reading and not in the next", AC17, (t) => {
  const clock = movedClock(t);
  const monitor = open(t);
  clock.pass(100);
  near(monitor.take().maxMs, 100, "max of the reading after the block");
  clock.fire(INTERVAL_MS);
  near(monitor.take().maxMs, INTERVAL_MS, "max of the next reading");
});

test("a block that begins right after a reading is in the next reading", AC17, (t) => {
  const clock = movedClock(t);
  const monitor = open(t);
  clock.fire(INTERVAL_MS);
  monitor.take();
  clock.fire(100);
  near(monitor.take().maxMs, 100, "max");
});

test("a time of exactly the sampling interval since the last sample is in the reading", AC17, (t) => {
  const clock = movedClock(t);
  const monitor = open(t);
  clock.pass(INTERVAL_MS);
  near(monitor.take().maxMs, INTERVAL_MS, "max");
});

test("a reading between two samples leaves the time before it to the next sample", AC17, (t) => {
  const clock = movedClock(t);
  const monitor = open(t);
  clock.fire(INTERVAL_MS);
  monitor.take();
  clock.pass(INTERVAL_MS - 1);
  assert.equal(monitor.take(), null, "a time shorter than the interval is no sample");
  clock.fire(100);
  near(monitor.take().maxMs, 100 + INTERVAL_MS - 1, "max");
});

test("a reading says the mean, the 99th percentile and the greatest sample, and empties the window", AC17, (t) => {
  const clock = movedClock(t);
  const monitor = open(t);
  clock.fire(30);
  clock.fire(40);
  clock.fire(50);
  const reading = monitor.take();
  near(reading.meanMs, 40, "mean");
  near(reading.p99Ms, 50, "p99");
  near(reading.maxMs, 50, "max");
  assert.equal(monitor.take(), null);
});

test("a monitor without a sample reads as null", AC17, (t) => {
  movedClock(t);
  assert.equal(open(t).take(), null);
});

test("after close the interval records nothing", AC17, (t) => {
  const clock = movedClock(t);
  const monitor = open(t);
  monitor.close();
  for (let count = 0; count < 3; count += 1) clock.fire(100);
  const reading = monitor.take();
  // A reading of a closed monitor may still record the whole time itself; the interval records no part of it.
  if (reading !== null) near(reading.maxMs, 300, "max");
});

test("two monitors do not share samples, and closing one leaves the other sampling", AC17, (t) => {
  const clock = movedClock(t);
  const first = open(t);
  clock.fire(30);
  const second = open(t);
  clock.fire(40);
  const secondReading = second.take();
  near(secondReading.meanMs, 40, "a monitor begins at its own opening");
  near(secondReading.maxMs, 40, "max of the second");
  clock.fire(25);
  const firstReading = first.take();
  near(firstReading.meanMs, (30 + 40 + 25) / 3, "mean of the first, not emptied by the reading of the second");
  near(firstReading.maxMs, 40, "max of the first");
  near(second.take().maxMs, 25, "max of the second after its reading");
  second.close();
  clock.fire(80);
  near(first.take().maxMs, 80, "max of the first after the second closed");
});

test("in a worker, a reading asked for by a message sent before a block has the block", { timeout: 10_000, ...AC17 },
  async (t) => {
    const blockMs = 100;
    const worker = new Worker(`
      const { parentPort } = require("node:worker_threads");
      import(${JSON.stringify(new URL("../../utils/perf.js", import.meta.url).href)}).then(({ loopDelayMonitor }) => {
        const monitor = loopDelayMonitor();
        parentPort.on("message", (message) => {
          try {
            if (message === "block") {
              monitor.take();
              parentPort.postMessage({ blocking: true });
              const until = performance.now() + ${blockMs};
              while (performance.now() < until);
              return;
            }
            parentPort.postMessage({ reading: monitor.take() });
          } catch (error) {
            parentPort.postMessage({ failed: String(error) });
          }
        });
        parentPort.postMessage({ ready: true });
      });
    `, { eval: true });
    t.after(() => worker.terminate());
    const answers = [];
    const done = new Promise((resolve, reject) => {
      worker.on("error", reject);
      worker.on("message", (message) => {
        if (message.ready) {
          // Both are queued before the block begins, so the second is served right after it.
          worker.postMessage("block");
          worker.postMessage("read");
        }
        answers.push(message);
        if (message.failed) reject(new Error(message.failed));
        if (message.reading !== undefined) resolve(message.reading);
      });
    });
    const reading = await done;
    assert.ok(reading && reading.maxMs >= blockMs * (1 - 1 / 500), `max is ${reading?.maxMs} ms of a block of ${blockMs} ms`);
  });

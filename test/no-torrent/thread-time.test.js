/**
 * @file Where the time of one operation on the main thread went
 * (torrent-tv/meta#591, OpenSpec change `fragment-read-parts`).
 *
 * A reading states the clock, the event loop's turns and idle time, the
 * thread's processor time and its time on a run queue. The parts of several
 * operations are the sums of the differences of their readings, and the rest is
 * the time none of them accounts for. A kernel that does not state the run queue
 * time is answered `null`, once and for good, without a throw.
 *
 * The sources and the file functions are fakes; only the checks of the default
 * sources read the real ones, and they state no value: each reading lies between
 * two the check takes itself. The scheduler's file is faked there too.
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { performance } from "node:perf_hooks";
import test from "node:test";

/** Loaded per check: `utils/thread-time.js`. */
const threadTimeModule = () => import("../../utils/thread-time.js");

const SCHEDSTAT = "/proc/thread-self/schedstat";

/** A reading with every value 0 but the ones given. */
const reading = (values = {}) => ({ atMs: 0, turns: 0, idleMs: 0, cpuMs: 0, runqMs: 0, ...values });

/**
 * File functions that answer each read with the next of `texts`, the last one
 * from then on. A text that is an `Error` is thrown.
 */
function fakeSchedstat(...texts) {
  const opened = [];
  const reads = [];
  return {
    opened,
    reads,
    openSync(path) {
      opened.push(path);
      return 7;
    },
    readSync(fd, buffer, offset, length, position) {
      const text = texts[Math.min(reads.length, texts.length - 1)];
      reads.push({ fd, offset, position });
      if (text instanceof Error) throw text;
      return buffer.write(text, offset, length);
    }
  };
}

const systemError = (code) => Object.assign(new Error(`${code}: fixture`), { code });

// ── The sum of the parts ─────────────────────────────────────────────────────

test("the parts are the sums of the differences of the readings, and the rest is what they leave of the time",
  async () => {
    const { createReadParts } = await threadTimeModule();
    const parts = createReadParts();

    parts.add(
      reading({ atMs: 100, turns: 40, idleMs: 7, cpuMs: 3, runqMs: 2 }),
      reading({ atMs: 130, turns: 43, idleMs: 12, cpuMs: 9, runqMs: 3 })
    );
    parts.add(
      reading({ atMs: 500, turns: 90, idleMs: 70, cpuMs: 30, runqMs: 20 }),
      reading({ atMs: 512.5, turns: 92, idleMs: 72.5, cpuMs: 34, runqMs: 21 })
    );

    assert.equal(parts.wallMs, 42.5);
    assert.equal(parts.text(), "[reads=2 waited=2 turns=5 cpuMs=10.0 runqMs=2.0 idleMs=7.5 restMs=23.0]");
  });

test("a read during which the event loop did not turn is counted as a read and not as one that waited",
  async () => {
    const { createReadParts } = await threadTimeModule();
    const parts = createReadParts();

    parts.add(reading({ turns: 5 }), reading({ atMs: 1, turns: 5 }));
    parts.add(reading({ turns: 5 }), reading({ atMs: 1, turns: 6 }));
    parts.add(reading({ turns: 6 }), reading({ atMs: 1, turns: 6 }));

    assert.match(parts.text(), /^\[reads=3 waited=1 turns=1 /);
  });

test("no read gives parts of zero", async () => {
  const { createReadParts } = await threadTimeModule();
  const parts = createReadParts();

  assert.equal(parts.wallMs, 0);
  assert.equal(parts.text(), "[reads=0 waited=0 turns=0 cpuMs=0.0 runqMs=0.0 idleMs=0.0 restMs=0.0]");
});

test("the rest is negative when the processor, run queue and idle times overlap past the time",
  async () => {
    const { createReadParts } = await threadTimeModule();
    const parts = createReadParts();

    parts.add(reading(), reading({ atMs: 10, idleMs: 8, cpuMs: 1, runqMs: 3 }));

    assert.equal(parts.text(), "[reads=1 waited=0 turns=0 cpuMs=1.0 runqMs=3.0 idleMs=8.0 restMs=-2.0]");
  });

test("each time is stated in milliseconds with one decimal", async () => {
  const { createReadParts } = await threadTimeModule();
  const parts = createReadParts();

  parts.add(reading(), reading({ atMs: 20.04, turns: 1, idleMs: 2.04, cpuMs: 1.26, runqMs: 0.06 }));

  assert.equal(parts.text(), "[reads=1 waited=1 turns=1 cpuMs=1.3 runqMs=0.1 idleMs=2.0 restMs=16.7]");
});

for (const [what, before, after] of [
  ["before the read", null, 4],
  ["after the read", 4, null],
  ["both before and after", null, null]
]) {
  test(`a run queue time that is null ${what} makes the sum n/a, and the rest takes that time`,
    async () => {
      const { createReadParts } = await threadTimeModule();
      const parts = createReadParts();

      parts.add(reading({ runqMs: 1 }), reading({ atMs: 10, idleMs: 2, cpuMs: 3, runqMs: 2 }));
      parts.add(reading({ runqMs: before }), reading({ atMs: 10, idleMs: 2, cpuMs: 3, runqMs: after }));
      // Numbers after a null do not bring the sum back.
      parts.add(reading({ runqMs: 1 }), reading({ atMs: 10, idleMs: 2, cpuMs: 3, runqMs: 2 }));

      assert.equal(parts.wallMs, 30);
      assert.equal(parts.text(), "[reads=3 waited=0 turns=0 cpuMs=9.0 runqMs=n/a idleMs=6.0 restMs=15.0]");
    });
}

// ── The readings ─────────────────────────────────────────────────────────────

test("a reading states what each source answers, and the turns alone ask only the loop count",
  async () => {
    const { createThreadTime } = await threadTimeModule();
    const asked = [];
    const source = (name, value) => () => {
      asked.push(name);
      return value;
    };
    const threadTime = createThreadTime({
      now: source("now", 11),
      loopCount: source("loopCount", 22),
      loopIdle: source("loopIdle", 33),
      cpuMs: source("cpuMs", 44),
      runDelay: source("runDelay", 55)
    });

    assert.deepEqual(threadTime.read(), { atMs: 11, turns: 22, idleMs: 33, cpuMs: 44, runqMs: 55 });
    const first = asked.splice(0);
    assert.deepEqual([...first].sort(), ["cpuMs", "loopCount", "loopIdle", "now", "runDelay"]);
    threadTime.read();
    assert.deepEqual(asked.splice(0), first, "the sources are not asked in the same order every time");
    assert.equal(threadTime.turns(), 22);
    assert.deepEqual(asked, ["loopCount"]);
  });

test("a reading with no sources given is made of the clock, the event loop and the thread's own times",
  { timeout: 5_000 }, async () => {
    const { createThreadTime } = await threadTimeModule();
    const threadTime = createThreadTime();
    // The same quantities, asked of Node by the check itself.
    const own = () => {
      const { user, system } = process.threadCpuUsage();
      return {
        atMs: performance.now(),
        turns: performance.nodeTiming.uvMetricsInfo.loopCount,
        idleMs: performance.eventLoopUtilization().idle,
        cpuMs: (user + system) / 1000
      };
    };

    const first = own();
    const before = threadTime.read();
    await new Promise((resolve) => setImmediate(resolve));
    await new Promise((resolve) => setImmediate(resolve));
    const after = threadTime.read();
    const last = own();

    for (const name of ["atMs", "turns", "idleMs", "cpuMs"]) {
      const inOrder = [first[name], before[name], after[name], last[name]];
      assert.deepEqual(inOrder, [...inOrder].sort((a, b) => a - b), `${name} is not the thread's own`);
    }
    assert.ok(before.runqMs === null || Number.isFinite(before.runqMs), `runqMs is ${before.runqMs}`);
    assert.ok(threadTime.turns() > before.turns, "the loop turned and the count did not");
  });

test("a reading with no sources given takes the run queue time from the thread's schedstat",
  async (t) => {
    const { openSync, readSync } = fs;
    // No open file has this descriptor.
    const schedstat = -1;
    t.mock.method(fs, "openSync", (path, ...rest) => (path === SCHEDSTAT ? schedstat : openSync(path, ...rest)));
    t.mock.method(fs, "readSync", (fd, buffer, ...rest) =>
      (fd === schedstat ? buffer.write("12 3000000 4\n") : readSync(fd, buffer, ...rest)));
    syncBuiltinESMExports();
    t.after(() => {
      t.mock.restoreAll();
      syncBuiltinESMExports();
    });
    // A copy of the module of its own: the file functions are taken as it loads.
    const { createRunDelay, createThreadTime } = await import("../../utils/thread-time.js?faked-schedstat");

    assert.equal(createThreadTime().read().runqMs, 3);
    assert.equal(createRunDelay()(), 3);
  });

// ── The run delay ────────────────────────────────────────────────────────────

test("the run delay is the second number of the thread's schedstat, in milliseconds", async () => {
  const { createRunDelay } = await threadTimeModule();
  const fs = fakeSchedstat("12 3000000 4\n");

  const runDelay = createRunDelay(fs);

  assert.equal(runDelay(), 3);
  assert.deepEqual(fs.opened, [SCHEDSTAT]);
  assert.deepEqual(fs.reads, [{ fd: 7, offset: 0, position: 0 }]);
});

test("the schedstat is opened once and read again from its start at each call", async () => {
  const { createRunDelay } = await threadTimeModule();
  // The second text is shorter than the first: nothing of the first is read into it.
  const fs = fakeSchedstat("123456789012 9000000 12345\n", "1 2000000 3\n");

  const runDelay = createRunDelay(fs);
  assert.deepEqual(fs.opened, [], "the file is opened before anything asks");
  const values = [runDelay(), runDelay()];

  assert.deepEqual(values, [9, 2]);
  assert.equal(fs.opened.length, 1);
  assert.deepEqual(fs.reads.map(({ position }) => position), [0, 0]);
});

test("a schedstat with the large numbers of a long-running thread is read whole", async () => {
  const { createRunDelay } = await threadTimeModule();
  // Three counters of 64 bits at their largest: the longest line there is.
  const largest = "18446744073709551615";
  const runDelay = createRunDelay(fakeSchedstat(`${largest} ${largest} ${largest}\n`));

  assert.equal(runDelay(), Number(largest) / 1e6);
});

for (const [what, text] of [
  ["a file that cannot be read", systemError("EIO")],
  ["two numbers", "12 3000000\n"],
  ["four numbers", "12 3000000 4 5\n"],
  ["a word among them", "12 none 4\n"],
  ["nothing", ""],
  ["a kernel that does not count", "0 0 0\n"],
  ["a first number of 0", "0 3000000 4\n"]
]) {
  test(`the run delay is null for ${what}, and the file is not read again`, async () => {
    const { createRunDelay } = await threadTimeModule();
    // A second read would answer a number.
    const fs = fakeSchedstat(text, "12 3000000 4\n");
    const runDelay = createRunDelay(fs);

    const values = [runDelay(), runDelay(), runDelay()];

    assert.deepEqual(values, [null, null, null]);
    assert.equal(fs.opened.length, 1);
    assert.equal(fs.reads.length, 1);
  });
}

test("the run delay is null for a file that is not there, and it is not opened again", async () => {
  const { createRunDelay } = await threadTimeModule();
  let opens = 0;
  let reads = 0;
  const runDelay = createRunDelay({
    openSync() {
      opens += 1;
      throw systemError("ENOENT");
    },
    readSync() {
      reads += 1;
      return 0;
    }
  });

  const values = [runDelay(), runDelay()];

  assert.deepEqual(values, [null, null]);
  assert.equal(opens, 1);
  assert.equal(reads, 0);
});

test("a read that fails after answers ends the reading of the file", async () => {
  const { createRunDelay } = await threadTimeModule();
  const fs = fakeSchedstat("12 3000000 4\n", systemError("EIO"), "12 5000000 4\n");
  const runDelay = createRunDelay(fs);

  const values = [runDelay(), runDelay(), runDelay()];

  assert.deepEqual(values, [3, null, null]);
  assert.equal(fs.reads.length, 2);
});

test("reading the run delay starts no timer", async (t) => {
  const { createRunDelay } = await threadTimeModule();
  const timers = ["setTimeout", "setInterval", "setImmediate"].map((name) => t.mock.method(globalThis, name));
  const runDelay = createRunDelay(fakeSchedstat("12 3000000 4\n", systemError("EIO")));

  const values = [runDelay(), runDelay()];

  assert.deepEqual(values, [3, null]);
  assert.deepEqual(timers.map((timer) => timer.mock.callCount()), [0, 0, 0]);
});

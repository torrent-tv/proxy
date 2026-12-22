/**
 * @file The machine's availability across the two paths of a host-load tick
 * (torrent-tv/meta#239, field 2026-12-22): ticks that find encoders running
 * and ticks that find none read the same `/proc/stat`, so a switch between them
 * must not leave the machine unknown, and a change of the known state is said
 * once at its edge.
 *
 * The machine is a fake: a clock, the three `/proc/stat` counters, the runs
 * alive and the children's ended time. Each tick moves the clock 5 s and the
 * counters by 4 cores x 5 s = 20 machine-seconds.
 */

import assert from "node:assert/strict";
import os from "node:os";
import test from "node:test";

import { shareOfMachine } from "../../services/encode/host-load.js";
import { ProcessorBudget } from "../../services/encode/ProcessorBudget.js";
import { HostLoad } from "../../services/encode/quality/HostLoad.js";
import { logger } from "../../utils/logger.js";

const CORES = 4;
const TICK_SECONDS = 5;
const MACHINE_SECONDS_PER_TICK = CORES * TICK_SECONDS;
const AVAILABILITY_LINE = /^host-load: availability/;

const near = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-9, `${actual} != ${expected}`);

/**
 * A `HostLoad` over a fake machine. `tick(step)` moves the clock and the
 * counters, sets what runs, and has the load take one reading.
 *
 * @param {import("node:test").TestContext} t
 * @param {{ procfs?: boolean }} [options] - `procfs: false`: the system reader answers null.
 */
function machineWithLoad(t, { procfs = true } = {}) {
  const machine = { now: 0, busy: 0, idle: 0, ended: 0, runs: [], procfs };
  const lines = [];
  t.mock.method(Date, "now", () => machine.now);
  t.mock.method(os, "cpus", () => new Array(CORES).fill({}));
  t.mock.method(logger, "info", (line) => lines.push(line));
  t.mock.method(logger, "warn", () => {});
  const outputs = new Map([["s", { id: "s", outputKey: "s", spec: { transcodesVideo: true } }]]);
  const load = new HostLoad({
    outputs,
    runStateOf: () => (machine.runs.length > 0 ? "PRODUCING" : "IDLE"),
    liveRunsOf: () => machine.runs.map((run) => ({ process: { pid: run.pid }, startedAt: run.startedAt, from: 1, to: 2 })),
    readProxyCpuSeconds: () => 0,
    readSystemCpu: async () => (machine.procfs ? { busySeconds: machine.busy, idleSeconds: machine.idle, iowaitSeconds: 0 } : null),
    readProcessCpuSeconds: async (pid) => machine.runs.find((run) => run.pid === pid)?.cpu ?? null,
    readEndedChildrenCpuSeconds: async () => machine.ended,
    readMachineState: async () => ({ megahertz: null, celsius: null }),
    shareOfMachine: (before, after) => shareOfMachine(before, after, CORES),
    getTorrentTotals: async () => ({ downloaded: 0, threadCpuSeconds: 0 })
  });
  const budget = new ProcessorBudget({ reading: () => load.hostAvailability });
  return {
    load, budget, lines, machine, outputs,
    availabilityLines: () => lines.filter((line) => AVAILABILITY_LINE.test(line)),
    /**
     * @param {{ busy?: number, idle?: number, runs?: { pid: number, cpu: number, startedAt?: number }[], ended?: number }} [step]
     *   `busy` seconds of the machine's counters (default 2), `idle` the rest of the interval unless given,
     *   `runs` the processes alive at this tick, `ended` the children's ended time after it,
     *   `seconds` the clock's step (default 5).
     */
    async tick({ busy = 2, idle = MACHINE_SECONDS_PER_TICK - busy, runs = [], ended = machine.ended, seconds = TICK_SECONDS } = {}) {
      machine.now += seconds * 1000;
      machine.busy += busy;
      machine.idle += idle;
      machine.runs = runs.map((run) => ({ startedAt: 0, ...run }));
      machine.ended = ended;
      await load.reportHostLoad();
    }
  };
}

const RUNNING = [{ pid: 11, cpu: 1 }];

test("the machine stays known across a switch from running encoders to none and back", async (t) => {
  const { tick, load, budget } = machineWithLoad(t);
  const known = [];
  for (const runs of [RUNNING, RUNNING, [], RUNNING, RUNNING]) {
    await tick({ runs });
    known.push({ known: load.hostAvailability?.known, left: budget.leftKnown() });
  }
  assert.deepEqual(known.slice(1).map((reading) => reading.known), [true, true, true, true]);
  assert.ok(known.slice(1).every((reading) => Number.isFinite(reading.left)), JSON.stringify(known));
});

test("the first tick, with encoders running, determines nothing", async (t) => {
  const { tick, load, budget } = machineWithLoad(t);
  await tick({ runs: RUNNING });
  assert.equal(load.hostAvailability, undefined);
  assert.equal(budget.leftKnown(), null);
});

test("the first tick, with no encoder running, determines nothing", async (t) => {
  const { tick, load, budget } = machineWithLoad(t);
  await tick();
  assert.equal(load.hostAvailability, undefined);
  assert.equal(budget.leftKnown(), null);
});

test("a run that ended between a running tick and an idle tick is counted from the ended-children time", async (t) => {
  const { tick, load } = machineWithLoad(t);
  await tick({ busy: 2, runs: [{ pid: 11, cpu: 1 }], ended: 10 });
  // The run used 3 s more and ended: the kernel adds its whole counter, 4 s, to the ended time.
  await tick({ busy: 6, runs: [], ended: 14 });
  // Of 20 machine-seconds 6 were busy and 3 of them the run's: 0.15 is other work, 0.6 of a core of four.
  assert.equal(load.hostAvailability?.known, true);
  near(load.hostAvailability.otherCores, 0.15 * CORES);
  near(load.hostAvailability.forEncoders, 1 - (0.3 - 0.15));
});

test("a run that started between an idle tick and a running tick is counted by its whole counter", async (t) => {
  const { tick, load, machine } = machineWithLoad(t);
  await tick({ busy: 2 });
  await tick({ busy: 1 });
  const startedAt = machine.now + 3000; // inside the next interval
  await tick({ busy: 5, runs: [{ pid: 12, cpu: 2, startedAt }] });
  // Of 20 machine-seconds 5 were busy and 2 of them the run's: 0.15 is other work.
  assert.equal(load.hostAvailability?.known, true);
  near(load.hostAvailability.otherCores, 0.15 * CORES);
});

test("a steady known machine writes one availability line, at the second tick", async (t) => {
  const { tick, availabilityLines } = machineWithLoad(t);
  await tick({ runs: RUNNING });
  assert.deepEqual(availabilityLines(), []);
  await tick({ runs: RUNNING });
  assert.deepEqual(availabilityLines(), ["host-load: availability known"]);
  for (const runs of [[], RUNNING, RUNNING]) {
    await tick({ runs });
  }
  assert.deepEqual(availabilityLines(), ["host-load: availability known"]);
});

test("one reading that is not a share of the machine is one unknown line and, 5 s later, one known-again line", async (t) => {
  const { tick, availabilityLines } = machineWithLoad(t);
  for (let count = 0; count < 3; count++) {
    await tick({ runs: RUNNING });
  }
  // `busy` goes back 1 s over 19 machine-seconds: -5 % of the machine.
  await tick({ runs: RUNNING, busy: -1, idle: MACHINE_SECONDS_PER_TICK });
  assert.deepEqual(availabilityLines(), ["host-load: availability known", "host-load: availability unknown (system=-5%)"]);
  await tick({ runs: RUNNING });
  await tick({ runs: RUNNING });
  assert.deepEqual(availabilityLines(), [
    "host-load: availability known",
    "host-load: availability unknown (system=-5%)",
    "host-load: availability known again after 5.0s"
  ]);
});

test("an unknown state that continues writes nothing, and the known-again line counts from the first unknown line", async (t) => {
  const { tick, availabilityLines } = machineWithLoad(t);
  for (let count = 0; count < 3; count++) {
    await tick({ runs: RUNNING });
  }
  await tick({ runs: RUNNING, busy: -1, idle: MACHINE_SECONDS_PER_TICK });
  await tick({ runs: RUNNING, busy: -1, idle: MACHINE_SECONDS_PER_TICK });
  assert.equal(availabilityLines().filter((line) => line.includes("unknown")).length, 1);
  await tick({ runs: RUNNING });
  assert.equal(availabilityLines().at(-1), "host-load: availability known again after 10.0s");
  assert.equal(availabilityLines().length, 3);
});

test("a host that cannot read /proc/stat says once, with encoders running, that it cannot", async (t) => {
  const { tick, availabilityLines } = machineWithLoad(t, { procfs: false });
  for (let count = 0; count < 3; count++) {
    await tick({ runs: RUNNING });
  }
  assert.deepEqual(availabilityLines(), ["host-load: availability unknown (no reading of /proc/stat)"]);
});

test("a host that cannot read /proc/stat says once, with no encoder running, that it cannot", async (t) => {
  const { tick, availabilityLines } = machineWithLoad(t, { procfs: false });
  for (let count = 0; count < 3; count++) {
    await tick();
  }
  assert.deepEqual(availabilityLines(), ["host-load: availability unknown (no reading of /proc/stat)"]);
});

for (const [name, first, second] of [["the previous reading", true, false], ["the current reading", false, true]]) {
  test(`a host whose /proc/stat is unread only at ${name} says that it cannot, once`, async (t) => {
    const { tick, machine, availabilityLines } = machineWithLoad(t);
    machine.procfs = first;
    await tick();
    machine.procfs = second;
    await tick();
    assert.deepEqual(availabilityLines(), ["host-load: availability unknown (no reading of /proc/stat)"]);
  });
}

test("counters that did not advance at every tick are named as such, once", async (t) => {
  const { tick, availabilityLines } = machineWithLoad(t);
  for (let count = 0; count < 3; count++) {
    await tick({ busy: 0, idle: 0 });
  }
  assert.deepEqual(availabilityLines(), ["host-load: availability unknown (/proc/stat counters did not advance)"]);
});

test("a run told to stop but not yet exited leaves the availability as it is, on the idle path", async (t) => {
  const { tick, load } = machineWithLoad(t);
  await tick({ busy: 2, runs: RUNNING, ended: 10 });
  await tick({ busy: 2, runs: RUNNING, ended: 10 });
  const set = { ...load.hostAvailability };
  assert.equal(set.known, true);
  // The run is no longer alive, its process has not exited: the ended-children time has not advanced by its counter.
  await tick({ busy: 12, runs: [], ended: 10 });
  assert.deepEqual({ ...load.hostAvailability }, set);
});

test("a run that is gone while the ended-children time has not advanced leaves the availability as it is, on the running path", async (t) => {
  const { tick, load } = machineWithLoad(t);
  await tick({ busy: 2, runs: RUNNING, ended: 10 });
  await tick({ busy: 2, runs: RUNNING, ended: 10 });
  const set = { ...load.hostAvailability };
  await tick({ busy: 12, runs: [{ pid: 12, cpu: 1 }], ended: 10 });
  assert.deepEqual({ ...load.hostAvailability }, set);
});

test("a first determination that is unknown is followed by the known-again line when the machine reads", async (t) => {
  const { tick, availabilityLines, load } = machineWithLoad(t);
  await tick({ runs: RUNNING });
  // The first determination, at the second tick, is a busy counter that went back.
  await tick({ runs: RUNNING, busy: -1, idle: MACHINE_SECONDS_PER_TICK });
  assert.deepEqual(availabilityLines(), ["host-load: availability unknown (system=-5%)"]);
  await tick({ runs: RUNNING });
  assert.deepEqual(availabilityLines(), [
    "host-load: availability unknown (system=-5%)",
    "host-load: availability known again after 5.0s"
  ]);
  assert.equal(load.hostAvailability.known, true);
});

for (const [path, runs] of [["with encoders running", RUNNING], ["with no encoder running", []]]) {
  test(`counters that did not advance, ${path}, are no share of the machine: one unknown line, then one known-again line`, async (t) => {
    const { tick, availabilityLines, load } = machineWithLoad(t);
    for (let count = 0; count < 3; count++) {
      await tick({ runs });
    }
    // `/proc/stat` told nothing new over the interval: no machine-seconds to divide by.
    await tick({ runs, busy: 0, idle: 0 });
    assert.equal(load.hostAvailability.known, false);
    assert.deepEqual(availabilityLines(), ["host-load: availability known", "host-load: availability unknown (/proc/stat counters did not advance)"]);
    await tick({ runs });
    assert.equal(load.hostAvailability.known, true);
    assert.deepEqual(availabilityLines().slice(2), ["host-load: availability known again after 5.0s"]);
  });
}

test("readings whose clock did not advance are named as such, once", async (t) => {
  const { tick, availabilityLines } = machineWithLoad(t);
  await tick();
  await tick({ seconds: 0 });
  assert.deepEqual(availabilityLines(), ["host-load: availability unknown (the readings' clock did not advance)"]);
});

test("a run told to stop but not yet exited says on the machine line that the availability is kept, on the idle path", async (t) => {
  const { tick, lines } = machineWithLoad(t);
  await tick({ busy: 2, runs: RUNNING, ended: 10 });
  await tick({ busy: 2, runs: RUNNING, ended: 10 });
  const before = lines.length;
  await tick({ busy: 12, runs: [], ended: 10 });
  const said = lines.slice(before).filter((line) => line.startsWith("host-load: ffmpeg="));
  assert.equal(said.length, 1, JSON.stringify(lines.slice(before)));
  assert.ok(said[0].includes("(a run was not read; availability kept)"), said[0]);
});

test("a run not yet exited on the idle path says nothing on the machine line when nothing is watched", async (t) => {
  const { tick, lines, outputs } = machineWithLoad(t);
  await tick({ busy: 2, runs: RUNNING, ended: 10 });
  await tick({ busy: 2, runs: RUNNING, ended: 10 });
  outputs.clear();
  const before = lines.length;
  await tick({ busy: 12, runs: [], ended: 10 });
  assert.deepEqual(lines.slice(before).filter((line) => line.startsWith("host-load: ffmpeg=")), []);
});

test("counters that did not advance over a clock step of one millisecond are still named counters", async (t) => {
  const { tick, availabilityLines } = machineWithLoad(t);
  await tick();
  await tick({ seconds: 0.001, busy: 0, idle: 0 });
  assert.deepEqual(availabilityLines(), ["host-load: availability unknown (/proc/stat counters did not advance)"]);
});

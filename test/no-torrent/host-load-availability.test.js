/**
 * @file The machine's availability across the two paths of a host-load tick
 * (torrent-tv/meta#239, field 2026-12-22): ticks that find encoders running
 * and ticks that find none read the same `/proc/stat`, so a switch between them
 * must not leave the machine unknown, and a change of the known state is said
 * once at its edge. And the encoders' processor time between two readings, runs
 * told to stop and ended runs included, each counted once (torrent-tv/meta#263).
 *
 * The counters are read with the system's time, so that a stall of the main
 * loop does not put the two over different intervals.
 *
 * The machine is a fake: a clock, the three `/proc/stat` counters, the runs
 * with a process and the children's ended time. A tick moves the clock 5 s and
 * the counters by 4 cores x 5 s = 20 machine-seconds unless it says otherwise.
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
 * @param {{ procfs?: boolean, allRuns?: boolean }} [options] - `procfs: false`: the system reader answers null.
 *   `allRuns: false`: a host that names an output's live runs only.
 */
function machineWithLoad(t, { procfs = true, allRuns = true } = {}) {
  const machine = { now: 0, busy: 0, idle: 0, iowait: 0, ended: 0, runs: new Map(), counters: new Map(), procfs, failing: false };
  const lines = [];
  const warnings = [];
  // The order in which the machine's counters, the ended-children time and the runs' counters are asked and answered.
  const reads = [];
  const live = () => [...machine.runs.values()].filter((run) => !run.isStopping);
  // A reader takes its value when it is asked and answers a turn later. `machine.stall`, set by a check, is what
  // happens on the machine while the main loop is held after the next answer of any reader, once.
  const answer = async () => {
    await new Promise((resolve) => setImmediate(resolve));
    const { stall } = machine;
    machine.stall = null;
    stall?.();
  };
  t.mock.method(Date, "now", () => machine.now);
  t.mock.method(os, "cpus", () => new Array(CORES).fill({}));
  t.mock.method(logger, "info", (line) => lines.push(line));
  t.mock.method(logger, "warn", (line) => warnings.push(line));
  const outputs = new Map([["s", { id: "s", outputKey: "s", spec: { transcodesVideo: true } }]]);
  const load = new HostLoad({
    outputs,
    runStateOf: () => {
      if (live().length === 0) return "IDLE";
      return live().every((run) => run.isSuspended) ? "SUSPENDED" : "PRODUCING";
    },
    liveRunsOf: live,
    // Every run whose process has not exited, those told to stop included, as `EncodeRuns.runsOf` has them.
    ...(allRuns ? { runsOf: () => [...machine.runs.values()] } : {}),
    costSecOf: () => machine.costSec,
    readProxyCpuSeconds: () => 0,
    readSystemCpu: async () => {
      reads.push("machine counters asked");
      const value = machine.procfs ? { busySeconds: machine.busy, idleSeconds: machine.idle, iowaitSeconds: machine.iowait } : null;
      await answer();
      reads.push("machine counters answered");
      if (machine.failing) throw new Error("the reading failed");
      return value;
    },
    readProcessCpuSeconds: async (pid) => {
      reads.push(`counter ${pid} asked`);
      const value = machine.counters.get(pid) ?? null;
      await answer();
      reads.push(`answered counter ${pid}`);
      return value;
    },
    readEndedChildrenCpuSeconds: async () => {
      reads.push("ended time asked");
      const value = machine.ended;
      await answer();
      reads.push("ended time answered");
      return value;
    },
    readMachineState: async () => ({ megahertz: null, celsius: null }),
    shareOfMachine: (before, after) => shareOfMachine(before, after, CORES),
    getTorrentTotals: async () => ({ downloaded: 0, threadCpuSeconds: 0 })
  });
  const budget = new ProcessorBudget({ reading: () => load.hostAvailability });
  return {
    load, budget, lines, warnings, reads, machine, outputs,
    availabilityLines: () => lines.filter((line) => AVAILABILITY_LINE.test(line)),
    machineLines: () => lines.filter((line) => line.startsWith("host-load: ffmpeg=")),
    /**
     * @param {{ busy?: number, idle?: number, busyShare?: number, seconds?: number, ended?: number | null,
     *   iowait?: number,
     *   runs?: { pid: number, cpu: number | null, startedAt?: number, stopping?: boolean, suspended?: boolean, film?: number }[] }} [step]
     *   `busy` seconds of the machine's counters (default 2), `idle` the rest of 20 unless given;
     *   `busyShare` instead states both as a share of this step's `seconds` (default 5) on every core.
     *   `runs` the processes that have not exited at this tick: `stopping` one told to stop,
     *   `cpu: null` a counter that cannot be read, `suspended` one stopped by the look-ahead cap, `film` the seconds
     *   of film it has made. A run left out has exited.
     *   `ended` the children's ended time after the tick, null where the host has none.
     *   `iowait` what the machine's iowait counter moves by, none unless given.
     */
    async tick({ seconds = TICK_SECONDS, busyShare, busy = busyShare === undefined ? 2 : busyShare * CORES * seconds,
      idle = (busyShare === undefined ? MACHINE_SECONDS_PER_TICK : CORES * seconds) - busy,
      iowait = 0, runs = [], ended = machine.ended } = {}) {
      machine.now += seconds * 1000;
      machine.busy += busy;
      machine.idle += idle;
      machine.iowait += iowait;
      for (const [pid, run] of machine.runs) {
        if (runs.some((given) => given.pid === pid)) continue;
        // Its exit has arrived: the run `HostLoad` may still hold is neither alive nor stopping.
        run.process = null;
        run.isStopping = false;
        run.isSuspended = false;
        machine.runs.delete(pid);
        machine.counters.delete(pid);
      }
      for (const { pid, cpu, startedAt = 0, stopping = false, suspended = false, film } of runs) {
        // One object per process for its whole life, as an `EncodeRun` is.
        const run = machine.runs.get(pid) ?? { process: { pid }, startedAt, from: 1, to: 2 };
        run.isStopping = stopping;
        run.isSuspended = suspended;
        if (film !== undefined) run.progress = { processedSeconds: film, startPositionSeconds: 0 };
        machine.runs.set(pid, run);
        machine.counters.set(pid, cpu);
      }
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

const fourPlaces = (value) => Number(value.toFixed(4));

/**
 * The seek of 2026-12-26: five readings around the stop of soundtrack run #55,
 * whose process is gone or still there at the third.
 *
 * @param {ReturnType<typeof machineWithLoad>} scene
 * @param {{ counterAtThird: number | null }} options - Null: the process is gone and not booked yet.
 */
async function seekOfDecember26({ tick, load, machine, machineLines }, { counterAtThird }) {
  /** The share left for encoders and the machine lines, from the second reading on. */
  const left = [];
  const said = [];
  const reading = async (step) => {
    const before = machineLines().length;
    await tick(step);
    if (load.hostAvailability !== undefined) left.push(fourPlaces(load.hostAvailability.forEncoders));
    said.push(...machineLines().slice(before));
  };
  await reading({ seconds: 6.3, busyShare: 0.99, runs: [{ pid: 55, cpu: 15.56 }], ended: 100 });
  await reading({ seconds: 6.3, busyShare: 0.99, runs: [{ pid: 55, cpu: 19.12 }], ended: 104 });
  await reading({ seconds: 5.1, busyShare: 0.99, runs: [{ pid: 55, cpu: counterAtThird, stopping: true }], ended: 104 });
  // Each new run began shortly before the reading that first sees it: 0.4 s and 0.5 s.
  await reading({ seconds: 4.4, busyShare: 0.9, ended: 125.82,
    runs: [{ pid: 478, cpu: 0.05, startedAt: machine.now + 4000 }] });
  await reading({ seconds: 5.5, busyShare: 0.96, ended: 130.32,
    runs: [{ pid: 480, cpu: 0.3, startedAt: machine.now + 5000 }] });
  return { left, said };
}

test("a stopped run that is gone and not booked yet is counted once, in the share of each reading", async (t) => {
  const scene = machineWithLoad(t);
  const { left } = await seekOfDecember26(scene, { counterAtThird: null });
  assert.deepEqual(left, [0.31, 0.31, 0.1241, 0.2559]);
  assert.deepEqual(scene.warnings, []);
});

test("the reading after an unbooked end covers both intervals on its machine line", async (t) => {
  const { said } = await seekOfDecember26(machineWithLoad(t), { counterAtThird: null });
  assert.match(said[1], /ffmpeg=at least 0% \(a run was not read; availability kept\)/);
  assert.match(said[2], /^host-load: ffmpeg=7% .* over=9\.5s /);
});

test("a run gone and not booked while another runs is compared from the reading before", async (t) => {
  const { tick, load, machine, machineLines } = machineWithLoad(t);
  await tick({ busyShare: 0.9, runs: [{ pid: 11, cpu: 10 }], ended: 100 });
  await tick({ busyShare: 0.9, runs: [{ pid: 11, cpu: 12 }] });
  const startedAt = machine.now + 4000;
  await tick({ busyShare: 0.9, runs: [{ pid: 12, cpu: 1, startedAt }] });
  await tick({ busyShare: 0.9, runs: [{ pid: 12, cpu: 2, startedAt }], ended: 113 });
  // Over 40 machine-seconds: 2 of the new run, and 1 of the ended one's 13 that no reading had counted.
  near(load.hostAvailability.forEncoders, 0.1 + 3 / 40);
  assert.match(machineLines().at(-1), / over=10\.0s /);
});

test("a stopped run whose process is still there is read until it ends", async (t) => {
  const scene = machineWithLoad(t);
  const { left, said } = await seekOfDecember26(scene, { counterAtThird: 21.82 });
  assert.deepEqual(left, [0.31, 0.1424, 0.1028, 0.2559]);
  assert.doesNotMatch(said[1], /a run was not read/);
  assert.match(said[1], / encoders=0 running /);
  assert.deepEqual(scene.warnings, []);
});

test("a stopping run is read beside a live one and is not counted as a running encoder", async (t) => {
  const { tick, load, machine, machineLines } = machineWithLoad(t);
  await tick({ busyShare: 0.9, runs: [{ pid: 11, cpu: 10 }], ended: 100 });
  await tick({ busyShare: 0.9, runs: [{ pid: 11, cpu: 11 }] });
  await tick({ busyShare: 0.9, runs: [{ pid: 11, cpu: 13, stopping: true }, { pid: 12, cpu: 1, startedAt: machine.now + 4000 }] });
  near(load.hostAvailability.forEncoders, 0.1 + 3 / 20);
  assert.match(machineLines().at(-1), /^host-load: ffmpeg=15% .* encoders=1 running /);
});

test("two runs that end together are waited for until the ended time holds both", async (t) => {
  const { tick, load, warnings } = machineWithLoad(t);
  const left = [];
  const reading = async (runs, ended) => {
    await tick({ busyShare: 0.9, runs, ended });
    left.push(load.hostAvailability && fourPlaces(load.hostAvailability.forEncoders));
  };
  await reading([{ pid: 11, cpu: 10 }, { pid: 12, cpu: 30 }], 0);
  await reading([{ pid: 11, cpu: 12 }, { pid: 12, cpu: 33 }], 0);
  await reading([], 0);
  await reading([], 47);
  assert.deepEqual(left.slice(1), [0.35, 0.35, 0.15]);
  assert.deepEqual(warnings, []);
});

test("one run booked and another still stopping are each counted once", async (t) => {
  const { tick, load, warnings } = machineWithLoad(t);
  const left = [];
  const reading = async (runs, ended) => {
    await tick({ busyShare: 0.9, runs, ended });
    left.push(load.hostAvailability && fourPlaces(load.hostAvailability.forEncoders));
  };
  await reading([{ pid: 11, cpu: 10 }, { pid: 12, cpu: 30 }], 0);
  await reading([{ pid: 11, cpu: 12 }, { pid: 12, cpu: 33 }], 0);
  await reading([{ pid: 12, cpu: 34, stopping: true }], 13);
  await reading([], 47);
  assert.deepEqual(left.slice(1), [0.35, 0.2, 0.1]);
  assert.deepEqual(warnings, []);
});

test("a run already counted in full is not counted again when it is booked", async (t) => {
  const { tick, load, warnings, machineLines } = machineWithLoad(t);
  await tick({ busyShare: 0.9, runs: [{ pid: 55, cpu: 19 }], ended: 100 });
  await tick({ busyShare: 0.9, runs: [{ pid: 55, cpu: 20 }] });
  await tick({ busyShare: 0.9, runs: [{ pid: 55, cpu: 21.82, stopping: true }] });
  await tick({ busyShare: 0.5, ended: 121.82 });
  assert.deepEqual(warnings, []);
  assert.deepEqual(machineLines().filter((line) => line.includes("a run was not read")), []);
  assert.match(machineLines().at(-1), /^host-load: ffmpeg=0% /);
  near(load.hostAvailability.forEncoders, 0.5);
});

test("a stopping run whose process does not exit leaves every reading complete", async (t) => {
  const { tick, load, machineLines } = machineWithLoad(t);
  await tick({ busyShare: 0.9, runs: [{ pid: 11, cpu: 9 }] });
  await tick({ busyShare: 0.9, runs: [{ pid: 11, cpu: 10 }] });
  const left = [];
  for (const cpu of [11, 12, 13]) {
    await tick({ busyShare: 0.9, runs: [{ pid: 11, cpu, stopping: true }] });
    left.push(fourPlaces(load.hostAvailability.forEncoders));
  }
  assert.deepEqual(left, [0.15, 0.15, 0.15]);
  for (const line of machineLines().slice(-3)) {
    assert.match(line, /^host-load: ffmpeg=5% /);
  }
});

test("a run never read makes one reading incomplete and the next one covers one interval", async (t) => {
  const { tick, load, machineLines } = machineWithLoad(t);
  await tick({ busyShare: 0.9, runs: [{ pid: 11, cpu: null }] });
  await tick({ busyShare: 0.9, runs: [{ pid: 11, cpu: null }] });
  await tick({ busyShare: 0.9, runs: [{ pid: 11, cpu: 3 }] });
  assert.match(machineLines().at(-1), /a run was not read; availability kept/);
  near(load.hostAvailability.forEncoders, 0.1);
  await tick({ busyShare: 0.9, runs: [{ pid: 11, cpu: 4 }] });
  assert.match(machineLines().at(-1), /^host-load: ffmpeg=5% .* over=5\.0s /);
  near(load.hostAvailability.forEncoders, 0.15);
});

test("a host without an ended-children time compares the reading after an ended run with that one", async (t) => {
  const { tick, load, machineLines } = machineWithLoad(t);
  const both = (cpu) => [{ pid: 11, cpu }, { pid: 12, cpu }];
  await tick({ busyShare: 0.9, runs: both(1), ended: null });
  await tick({ busyShare: 0.9, runs: both(2) });
  await tick({ busyShare: 0.9, runs: [{ pid: 12, cpu: 3 }] });
  await tick({ busyShare: 0.9, runs: [{ pid: 12, cpu: 4 }] });
  assert.match(machineLines().at(-1), /^host-load: ffmpeg=5% .* over=5\.0s /);
  near(load.hostAvailability.forEncoders, 0.15);
});

test("with no encoder running, a host without an ended-children time compares the reading after an ended run with that one", async (t) => {
  const { tick, load, machineLines } = machineWithLoad(t);
  await tick({ busyShare: 0.9, runs: [{ pid: 11, cpu: 1 }], ended: null });
  await tick({ busyShare: 0.9, runs: [{ pid: 11, cpu: 2 }] });
  await tick({ busyShare: 0.9 });
  await tick({ busyShare: 0.9 });
  assert.match(machineLines().at(-1), /^host-load: ffmpeg=0% .* over=5\.0s /);
  near(load.hostAvailability.forEncoders, 0.1);
});

test("a run that has exited is not read again", async (t) => {
  const { tick, reads } = machineWithLoad(t);
  await tick({ runs: [{ pid: 11, cpu: 10 }], ended: 100 });
  await tick({ runs: [{ pid: 11, cpu: 11 }] });
  await tick({ runs: [{ pid: 11, cpu: 12, stopping: true }] });
  reads.length = 0;
  await tick({ ended: 112 });
  assert.deepEqual(reads.filter((entry) => entry.startsWith("counter")), []);
});

test("a run told to stop before it was ever read is read until it ends", async (t) => {
  const { tick, load, machineLines } = machineWithLoad(t);
  await tick({ busyShare: 0.9, runs: [{ pid: 11, cpu: null }] });
  await tick({ busyShare: 0.9, runs: [{ pid: 11, cpu: null }] });
  await tick({ busyShare: 0.9, runs: [{ pid: 11, cpu: 3, stopping: true }] });
  await tick({ busyShare: 0.9, runs: [{ pid: 11, cpu: 4, stopping: true }] });
  assert.match(machineLines().at(-1), /^host-load: ffmpeg=5% /);
  near(load.hostAvailability.forEncoders, 0.15);
});

/**
 * Run 12 starts and is first read while run 11 is gone and not booked, so that
 * reading does not become the previous sample.
 *
 * @param {ReturnType<typeof machineWithLoad>} scene
 * @returns {Promise<number>} When run 12 was spawned.
 */
async function firstSeenInSkippedReading({ tick, machine }) {
  await tick({ busyShare: 0.9, runs: [{ pid: 11, cpu: 10 }], ended: 100 });
  await tick({ busyShare: 0.9, runs: [{ pid: 11, cpu: 11 }] });
  const startedAt = machine.now + 4000;
  await tick({ busyShare: 0.9, runs: [{ pid: 12, cpu: 1, startedAt }] });
  return startedAt;
}

test("a run first seen in a skipped reading and then told to stop is read until it ends, with no encoder running", async (t) => {
  const scene = machineWithLoad(t);
  const { tick, load, reads } = scene;
  const startedAt = await firstSeenInSkippedReading(scene);
  const stopping = (cpu) => [{ pid: 12, cpu, startedAt, stopping: true }];
  reads.length = 0;
  await tick({ busyShare: 0.9, runs: stopping(2), ended: 112 });
  assert.ok(reads.includes("counter 12 asked"), reads.join(", "));
  near(load.hostAvailability.forEncoders, 0.1 + 3 / 40);
  await tick({ busyShare: 0.9, runs: stopping(3) });
  near(load.hostAvailability.forEncoders, 0.1 + 1 / 20);
});

test("a run first seen in a skipped reading and then told to stop is read beside a live one", async (t) => {
  const scene = machineWithLoad(t);
  const { tick, load, machine } = scene;
  const startedAt = await firstSeenInSkippedReading(scene);
  await tick({ busyShare: 0.9, ended: 112,
    runs: [{ pid: 12, cpu: 2, startedAt, stopping: true }, { pid: 13, cpu: 1, startedAt: machine.now + 4000 }] });
  near(load.hostAvailability.forEncoders, 0.1 + 4 / 40);
});

test("a run first seen in a skipped reading is still read after a second skipped one", async (t) => {
  const scene = machineWithLoad(t);
  const { tick, load } = scene;
  const startedAt = await firstSeenInSkippedReading(scene);
  const stopping = (cpu) => [{ pid: 12, cpu, startedAt, stopping: true }];
  // Run 11 is still not booked, and run 12 has not exited.
  await tick({ busyShare: 0.9, runs: stopping(2) });
  await tick({ busyShare: 0.9, runs: stopping(3), ended: 112 });
  near(load.hostAvailability.forEncoders, 0.1 + 4 / 60);
});

test("the warning of a refused iowait share after a known availability does not say what became of it", async (t) => {
  const { tick, load, warnings } = machineWithLoad(t);
  await tick({ busyShare: 0.9, runs: [{ pid: 11, cpu: 1 }] });
  await tick({ busyShare: 0.9, runs: [{ pid: 11, cpu: 5 }] });
  await tick({ busy: 10, idle: 11, iowait: -1, runs: [{ pid: 11, cpu: 9 }] });
  near(load.hostAvailability.forEncoders, 0.7);
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /\(iowait=-5%\)/);
  assert.doesNotMatch(warnings[0], /availability is unknown|the last availability stands/);
});

test("the warning of a refused iowait share with no availability before does not say that it is unknown", async (t) => {
  const { tick, load, warnings, availabilityLines } = machineWithLoad(t);
  await tick({ busyShare: 0.9, runs: [{ pid: 11, cpu: 1 }] });
  await tick({ busy: 10, idle: 11, iowait: -1, runs: [{ pid: 11, cpu: 5 }] });
  near(load.hostAvailability.forEncoders, 0.7);
  assert.deepEqual(availabilityLines(), ["host-load: availability known"]);
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /\(iowait=-5%\)/);
  assert.doesNotMatch(warnings[0], /availability is unknown|the last availability stands/);
});

/** The counters asked for since `reads` was last emptied, in order of the process number. */
const countersAsked = (reads) => reads.filter((entry) => entry.startsWith("counter")).sort();

test("runs suspended while none runs are read at every reading, and each covers its own interval", async (t) => {
  const { tick, load, reads, machineLines } = machineWithLoad(t);
  await tick({ busyShare: 0.9, runs: [{ pid: 11, cpu: 10 }, { pid: 12, cpu: 20 }], ended: 100 });
  await tick({ busyShare: 0.9, runs: [{ pid: 11, cpu: 11 }, { pid: 12, cpu: 21 }] });
  const suspended = [{ pid: 11, cpu: 12, suspended: true }, { pid: 12, cpu: 22, suspended: true }];
  for (const [busyShare, share] of [[0.9, 0.2], [0.5, 0.5], [0.7, 0.3]]) {
    reads.length = 0;
    await tick({ busyShare, runs: suspended });
    assert.deepEqual(countersAsked(reads), ["counter 11 asked", "counter 12 asked"]);
    assert.match(machineLines().at(-1), /encoders=0 running \+1 suspended over=5\.0s /);
    near(load.hostAvailability.forEncoders, share);
  }
});

test("a run suspended while none runs and then resumed is counted from its last reading", async (t) => {
  const { tick, load, lines, machineLines } = machineWithLoad(t);
  await tick({ busyShare: 0.9, runs: [{ pid: 11, cpu: 10, film: 10 }], ended: 100 });
  await tick({ busyShare: 0.9, runs: [{ pid: 11, cpu: 11, film: 20 }] });
  await tick({ busyShare: 0.9, runs: [{ pid: 11, cpu: 12, film: 30, suspended: true }] });
  await tick({ busyShare: 0.9, runs: [{ pid: 11, cpu: 12, film: 30, suspended: true }] });
  await tick({ busyShare: 0.9, runs: [{ pid: 11, cpu: 14, film: 34 }] });
  assert.match(machineLines().at(-1), /^host-load: ffmpeg=10% .* encoders=1 running over=5\.0s /);
  near(load.hostAvailability.forEncoders, 0.2);
  assert.match(lines.filter((line) => line.startsWith("processor: run cost ")).at(-1),
    /over 5\.0s: .*\(2\.00 CPU-s, 4\.00 film-s, /);
});

test("a run that exits while suspended is counted from the ended-children time and not asked for again", async (t) => {
  const { tick, load, reads, machineLines } = machineWithLoad(t);
  await tick({ busyShare: 0.9, runs: [{ pid: 11, cpu: 10 }, { pid: 12, cpu: 20 }], ended: 100 });
  await tick({ busyShare: 0.9, runs: [{ pid: 11, cpu: 11 }, { pid: 12, cpu: 21 }] });
  await tick({ busyShare: 0.9, runs: [{ pid: 11, cpu: 12, suspended: true }, { pid: 12, cpu: 22, suspended: true }] });
  reads.length = 0;
  // Run 11 used 1 s more and ended: the kernel adds its whole counter, 13 s.
  await tick({ busyShare: 0.9, runs: [{ pid: 12, cpu: 22, suspended: true }], ended: 113 });
  assert.deepEqual(countersAsked(reads), ["counter 12 asked"]);
  assert.match(machineLines().at(-1), /^host-load: ffmpeg=5% .* over=5\.0s /);
  near(load.hostAvailability.forEncoders, 0.15);
});

test("a suspended run beside a running one is asked for once a reading", async (t) => {
  const { tick, reads } = machineWithLoad(t);
  const runs = [{ pid: 11, cpu: 1 }, { pid: 12, cpu: 2, suspended: true }];
  await tick({ runs });
  reads.length = 0;
  await tick({ runs });
  assert.deepEqual(countersAsked(reads), ["counter 11 asked", "counter 12 asked"]);
});

test("the cost line of a run told to stop counts the film it made until this reading", async (t) => {
  const { tick, machine, lines } = machineWithLoad(t);
  await tick({ busyShare: 0.9, runs: [{ pid: 11, cpu: 10, film: 10 }], ended: 100 });
  await tick({ busyShare: 0.9, runs: [{ pid: 11, cpu: 11, film: 20 }] });
  await tick({ busyShare: 0.9, runs: [{ pid: 11, cpu: 13, film: 28, stopping: true },
    { pid: 12, cpu: 1, film: 1, startedAt: machine.now + 4000 }] });
  assert.match(lines.filter((line) => line.startsWith("processor: run cost ")).at(-1),
    /\(2\.00 CPU-s, 8\.00 film-s, .*, beside 1 /);
});

test("after a reading that failed, the runs of the reading before it are still asked for", async (t) => {
  const { tick, load, machine, reads } = machineWithLoad(t);
  await tick({ busyShare: 0.9, runs: [{ pid: 11, cpu: 10 }], ended: 100 });
  await tick({ busyShare: 0.9, runs: [{ pid: 11, cpu: 11 }] });
  machine.failing = true;
  await assert.rejects(tick({ busyShare: 0.9, runs: [{ pid: 11, cpu: 12, stopping: true }] }), /the reading failed/);
  machine.failing = false;
  reads.length = 0;
  await tick({ busyShare: 0.9, runs: [{ pid: 11, cpu: 13, stopping: true }] });
  assert.deepEqual(countersAsked(reads), ["counter 11 asked"]);
  near(load.hostAvailability.forEncoders, 0.1 + 2 / 40);
});

/**
 * A run spawned after the last reading and suspended or told to stop before the
 * next one, which finds it with 6 s of processor used.
 *
 * @param {ReturnType<typeof machineWithLoad>} scene
 * @param {{ suspended?: boolean, stopping?: boolean }} state
 * @param {number[]} beside - The counters of a run that goes on at the three readings; none for no such run.
 */
async function spawnedBetweenReadings({ tick, machine }, state, beside = []) {
  const other = (at) => (beside.length > 0 ? [{ pid: 11, cpu: beside[at] }] : []);
  await tick({ busyShare: 0.9, runs: other(0), ended: 100 });
  await tick({ busyShare: 0.9, runs: other(1) });
  await tick({ busyShare: 0.9, runs: [...other(2), { pid: 12, cpu: 6, startedAt: machine.now + 2000, ...state }] });
}

test("a run spawned and suspended between two readings, with none running, is read", async (t) => {
  const scene = machineWithLoad(t);
  await spawnedBetweenReadings(scene, { suspended: true });
  near(scene.load.hostAvailability.forEncoders, 0.1 + 6 / 20);
});

test("a run spawned and told to stop between two readings, with none running, is read", async (t) => {
  const scene = machineWithLoad(t);
  await spawnedBetweenReadings(scene, { stopping: true });
  near(scene.load.hostAvailability.forEncoders, 0.1 + 6 / 20);
});

test("a run spawned and told to stop between two readings is read beside a live one", async (t) => {
  const scene = machineWithLoad(t);
  await spawnedBetweenReadings(scene, { stopping: true }, [10, 11, 12]);
  near(scene.load.hostAvailability.forEncoders, 0.1 + 7 / 20);
});

test("a run of a disposed output is read until it ends, and nothing is said while nothing is watched", async (t) => {
  const { tick, load, reads, outputs, machineLines } = machineWithLoad(t);
  await tick({ busyShare: 0.9, runs: [{ pid: 11, cpu: 10 }], ended: 100 });
  await tick({ busyShare: 0.9, runs: [{ pid: 11, cpu: 11 }] });
  const said = machineLines().length;
  outputs.clear();
  for (const cpu of [12, 13]) {
    reads.length = 0;
    await tick({ busyShare: 0.9, runs: [{ pid: 11, cpu, stopping: true }] });
    assert.deepEqual(countersAsked(reads), ["counter 11 asked"]);
    near(load.hostAvailability.forEncoders, 0.15);
  }
  reads.length = 0;
  await tick({ busyShare: 0.9, ended: 113 });
  assert.deepEqual(countersAsked(reads), []);
  near(load.hostAvailability.forEncoders, 0.1);
  assert.equal(machineLines().length, said);
});

test("a run first seen in a skipped reading is counted whole after its output is disposed of", async (t) => {
  const scene = machineWithLoad(t);
  const { tick, load, outputs } = scene;
  const startedAt = await firstSeenInSkippedReading(scene);
  outputs.clear();
  await tick({ busyShare: 0.9, runs: [{ pid: 12, cpu: 2, startedAt, stopping: true }], ended: 112 });
  near(load.hostAvailability.forEncoders, 0.1 + 3 / 40);
});

test("a run never read is still asked for after its output is disposed of", async (t) => {
  const { tick, reads, outputs } = machineWithLoad(t);
  await tick({ runs: [{ pid: 11, cpu: null }] });
  outputs.clear();
  reads.length = 0;
  await tick({ runs: [{ pid: 11, cpu: null, stopping: true }] });
  await tick({ runs: [{ pid: 11, cpu: 3, stopping: true }] });
  assert.deepEqual(countersAsked(reads), ["counter 11 asked", "counter 11 asked"]);
});

test("a process number that a new run has now is read as the new run", async (t) => {
  const { tick, load, machine, reads } = machineWithLoad(t);
  await tick({ busyShare: 0.9, runs: [{ pid: 11, cpu: 10 }], ended: 100 });
  await tick({ busyShare: 0.9, runs: [{ pid: 11, cpu: 11 }] });
  // The run exits and another is spawned under its number before the next reading.
  machine.runs.get(11).process = null;
  machine.runs.delete(11);
  const startedAt = machine.now + 2000;
  reads.length = 0;
  await tick({ busyShare: 0.9, runs: [{ pid: 11, cpu: 1, startedAt }], ended: 111 });
  assert.deepEqual(countersAsked(reads), ["counter 11 asked"]);
  await tick({ busyShare: 0.9, runs: [{ pid: 11, cpu: 2, startedAt }] });
  near(load.hostAvailability.forEncoders, 0.15);
});

test("a host that names live runs only has those read", async (t) => {
  const { tick, load, reads } = machineWithLoad(t, { allRuns: false });
  await tick({ busyShare: 0.9, runs: [{ pid: 11, cpu: 10 }], ended: 100 });
  reads.length = 0;
  await tick({ busyShare: 0.9, runs: [{ pid: 11, cpu: 11 }] });
  assert.deepEqual(countersAsked(reads), ["counter 11 asked"]);
  near(load.hostAvailability.forEncoders, 0.15);
});

test("the cost line names a run by its output and stretch, with its kind and price", async (t) => {
  const { tick, machine, outputs, lines } = machineWithLoad(t);
  outputs.get("s").outputKey = "film:720p";
  machine.costSec = 0.25;
  await tick({ busyShare: 0.9, runs: [{ pid: 11, cpu: 10, film: 10 }], ended: 100 });
  await tick({ busyShare: 0.9, runs: [{ pid: 11, cpu: 11, film: 20 }] });
  assert.match(lines.filter((line) => line.startsWith("processor: run cost ")).at(-1),
    /: film:720p #1\.\.#2 decode k=0\.100 .*, c=0\.250 /);
});

/**
 * A known availability of 0.30, then 25 of 20 machine-seconds for the encoder:
 * the counter at 1, 5 and 30 s with the system busy for 0.9.
 *
 * @param {ReturnType<typeof machineWithLoad>} scene
 * @returns {Promise<object>} The availability after the second tick.
 */
async function refusedAfterKnown({ tick, load }) {
  await tick({ busyShare: 0.9, runs: [{ pid: 11, cpu: 1 }] });
  await tick({ busyShare: 0.9, runs: [{ pid: 11, cpu: 5 }] });
  const known = { ...load.hostAvailability };
  await tick({ busyShare: 0.9, runs: [{ pid: 11, cpu: 30 }] });
  return known;
}

test("a refused encoder share leaves the known availability as it is", async (t) => {
  const scene = machineWithLoad(t);
  const known = await refusedAfterKnown(scene);
  near(known.forEncoders, 0.3);
  assert.deepEqual({ ...scene.load.hostAvailability }, known);
  await scene.tick({ busyShare: 0.9, runs: [{ pid: 11, cpu: 34 }] });
  near(scene.load.hostAvailability.forEncoders, 0.3);
});

test("the warning of a refused encoder share says that the last availability stands", async (t) => {
  const scene = machineWithLoad(t);
  await refusedAfterKnown(scene);
  assert.deepEqual(scene.warnings, [
    "host-load: ignored a reading over 5.0s that is not a share of the machine (process=125%); the last availability stands"
  ]);
});

test("the machine line of a refused encoder share says that the availability is kept", async (t) => {
  const scene = machineWithLoad(t);
  await refusedAfterKnown(scene);
  assert.match(scene.machineLines().at(-1), /^host-load: ffmpeg=n\/a \(refused; availability kept\) proxy=0% .* for-encoders=30%/);
});

test("a share refused for an ended run, with no encoder running, leaves the known availability", async (t) => {
  const { tick, load, machineLines } = machineWithLoad(t);
  await tick({ busyShare: 0.9, runs: [{ pid: 11, cpu: 1 }], ended: 100 });
  await tick({ busyShare: 0.9, runs: [{ pid: 11, cpu: 5 }] });
  await tick({ busyShare: 0.9, ended: 130 });
  near(load.hostAvailability.forEncoders, 0.3);
  assert.match(machineLines().at(-1), /^host-load: ffmpeg=n\/a \(refused; availability kept\) /);
});

test("a refused encoder share with no availability before it leaves the availability unknown", async (t) => {
  const { tick, load, budget, warnings, availabilityLines, machineLines } = machineWithLoad(t);
  await tick({ busyShare: 0.9, runs: [{ pid: 11, cpu: 1 }] });
  await tick({ busyShare: 0.9, runs: [{ pid: 11, cpu: 26 }] });
  assert.equal(budget.leftKnown(), null);
  assert.deepEqual(availabilityLines(), ["host-load: availability unknown (process=125%)"]);
  assert.doesNotMatch(warnings.join("\n"), /the last availability stands/);
  assert.match(machineLines().at(-1), /^host-load: ffmpeg=n\/a proxy=/);
  await tick({ busyShare: 0.9, runs: [{ pid: 11, cpu: 30 }] });
  near(load.hostAvailability.forEncoders, 0.3);
});

test("a refused encoder share after an unknown availability leaves it unknown", async (t) => {
  const { tick, load, budget, warnings } = machineWithLoad(t);
  await tick({ busyShare: 0.9, runs: [{ pid: 11, cpu: 1 }] });
  await tick({ busyShare: 0.9, runs: [{ pid: 11, cpu: 5 }] });
  // The busy counter goes back: the system share is refused.
  await tick({ busy: -1, idle: MACHINE_SECONDS_PER_TICK, runs: [{ pid: 11, cpu: 9 }] });
  await tick({ busyShare: 0.9, runs: [{ pid: 11, cpu: 34 }] });
  assert.equal(load.hostAvailability.known, false);
  assert.equal(budget.leftKnown(), null);
  assert.match(warnings.at(-1), /\(process=125%\); availability is unknown until the next one$/);
});

test("a refused iowait share beside an encoder share that is not leaves the new availability", async (t) => {
  const { tick, load } = machineWithLoad(t);
  await tick({ busyShare: 0.9, runs: [{ pid: 11, cpu: 1 }] });
  await tick({ busyShare: 0.9, runs: [{ pid: 11, cpu: 5 }] });
  // The iowait counter goes back 1 s, which the kernel's counter can do.
  await tick({ busy: 10, idle: 11, iowait: -1, runs: [{ pid: 11, cpu: 9 }] });
  near(load.hostAvailability.forEncoders, 0.7);
});

test("a run not read is said as such where the encoder share is also refused", async (t) => {
  const { tick, load, machineLines } = machineWithLoad(t);
  await tick({ busyShare: 0.9, runs: [{ pid: 11, cpu: 1 }] });
  await tick({ busyShare: 0.9, runs: [{ pid: 11, cpu: 5 }] });
  // Run 12 started before the previous reading and was not in it.
  await tick({ busyShare: 0.9, runs: [{ pid: 11, cpu: 30 }, { pid: 12, cpu: 3 }] });
  assert.match(machineLines().at(-1), /^host-load: ffmpeg=at least n\/a \(a run was not read; availability kept\) /);
  near(load.hostAvailability.forEncoders, 0.3);
});

test("a system share refused with the encoder share makes the availability unknown", async (t) => {
  const { tick, load, budget } = machineWithLoad(t);
  await tick({ busyShare: 0.9, runs: [{ pid: 11, cpu: 1 }] });
  await tick({ busyShare: 0.9, runs: [{ pid: 11, cpu: 5 }] });
  await tick({ busy: -1, idle: MACHINE_SECONDS_PER_TICK, runs: [{ pid: 11, cpu: 30 }] });
  assert.equal(load.hostAvailability.known, false);
  assert.equal(budget.leftKnown(), null);
});

test("the warning of a refused system share alone says that the availability is unknown", async (t) => {
  const { tick, warnings } = machineWithLoad(t);
  await tick({ busyShare: 0.9, runs: [{ pid: 11, cpu: 1 }] });
  await tick({ busyShare: 0.9, runs: [{ pid: 11, cpu: 5 }] });
  await tick({ busy: -1, idle: MACHINE_SECONDS_PER_TICK, runs: [{ pid: 11, cpu: 6 }] });
  assert.match(warnings.at(-1), /\(system=-5%\); availability is unknown until the next one$/);
});

test("the ended-children time is read before any run's counter is asked", async (t) => {
  const { tick, reads } = machineWithLoad(t);
  await tick({ runs: RUNNING });
  reads.length = 0;
  await tick({ runs: RUNNING });
  assert.ok(reads.includes("counter 11 asked"), reads.join(", "));
  assert.ok(reads.indexOf("ended time answered") < reads.indexOf("counter 11 asked"), reads.join(", "));
});

test("once the ended-children time is read, the machine's and the runs' counters are asked for together", async (t) => {
  const { tick, reads } = machineWithLoad(t);
  const runs = [{ pid: 11, cpu: 1 }, { pid: 12, cpu: 1 }];
  await tick({ runs });
  reads.length = 0;
  await tick({ runs });
  assert.deepEqual(reads.slice(0, 2), ["ended time asked", "ended time answered"]);
  // Each is asked before any of them has answered.
  assert.deepEqual(reads.slice(2, 5).sort(), ["counter 11 asked", "counter 12 asked", "machine counters asked"]);
});

/** How long the main loop is held in a stalled reading. */
const STALL_SECONDS = 0.3;

/**
 * Five readings, the second and the fourth stalled, of one encoder that uses
 * `cores` all the time on a machine busy for `busyShare`: the stall is time in
 * which both go on, and the reading after it comes that much sooner.
 *
 * @param {ReturnType<typeof machineWithLoad>} scene
 * @param {{ seconds: number, cores: number, busyShare: number }} load - `seconds` between two readings.
 * @returns {Promise<number[]>} The encoder's share that each reading after the first left the availability with.
 */
async function withStalls({ tick, load, machine }, { seconds, cores, busyShare }) {
  const shares = [];
  for (let reading = 0; reading < 5; reading++) {
    const sooner = reading > 0 && reading % 2 === 0 ? STALL_SECONDS : 0;
    if (reading % 2 === 1) {
      machine.stall = () => {
        machine.now += STALL_SECONDS * 1000;
        machine.busy += busyShare * CORES * STALL_SECONDS;
        machine.idle += (1 - busyShare) * CORES * STALL_SECONDS;
        machine.counters.set(11, machine.counters.get(11) + cores * STALL_SECONDS);
      };
    }
    await tick({ seconds: seconds - sooner, busyShare, runs: [{ pid: 11, cpu: cores * seconds * reading }] });
    // What is left to encoders is what is idle and what they used.
    if (reading > 0) shares.push(Number((load.hostAvailability.forEncoders - (1 - busyShare)).toFixed(3)));
  }
  return shares;
}

test("a stall of the main loop in every second reading does not move an encoder's share", async (t) => {
  // 0.3 s of 6.6 s is one part in 22: 0.418 and 0.382 where the two counters are read apart.
  const shares = await withStalls(machineWithLoad(t), { seconds: 6.6, cores: 0.4 * CORES, busyShare: 0.5 });
  assert.deepEqual(shares, [0.4, 0.4, 0.4, 0.4]);
});

test("an encoder at 3.9 of 4 cores is neither refused nor read as less over a stall", async (t) => {
  const scene = machineWithLoad(t);
  // Apart, 0.3 s of 6.3 s reads 0.975 as more than the machine, then as 0.929.
  const shares = await withStalls(scene, { seconds: 6.3, cores: 3.9, busyShare: 0.98 });
  assert.deepEqual(scene.warnings, []);
  assert.deepEqual(shares, [0.975, 0.975, 0.975, 0.975]);
});

test("an unread run before any availability, with an encoder running, is said as not known", async (t) => {
  const { tick, budget, machineLines } = machineWithLoad(t);
  await tick({ runs: [{ pid: 11, cpu: null }] });
  await tick({ runs: [{ pid: 11, cpu: 3 }] });
  assert.match(machineLines().at(-1), /a run was not read; availability kept.* available=n\/a for-encoders=n\/a /);
  assert.equal(budget.leftKnown(), null);
});

test("an unbooked end before any availability, with no encoder running, is said as not known", async (t) => {
  const { tick, budget, machineLines } = machineWithLoad(t);
  await tick({ runs: [{ pid: 11, cpu: 10 }], ended: 10 });
  await tick({ ended: 10 });
  assert.match(machineLines().at(-1), /a run was not read; availability kept.* available=n\/a for-encoders=n\/a /);
  assert.equal(budget.leftKnown(), null);
});

test("an end booked at the third reading, with no availability before, is counted over both intervals", async (t) => {
  const { tick, load, machine, warnings, machineLines } = machineWithLoad(t);
  await tick({ seconds: 6.3, busyShare: 0.99, runs: [{ pid: 55, cpu: 19.12 }], ended: 104 });
  await tick({ seconds: 5.1, busyShare: 0.99 });
  await tick({ seconds: 4.4, busyShare: 0.9, ended: 125.82, runs: [{ pid: 478, cpu: 0.05, startedAt: machine.now + 4000 }] });
  assert.match(machineLines().at(-1), /^host-load: ffmpeg=7% .* over=9\.5s /);
  assert.deepEqual(warnings, []);
  assert.equal(fourPlaces(load.hostAvailability.forEncoders), 0.1241);
});

/**
 * Where the time of an operation on the calling thread went: the clock, the
 * event loop's turns and idle time, the thread's processor time and its time on
 * a run queue (torrent-tv/meta#591).
 */

import * as fs from "node:fs";
import { performance } from "node:perf_hooks";

const MICROSECONDS_PER_MILLISECOND = 1000;
const NANOSECONDS_PER_MILLISECOND = 1e6;
// `thread-self` is whichever thread opens it, so it is read synchronously:
// `fs.promises` would open and measure a pool thread.
const SCHEDSTAT_PATH = "/proc/thread-self/schedstat";
// Three unsigned 64-bit counters of at most 20 digits, two spaces and a newline.
const SCHEDSTAT_MAX_BYTES = 63;
// Time on the processor (ns), time waiting on a run queue (ns), timeslices.
const SCHEDSTAT_LINE = /^(\d+) (\d+) \d+\n?$/;

/**
 * The calling thread's time waiting on a run queue, as a function that answers
 * milliseconds, or `null` once and for good when the kernel does not state it.
 * The file is opened at the first call and stays open for the life of the thread.
 *
 * @param {{ openSync: Function, readSync: Function }} [files]
 * @returns {() => number | null}
 */
export function createRunDelay({ openSync, readSync } = fs) {
  const buffer = Buffer.alloc(SCHEDSTAT_MAX_BYTES);
  let descriptor = null;
  let isUnavailable = false;
  return () => {
    if (isUnavailable) return null;
    try {
      descriptor ??= openSync(SCHEDSTAT_PATH, "r");
      const length = readSync(descriptor, buffer, 0, buffer.length, 0);
      const fields = SCHEDSTAT_LINE.exec(buffer.toString("ascii", 0, length));
      // A thread that asks has run: 0 time on the processor is a kernel that does not count.
      if (fields && Number(fields[1]) > 0) return Number(fields[2]) / NANOSECONDS_PER_MILLISECOND;
    } catch {
      // Not Linux, or the file cannot be read: said as `null`, never thrown into the measured work.
    }
    isUnavailable = true;
    return null;
  };
}

// One descriptor for every default reader of this thread.
const threadRunDelay = createRunDelay();

function threadCpuMs() {
  const { user, system } = process.threadCpuUsage();
  return (user + system) / MICROSECONDS_PER_MILLISECOND;
}

/**
 * Readings of the calling thread. Every reading asks the sources in the same
 * order, so its own cost shifts both ends of an interval alike.
 */
export function createThreadTime({
  now = () => performance.now(),
  loopCount = () => performance.nodeTiming.uvMetricsInfo.loopCount,
  loopIdle = () => performance.eventLoopUtilization().idle,
  cpuMs = threadCpuMs,
  runDelay = threadRunDelay
} = {}) {
  return {
    read() {
      return { atMs: now(), turns: loopCount(), idleMs: loopIdle(), cpuMs: cpuMs(), runqMs: runDelay() };
    },
    /** The event loop's turns alone. */
    turns: () => loopCount()
  };
}

/**
 * The parts of several operations: the sums of the differences of the readings
 * before and after each. `restMs` is the time none of the other parts accounts
 * for; where the run queue time is unknown, it is in the rest.
 */
export function createReadParts() {
  let reads = 0;
  let waited = 0;
  let turns = 0;
  let wallMs = 0;
  let cpuMs = 0;
  let idleMs = 0;
  /** @type {number | null} */
  let runqMs = 0;
  return {
    add(before, after) {
      reads += 1;
      if (after.turns > before.turns) waited += 1;
      turns += after.turns - before.turns;
      wallMs += after.atMs - before.atMs;
      cpuMs += after.cpuMs - before.cpuMs;
      idleMs += after.idleMs - before.idleMs;
      runqMs = runqMs === null || before.runqMs === null || after.runqMs === null
        ? null
        : runqMs + after.runqMs - before.runqMs;
    },
    get wallMs() {
      return wallMs;
    },
    text() {
      const restMs = wallMs - cpuMs - (runqMs ?? 0) - idleMs;
      return `[reads=${reads} waited=${waited} turns=${turns} cpuMs=${cpuMs.toFixed(1)} ` +
        `runqMs=${runqMs === null ? "n/a" : runqMs.toFixed(1)} idleMs=${idleMs.toFixed(1)} ` +
        `restMs=${restMs.toFixed(1)}]`;
    }
  };
}

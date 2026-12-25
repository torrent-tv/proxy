/**
 * @file The processor time one operation takes on the test's own thread: other work on the machine does not lengthen
 * it, and a measurement is long enough that the step of the clock does not decide a comparison of two of them.
 */

/** A time test compares an input with one this many times as long. */
export const GROWTH = 16;

/** The geometric mean of 16, which linear work gives, and 256, which quadratic work gives. */
export const LIMIT = 64;

/**
 * The largest ratio measured on linear code, rounded up: "The time test" of
 * `openspec/changes/archive/2026-12-25-linear-subtitle-delivery/design.md`.
 */
const HIGHEST_LINEAR = 41;

/** The smallest ratio measured on replaced code, the same section. */
const LOWEST_REPLACED = 127;

/** The longest tick of a Linux kernel, `CONFIG_HZ=100`, in microseconds. */
const LONGEST_TICK = 10_000;

/** Chosen: how many of the longest ticks the search for the step spans, were the clock to move with ticks only. */
const TICKS = 5;

/**
 * Microseconds of processor time this thread has used.
 *
 * Linux answers `process.threadCpuUsage()` with what the scheduler last wrote down, at a tick at the latest: steps of
 * 1 ms with `CONFIG_HZ=1000`. `process.cpuUsage()` makes the kernel write down the calling thread's time first
 * (`thread_group_cputime` calls `task_sched_runtime`), and the steps after it are 1 microsecond, as on macOS.
 */
function threadTime() {
  process.cpuUsage();
  const { user, system } = process.threadCpuUsage();
  return user + system;
}

/**
 * Microseconds: the largest change between two readings one after the other, so the cost of a reading is in it. An
 * interruption looks like a large change too: it makes the measurements longer, never too short.
 */
function findStep() {
  let last = threadTime();
  const end = last + TICKS * LONGEST_TICK;
  let largest = 0;
  while (last < end) {
    const now = threadTime();
    largest = Math.max(largest, now - last);
    last = now;
  }
  return largest;
}

const STEP = findStep();

/**
 * Microseconds a measurement lasts at least.
 *
 * Each size chooses its own number of calls, so the readings of both can be as short as this. A reading is off by less
 * than one step. With `x` the shortest reading in steps, a reading is less than `x / (x - 1)` times the true time and
 * more than `x / (x + 1)` times it, so a true ratio `R` is read between `R * (x - 1) / (x + 1)` and
 * `R * (x + 1) / (x - 1)`. Linear code of ratio 41 is read below 64 when `x > (64 + 41) / (64 - 41)`, 4.6 steps;
 * replaced code of ratio 127 is read above 64 when `x > (127 + 64) / (127 - 64)`, 3.0 steps. The larger one holds both.
 */
const LEAST = STEP * Math.max((LIMIT + HIGHEST_LINEAR) / (LIMIT - HIGHEST_LINEAR),
  (LOWEST_REPLACED + LIMIT) / (LOWEST_REPLACED - LIMIT));

/**
 * Milliseconds one call takes of an operation that can be repeated on the same input.
 *
 * @param {() => unknown} operation
 * @returns {number}
 */
export function timeOf(operation) {
  for (let calls = 1; ; calls *= 2) {
    const from = threadTime();
    for (let call = 0; call < calls; call += 1) operation();
    const spent = threadTime() - from;
    if (spent >= LEAST) return spent / calls / 1000;
  }
}

/**
 * Milliseconds one step takes that needs a freshly arranged input each time. All inputs of a measurement are arranged
 * before it and held until it ends. Their number doubles only while the steps together are shorter than `LEAST`, so
 * fewer than `2 * LEAST` divided by the time of one step are held, and one when a step alone is long enough.
 *
 * @param {() => Promise<() => unknown>} arrange - Arranges one input, not timed, and answers with the step that is.
 * @returns {Promise<number>}
 */
export async function timeOfArranged(arrange) {
  for (let count = 1; ; count *= 2) {
    const steps = [];
    while (steps.length < count) steps.push(await arrange());
    const from = threadTime();
    for (const step of steps) await step();
    const spent = threadTime() - from;
    if (spent >= LEAST) return spent / count / 1000;
  }
}

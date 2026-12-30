/**
 * @file What this process is holding, said out loud on a regular cadence.
 *
 * Written 2026-08-28, after the kernel killed the proxy and the log could not
 * say why. The supervisor recorded `exit code 137` — SIGKILL, so no core dump —
 * and the kernel ring buffer held the whole of what was known:
 *
 *   Out of memory: Killed process 3036113 (MainThread)
 *     anon-rss: 2422628kB  total-vm: 20856720kB  oom_score_adj: 200
 *
 * Two point four gigabytes, on a host with under two free, and the addon is the
 * first thing the kernel picks because Home Assistant gives addons a positive
 * `oom_score_adj`. What the proxy had been logging all along was its share of a
 * CPU. Nothing anywhere said how much memory it held, so the growth that ended
 * in that line has no shape: one final reading taken by the kernel, and no
 * series leading to it.
 *
 * This is that series. A line is written when the watched figure moves or the
 * quiet interval passes, from counters the runtime already maintains. The one
 * costly reading is the walk of the process's mappings, made only for a new
 * height of anonymous memory and once in a quiet interval (`mappingsAreDue`).
 */

import { readdir, readFile, rm, statfs } from "node:fs/promises";
import { availableMemory } from "./machine-memory.js";
import os from "node:os";
import { megabytes, mebibytes } from "../../utils/units.js";
import v8 from "node:v8";
import path from "node:path";

/** How often the reading is taken and written. */
const MEMORY_REPORT_INTERVAL_MS = 60_000;

/**
 * How often the torrent worker takes its own reading.
 *
 * A minute cannot see what killed it. Three times — 2026-08-30 14:00 and 23:19,
 * 2026-08-31 13:27 — the worker's heap read 28-36 MB in one sample and the
 * thread was dead by the sample after next, with the whole rise from 30 MB to
 * the 2240 MB heap limit fitting inside a single gap. A second is short enough
 * that the rise is a curve rather than a step, and the line is only WRITTEN when
 * something moved, so a quiet session costs what it costs today.
 */
export const WORKER_MEMORY_SAMPLE_MS = 1_000;

/**
 * What the process is holding, from the runtime's own counters.
 *
 * `rss` is what the kernel counts against us and therefore what the OOM killer
 * reads. The rest says where it went: the JavaScript heap, and everything held
 * outside it — which for this proxy is where the interesting growth lives,
 * since torrent pieces sit in a `SharedArrayBuffer` and segment bodies pass
 * through buffers.
 *
 * `heapLimit` is this isolate's own ceiling, and it belongs beside the heap
 * figures because it is what the runtime kills the thread for reaching — a
 * worker created without `resourceLimits` inherits the main isolate's, 2240 MB
 * on the addon host. Without it the log said 30 MB and gave no idea how far
 * that was from the end.
 *
 * @returns {{ rss: number, heapUsed: number, heapTotal: number, external: number, arrayBuffers: number, heapLimit: number }}
 */
function readProcessMemory() {
  const usage = process.memoryUsage();
  let heapLimit = 0;
  try {
    heapLimit = v8.getHeapStatistics().heap_size_limit ?? 0;
  } catch {
    // silent-ok: a missing ceiling leaves the term out, it does not cost the
    // reading beside it.
  }
  return {
    rss: usage.rss,
    heapUsed: usage.heapUsed,
    heapTotal: usage.heapTotal,
    external: usage.external,
    arrayBuffers: usage.arrayBuffers ?? 0,
    heapLimit
  };
}

/**
 * Anonymous memory grouped by the SHAPE of the mappings holding it.
 *
 * The rollup says how much there is; this says what it looks like, and the
 * three shapes it can take are three different diagnoses of the same number:
 *
 *  - **one growing `[heap]`** — the allocator's break-managed arena. Freed
 *    blocks stay in it, and on musl there is no `malloc_trim` to ask for them
 *    back. Nothing above the allocator is holding anything.
 *  - **many large anonymous mappings** — one per big allocation, which is what
 *    a 4 MiB piece buffer is. If their count tracks the pieces the store says
 *    it holds, the memory is accounted for; if it keeps climbing while the
 *    store's count does not, the buffers are being kept alive by somebody.
 *  - **many medium ones** — the allocator's own per-thread arenas, taken and
 *    not returned.
 *
 * The field failure of 2026-08-31 is 700 MB that is none of the JavaScript
 * heaps, none of the piece store, and none of ffmpeg. Which of the three
 * shapes it has decides what to change, and no reading so far can tell them
 * apart (roadmap item 2, step 4).
 *
 * @param {string} text - The contents of `/proc/self/smaps`.
 * @returns {{ heapBytes: number, largeBytes: number, largeCount: number,
 *   largestBytes: number, smallBytes: number, smallCount: number,
 *   fileBytes: number, pageSizedCount: number, pageSizedBytes: number }}
 */
export function summariseMappings(text) {
  const summary = {
    heapBytes: 0,
    largeBytes: 0,
    largeCount: 0,
    largestBytes: 0,
    smallBytes: 0,
    smallCount: 0,
    fileBytes: 0,
    pageSizedCount: 0,
    pageSizedBytes: 0
  };
  // A mapping is a header line followed by its fields; only `Rss` is wanted,
  // because a mapping that is reserved and untouched costs no memory.
  let pathName = null;
  let rangeBytes = 0;
  for (const line of String(text ?? "").split("\n")) {
    const header = /^([0-9a-f]+)-([0-9a-f]+) \S{4} [0-9a-f]+ \S+ \d+\s*(.*)$/.exec(line);
    if (header) {
      pathName = header[3].trim();
      rangeBytes = parseInt(header[2], 16) - parseInt(header[1], 16);
      continue;
    }
    const rss = /^Rss:\s+(\d+)\s+kB$/.exec(line);
    if (!rss || pathName === null) {
      continue;
    }
    const bytes = Number(rss[1]) * 1024;
    if (bytes === 0) {
      continue;
    }
    if (pathName === "[heap]") {
      summary.heapBytes += bytes;
    } else if (pathName !== "" && !pathName.startsWith("[")) {
      // Backed by a file: the executable, the libraries, anything mapped in.
      // Counted so the anonymous figures can be checked against `rss`.
      summary.fileBytes += bytes;
    } else if (bytes >= LARGE_MAPPING_BYTES) {
      summary.largeBytes += bytes;
      summary.largeCount += 1;
      summary.largestBytes = Math.max(summary.largestBytes, bytes);
    } else {
      summary.smallBytes += bytes;
      summary.smallCount += 1;
      // meta#477: the growth after a paused session is freed at the main
      // isolate's collection; which holder is unknown. V8 takes its heap pages
      // as 256 KiB mappings, so their count and resident bytes are told apart.
      if (rangeBytes === V8_PAGE_BYTES) {
        summary.pageSizedCount += 1;
        summary.pageSizedBytes += bytes;
      }
    }
  }
  return summary;
}

/**
 * Where "large" begins. Two megabytes, so a 4 MiB piece buffer is always large
 * and an allocator's ordinary arena is not.
 */
const LARGE_MAPPING_BYTES = 2 * 1024 * 1024;

/** The size of a V8 heap page, as the span between a mapping's addresses. */
const V8_PAGE_BYTES = 262144;

/**
 * V8's own figures for this isolate, as one clause of a memory line.
 *
 * meta#477: the growth after a paused session is freed at the main isolate's
 * collection; which holder is unknown, so the line names V8's spaces.
 *
 * @param {{ heap: Record<string, number>, spaces: { space_name: string, physical_space_size: number }[] }} v8Figures
 * @returns {string}
 */
export function describeV8({ heap, spaces }) {
  const physical = new Map();
  for (const space of spaces ?? []) {
    physical.set(space.space_name, Number(space.physical_space_size) || 0);
  }
  const named = ["old_space", "new_space", "code_space", "large_object_space"];
  const of = (name) => physical.get(name) ?? 0;
  let other = 0;
  for (const [name, bytes] of physical) {
    if (!named.includes(name)) other += bytes;
  }
  const count = (value) => Math.round(Number(value) || 0);
  return `v8=[physical ${mebibytes(heap.total_physical_size ?? 0)}, committed ${mebibytes(heap.total_heap_size ?? 0)}, ` +
    `malloced ${mebibytes(heap.malloced_memory ?? 0)} (peak ${mebibytes(heap.peak_malloced_memory ?? 0)}), ` +
    `contexts ${count(heap.number_of_native_contexts)} (${count(heap.number_of_detached_contexts)} detached), ` +
    `old ${mebibytes(of("old_space"))}, new ${mebibytes(of("new_space"))}, ` +
    `code ${mebibytes(of("code_space"))}, large ${mebibytes(of("large_object_space"))}, ` +
    `other ${mebibytes(other)}]`;
}

/**
 * The live handles of this isolate counted by type, as one clause of a line.
 *
 * @param {string[]} types - `process.getActiveResourcesInfo()`.
 * @returns {string}
 */
export function describeHandles(types) {
  const counts = new Map();
  for (const type of types ?? []) {
    counts.set(type, (counts.get(type) ?? 0) + 1);
  }
  const ordered = [...counts].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  return `handles=[${ordered.map(([type, n]) => `${type} ${n}`).join(", ")}]`;
}

/**
 * The mapping summary for this process, or null where /proc is not there.
 *
 * @returns {Promise<ReturnType<typeof summariseMappings> | null>}
 */
async function readMappingSummary() {
  try {
    return summariseMappings(await readFile("/proc/self/smaps", "utf8"));
  } catch {
    // silent-ok: not Linux, or the kernel does not publish it. The line leaves
    // the term out rather than printing a worse one.
  }
  return null;
}

/**
 * Anonymous memory this process holds, from the kernel's own rollup.
 *
 * `process.memoryUsage()` sees what V8 knows about. It cannot see memory the
 * allocator has taken and not returned, and on musl — which is what the addon
 * runs on — a heavy churn of 8 MiB pieces leaves exactly that. The rollup's
 * `Anonymous` counts every mapping backed by nothing but memory, which is
 * where both a live `SharedArrayBuffer` and a freed-but-retained span sit, so
 * the difference between it and what the isolates admit to is the size of what
 * neither can explain (roadmap item 2, step 4).
 *
 * @returns {Promise<number | null>} Bytes, or null off Linux.
 */
async function readAnonymousMemory() {
  try {
    const text = await readFile("/proc/self/smaps_rollup", "utf8");
    const match = /^Anonymous:\s+(\d+)\s+kB$/m.exec(text);
    if (match) {
      return Number(match[1]) * 1024;
    }
  } catch {
    // silent-ok: not Linux, or the kernel is too old for the rollup. The line
    // simply leaves the term out rather than printing a worse one.
  }
  return null;
}

/**
 * How much room is left where this proxy spills pieces and writes segments.
 *
 * A budget for memory alone is half a budget: pieces evicted from memory go to
 * disk, so a store that is well behaved about RAM can still fill the card an
 * addon host boots from. Both limits are the machine's, and neither was
 * measured before (roadmap item 2).
 *
 * @param {string} directory
 * @returns {Promise<number | null>} Bytes free, or null where it cannot be read.
 */
async function readDiskFree(directory) {
  try {
    const stats = await statfs(directory);
    return Number(stats.bavail) * Number(stats.bsize);
  } catch {
    // silent-ok: `statfs` is not everywhere, and a missing disk figure must not
    // cost the memory reading beside it.
  }
  return null;
}

/**
 * One line saying what the process holds and what the machine has left.
 *
 * Pure, so the wording and the arithmetic can be pinned without a running
 * process. Store figures are given in BYTES rather than in pieces: the piece
 * count is meaningless without the piece size, and the piece size differs per
 * torrent — on the film this proxy died under, 63 pieces meant 504 MB.
 *
 * Two scopes, because two things are being asked and only one of them is
 * per-thread. `rss` and the kernel's rollup belong to the PROCESS, so they are
 * read once, on the main thread. The heap, external and arrayBuffer figures
 * belong to an ISOLATE, and the torrent worker's are the ones that matter —
 * the piece pool is a `SharedArrayBuffer` allocated there, which the main
 * isolate cannot see at all. Reporting only the main thread's was half the
 * reason 650 MB of a 893 MB process had no explanation on 2026-08-28.
 *
 * @param {Object} reading
 * @param {"process" | "thread"} [reading.scope]
 * @param {string} [reading.label] - Which thread the isolate figures are of.
 * @param {{ rss: number, heapUsed: number, heapTotal: number, external: number, arrayBuffers: number }} reading.process
 * @param {import("./machine-memory.js").MemoryReading} [reading.available] -
 *   What an allocation could obtain, and which reading decided it.
 * @param {number | null} [reading.anonymousBytes]
 * @param {ReturnType<typeof summariseMappings> | null} [reading.mappings]
 * @param {number | null} [reading.diskFreeBytes]
 * @param {{ name: string, residentBytes: number, committedBytes: number, spilledBytes: number, budgetBytes: number }[]} [reading.stores]
 * @param {{ heap: Record<string, number>, spaces: { space_name: string, physical_space_size: number }[] }} [reading.v8]
 * @param {string[]} [reading.handles] - Types of the live handles of this isolate.
 * @param {string} [reading.extra] - Figures the caller wants on the same line
 *   rather than on one of its own. The piece-buffer counters are read here so
 *   that the number of buffers alive and the off-heap mass they should account
 *   for are the SAME instant: printed on separate timers they were up to a
 *   minute apart, and 950 MB of `arrayBuffers` could not be checked against the
 *   62 buffers a reading half a minute away said were alive (roadmap item 2).
 * @returns {string}
 */
export function describeMemory({
  scope = "process",
  label = "",
  process: usage,
  available,
  anonymousBytes = null,
  mappings = null,
  diskFreeBytes = null,
  stores = [],
  extra = "",
  v8: v8Figures = null,
  handles = null
}) {
  const total = (field) => stores.reduce((sum, store) => sum + (store[field] || 0), 0);
  const storeResident = total("residentBytes");
  const storeCommitted = total("committedBytes");
  const storeSpilled = total("spilledBytes");
  const storeBudget = total("budgetBytes");
  // Holding and having taken are different quantities, and the gap between
  // them is the whole of the growth this series exists to find: the pool only
  // grows, so a spilled piece frees a slot and no memory.
  const storesPart = stores.length === 0
    ? "no torrent stores"
    : `${stores.length} torrent store(s) holding ${mebibytes(storeResident)}, ` +
      `committed ${mebibytes(storeCommitted)} of ${mebibytes(storeBudget)} allowed, ` +
      `${megabytes(storeSpilled)} spilled to disk`;
  const isolate =
    `heap=${mebibytes(usage.heapUsed)}/${mebibytes(usage.heapTotal)}` +
    `${usage.heapLimit ? ` of ${mebibytes(usage.heapLimit)} allowed` : ""} ` +
    `external=${mebibytes(usage.external)} arrayBuffers=${mebibytes(usage.arrayBuffers)}` +
    `${v8Figures ? ` ${describeV8(v8Figures)}` : ""}${handles ? ` ${describeHandles(handles)}` : ""}`;
  const tail = extra ? `; ${extra}` : "";
  if (scope === "thread") {
    return `memory (${label || "thread"}): ${isolate}; ${storesPart}${tail}`;
  }
  const shape = mappings === null
    ? ""
    : ` mappings=[heap ${mebibytes(mappings.heapBytes)}, ` +
      `${mappings.largeCount} anon ≥2MiB = ${mebibytes(mappings.largeBytes)} ` +
      `(largest ${mebibytes(mappings.largestBytes)}), ` +
      `${mappings.smallCount} anon <2MiB = ${mebibytes(mappings.smallBytes)}, ` +
      `files ${mebibytes(mappings.fileBytes)}] ` +
      `small256KiB=${mappings.pageSizedCount}/${mebibytes(mappings.pageSizedBytes)}`;
  return (
    `memory: rss=${mebibytes(usage.rss)} ${isolate}` +
    `${anonymousBytes === null ? "" : ` anon=${mebibytes(anonymousBytes)}`}${shape}; ` +
    `${storesPart}; ` +
    describeAvailable(available) +
    `${diskFreeBytes === null ? "" : `, ${megabytes(diskFreeBytes)} free on disk`}` +
    tail
  );
}

/**
 * What an allocation could obtain, with the reading that decided it and the
 * container's limit, so a log says whether a limit is in force.
 *
 * @param {import("./machine-memory.js").MemoryReading | undefined} available
 * @returns {string}
 */
function describeAvailable(available) {
  if (!available) {
    return "available memory not read";
  }
  const decided = available.source === "availableMemory"
    ? "estimated by the operating system — /proc/meminfo could not be read"
    : `${available.source} decides`;
  const limit = available.limitBytes === null
    ? "no container limit"
    : `container limit ${mebibytes(available.limitBytes)}`;
  return `machine has ${mebibytes(available.bytes)} available (${decided}; ${limit})`;
}

/**
 * The figures whose movement earns a line, each under its own name.
 *
 * Not the same question as what the scope WATCHES for a heap snapshot. A
 * thread's heap is only one of the three ways its isolate holds memory, and on
 * 2026-09-02 it was the one that did not move: `heapTotal` stayed at 31-173 MB
 * through a session where `arrayBuffers` swung between 130 and 950 MB, so the
 * change trigger was watching the one quantity that stood still and every
 * reading of the one that grew came out on the quiet interval, a minute apart.
 *
 * Each figure is compared against its own last written value and any one of
 * them moving is enough. Nothing is added together, because `arrayBuffers` is
 * documented as part of `external` and reads larger than it on this runtime —
 * a contradiction this code has no business resolving.
 *
 * @param {"process" | "thread"} scope
 * @param {{ rss: number, heapTotal: number, external: number, arrayBuffers: number }} memory
 * @returns {Record<string, number>}
 */
export function watchedFigures(scope, memory) {
  if (scope === "thread") {
    return {
      heap: memory.heapTotal ?? 0,
      external: memory.external ?? 0,
      buffers: memory.arrayBuffers ?? 0
    };
  }
  return { rss: memory.rss ?? 0 };
}

/**
 * Whether this reading is worth writing down, and why.
 *
 * A series taken every second and printed every second is unreadable, and one
 * printed every minute cannot see a rise that takes forty seconds. So the
 * cadence of the READING and the cadence of the LINE are separate: the figure
 * is taken often, and written when it has moved or when the quiet interval has
 * passed. Pure, so the rule can be pinned without a clock.
 *
 * @param {Object} state
 * @param {number} state.watchedBytes - The figure this scope is watching.
 * @param {number} state.lastWrittenBytes
 * @param {number} state.sinceWrittenMs
 * @param {number} state.changeBytes - Movement that earns a line of its own.
 * @param {number} state.quietMs - How long silence may last regardless.
 * @returns {boolean}
 */
export function readingIsWorthWriting({
  watchedBytes,
  lastWrittenBytes,
  sinceWrittenMs,
  changeBytes,
  quietMs
}) {
  if (quietMs <= 0 || sinceWrittenMs >= quietMs) {
    return true;
  }
  if (changeBytes <= 0) {
    return false;
  }
  return Math.abs(watchedBytes - lastWrittenBytes) >= changeBytes;
}

/**
 * Whether this line should break anonymous memory down by mapping: it is, by
 * the step that earns a line, above the most that was broken down before, or the
 * quiet interval has passed. A figure that is not finite is one that is not
 * known, and the walk is then due. A height already broken down is not walked
 * again when memory falls and rises back to it, while a rise to a new height,
 * which is what ends in the kernel's kill, is walked at once. Pure, like
 * {@link readingIsWorthWriting}.
 *
 * @param {Object} state
 * @param {number | null} state.anonymousBytes
 * @param {number} state.sinceWalkMs
 * @param {number | null} state.mostBrokenDownBytes - Not finite before the first walk.
 * @param {number} state.changeBytes
 * @param {number} state.quietMs
 * @returns {boolean}
 */
export function mappingsAreDue({ anonymousBytes, sinceWalkMs, mostBrokenDownBytes, changeBytes, quietMs }) {
  return sinceWalkMs >= quietMs ||
    !Number.isFinite(anonymousBytes) || !Number.isFinite(mostBrokenDownBytes) ||
    anonymousBytes - mostBrokenDownBytes >= changeBytes;
}

/**
 * Array-buffer memory that no torrent store accounts for.
 *
 * The heap is not the only thing a snapshot explains: every `ArrayBuffer` is in
 * it, with the size of its backing store and who holds it. On 2026-10-01 the
 * torrent worker reached 4.3 GB of array buffers while its stores had committed
 * 40 MB, the kernel killed the process twice, and no snapshot existed, because
 * the only trigger watched a heap that stood at 300 MB. Pieces the stores hold
 * are expected; what is above them is the question.
 *
 * @param {number} arrayBuffers - The isolate's own `arrayBuffers` figure.
 * @param {{ committedBytes?: number }[]} stores
 * @returns {number}
 */
export function unaccountedBufferBytes(arrayBuffers, stores = []) {
  const committed = stores.reduce((sum, store) => sum + (Number(store?.committedBytes) || 0), 0);
  return Math.max(0, (Number(arrayBuffers) || 0) - committed);
}

/**
 * Report memory on a timer until stopped.
 *
 * @param {Object} options
 * @param {import("../../utils/logger.js").ProxyLogger} options.logger
 * @param {() => { name: string, residentBytes: number, budgetBytes: number }[]} [options.readStores]
 * @param {"process" | "thread"} [options.scope] - `thread` leaves out the
 *   process-wide figures, so the torrent worker can report its own isolate
 *   without reading /proc twice.
 * @param {string} [options.label] - Which thread the isolate figures are of.
 * @param {string} [options.diskPath] - Where pieces spill, for the free-space
 *   reading. Omitted, the disk term is left out rather than guessed.
 * @param {number} [options.intervalMs] - How often the figure is READ.
 * @param {number} [options.quietMs] - How long the line may stay silent while
 *   nothing moves. Zero writes every reading, which is what the process scope
 *   has always done.
 * @param {number} [options.changeBytes] - Movement that earns a line before the
 *   quiet interval is up.
 * @param {string} [options.snapshotDir] - Where heap snapshots are written.
 * @param {(bytes: number) => boolean} [options.mayKeep] - Whether the evidence
 *   may take this much room. Absent, it may: a process with no owner of the
 *   disk — the worker thread, a test — is not told to stop.
 *   Defaults to the temporary directory, as the process scope always did.
 * @param {number} [options.snapshotFloorBytes]
 * @param {number} [options.snapshotGrowthBytes]
 * @param {number} [options.keepSnapshots] - Newest to keep; zero keeps all.
 * @param {boolean} [options.heapSnapshots] - Whether a high-water earns a heap
 *   snapshot at all. Off unless the operator asks: a snapshot stops the thread
 *   for as long as it is written, and in a healthy session on Home Assistant
 *   the torrent thread's array buffers reach the floor below — one snapshot
 *   of 524 MB stopped that thread 4.4 s, 20 s after a seek the viewer was
 *   waiting on (r61, torrent-tv/meta#178).
 * @param {number} [options.bufferSnapshotFloorBytes] - Array buffers above what
 *   the stores hold that earn a snapshot of their own; zero never takes one.
 * @param {number} [options.bufferSnapshotGrowthBytes]
 * @param {() => string} [options.readExtra] - Figures to append to the line,
 *   read at the same instant as the memory itself.
 * @returns {{ stop: () => void }}
 */
export function startMemoryReport({
  logger,
  readStores,
  readExtra,
  scope = "process",
  label = "",
  diskPath = "",
  intervalMs = MEMORY_REPORT_INTERVAL_MS,
  quietMs = 60_000,
  changeBytes = 25 * 1024 * 1024,
  snapshotDir = "",
  mayKeep = null,
  snapshotFloorBytes = 400 * 1024 * 1024,
  snapshotGrowthBytes = 400 * 1024 * 1024,
  keepSnapshots = 3,
  heapSnapshots = false,
  bufferSnapshotFloorBytes = 0,
  bufferSnapshotGrowthBytes = 500 * 1024 * 1024
}) {
  let highWater = 0;
  let bufferHighWater = 0;
  /** @type {Record<string, number>} */
  let lastWritten = {};
  let lastWrittenAt = 0;
  /** When the mappings were last read, and the most anonymous memory read with them. */
  const walked = { at: Number.NEGATIVE_INFINITY, mostBrokenDownBytes: null };
  /** A reading that is not finished yet; no second one begins beside it. */
  let isReading = false;
  const slug = (label || scope).replace(/[^a-z0-9]+/gi, "-").toLowerCase();
  const directory = snapshotDir || os.tmpdir();

  /**
   * @param {number} watchedBytes
   * @param {string} why
   * @returns {Promise<void>}
   */
  const takeSnapshot = async (watchedBytes, why) => {
    // A snapshot weighs about what the heap weighs, and it takes room from the
    // product. Asked for rather than taken; refused, it is a line and not a
    // silence — see `storage/Diagnostics.js`.
    if (typeof mayKeep === "function" && !mayKeep(watchedBytes)) {
      return;
    }
    let snapPath = "";
    try {
      snapPath = path.join(directory, `heap-${slug}-${Date.now()}-${watchedBytes}.heapsnapshot`);
      // Synchronous and proportional to the heap, so it stops this thread for
      // as long as it takes to write. That is the price of the only reading
      // that names what is holding the memory, and it is why it is bounded by
      // a floor, by a growth step and by how many are kept.
      v8.writeHeapSnapshot(snapPath);
      logger?.info(`memory: wrote heap snapshot of the ${label || scope} to ${snapPath} (${mebibytes(watchedBytes)}, ${why})`);
    } catch {
      // silent-ok: no snapshot is worse than a snapshot, and much better than
      // ending the series that leads to the next one.
      return;
    }
    if (keepSnapshots <= 0) {
      return;
    }
    try {
      const prefix = `heap-${slug}-`;
      const mine = (await readdir(directory))
        .filter((name) => name.startsWith(prefix) && name.endsWith(".heapsnapshot"))
        .sort();
      for (const name of mine.slice(0, Math.max(0, mine.length - keepSnapshots))) {
        await rm(path.join(directory, name), { force: true });
      }
    } catch {
      // silent-ok: a snapshot that could not be pruned is a disk-space problem
      // for later, not a reason to lose the one just written.
    }
  };

  const tick = async () => {
    if (isReading) return;
    isReading = true;
    try {
      let stores = [];
      try {
        stores = typeof readStores === "function" ? readStores() ?? [] : [];
      } catch {
        // silent-ok: a store list that cannot be read must not stop the reading
        // that matters, which is the process's own.
      }
      const processMemory = readProcessMemory();
      const figures = watchedFigures(scope, processMemory);
      const now = Date.now();
      const sinceWrittenMs = lastWrittenAt === 0 ? Number.POSITIVE_INFINITY : now - lastWrittenAt;
      const write = Object.entries(figures).some(([name, bytes]) => readingIsWorthWriting({
        watchedBytes: bytes,
        lastWrittenBytes: lastWritten[name] ?? 0,
        sinceWrittenMs,
        changeBytes,
        quietMs
      }));

      let anonymousBytes = null;
      if (write) {
        let extra = "";
        try {
          extra = typeof readExtra === "function" ? readExtra() ?? "" : "";
        } catch {
          // silent-ok: a caller's own figures are worth less than the line they
          // would have taken down with them.
        }
        // Read only when a line is written (meta#477): the heap's spaces and the
        // live handles, to tell which holder the growth sits in.
        let v8Figures = null;
        try {
          v8Figures = { heap: v8.getHeapStatistics(), spaces: v8.getHeapSpaceStatistics() };
        } catch {
          // silent-ok: missing V8 figures leave the clause out, not the line.
        }
        let handles = null;
        try {
          handles = process.getActiveResourcesInfo();
        } catch {
          // silent-ok: missing handles leave the clause out, not the line.
        }
        if (scope === "thread") {
          logger?.info(describeMemory({ scope, label, process: processMemory, stores, extra, v8: v8Figures, handles }));
        } else {
          // Read only when the line is written. `smaps` is one entry per
          // mapping and a busy process has thousands; the rollup and
          // `/proc/meminfo` are single lines but still walk page tables, and
          // the reading now happens once a second rather than once a minute.
          const available = availableMemory();
          anonymousBytes = await readAnonymousMemory();
          // THE MAPPINGS ONLY FOR A NEW HEIGHT OF THE ANONYMOUS MEMORY THEY
          // BREAK DOWN, or once in a quiet interval. The line is written on
          // every swing of resident memory, which array buffers taken and given
          // back make every two or three seconds, and each walk of `smaps` cost
          // the main thread about 70 ms: 15.6 s of it in ten minutes of a cold
          // AVI on Home Assistant, while segments waited to be sent
          // (torrent-tv/meta#178). Walking on any movement still walked on
          // every swing back to a height already known (torrent-tv/meta#591).
          const mappingsDue = mappingsAreDue({
            anonymousBytes,
            sinceWalkMs: now - walked.at,
            mostBrokenDownBytes: walked.mostBrokenDownBytes,
            changeBytes,
            quietMs
          });
          const mappings = mappingsDue ? await readMappingSummary() : null;
          if (mappingsDue) {
            walked.at = now;
            if (Number.isFinite(anonymousBytes)) {
              walked.mostBrokenDownBytes = Math.max(walked.mostBrokenDownBytes ?? anonymousBytes, anonymousBytes);
            }
          }
          logger?.info(describeMemory({
            scope,
            label,
            process: processMemory,
            available,
            anonymousBytes,
            mappings,
            diskFreeBytes: diskPath ? await readDiskFree(diskPath) : null,
            stores,
            extra,
            v8: v8Figures,
            handles
          }));
        }
        lastWritten = figures;
        lastWrittenAt = now;
      }

      // A snapshot per high-water, so there is a file to open when the growth
      // has to be named rather than described.
      //
      // Deliberately NOT one taken as the ceiling is approached: a snapshot is
      // written by the isolate itself and is about the size of its heap, so
      // asking for one at 1.9 GB on a machine with 600 MB left is a good way to
      // cause the kill being studied. Whatever holds 1.6 GB is the same thing
      // that holds 2.2 GB, and at one reading a second no step is ever missed.
      //
      // AND IT FOLLOWS THE JS HEAP, whatever this scope's LINE is written about.
      // A snapshot can only ever explain the heap, and the process is killed by
      // two different things: the kernel reads resident memory, V8 reads the
      // heap. Taken on resident memory, 54 snapshots were written in one
      // afternoon on 2026-09-07 for growth that was mostly native — each one
      // stopping the main thread to write a file about the wrong quantity —
      // and when V8 did kill the process at 1.99 GB of old space, no snapshot
      // had ever been taken of the growth that did it.
      const heapWatched = processMemory.heapTotal;
      if (heapSnapshots && heapWatched > highWater + snapshotGrowthBytes && heapWatched > snapshotFloorBytes) {
        highWater = heapWatched;
        await takeSnapshot(heapWatched, "a new high-water of the heap");
      }
      // The same for array buffers, which a snapshot names as well as it names
      // the heap: each one is in it with its size and its holder.
      const unaccounted = unaccountedBufferBytes(processMemory.arrayBuffers, stores);
      if (
        heapSnapshots &&
        bufferSnapshotFloorBytes > 0 &&
        unaccounted > bufferSnapshotFloorBytes &&
        unaccounted > bufferHighWater + bufferSnapshotGrowthBytes
      ) {
        bufferHighWater = unaccounted;
        await takeSnapshot(unaccounted, "a new high-water of array buffers no torrent store accounts for");
      }
      // Under `write` by construction: `anonymousBytes` is only read when the
      // line is, and at one reading a second an unconditional warning would be
      // a line a second for as long as the process stayed large.
      if (scope !== "thread" && anonymousBytes !== null && processMemory.rss > 800 * 1024 * 1024) {
        logger?.warn(`memory: high rss=${mebibytes(processMemory.rss)} anon=${mebibytes(anonymousBytes)} heap=${mebibytes(processMemory.heapUsed)} — watch for OOM`);
      }
    } catch {
      // silent-ok: a reading that fails is not worth ending the series over.
    } finally {
      isReading = false;
    }
  };
  void tick();
  const timer = setInterval(() => { void tick(); }, intervalMs);
  if (typeof timer.unref === "function") {
    timer.unref();
  }
  return { stop: () => clearInterval(timer) };
}

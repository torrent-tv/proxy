/**
 * @file Reading the subtitle cues a file already holds, and the plan of its
 * subtitle tracks.
 *
 * It walks ONLY what is downloaded: switching subtitles on must never pull
 * bytes the viewer is not waiting for. The head and the Cues table are the one
 * exception and are fetched — they are kilobytes, they are needed before
 * anything can be offered — and they are read by the file's ONE container, the
 * one `ContainerOrchestrator` keeps. This file used to build a second container
 * of its own over the same file and read both again; when its read of the Cues
 * table had not arrived it kept "no clusters" for the life of the process, and
 * an embedded track showed nothing for a whole session
 * (`research/subtitles-never-appear-2026-10-01.md`).
 *
 * **A plan is kept only once it has been read.** While the bytes it needs have
 * not arrived the plan is "not ready": nothing is kept, the walk does nothing,
 * and the next pass — on the next arrival of pieces — reads again.
 *
 * **The torrent is not here, and that is the point.** This layer is handed a
 * `HeldFile`: a name, a length, the file's container, which ranges are
 * downloaded whole, how to read one of them without fetching, the portion a
 * read may span, and where the viewers stand. Piece length, file offsets and
 * the bitfield are the torrent's words and stay in the torrent's thread.
 *
 * What is genuinely this file's own: the per-file state, one walk of a file at a
 * time, and taking back the lines of a cluster the container withdraws. What
 * becomes of the lines is their owner's (`TrackCues.js`).
 */

import { isUnavailable, strictReader } from "./container/unavailable.js";
import { runEndFrom } from "../../utils/byte-ranges.js";
import { escapeLogLine, logger } from "../../utils/logger.js";
import { megabytes } from "../../utils/units.js";

/**
 * One file of one torrent, as much of it as this layer is allowed to know.
 *
 * @typedef {object} HeldFile
 * @property {string} sourceKey
 * @property {number} fileIndex
 * @property {string} name
 * @property {number} length
 * @property {() => Promise<import("./container/Container.js").Container | null>} container -
 *   The file's one container. Throws `BytesUnavailable` while its head has not
 *   arrived; null where the bytes are no format this proxy knows.
 * @property {() => Promise<Array<[number, number]>>} heldRanges - Ascending,
 *   non-overlapping, inclusive offsets within the file.
 * @property {(start: number, end: number) => Promise<Buffer | null>} readHeld -
 *   Null where those bytes are not there, which is never fetched.
 * @property {number} [portionBytes] - The largest read one step may make.
 * @property {() => number[]} [wantedSeconds] - Where viewers stand, in seconds.
 * @property {() => void} [askAgain] - Run the walk again: said when a pass left
 *   readable clusters for the next one, so they are read without waiting for
 *   another arrival of pieces — the file may be downloaded whole.
 */

/** How often one file's walk says what it has done, at most. */
const WALK_REPORT_INTERVAL_MS = 60_000;

/**
 * Whether a range falls entirely inside one of the held runs.
 *
 * @param {Array<[number, number]> | null} ranges - Ascending and apart.
 * @param {number} start
 * @param {number} end - Inclusive.
 * @returns {boolean}
 */
function rangeHolds(ranges, start, end) {
  return Array.isArray(ranges) && end >= start && runEndFrom(ranges, start) > end;
}

/** @type {Map<string, object>} */
const byFile = new Map();

/**
 * The subtitle plan of a file, read once it can be.
 *
 * @param {HeldFile} source
 * @param {object} state - The caller goes on with the same one: a file forgotten
 *   meanwhile gets a new state, which has neither this plan nor its container.
 * @returns {Promise<object | null>} Null while the plan's bytes have not
 *   arrived — "not ready", not "no subtitles".
 */
async function planFor(source, state) {
  if (state.plan !== null) {
    return state.plan;
  }
  // The head and the Cues table are reads that DO wait on the swarm, so two
  // callers arriving together would both make them. One promise, awaited by
  // whoever asks while it is in flight.
  if (!state.planPromise) {
    state.planPromise = readPlan(source, state)
      .catch((error) => {
        if (!isUnavailable(error)) {
          throw error;
        }
        if (!state.waitingSaid) {
          state.waitingSaid = true;
          logger.info(
            `subtitles: the plan of "${String(source.name).slice(0, 40)}" waits for its bytes ` +
              `(${error.message}); read again when pieces arrive`
          );
        }
        return null;
      })
      .finally(() => {
        state.planPromise = null;
      });
  }
  return state.planPromise;
}

/** The entries of `refusedTimestampScales` already said. @type {WeakSet<object>} */
const saidTimestampScales = new WeakSet();

/**
 * Say, once per track, that its `TrackTimestampScale` is taken as 1. The walk and the packet read both ask after
 * they have the track table.
 *
 * @param {{ label?: string, refusedTimestampScales?: Map<number, { trackNumber: number }> }} container
 * @returns {void}
 */
export function sayRefusedTimestampScales(container) {
  for (const entry of container.refusedTimestampScales?.values() ?? []) {
    if (saidTimestampScales.has(entry)) continue;
    saidTimestampScales.add(entry);
    // The label is a torrent's file name: untrusted, escaped for a log line.
    const label = JSON.stringify(String(container.label)).slice(1, -1);
    logger.warn(`subtitles "${label}": TrackTimestampScale of subtitle track ${entry.trackNumber} ` +
      "is not a finite number above 0; taken as 1");
  }
}

/**
 * The state kept for one file, created on first use.
 *
 * @param {string} key - `sourceKey:fileIndex`.
 * @returns {object}
 */
function stateFor(key) {
  let state = byFile.get(key);
  // A state that has been forgotten is not handed out again, even in the moment
  // between the call and the walk that was still running finishing.
  if (state?.forgotten === true) {
    state = undefined;
  }
  if (!state) {
    state = {
      plan: null,
      planPromise: null,
      waitingSaid: false,
      forgotten: false,
      // One walk of a file at a time — see `serialize`.
      chain: Promise.resolve(),
      // What the container has read of this file between passes. Each
      // container keeps its own part under its own name.
      progress: {},
      cues: new Map(),
      // The tracks that gained or lost a line, and the clusters read of each
      // track, as the last pass returned them.
      changed: new Set(),
      returnedClusters: new Map(),
      // Why a track's cues could not be read — said once each, though the walk
      // runs again for every piece.
      failuresSaid: new Set(),
      lastReportMs: 0,
      lastStats: null
    };
    byFile.set(key, state);
  }
  return state;
}

/**
 * Run `work` after every walk of this file already started, and before any
 * started after it.
 *
 * A walk marks a cluster as walked only AFTER reading and parsing it, which is
 * several suspension points later; without one walk at a time, two calls
 * arriving in between read and parsed the same cluster and held the same line
 * twice.
 *
 * @template T
 * @param {object} state
 * @param {() => Promise<T>} work
 * @returns {Promise<T>}
 */
function serialize(state, work) {
  const run = state.chain.then(work, work);
  // The queue must survive a failed walk, so what is chained is the settled
  // form; the caller still sees the rejection.
  state.chain = run.then(() => undefined, () => undefined);
  return run;
}

/**
 * Read one file's subtitle plan — the tracks it declares and where the cues
 * holding them are. Throws `BytesUnavailable` while those bytes are not here.
 *
 * @param {HeldFile} source
 * @param {object} state
 * @returns {Promise<object>}
 */
async function readPlan(source, state) {
  // `declared` is what the container itself says about its subtitle tracks, in
  // its own order. Empty means the container said nothing — which is a real
  // answer and not a missing one.
  const empty = { tracks: [], declared: [], secondsPerTick: 0.001, segmentDataOffset: 0 };
  if (!source || !(Number(source.length) > 0) || typeof source.container !== "function") {
    state.plan = empty;
    return state.plan;
  }
  const container = await source.container();
  if (!container) {
    // The bytes were read and are no format this proxy knows.
    state.plan = empty;
    return state.plan;
  }
  const plan = await container.readSubtitlePlan();
  sayRefusedTimestampScales(container);
  state.container = container;
  state.plan = plan ?? empty;
  if (state.plan.tracks.length > 0) {
    logger.info(
      `subtitles: "${String(source.name).slice(0, 40)}" has ${state.plan.tracks.length} text track(s) ` +
      `of ${state.plan.declared.length} declared` +
      (state.plan.cuesState ? `, Cues ${state.plan.cuesState}` : "") +
      " — " +
      state.plan.tracks
        // `s:N` is the number the browser names (ffmpeg's own), and it differs
        // from the file's track number whenever a picture track sits among them.
        .map((track) => `s:${track.declaredIndex}=${track.trackNumber}:${track.language || "?"}` +
          `${track.languageSource === "default" ? "(default)" : ""}` +
          `${track.name ? `/${track.name}` : ""}(${(track.clusterPositions ?? track.samples ?? []).length} indexed)`)
        .join(" ")
    );
  }
  return state.plan;
}

/**
 * What may be read on this pass: the held ranges taken once, a strict read of
 * them, the portion a read may span, and where the viewers stand.
 *
 * @param {HeldFile} source
 * @returns {Promise<import("./container/Container.js").HeldReader>}
 */
async function heldReaderOf(source) {
  const ranges = await source.heldRanges();
  const last = Number(source.length) - 1;
  // Each read hands the loop back before the walk goes on. The answer comes from
  // the torrent's thread, which replies faster than this thread empties its
  // message port, and without the turn the port takes reply after reply in one
  // go: measured on the addon host 2026-10-01, timers then fired 8-12 ms late
  // at the 99th percentile during a walk, against 2-5 ms with it and 0-3 ms
  // with no walk at all.
  const read = strictReader(async (start, end) => {
    try {
      return await source.readHeld(start, Math.min(end, last));
    } finally {
      await new Promise((resolve) => setImmediate(resolve));
    }
  }, Number(source.length));
  // Read again between clusters, so a pass can stop when a viewer has moved.
  const wantedSeconds = () => {
    try {
      const stated = source.wantedSeconds?.();
      return Array.isArray(stated) ? stated.filter((value) => Number.isFinite(value)) : [];
    } catch {
      return [];
    }
  };
  return {
    ranges,
    isHeld: (start, end) => rangeHolds(ranges, start, Math.min(end, last)),
    read,
    portionBytes: Number.isFinite(source.portionBytes) && source.portionBytes > 0 ? source.portionBytes : Number.POSITIVE_INFINITY,
    wantedSeconds
  };
}

/**
 * Whether a source can say which of itself is downloaded.
 *
 * One that cannot makes every range read as "not there", so the walk reads
 * nothing and returns an empty list — which is also what a file with no cues yet
 * returns, and that is how this went unnoticed for a session (2026-09-03). It is
 * not repairable here, so it is said rather than swallowed.
 *
 * @param {HeldFile} source
 * @returns {boolean}
 */
function statesWhatIsHeld(source) {
  if (typeof source.heldRanges === "function" && typeof source.readHeld === "function") {
    return true;
  }
  logger.warn(
    `subtitles: asked for cues of "${String(source.name ?? `${source.sourceKey}:${source.fileIndex}`).slice(0, 40)}" ` +
    "on a source that cannot say which of it is downloaded — no cluster can be read, " +
    "and the answer would be an empty document indistinguishable from a file with no cues"
  );
  return false;
}

/**
 * The walk itself. Only ever entered through `serialize`, which is what keeps
 * one file to one walk at a time.
 *
 * @param {HeldFile} source
 * @param {object} state - Its container is there: a plan with a track has one.
 * @param {object} plan
 * @param {object} track
 * @param {import("./container/Container.js").HeldReader} held
 * @returns {Promise<{ covered: number, indexed: number }>}
 */
async function walkFor(source, state, plan, track, held) {
  const { found, covered, indexed, withdrawn, more, stats } =
    await state.container.readHeldCues(plan, track, state.progress, held);
  if (more) {
    // Readable clusters were left for the next pass — the ones viewers stand in
    // were read first and are handed on now. Asked for here, and not by a timer:
    // nothing else would run the walk again on a file downloaded whole.
    source.askAgain?.();
  }

  takeBack(state, withdrawn ?? []);
  for (const [number, cues] of found) {
    let into = state.cues.get(number);
    if (!into) {
      into = [];
      state.cues.set(number, into);
    }
    into.push(...cues);
    into.sort((left, right) => left.startSeconds - right.startSeconds);
    state.changed.add(number);
  }
  reportWalk(source, state, stats, covered, indexed);
  return { covered, indexed };
}

/**
 * Take back every cue read from the positions the container has withdrawn.
 *
 * @param {object} state
 * @param {number[]} positions
 * @returns {void}
 */
function takeBack(state, positions) {
  if (positions.length === 0) {
    return;
  }
  const taken = new Set(positions);
  for (const [number, cues] of state.cues) {
    const kept = cues.filter((cue) => !taken.has(cue.source));
    if (kept.length === cues.length) {
      continue;
    }
    state.cues.set(number, kept);
    state.changed.add(number);
  }
}

/**
 * One line per file at most once a minute: what the walk has read, how, and
 * what it could not.
 *
 * @param {HeldFile} source
 * @param {object} state
 * @param {object | undefined} stats
 * @param {number} covered
 * @param {number} indexed
 * @returns {void}
 */
function reportWalk(source, state, stats, covered, indexed) {
  if (!stats) {
    return;
  }
  const now = Date.now();
  const summary = JSON.stringify({ covered, indexed, ...stats });
  if (summary === state.lastStats || now - state.lastReportMs < WALK_REPORT_INTERVAL_MS) {
    return;
  }
  state.lastStats = summary;
  state.lastReportMs = now;
  logger.info(
    `subtitles: walk of "${String(source.name).slice(0, 40)}" — ${covered} of ${indexed} known cluster(s) read, ` +
      `${stats.fromSearch ?? 0} found by searching the bytes, ${stats.rejectedCandidates ?? 0} candidate(s) refused, ` +
      `${stats.pendingCandidates ?? 0} not settled yet, ${stats.contradictions ?? 0} withdrawn, ` +
      `${stats.unreadable ?? 0} unreadable, ${stats.refusedElements ?? 0} block(s) over one read, ` +
      `${megabytes(stats.bytesWalked ?? 0)} read`
  );
}

/**
 * Walk whatever clusters have newly arrived, for every text track a file
 * carries, and return the tracks of which something changed since the last
 * call: a line was found or taken back, or a cluster was read.
 *
 * @param {HeldFile} source
 * @returns {Promise<{ track: object, rawCues: object[], clusters: number, indexed: number }[]>}
 *   For each such track: all the lines held of it, as they were read, and the
 *   clusters read and known. `track` has its `declaredIndex`, ffmpeg's `0:s:N`.
 */
export async function warmSubtitleCues(source) {
  const state = stateFor(`${source.sourceKey}:${source.fileIndex}`);
  const plan = await planFor(source, state);
  const fresh = [];
  const tracks = plan?.tracks ?? [];
  if (tracks.length === 0 || !statesWhatIsHeld(source)) {
    return [];
  }
  // One request for the held ranges serves every pass of this call; pieces that
  // arrive meanwhile are read by the next call.
  let held = null;
  let walked = null;
  let failure = null;
  for (let order = 0; order < tracks.length; order += 1) {
    const track = tracks[order];
    if (order === 0 || !state.container.walksEveryTrack) {
      failure = null;
      try {
        walked = await serialize(state, async () => {
          held ??= await heldReaderOf(source);
          return walkFor(source, state, plan, track, held);
        });
      } catch (error) {
        failure = error;
      }
    }
    if (failure) {
      // A pass of one track says nothing about the others; one that reads them all has failed for each.
      noteFailure(source, state, track, failure);
      continue;
    }
    const covered = walked.covered ?? 0;
    const hasChanged = state.changed.delete(track.trackNumber);
    if (!hasChanged && covered === (state.returnedClusters.get(track.trackNumber) ?? 0)) {
      continue;
    }
    state.returnedClusters.set(track.trackNumber, covered);
    fresh.push({
      // ffmpeg's own numbering, which is the only one the browser knows.
      track: Number.isInteger(track.declaredIndex) ? track : { ...track, declaredIndex: order },
      rawCues: [...state.cues.get(track.trackNumber) ?? []],
      clusters: covered,
      indexed: walked.indexed ?? 0
    });
  }
  return fresh;
}

/**
 * Say once why a track's cues could not be read. Bytes that have not arrived
 * are no failure: the walk runs again when they do.
 *
 * @param {HeldFile} source
 * @param {object} state
 * @param {{ trackNumber: number }} track
 * @param {Error} error
 * @returns {void}
 */
function noteFailure(source, state, track, error) {
  const reason = error?.message ?? String(error);
  const said = `${track.trackNumber}: ${reason}`;
  if (isUnavailable(error) || state.failuresSaid.has(said)) {
    return;
  }
  state.failuresSaid.add(said);
  // The name is a torrent's: untrusted, escaped for a log line.
  const name = JSON.stringify(String(source.name).slice(0, 40)).slice(1, -1);
  logger.warn(`subtitles: the cues of track ${track.trackNumber} of "${name}" could not be read: ${escapeLogLine(reason)}`);
}

/**
 * Forget a file's cues — the torrent is gone, and holding them would keep the
 * text of a film nobody is watching.
 *
 * @param {string} sourceKey
 * @param {number} [fileIndex]
 * @returns {void}
 */
export function forgetSubtitles(sourceKey, fileIndex) {
  if (fileIndex === undefined) {
    for (const key of [...byFile.keys()]) {
      if (key.startsWith(`${sourceKey}:`)) {
        forgetOne(key);
      }
    }
    return;
  }
  forgetOne(`${sourceKey}:${fileIndex}`);
}

/**
 * Drop one file's state, but not while a walk of it is still running.
 *
 * @param {string} key
 * @returns {void}
 */
function forgetOne(key) {
  const state = byFile.get(key);
  if (!state) {
    return;
  }
  state.forgotten = true;
  void state.chain.then(() => {
    if (byFile.get(key) === state) {
      byFile.delete(key);
    }
  }, () => {
    if (byFile.get(key) === state) {
      byFile.delete(key);
    }
  });
}

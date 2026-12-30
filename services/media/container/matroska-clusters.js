/**
 * @file Where a Matroska file's clusters are, found from the bytes already
 * downloaded, and the subtitle blocks inside them — RFC 9559 §5.1.3.
 *
 * **Why the Cues table is not enough.** It used to be the only way in: the walk
 * read the clusters the Cues table names for a subtitle track and nothing else.
 * RFC 9559 §22.1 says each subtitle frame SHOULD be referenced there — a
 * recommendation, not a guarantee — and a file may have no Cues at all. Such a
 * file showed no subtitles, ever, while a comment promised the walk would read
 * "the clusters the viewer's own playback brings in" instead. Nothing did.
 *
 * **Where a cluster begins is established three ways, and only the first two
 * are proof:**
 *
 * 1. the file says so — the first cluster after the head, and every
 *    `CueClusterPosition` of every track (the video's name nearly every
 *    cluster, because §22.1 has each keyframe referenced);
 * 2. a chain from a position already established: a level-1 element begins
 *    exactly where the one before it ends, so from a cluster whose header is
 *    downloaded the next one is known without reading anything else;
 * 3. a search of downloaded bytes for the Cluster id, used only where the file
 *    has no Cues. What it finds is a CANDIDATE, checked against the structure a
 *    cluster must have before anything is read out of it, and taken back —
 *    together with every cue it gave — if a position established by the first
 *    two ways later lands inside it.
 *
 * **Clusters over one another.** Those of a sound file never are, and a damaged or
 * hostile one may name a place inside each child of a cluster. What one byte costs
 * is bounded all the same: a child belongs to the latest cluster around it that the
 * file established ({@link coversOf}), what the search led to inside another such
 * cluster that can be read is passed over ({@link coveredStarts}), or ends the walk
 * of one that is read after it, and only so many candidates, and walks that do not
 * finish, go over one byte in a pass ({@link MAX_UNSETTLED_OVER_ONE_BYTE}).
 *
 * **What is kept between passes, and what is not.** A cluster read whole is
 * DONE and not read again, unless its walk ended at the children of one that is
 * taken back since ({@link reopenCut}). One whose bytes are not all downloaded is
 * left as it is: nothing about it is recorded, because "not here yet" is not a
 * fact about the cluster (`unavailable.js`). One whose downloaded, hash-verified
 * bytes do not parse is UNREADABLE, with its reason, and not tried again but in
 * that same case — reading the same bytes again gives the same answer.
 *
 * **Order, and when a pass ends.** The cluster a viewer is standing in is read
 * first, then the one before it — a line on screen now may have started there.
 * A pass that had such clusters to read ends with them, so what is on screen is
 * pushed after two clusters rather than after the whole file; it says `more`,
 * and the caller runs the next pass at once. A pass with nothing of that kind
 * reads onward from the viewers, one viewer's next cluster after another's, and
 * then the rest — and stops, saying `more`, the moment a viewer is somewhere
 * else, so a seek is answered by the next pass and not after the whole film.
 */

import { crc32 } from "node:zlib";
import { runEndFrom } from "../../../utils/byte-ranges.js";
import { readUint, readVint } from "./ebml-reader.js";
import { ElementReader, MAX_HEADER_BYTES } from "./ebml-stream.js";
import { OrderedMap } from "./OrderedMap.js";
import { isUnavailable } from "./unavailable.js";

const ID_CLUSTER = 0x1f43b675;
const CLUSTER_ID_BYTES = Buffer.from([0x1f, 0x43, 0xb6, 0x75]);

/** The top-level elements of a Segment (RFC 9559 §5.1), Void and CRC-32 aside. */
const LEVEL_ONE = new Set([
  ID_CLUSTER,
  0x1c53bb6b, // Cues
  0x114d9b74, // SeekHead
  0x1549a966, // Info
  0x1654ae6b, // Tracks
  0x1043a770, // Chapters
  0x1941a469, // Attachments
  0x1254c367 // Tags
]);

const ID_CRC32 = 0xbf;
const ID_VOID = 0xec;
const ID_TIMESTAMP = 0xe7;
const ID_SILENT_TRACKS = 0x5854;
const ID_POSITION = 0xa7;
const ID_PREV_SIZE = 0xab;
const ID_SIMPLE_BLOCK = 0xa3;
const ID_BLOCK_GROUP = 0xa0;
const ID_ENCRYPTED_BLOCK = 0xaf;
const ID_BLOCK = 0xa1;
const ID_BLOCK_DURATION = 0x9b;

/** The children RFC 9559 §5.1.3 allows inside a Cluster, the global two included. */
const CLUSTER_CHILDREN = new Set([
  ID_CRC32,
  ID_VOID,
  ID_TIMESTAMP,
  ID_SILENT_TRACKS,
  ID_POSITION,
  ID_PREV_SIZE,
  ID_SIMPLE_BLOCK,
  ID_BLOCK_GROUP,
  ID_ENCRYPTED_BLOCK
]);

/**
 * Enough of a cluster's start to hold its header, a CRC-32 and the Timestamp
 * that follows it (§5.1.3.1: first, or second after a CRC-32).
 */
const CLUSTER_START_PROBE = 64;

/**
 * The bytes one read of a cluster's structure takes: an element header and the
 * start of a block's data, which names the block's track — a track number is a
 * vint of at most 8 bytes (RFC 9559 §10.1). Reading a cluster this way moves
 * the headers of its video and audio blocks across the thread boundary and
 * none of their frames.
 */
const STRUCTURE_READ_BYTES = MAX_HEADER_BYTES + 8;

/**
 * Chosen: how many candidates may have read over one byte in one pass, those
 * accepted with a known size aside: nothing inside one is a candidate. Each may go on through the children of the ones before it, so
 * without a bound `n` of them read `n` children each. The next one there waits
 * for the next pass, which does not read the refused ones again. As many walks that
 * do not finish may go over one byte before the reading ({@link coveredStarts}).
 */
const MAX_UNSETTLED_OVER_ONE_BYTE = 64;

/** Bits 1-2 of a block's flags byte say how it is laced, or that it is not. */
const LACING_MASK = 0x06;
const LACING_NONE = 0x00;
const LACING_XIPH = 0x02;
const LACING_FIXED = 0x04;
const LACING_EBML = 0x06;

/**
 * A block's own header: its track, its time relative to the cluster, its flags.
 *
 * @param {Buffer} buffer
 * @param {number} start - First byte of the block's data.
 * @param {number} end - One past its last byte.
 * @returns {{ trackNumber: number, relativeTicks: number, flags: number, dataOffset: number } | null}
 */
export function readBlockHeader(buffer, start, end) {
  const track = readVint(buffer, start, false);
  if (!track || track.value === null) {
    return null;
  }
  const timestampAt = start + track.length;
  // Signed, and it can be negative: a block may belong slightly before the
  // cluster it is stored in.
  if (timestampAt + 3 > end) {
    return null;
  }
  return {
    trackNumber: Number(track.value),
    relativeTicks: buffer.readInt16BE(timestampAt),
    flags: buffer[timestampAt + 2],
    dataOffset: timestampAt + 3
  };
}

/**
 * Where a laced block's first frame begins.
 *
 * @param {Buffer} buffer
 * @param {number} dataOffset - First byte after the block header.
 * @param {number} end
 * @param {number} flags
 * @returns {number | null}
 */
export function firstFrameOffset(buffer, dataOffset, end, flags) {
  const lacing = flags & LACING_MASK;
  if (lacing === LACING_NONE) {
    return dataOffset;
  }
  if (dataOffset >= end) {
    return null;
  }
  const frames = buffer[dataOffset] + 1;
  let at = dataOffset + 1;
  if (lacing === LACING_FIXED) {
    return at;
  }
  if (lacing === LACING_XIPH) {
    for (let frame = 0; frame < frames - 1; frame += 1) {
      while (at < end && buffer[at] === 0xff) {
        at += 1;
      }
      at += 1;
    }
    return at <= end ? at : null;
  }
  if (lacing === LACING_EBML) {
    for (let frame = 0; frame < frames - 1; frame += 1) {
      const size = readVint(buffer, at, false);
      if (!size) {
        return null;
      }
      at += size.length;
    }
    return at <= end ? at : null;
  }
  return null;
}

/** A union of inclusive intervals of integers, touching ones merged. */
class IntervalUnion {
  /** The last integer of each interval by its first. */
  #ends = new OrderedMap();

  /**
   * @param {number} from
   * @param {number} to - An interval that ends before it begins adds nothing.
   * @returns {void}
   */
  add(from, to) {
    if (from > to) {
      return;
    }
    let first = from;
    let last = to;
    const before = this.#ends.floor(from);
    if (before && before[1] >= from - 1) {
      first = before[0];
      last = Math.max(last, before[1]);
    }
    for (let next = this.#ends.higher(first); next && next[0] <= last + 1; next = this.#ends.higher(first)) {
      last = Math.max(last, next[1]);
      this.#ends.delete(next[0]);
    }
    this.#ends.set(first, last);
  }

  /**
   * @param {number} at
   * @returns {boolean}
   */
  has(at) {
    const interval = this.#ends.floor(at);
    return interval !== null && interval[1] >= at;
  }

  /**
   * The first part of `[from, to]` that no interval covers.
   *
   * @param {number} from
   * @param {number} to
   * @returns {[number, number] | null}
   */
  firstUncovered(from, to) {
    const before = this.#ends.floor(from);
    const start = before ? Math.max(from, before[1] + 1) : from;
    if (start > to) {
      return null;
    }
    const next = this.#ends.higher(start);
    return [start, next ? Math.min(to, next[0] - 1) : to];
  }

  /** @returns {Generator<[number, number]>} */
  *[Symbol.iterator]() {
    for (let next = this.#ends.higher(-1); next; next = this.#ends.higher(next[0])) {
      yield next;
    }
  }
}

/**
 * The walk's own record of one file, kept by the caller between passes.
 *
 * @typedef {object} ClusterStart
 * @property {"first" | "cues" | "chain" | "search"} source
 * @property {number | null} parent - The start this one was chained from.
 * @property {number | null} seconds - The cluster's Timestamp, once read.
 * @property {"cluster" | "other" | null} kind - Null until its header is read.
 * @property {number | null} end - One past its last byte, null while unknown.
 * @property {number | null} checkedEnd - For a cluster of unknown size that the
 *   search found: where its check saw it end. `end` stays null until it is read.
 * @property {boolean} stepped - Whether the next start has been taken from it.
 * @property {number | null} childrenAt - Where its first child begins, once it is done.
 * @property {number | null} readTo - Once it is done, one past what counts as read:
 *   where its walk ended, or past the first byte of its last child where it was cut.
 * @property {number | null} cutAt - The child its walk ended at because a cluster
 *   the search led to had been read there; null where it was not cut so.
 */

/**
 * @param {object} progress
 * @returns {object}
 */
function stateOf(progress) {
  if (!progress.matroska) {
    progress.matroska = {
      seeded: false,
      /** @type {Map<number, ClusterStart>} */
      starts: new Map(),
      done: new Set(),
      /** @type {Map<number, string>} */
      unreadable: new Map(),
      /** Candidates whose bytes are not all here yet. @type {Set<number>} */
      candidates: new Set(),
      /** Candidates the structure check refused. @type {Set<number>} */
      rejected: new Set(),
      /** What the search has finished with. */
      scanned: new IntervalUnion(),
      stats: { refusedElements: 0, rejectedCandidates: 0, contradictions: 0, bytesWalked: 0, fromSearch: 0 }
    };
  }
  return progress.matroska;
}

/**
 * What the search asks of a file's starts, kept in order for one pass.
 *
 * @typedef {object} SearchIndex
 * @property {IntervalUnion} taken - Bytes the search has finished with and the
 *   known elements: nothing there is left to search.
 * @property {IntervalUnion} inside - Every byte of a known element but its first:
 *   no cluster begins there.
 * @property {OrderedMap<ClusterStart>} clusters - The cluster starts by position.
 * @property {Set<number>} declaredTracks
 * @property {number[]} unsettled - One past what each candidate has read over that
 *   was not accepted, or was with an unknown size: of those that reach the last
 *   candidate looked at.
 */

/**
 * @param {object} state
 * @param {object} plan
 * @returns {SearchIndex}
 */
function searchIndexOf(state, plan) {
  const index = {
    taken: new IntervalUnion(),
    inside: new IntervalUnion(),
    clusters: new OrderedMap(),
    declaredTracks: new Set(plan.allTrackNumbers),
    unsettled: []
  };
  for (const [from, to] of state.scanned) {
    index.taken.add(from, to);
  }
  for (const [at, start] of state.starts) {
    noteStart(index, at, start);
  }
  return index;
}

/**
 * @param {SearchIndex} index
 * @param {number} at
 * @param {ClusterStart} start
 * @returns {void}
 */
function noteStart(index, at, start) {
  if (start.kind === "cluster") {
    index.clusters.set(at, start);
  }
  if (start.kind !== null && start.end !== null) {
    index.taken.add(at, start.end - 1);
    index.inside.add(at + 1, start.end - 1);
  }
}

/**
 * The start a chain of starts began from.
 *
 * A start's parent stands before it in the file, so a chain has no cycle.
 *
 * @param {Map<number, ClusterStart>} starts
 * @param {number} at
 * @param {Map<number, number>} ancestors - A start further up the chain of each
 *   one already asked about, so no link is walked again and again. It is valid
 *   within a pass: only a start that had no parent is ever given one.
 * @returns {ClusterStart | undefined}
 */
function rootOf(starts, at, ancestors) {
  const passed = [];
  let root = at;
  let above = ancestors.get(at) ?? starts.get(at)?.parent;
  while (starts.has(above)) {
    passed.push(root);
    root = above;
    above = ancestors.get(root) ?? starts.get(root).parent;
  }
  for (const position of passed) {
    ancestors.set(position, root);
  }
  return starts.get(root);
}

/**
 * The Timestamp of a cluster, read from its first children.
 *
 * Only the children inside the probe are looked at: the Timestamp is the first
 * child or the second after a CRC-32, and a cluster that puts it later is read
 * whole when it is processed.
 *
 * @param {ElementReader} reader
 * @param {{ dataOffset: number, end: number | null }} header
 * @param {number} limit
 * @param {number} secondsPerTick
 * @returns {Promise<number | null>}
 */
async function leadingTimestamp(reader, header, limit, secondsPerTick) {
  let at = header.dataOffset;
  const stop = Math.min(limit, header.end ?? limit, header.dataOffset + CLUSTER_START_PROBE);
  while (at < stop) {
    const child = await reader.header(at, header.end ?? limit);
    if (!child || child.size === null) {
      return null;
    }
    if (child.id === ID_TIMESTAMP) {
      const ticks = await reader.uint(child, header.end ?? limit);
      return ticks === null ? null : ticks * secondsPerTick;
    }
    if (child.id !== ID_CRC32 && child.id !== ID_VOID) {
      return null;
    }
    at = child.end;
  }
  return null;
}

/**
 * Take the next start from every queued start whose header is downloaded, and
 * from every start that gives.
 *
 * @param {object} state
 * @param {object} plan
 * @param {import("./Container.js").HeldReader} held
 * @param {ElementReader} reader
 * @param {number[]} queue - Grows by the starts found.
 * @param {SearchIndex} [index] - Told of every element whose bounds are read.
 * @returns {Promise<void>}
 */
async function extendChains(state, plan, held, reader, queue, index) {
  for (const at of queue) {
    const start = state.starts.get(at);
    if (!start || start.stepped || state.unreadable.has(at)) {
      continue;
    }
    const probeEnd = Math.min(plan.fileSize, at + CLUSTER_START_PROBE) - 1;
    if (!held.isHeld(at, Math.min(probeEnd, at + MAX_HEADER_BYTES - 1))) {
      continue;
    }
    let header;
    try {
      header = await reader.header(at, plan.segmentEnd);
    } catch (error) {
      if (isUnavailable(error)) {
        continue;
      }
      throw error;
    }
    start.stepped = true;
    if (!header || !(LEVEL_ONE.has(header.id) || header.id === ID_VOID || header.id === ID_CRC32)) {
      // A position the file itself names (or one a chain led to) that holds no
      // top-level element: the file is damaged here, and reading it again gives
      // the same bytes.
      state.unreadable.set(at, "no top-level element at a position established as a cluster start");
      continue;
    }
    start.kind = header.id === ID_CLUSTER ? "cluster" : "other";
    start.end = header.end;
    if (index) {
      noteStart(index, at, start);
    }
    if (start.kind === "cluster" && start.seconds === null && held.isHeld(at, probeEnd)) {
      try {
        start.seconds = await leadingTimestamp(reader, header, plan.segmentEnd, plan.secondsPerTick);
      } catch (error) {
        if (!isUnavailable(error)) {
          throw error;
        }
      }
    }
    if (header.end === null) {
      // An unknown size is legal for a cluster (RFC 9559 §5.1.3); where it ends
      // is learned when it is read.
      continue;
    }
    addStart(state, header.end, plan, { source: "chain", parent: at }, queue);
  }
}

/**
 * @param {object} state
 * @param {number} at
 * @param {object} plan
 * @param {{ source: ClusterStart["source"], parent: number | null, seconds?: number | null }} origin
 * @param {number[]} [queue]
 * @returns {void}
 */
function addStart(state, at, plan, origin, queue) {
  if (!(at < plan.segmentEnd) || at < plan.firstClusterAt) {
    return;
  }
  const known = state.starts.get(at);
  if (known) {
    // The same position reached a second way. A start the file established
    // outranks one the search found, and keeps nothing of its doubt.
    if (known.source === "search" && origin.source !== "search") {
      known.source = origin.source;
      known.parent = origin.parent;
      // It may have been cut before its Timestamp by one the search led to.
      state.unreadable.delete(at);
    }
    if (known.seconds === null && Number.isFinite(origin.seconds)) {
      known.seconds = origin.seconds;
    }
    return;
  }
  state.starts.set(at, {
    source: origin.source,
    parent: origin.parent,
    seconds: Number.isFinite(origin.seconds) ? origin.seconds : null,
    kind: null,
    end: null,
    checkedEnd: null,
    stepped: false,
    childrenAt: null,
    readTo: null,
    cutAt: null
  });
  state.candidates.delete(at);
  queue?.push(at);
}

/**
 * Search downloaded bytes the search has not finished with for the Cluster id.
 *
 * The last `MAX_HEADER_BYTES - 1` positions of every downloaded run that does
 * not end the segment are left unfinished, whichever unsearched stretch they lie
 * in: an id and a size cut by the end of the run are found when the run grows,
 * by searching those positions again.
 *
 * Only the positions of an unsearched stretch are looked at, but the bytes read
 * for it go up to an id's length less one past it, within the run: an id that
 * begins in the stretch may end in bytes already searched.
 *
 * Each position found is decided at once ({@link settleCandidate}); one that is
 * accepted is followed by its chain, and the search goes on after the chain
 * ends. A file whose clusters follow one another is therefore searched only up
 * to its first cluster after each gap, and the rest is known by its headers.
 * What was read is kept until the search has passed it: clusters parted by a few
 * bytes lie in one read, and are looked for in it one after another.
 *
 * @param {object} state
 * @param {object} plan
 * @param {import("./Container.js").HeldReader} held
 * @param {{ whole: ElementReader, structure: ElementReader }} readers
 * @param {SearchIndex} index
 * @returns {Promise<void>}
 */
async function searchForClusters(state, plan, held, readers, index) {
  const portion = Number.isFinite(held.portionBytes) && held.portionBytes > 0 ? held.portionBytes : plan.fileSize;
  const idLength = CLUSTER_ID_BYTES.length;
  const finish = (from, to) => {
    state.scanned.add(from, to);
    index.taken.add(from, to);
  };
  let portionAt = 0;
  let portionRead = Buffer.alloc(0);
  for (const [runFrom, runTo] of held.ranges) {
    const from = Math.max(runFrom, plan.firstClusterAt);
    const to = Math.min(runTo, plan.segmentEnd - 1);
    // Held back only where the run can grow within the segment.
    const lastFinal = runTo < plan.segmentEnd - 1 ? to - (MAX_HEADER_BYTES - 1) : to;
    const finishInRun = (first, last) => finish(first, Math.min(last, lastFinal));
    let at = from;
    while (at + idLength - 1 <= to) {
      // What is left to look at is worked out afresh at every step: a cluster
      // accepted below starts a chain, and the bytes the chain covers are
      // stepped over rather than searched. They are not marked as searched, so
      // if the chain is ever taken back they are searched then.
      const next = index.taken.firstUncovered(at, to);
      if (!next || next[0] + idLength - 1 > to) {
        break;
      }
      const [start, end] = next;
      const through = Math.min(to, end + idLength - 1);
      if (portionAt + portionRead.length - start < idLength) {
        portionRead = await held.read(start, Math.min(through, start + portion - 1));
        portionAt = start;
        state.stats.bytesWalked += portionRead.length;
      }
      const last = Math.min(through, portionAt + portionRead.length - 1);
      const bytes = portionRead.subarray(start - portionAt, last - portionAt + 1);
      let accepted = null;
      let found = bytes.indexOf(CLUSTER_ID_BYTES);
      while (found >= 0) {
        const position = start + found;
        if (!state.starts.has(position) && !state.rejected.has(position)) {
          const outcome = await settleCandidate(state, plan, held, readers, position, index);
          if (outcome === "accepted") {
            accepted = position;
            break;
          }
        }
        found = bytes.indexOf(CLUSTER_ID_BYTES, found + 1);
      }
      if (accepted !== null) {
        finishInRun(start, accepted - 1);
        at = accepted;
        continue;
      }
      if (last < through) {
        // Every position whose whole id lies in this portion has been looked
        // at; the next portion overlaps by the id's length less one, so an id
        // cut by the boundary is found there.
        finishInRun(start, last - idLength + 1);
        at = last - idLength + 2;
        continue;
      }
      finishInRun(start, end);
      at = end + 1;
    }
  }
}

/**
 * Decide one position the search found the Cluster ID at.
 *
 * Accepted, it becomes a start and its chain is followed at once, so the
 * clusters after it are known by their headers and never searched for. One that
 * {@link MAX_UNSETTLED_OVER_ONE_BYTE} others have read over is left for the next
 * pass; candidates are to be given in ascending order.
 *
 * @param {object} state
 * @param {object} plan
 * @param {import("./Container.js").HeldReader} held
 * @param {{ whole: ElementReader, structure: ElementReader }} readers
 * @param {number} at
 * @param {SearchIndex} index
 * @returns {Promise<"accepted" | "rejected" | "pending">}
 */
async function settleCandidate(state, plan, held, readers, at, index) {
  if (index.inside.has(at)) {
    // Inside an element whose bounds are known: not a cluster start.
    state.candidates.delete(at);
    state.rejected.add(at);
    return "rejected";
  }
  index.unsettled = index.unsettled.filter((readTo) => readTo > at);
  if (index.unsettled.length >= MAX_UNSETTLED_OVER_ONE_BYTE) {
    state.candidates.add(at);
    return "pending";
  }
  const verdict = await verifyCandidate(readers, at, plan, held, index);
  if (verdict.status !== "confirmed") {
    index.unsettled.push(verdict.readTo);
  }
  if (verdict.status === "pending") {
    state.candidates.add(at);
    return "pending";
  }
  state.candidates.delete(at);
  if (verdict.status === "rejected") {
    state.rejected.add(at);
    state.stats.rejectedCandidates += 1;
    return "rejected";
  }
  addStart(state, at, plan, { source: "search", parent: null, seconds: verdict.seconds });
  const start = state.starts.get(at);
  start.kind = "cluster";
  start.end = verdict.end;
  // Every other start left to follow was tried when the pass began, against the
  // same held bytes.
  await extendChains(state, plan, held, readers.structure, [at], index);
  // Noted with the end its chain leaves it: null again for an unknown size.
  noteStart(index, at, start);
  if (start.end === null) {
    // The bytes it was read over are still searched, so it counts like one refused.
    start.checkedEnd = verdict.end;
    index.unsettled.push(verdict.end);
  }
  return "accepted";
}

/**
 * Check a candidate against everything a cluster must be.
 *
 * Every child is one RFC 9559 §5.1.3 allows; there is exactly one Timestamp,
 * wherever it stands; the children fill the cluster exactly; every block names a
 * track the file declares; a CRC-32, where there is one, matches; a PrevSize,
 * where there is one and the cluster before is known, matches; and the time
 * lies between the times of the known clusters either side.
 *
 * @param {{ whole: ElementReader, structure: ElementReader }} readers - The
 *   children through `structure`, so one that lies far away does not move a
 *   whole portion; the bytes a CRC-32 covers through `whole`.
 * @param {number} at
 * @param {object} plan
 * @param {import("./Container.js").HeldReader} held
 * @param {SearchIndex} index
 * @returns {Promise<{ status: "pending", readTo: number } | { status: "rejected", reason: string, readTo: number } | { status: "confirmed", end: number, seconds: number }>}
 *   `readTo` is one past the first byte of the last child looked at, or past the
 *   last one of what was read further: a block looked into, the span of a CRC-32.
 */
async function verifyCandidate({ whole, structure: reader }, at, plan, held, index) {
  let readTo = at;
  const pending = () => ({ status: "pending", readTo });
  const rejected = (reason) => ({ status: "rejected", reason, readTo });
  try {
    const header = await reader.header(at, plan.segmentEnd);
    if (!header || header.id !== ID_CLUSTER) {
      return rejected("no cluster header");
    }
    if (header.end !== null && header.end > plan.segmentEnd) {
      return rejected("runs past the segment");
    }
    if (header.end !== null && !held.isHeld(at, header.end - 1)) {
      return pending();
    }
    const limit = header.end ?? plan.segmentEnd;
    let cursor = header.dataOffset;
    let timestamps = 0;
    let ticks = null;
    let crc = null;
    let crcEnd = null;
    let prevSize = null;
    let end = header.end;
    let first = true;
    while (cursor < limit) {
      if (!held.isHeld(cursor, Math.min(plan.fileSize, cursor + MAX_HEADER_BYTES) - 1)) {
        return pending();
      }
      readTo = cursor + 1;
      const child = await reader.header(cursor, limit);
      if (!child) {
        return rejected("a child header does not parse");
      }
      if (header.end === null && LEVEL_ONE.has(child.id)) {
        end = cursor;
        break;
      }
      if (!CLUSTER_CHILDREN.has(child.id)) {
        return rejected(`0x${child.id.toString(16)} is not a cluster child`);
      }
      if (child.size === null || child.end > limit) {
        return rejected("a child runs past the cluster");
      }
      if (child.id === ID_CRC32) {
        if (!first || child.size !== 4) {
          return rejected("a CRC-32 that is not the first child");
        }
        crc = (await reader.bytes(child.dataOffset, 4)).readUInt32LE(0);
        crcEnd = child.end;
      } else if (child.id === ID_TIMESTAMP) {
        timestamps += 1;
        ticks = await reader.uint(child, limit);
        if (ticks === null) {
          return rejected("a Timestamp that is no integer");
        }
      } else if (child.id === ID_PREV_SIZE) {
        // One that is no integer matches no size.
        prevSize = (await reader.uint(child, limit)) ?? Number.NaN;
      } else if (child.id === ID_SIMPLE_BLOCK || child.id === ID_BLOCK_GROUP) {
        readTo = child.end;
        const track = await blockTrackOf(reader, child);
        if (track === null || !index.declaredTracks.has(track)) {
          return rejected("a block names no declared track");
        }
      }
      first = false;
      cursor = child.end;
    }
    if (end === null) {
      end = limit;
    }
    if (cursor !== end) {
      return rejected("the children do not fill the cluster");
    }
    if (timestamps !== 1) {
      return rejected(`${timestamps} Timestamp elements`);
    }
    if (crc !== null) {
      // RFC 8794 §11.3.1: the CRC covers every byte of the parent's data after
      // the CRC-32 element itself, stored little-endian.
      readTo = end;
      const computed = await crcOf(whole, crcEnd, end, held.portionBytes);
      if (computed !== crc) {
        return rejected("CRC-32 does not match");
      }
    }
    const seconds = ticks * plan.secondsPerTick;
    // The known clusters nearest it on either side.
    const [beforeAt, before] = index.clusters.floor(at - 1) ?? [];
    const [, after] = index.clusters.higher(at) ?? [];
    if (prevSize !== null && before && before.end === at && prevSize !== at - beforeAt) {
      return rejected("PrevSize does not match the cluster before");
    }
    if (before && before.seconds !== null && seconds < before.seconds) {
      return rejected("earlier than the cluster before it");
    }
    if (after && after.seconds !== null && seconds > after.seconds) {
      return rejected("later than the cluster after it");
    }
    return { status: "confirmed", end, seconds };
  } catch (error) {
    if (isUnavailable(error)) {
      return pending();
    }
    throw error;
  }
}

/**
 * CRC-32 (IEEE 802.3, RFC 8794 §11.3.1) of a span, a portion at a time.
 *
 * @param {ElementReader} reader
 * @param {number} from
 * @param {number} to - One past the last byte.
 * @param {number} portionBytes
 * @returns {Promise<number>}
 */
async function crcOf(reader, from, to, portionBytes) {
  const step = Number.isFinite(portionBytes) && portionBytes > 0 ? portionBytes : to - from;
  let value = 0;
  for (let at = from; at < to; at += step) {
    value = crc32(await reader.bytes(at, Math.min(step, to - at)), value);
  }
  return value >>> 0;
}

/**
 * The track a SimpleBlock or a BlockGroup's Block belongs to, read from its
 * first bytes only.
 *
 * @param {ElementReader} reader
 * @param {import("./ebml-stream.js").ElementHeader} child
 * @returns {Promise<number | null>}
 */
async function blockTrackOf(reader, child) {
  if (child.id === ID_SIMPLE_BLOCK) {
    const head = await reader.peek(child, 8);
    const track = readVint(head, 0, false);
    return track ? track.value : null;
  }
  let at = child.dataOffset;
  while (at < child.end) {
    const inner = await reader.header(at, child.end);
    if (!inner || inner.size === null) {
      return null;
    }
    if (inner.id === ID_BLOCK) {
      const head = await reader.peek(inner, 8);
      const track = readVint(head, 0, false);
      return track ? track.value : null;
    }
    at = inner.end;
  }
  return null;
}

/**
 * Take back a start the search found, and everything chained from it, when a
 * start the file established lands inside it — or it inside one.
 *
 * @param {object} state
 * @param {Map<number, number>} ancestors - See {@link rootOf}.
 * @returns {number[]} The clusters whose cues must be taken back: those withdrawn,
 *   and those to be read again without them.
 */
function withdrawContradicted(state, ancestors) {
  const established = [];
  const searched = [];
  for (const [at, start] of state.starts) {
    if (start.kind !== "cluster") {
      continue;
    }
    const root = rootOf(state.starts, at, ancestors);
    (root?.source === "search" ? searched : established).push([at, start]);
  }
  if (searched.length === 0) {
    return [];
  }
  const positions = new OrderedMap();
  const inside = new IntervalUnion();
  for (const [at, start] of established) {
    positions.set(at, start);
    if (start.end !== null) {
      inside.add(at + 1, start.end - 1);
    }
  }
  const direct = [];
  for (const [at, start] of searched) {
    const next = positions.higher(at);
    if (inside.has(at) || (start.end !== null && next && next[0] < start.end)) {
      direct.push(at);
    }
  }
  if (direct.length === 0) {
    return [];
  }
  const contradicted = [...direct, ...descendantsOf(state.starts, direct)];
  const withdrawn = new Map();
  for (const at of contradicted) {
    const start = state.starts.get(at);
    state.starts.delete(at);
    state.rejected.add(at);
    if (state.done.delete(at) && start?.kind === "cluster") {
      withdrawn.set(at, start);
    }
  }
  state.stats.contradictions += contradicted.length;
  return [...withdrawn.keys(), ...reopenCut(state, [...withdrawn.values()])];
}

/**
 * Leave to be read again every cluster whose walk ended among the children of one
 * that is withdrawn: nobody else gives the lines behind that place. One that is
 * read again may have cut others in its turn, and they are read again with it.
 *
 * @param {object} state
 * @param {ClusterStart[]} withdrawn - Those that were done.
 * @returns {number[]} The clusters that were done and are no longer.
 */
function reopenCut(state, withdrawn) {
  /** The clusters cut at each place. @type {OrderedMap<number[]>} */
  const cuts = new OrderedMap();
  for (const [at, { cutAt }] of withdrawn.length > 0 ? state.starts : []) {
    if (cutAt === null) {
      continue;
    }
    const nearest = cuts.floor(cutAt);
    if (nearest?.[0] === cutAt) {
      nearest[1].push(at);
    } else {
      cuts.set(cutAt, [at]);
    }
  }
  const reopened = [];
  const gone = [...withdrawn];
  // Grows by the clusters reopened; each place is taken out once.
  for (const { childrenAt, readTo } of gone) {
    for (let cut = cuts.higher(childrenAt - 1); cut && cut[0] < readTo; cut = cuts.higher(cut[0])) {
      cuts.delete(cut[0]);
      for (const at of cut[1]) {
        const start = state.starts.get(at);
        start.cutAt = null;
        state.unreadable.delete(at);
        if (state.done.delete(at)) {
          reopened.push(at);
          gone.push(start);
        }
      }
    }
  }
  return reopened;
}

/**
 * Everything chained from some starts, in the order repeated passes over
 * `starts` would meet it: a pass takes each start whose parent has been taken,
 * so a child that stands before its parent in `starts` waits for the next pass.
 *
 * @param {Map<number, ClusterStart>} starts
 * @param {number[]} from
 * @returns {number[]}
 */
function descendantsOf(starts, from) {
  const place = new Map([...starts.keys()].map((at, index) => [at, index]));
  const passOf = new Map(from.map((at) => [at, 0]));
  const descendants = [];
  // A parent stands before its children in the file.
  for (const at of [...starts.keys()].sort((left, right) => left - right)) {
    const { parent } = starts.get(at);
    const parentPass = passOf.get(parent);
    if (parentPass === undefined || passOf.has(at)) {
      continue;
    }
    // Pass 0 is over before the first one begins.
    const waits = parentPass === 0 || place.get(parent) > place.get(at);
    passOf.set(at, waits ? parentPass + 1 : parentPass);
    descendants.push(at);
  }
  return descendants.sort((left, right) => passOf.get(left) - passOf.get(right) || place.get(left) - place.get(right));
}

/**
 * The order to read pending clusters in: the ones viewers stand in now, and the
 * rest.
 *
 * Which cluster a viewer stands in is decided over EVERY cluster whose time is
 * known, read or not: deciding it over the pending ones only would name an
 * earlier cluster whenever the viewer's own one had already been read.
 *
 * @param {Array<[number, ClusterStart]>} pending
 * @param {Array<[number, ClusterStart]>} clusters - Every known cluster start.
 * @param {number[]} wantedSeconds
 * @returns {{ urgent: number[], rest: number[] }}
 */
function readingOrder(pending, clusters, wantedSeconds) {
  const isPending = new Set(pending.map(([at]) => at));
  const timed = clusters.filter(([, start]) => start.seconds !== null).sort((left, right) => left[1].seconds - right[1].seconds);
  const lists = [];
  const urgent = [];
  for (const seconds of wantedSeconds ?? []) {
    if (!Number.isFinite(seconds)) {
      continue;
    }
    let containing = -1;
    for (let index = 0; index < timed.length; index += 1) {
      if (timed[index][1].seconds <= seconds) {
        containing = index;
      } else {
        break;
      }
    }
    if (containing >= 0) {
      urgent.push(timed[containing][0]);
      if (containing > 0) {
        urgent.push(timed[containing - 1][0]);
      }
    }
    const list = [];
    for (let index = containing + 1; index < timed.length; index += 1) {
      list.push(timed[index][0]);
    }
    lists.push(list.filter((at) => isPending.has(at)));
  }
  const now = [...new Set(urgent.filter((at) => isPending.has(at)))];
  const order = [];
  const seen = new Set(now);
  // One viewer's next cluster after another's, so nobody waits for another
  // viewer's whole film.
  for (let step = 0; lists.some((list) => step < list.length); step += 1) {
    for (const list of lists) {
      const at = list[step];
      if (at !== undefined && !seen.has(at)) {
        seen.add(at);
        order.push(at);
      }
    }
  }
  for (const [at] of [...pending].sort((left, right) => left[0] - right[0])) {
    if (!seen.has(at)) {
      order.push(at);
    }
  }
  return { urgent: now, rest: order };
}

/**
 * Where the viewers stand right now, however the reader states it.
 *
 * @param {import("./Container.js").HeldReader} held
 * @returns {number[]}
 */
function wantedNow(held) {
  const stated = typeof held.wantedSeconds === "function" ? held.wantedSeconds() : held.wantedSeconds;
  return Array.isArray(stated) ? stated.filter((value) => Number.isFinite(value)) : [];
}

/**
 * Whether a cluster's bytes are all here to be read now — known only for a
 * cluster whose size is known.
 *
 * @param {Map<number, ClusterStart>} starts
 * @param {number} at
 * @param {import("./Container.js").HeldReader} held
 * @returns {boolean}
 */
function readableNow(starts, at, held) {
  const start = starts.get(at);
  return Boolean(start && start.end !== null && held.isHeld(at, start.end - 1));
}

/**
 * What clusters lie over a place of the file.
 *
 * @typedef {object} Cover
 * @property {number | null} innermost - The latest cluster that begins before the
 *   place and ends after it: the one the place belongs to.
 * @property {number} next - The first cluster that begins there or later, infinite
 *   where there is none.
 */

/**
 * What lies over each place, where clusters lie over one another. The clusters of
 * a sound file never do; a Cues entry may name a place inside one.
 *
 * @param {Array<[number, number]>} clusters - Where each begins, and one past its
 *   last byte.
 * @returns {OrderedMap<Cover> | null} The cover from each key on, up to the next
 *   key. Null where no cluster begins inside another.
 */
function coversOf(clusters) {
  const byStart = [...clusters].sort((left, right) => left[0] - right[0]);
  let furthestEnd = 0;
  let overlap = false;
  for (const [at, end] of byStart) {
    overlap ||= at < furthestEnd;
    furthestEnd = Math.max(furthestEnd, end);
  }
  if (!overlap) {
    return null;
  }
  const byEnd = [...byStart].sort((left, right) => left[1] - right[1]);
  const covers = new OrderedMap();
  const open = new OrderedMap();
  let opened = 0;
  let closed = 0;
  // Every cluster has ended once the last end is passed, so each has begun.
  while (closed < byEnd.length) {
    const nextStart = byStart[opened]?.[0] ?? Number.POSITIVE_INFINITY;
    const place = Math.min(nextStart + 1, byEnd[closed][1]);
    for (; byStart[opened]?.[0] < place; opened += 1) {
      open.set(byStart[opened][0], true);
    }
    for (; byEnd[closed]?.[1] <= place; closed += 1) {
      open.delete(byEnd[closed][0]);
    }
    covers.set(place, {
      innermost: open.floor(place)?.[0] ?? null,
      next: byStart[opened]?.[0] ?? Number.POSITIVE_INFINITY
    });
  }
  return covers;
}

/**
 * Follow a cluster's children by their headers: the one walk that decides whether a
 * cluster can be read, and what of it.
 *
 * A child that lies in a later cluster the file established too is that one's
 * ({@link coversOf}), and one among the children of a cluster the search led to
 * that is read already is that one's: the walk is cut there. A block that holds the
 * start of a later established cluster is stepped over: its bytes are that
 * cluster's as well.
 *
 * @param {ElementReader} reader
 * @param {number} at
 * @param {ClusterStart} start
 * @param {object} plan
 * @param {import("./Container.js").HeldReader} held
 * @param {(at: number) => { covers?: OrderedMap<Cover> | null, alreadyRead?: IntervalUnion }} othersFor -
 *   What a cluster is read under: the covers of an established one, the children
 *   already read of one the search led to.
 * @param {(block: import("./ebml-stream.js").ElementHeader) => Promise<void>} [visit] -
 *   Given each SimpleBlock and BlockGroup that is this cluster's.
 * @returns {Promise<{ status: "pending", readTo: number } | { status: "unreadable", reason: string, readTo: number, cutAt?: number | null } | { status: "done", ticks: number, end: number | null, childrenAt: number, readTo: number, walkedTo: number, cutAt: number | null }>}
 *   `readTo` is where the walk ended, or, where it did not finish or was cut, one
 *   past the first byte of the last child looked at: that child may be damaged, so
 *   nothing is known of what lies inside it. `cutAt` is the child of another cluster
 *   the walk was cut at; `end` is null where it was cut and the size is unknown.
 */
async function followChildren(reader, at, start, plan, held, othersFor, visit) {
  let readTo = at;
  const unreadable = (reason) => ({ status: "unreadable", reason, readTo });
  try {
    if (start.end !== null && !held.isHeld(at, start.end - 1)) {
      return { status: "pending", readTo };
    }
    const header = await reader.header(at, plan.segmentEnd);
    if (!header || header.id !== ID_CLUSTER) {
      return unreadable("no cluster header");
    }
    const limit = header.end ?? plan.segmentEnd;
    let ticks = null;
    let cursor = header.dataOffset;
    let end = header.end;
    let cutAt = null;
    readTo = cursor;
    const { covers, alreadyRead } = othersFor(at);
    while (cursor < limit) {
      const cover = covers?.floor(cursor)?.[1];
      if (cover?.innermost > at || alreadyRead?.has(cursor)) {
        cutAt = cursor;
        break;
      }
      if (!held.isHeld(cursor, Math.min(plan.fileSize, cursor + MAX_HEADER_BYTES) - 1)) {
        return { status: "pending", readTo };
      }
      const child = await reader.header(cursor, limit);
      if (child && header.end === null && LEVEL_ONE.has(child.id)) {
        end = cursor;
        break;
      }
      readTo = cursor + 1;
      if (!child) {
        return unreadable("a child header does not parse");
      }
      if (child.size === null || child.end > limit) {
        return unreadable("a child runs past the cluster");
      }
      if (header.end === null && !held.isHeld(child.at, child.end - 1)) {
        return { status: "pending", readTo };
      }
      if (child.id === ID_TIMESTAMP) {
        ticks = await reader.uint(child, limit);
      } else if ((child.id === ID_SIMPLE_BLOCK || child.id === ID_BLOCK_GROUP) && !(cover?.next < child.end)) {
        await visit?.(child);
      }
      cursor = child.end;
    }
    if (cutAt === null) {
      end ??= limit;
      readTo = cursor;
    }
    if (ticks === null) {
      return { ...unreadable("a cluster with no Timestamp that is an integer"), cutAt };
    }
    return { status: "done", ticks, end, childrenAt: header.dataOffset, readTo, walkedTo: cursor, cutAt };
  } catch (error) {
    if (isUnavailable(error)) {
      return { status: "pending", readTo };
    }
    throw error;
  }
}

/**
 * The clusters found through the search to pass over: those that begin among the
 * children of an earlier one found so that can be read now. What is a part of a
 * cluster is none, and as many as a file holds would each be read through the
 * children they share.
 *
 * One that cannot be read covers nothing: it is damaged or not all here, and a
 * damaged size may span the sound clusters behind it. So one byte may lie under
 * many such walks, and what begins under {@link MAX_UNSETTLED_OVER_ONE_BYTE} of
 * them is passed over as well.
 *
 * It holds for one pass and is recorded nowhere: by the next one the cluster around
 * is read, and cuts the walk of the one inside, or is unreadable.
 *
 * @param {ElementReader} reader
 * @param {object} plan
 * @param {import("./Container.js").HeldReader} held
 * @param {Array<[number, ClusterStart]>} searched - Those still to be read.
 * @param {Parameters<typeof followChildren>[5]} othersFor
 * @returns {Promise<Set<number>>}
 */
async function coveredStarts(reader, plan, held, searched, othersFor) {
  const passedOver = new Set();
  const covered = new IntervalUnion();
  /** How far each walk went that did not finish: of those that reach the last start looked at. */
  let unfinished = [];
  const inOrder = [...searched].sort((left, right) => left[0] - right[0]);
  for (const [place, [at, start]] of inOrder.entries()) {
    unfinished = unfinished.filter((readTo) => readTo > at);
    if (covered.has(at) || unfinished.length >= MAX_UNSETTLED_OVER_ONE_BYTE) {
      passedOver.add(at);
    } else if (inOrder[place + 1]?.[0] < (start.end ?? start.checkedEnd ?? plan.segmentEnd)) {
      const walk = await followChildren(reader, at, start, plan, held, othersFor);
      if (walk.status === "done") {
        covered.add(walk.childrenAt, walk.readTo - 1);
      } else {
        unfinished.push(walk.readTo);
      }
    }
  }
  return passedOver;
}

/**
 * Read one cluster's subtitle blocks: those of the children {@link followChildren}
 * leaves it, so no block is read twice, whatever clusters are named around it or
 * arrive after it.
 *
 * @param {{ structure: ElementReader, exact: ElementReader }} readers - Headers
 *   and track numbers through `structure`; a subtitle block's data through
 *   `exact`, which reads that element and nothing more.
 * @param {number} at
 * @param {ClusterStart} start
 * @param {object} plan
 * @param {object} state
 * @param {import("./Container.js").HeldReader} held
 * @param {Set<number>} subtitleTracks - The numbers of the tracks to read.
 * @param {Parameters<typeof followChildren>[5]} othersFor
 * @returns {Promise<{ status: "pending" } | { status: "unreadable", reason: string, cutAt?: number | null } | { status: "done", blocks: object[], end: number | null, seconds: number, childrenAt: number, readTo: number, cutAt: number | null }>}
 */
async function readCluster({ structure: reader, exact }, at, start, plan, state, held, subtitleTracks, othersFor) {
  const raw = [];
  const walk = await followChildren(reader, at, start, plan, held, othersFor, async (child) => {
    const track = await blockTrackOf(reader, child);
    if (track === null || !subtitleTracks.has(track)) {
      return;
    }
    const data = await exact.data(child);
    if (data === null) {
      state.stats.refusedElements += 1;
      return;
    }
    const block = child.id === ID_SIMPLE_BLOCK ? simpleBlockOf(data) : blockGroupOf(data);
    if (block) {
      raw.push(block);
    }
  });
  if (walk.status !== "done") {
    return walk;
  }
  const { ticks, end, childrenAt, readTo, walkedTo, cutAt } = walk;
  state.stats.bytesWalked += walkedTo - at;
  const blocks = raw.map((block) => {
    const track = plan.tracks?.find(({ trackNumber }) => trackNumber === block.trackNumber);
    const startSeconds = blockSeconds(ticks, block.relativeTicks, track, plan.secondsPerTick);
    return {
      trackNumber: block.trackNumber,
      startSeconds,
      endSeconds: block.durationTicks === null ? null : startSeconds + block.durationTicks * plan.secondsPerTick,
      payload: block.payload,
      source: at
    };
  });
  return { status: "done", blocks, end, seconds: ticks * plan.secondsPerTick, childrenAt, readTo, cutAt };
}

/**
 * When a block is shown (RFC 9559, "Block Timestamps"): its place in its cluster counts in the track's own ticks
 * (`TrackTimestampScale`), and what the codec holds back (`CodecDelay`) is taken off. The one statement of it, for the
 * packet index and for the walk of the subtitle lines, so that both readers of a line give it one start.
 *
 * @param {number} clusterTicks
 * @param {number} relativeTicks
 * @param {{ timestampScale?: number, codecDelaySeconds?: number } | undefined} track
 * @param {number} secondsPerTick
 * @returns {number}
 */
export function blockSeconds(clusterTicks, relativeTicks, track, secondsPerTick) {
  return (clusterTicks + relativeTicks * (track?.timestampScale ?? 1)) * secondsPerTick - (track?.codecDelaySeconds ?? 0);
}

/**
 * @param {Buffer} data - A SimpleBlock's data.
 * @returns {{ trackNumber: number, relativeTicks: number, durationTicks: null, payload: Buffer } | null}
 */
function simpleBlockOf(data) {
  const header = readBlockHeader(data, 0, data.length);
  if (!header) {
    return null;
  }
  const payloadAt = firstFrameOffset(data, header.dataOffset, data.length, header.flags);
  if (payloadAt === null || payloadAt >= data.length) {
    return null;
  }
  return { trackNumber: header.trackNumber, relativeTicks: header.relativeTicks, durationTicks: null, payload: data.subarray(payloadAt) };
}

/**
 * @param {Buffer} data - A BlockGroup's data.
 * @returns {{ trackNumber: number, relativeTicks: number, durationTicks: number | null, payload: Buffer } | null}
 */
function blockGroupOf(data) {
  let block = null;
  let durationTicks = null;
  let at = 0;
  while (at < data.length) {
    const id = readVint(data, at, true);
    const size = id && readVint(data, at + id.length, false);
    if (!id || !size) {
      return null;
    }
    const dataOffset = at + id.length + size.length;
    const end = dataOffset + size.value;
    if (id.value === ID_BLOCK_DURATION) {
      // One that is no integer states none, and the line is kept.
      durationTicks = readUint(data, { dataOffset, size: size.value, limit: Math.min(end, data.length) });
    } else if (end > data.length) {
      return null;
    } else if (id.value === ID_BLOCK) {
      block = { start: dataOffset, end };
    }
    at = end;
  }
  if (!block) {
    return null;
  }
  const header = readBlockHeader(data, block.start, block.end);
  if (!header) {
    return null;
  }
  const payloadAt = firstFrameOffset(data, header.dataOffset, block.end, header.flags);
  if (payloadAt === null || payloadAt >= block.end) {
    return null;
  }
  return { trackNumber: header.trackNumber, relativeTicks: header.relativeTicks, durationTicks, payload: data.subarray(payloadAt, block.end) };
}

/**
 * One pass over what a Matroska file holds now.
 *
 * @param {object} params
 * @param {object} params.plan - From `MatroskaContainer.readSubtitlePlan`.
 * @param {object} params.progress - Kept by the caller between passes.
 * @param {import("./Container.js").HeldReader} params.held
 * @returns {Promise<{ found: Map<number, object[]>, covered: number, indexed: number, withdrawn: number[], more: boolean, stats: object }>}
 *   `more` says clusters are readable now that this pass left for the next.
 */
export async function walkHeldClusters({ plan, progress, held }) {
  const state = stateOf(progress);
  const reader = new ElementReader({
    read: held.read,
    fileSize: plan.fileSize,
    portionBytes: held.portionBytes,
    prefetch: true,
    readableUntil: (start) => runEndFrom(held.ranges, start)
  });
  if (!state.seeded) {
    state.seeded = true;
    if (Number.isFinite(plan.firstClusterAt)) {
      addStart(state, plan.firstClusterAt, plan, { source: "first", parent: null });
    }
    for (const entry of plan.entryPoints ?? []) {
      addStart(state, entry.at, plan, { source: "cues", parent: null, seconds: entry.seconds });
    }
  }

  // The structure of clusters is read a header at a time, and a subtitle
  // block's data by its own size. The reader above takes a whole portion per
  // read and is for checking a candidate the search found, whose every byte is
  // needed; used for structure, it moved every frame of the film into this
  // thread — measured on the addon host 2026-10-01, the collector then spent
  // three times as long as the walk itself, and the loop's 99th-percentile
  // delay doubled.
  const structure = new ElementReader({
    read: held.read,
    fileSize: plan.fileSize,
    portionBytes: STRUCTURE_READ_BYTES,
    prefetch: true,
    readableUntil: (start) => runEndFrom(held.ranges, start)
  });
  const exact = new ElementReader({ read: held.read, fileSize: plan.fileSize, portionBytes: held.portionBytes });
  const unstepped = [...state.starts.entries()].filter(([, start]) => !start.stepped).map(([at]) => at);
  await extendChains(state, plan, held, structure, unstepped);

  if (plan.cuesState === "absent") {
    const readers = { whole: reader, structure };
    const index = searchIndexOf(state, plan);
    // Candidates left waiting for bytes by an earlier pass, then the bytes not
    // yet looked at.
    for (const at of [...state.candidates].sort((left, right) => left - right)) {
      if (state.starts.has(at)) {
        state.candidates.delete(at);
        continue;
      }
      await settleCandidate(state, plan, held, readers, at, index);
    }
    // The search begins at the start of the file again.
    index.unsettled = [];
    await searchForClusters(state, plan, held, readers, index);
  }

  /** @type {Map<number, number>} */
  const ancestors = new Map();
  const withdrawn = withdrawContradicted(state, ancestors);

  /** @type {Map<number, object[]>} */
  const found = new Map();
  const clusters = [...state.starts.entries()].filter(([, start]) => start.kind === "cluster");
  const isSearched = (at) => rootOf(state.starts, at, ancestors)?.source === "search";
  const isPending = ([at]) => !state.done.has(at) && !state.unreadable.has(at);
  /** @type {OrderedMap<Cover> | null | undefined} */
  let covers;
  /** @type {IntervalUnion | undefined} */
  let alreadyRead;
  // Each is worked out when the first cluster of its kind is looked at: a pass may
  // look at none.
  const othersFor = (at) => {
    // What the search led to lies over nothing the file established, or it is
    // withdrawn above, nor over another of its kind that is still to be read, or
    // that one is passed over or this one does not finish; it may lie over one that
    // is read.
    if (isSearched(at)) {
      if (alreadyRead === undefined) {
        alreadyRead = new IntervalUnion();
        for (const [other, { childrenAt, readTo }] of clusters) {
          if (state.done.has(other) && isSearched(other)) {
            alreadyRead.add(childrenAt, readTo - 1);
          }
        }
      }
      return { alreadyRead };
    }
    // An unknown end counts as the segment's.
    if (covers === undefined) {
      covers = coversOf(clusters.filter(([other]) => !isSearched(other))
        .map(([other, start]) => [other, Math.min(start.end ?? plan.segmentEnd, plan.fileSize)]));
    }
    return { covers };
  };
  const passedOver = await coveredStarts(structure, plan, held, clusters.filter((entry) => isPending(entry) && isSearched(entry[0])), othersFor);
  const pending = clusters.filter((entry) => isPending(entry) && !passedOver.has(entry[0]));
  const wanted = wantedNow(held);
  const { urgent, rest } = readingOrder(pending, clusters, wanted);
  const urgentReadable = urgent.filter((at) => readableNow(state.starts, at, held));
  let more = false;
  /** @type {number[]} */
  let order;
  if (urgentReadable.length > 0) {
    order = urgentReadable;
    more = rest.some((at) => readableNow(state.starts, at, held));
  } else {
    order = [...urgent, ...rest];
  }
  const asked = JSON.stringify(wanted);
  const subtitleTracks = new Set(plan.subtitleTrackNumbers);
  for (const at of order) {
    if (urgentReadable.length === 0 && JSON.stringify(wantedNow(held)) !== asked) {
      // A viewer is somewhere else now: the next pass starts from there.
      more = true;
      break;
    }
    const start = state.starts.get(at);
    if (!start) {
      continue;
    }
    const result = await readCluster({ structure, exact }, at, start, plan, state, held, subtitleTracks, othersFor);
    if (result.status === "pending") {
      continue;
    }
    // What cuts an established cluster is established too, and never withdrawn.
    start.cutAt = isSearched(at) ? result.cutAt ?? null : null;
    if (result.status === "unreadable") {
      state.unreadable.set(at, result.reason);
      continue;
    }
    state.done.add(at);
    start.childrenAt = result.childrenAt;
    start.readTo = result.readTo;
    if (isSearched(at)) {
      // More bytes may arrive while the pass reads, and the next one lie over it.
      alreadyRead.add(result.childrenAt, result.readTo - 1);
    }
    if (start.end === null && result.end !== null) {
      start.end = result.end;
      addStart(state, result.end, plan, { source: "chain", parent: at });
    }
    if (start.seconds === null) {
      start.seconds = result.seconds;
    }
    if (isSearched(at)) {
      state.stats.fromSearch += 1;
    }
    for (const block of result.blocks) {
      const into = found.get(block.trackNumber) ?? [];
      into.push(block);
      found.set(block.trackNumber, into);
    }
  }
  // A cluster read whole may have made the start after an unknown-sized one
  // known; its header is taken on the next pass, with everything else new.

  return {
    found,
    covered: state.done.size,
    indexed: [...state.starts.values()].filter((start) => start.kind === "cluster").length,
    withdrawn,
    more,
    stats: { ...state.stats, unreadable: state.unreadable.size, pendingCandidates: state.candidates.size }
  };
}

/**
 * @file Measurement of the torrent worker's dial queue (torrent-tv/meta#498,
 * AC-1; OpenSpec change `dial-queue-age-measure`, decisions D1-D8).
 *
 * WebTorrent 2.8.5 keeps the addresses it has not dialled yet in
 * the dial queue, takes the OLDEST with the dial loop (`lib/torrent.js:2090-2113`)
 * and removes an entry only by dialling it: stock `removePeer` never touches
 * the dial queue (`lib/torrent.js:1220-1236`); only this repository's
 * `dropRemovedPeersFromQueue` does. This module
 * records, for every dial taken from that queue, how long the entry waited,
 * how the dial ended, and whether the address had been dialled before; it
 * marks the resume of a paused torrent; and it measures what a queued entry
 * costs on the heap by a controlled allocation. It only reads and wraps: the
 * measurement wrappers call the original and return its result unchanged.
 * `limitReAddRounds` is the one change of behaviour (torrent-tv/meta#498,
 * OpenSpec change `end-re-add-rounds`): it refuses the re-add that would start
 * a second round of an address, see its JSDoc.
 *
 * A module of its own with NO WebTorrent import (as `dials.js`), so the
 * worker's memory line can read it before the pool loads. The torrent, the
 * clock, the logger and the heap readers are arguments, so checks use fakes.
 */

import v8 from "node:v8";
import vm from "node:vm";
import { performance } from "node:perf_hooks";
import {
  connectedPeerCount, createPeerRegistrationScratch, dialQueue, hasPeer,
  observeDialQueuePush, registerQueuedPeer, wrapDrain, wrapInternalAddPeer,
} from "./worker/WebTorrentTailRepeatAdapter.js";
import { countDialsInProgress } from "./dials.js";

/** What `peer.destroy` is called with when a dial runs into `CONNECT_TIMEOUT_*` (webtorrent 2.8.5 `lib/peer.js:264`). */
const CONNECT_TIMEOUT_MESSAGE = "connect timeout";

/** Outcome codes of a dial; `d` is not a verdict on the address. */
const CONNECTED = "c";
const TIMED_OUT = "o";
const ERRORED = "e";
const DROPPED = "d";

/**
 * The measurement of each torrent, by torrent. A torrent is measured once: a
 * second `measureDialQueue` call finds its state here and changes nothing.
 *
 * @type {WeakMap<object, DialQueueState>}
 */
const states = new WeakMap();

/**
 * @typedef {object} DialQueueState
 * @property {import("../../utils/logger.js").ProxyLogger | undefined} logger
 * @property {() => number} now - Clock in milliseconds.
 * @property {(() => void) | null | undefined} collect - undefined: the default collector; null: none can be obtained.
 * @property {(() => number) | undefined} heapUsed - undefined: `v8.getHeapStatistics().used_heap_size`.
 * @property {(() => boolean) | undefined} viewerWaits - True while a viewer of any torrent of this worker waits for bytes; undefined: treated as waiting.
 * @property {WeakMap<object, { at: number, origin: "s" | "r" }>} stamps - Per queued peer: its push time and origin.
 * @property {WeakSet<object>} dialled - Peers whose dial was recorded.
 * @property {Map<string, { reportedAt: number | null, dials: number, roundEndedAt: number | null }>} addresses
 * @property {{ admitted: number, refused: number }} reAdds - Re-adds `limitReAddRounds` let through and refused.
 * @property {boolean} limitingReAdds - True once `limitReAddRounds` wrapped the internal add-peer method.
 * @property {boolean} reporting - True while a wrapped `addPeer` call is on the stack.
 * @property {number} taken
 * @property {{ c: number, o: number, e: number, d: number }} outcomes
 * @property {number} repeats
 * @property {{ since: number, tokens: string[], c: number, o: number, e: number, d: number, repeats: number, codes: Map<string, number> }} window
 * @property {number | null} lastVerifiedAt
 * @property {number} connsAtLastVerified
 * @property {number} longestGapMs
 * @property {{ target: number, startedAt: number, peak: number } | null} burst
 * @property {boolean} notMeasuredWritten
 */

/** @returns {DialQueueState["window"]} */
function emptyWindow(since) {
  return { since, tokens: [], c: 0, o: 0, e: 0, d: 0, repeats: 0, codes: new Map() };
}

const seconds = (ms) => (ms / 1000).toFixed(1);
const hash8 = (torrent) => String(torrent?.infoHash ?? "?").slice(0, 8);
const queueLength = (torrent) => dialQueue(torrent)?.length ?? 0;

/** The address record of `addr`, created on first sight. */
function addressRecord(state, addr) {
  let record = state.addresses.get(addr);
  if (!record) {
    record = { reportedAt: null, dials: 0, roundEndedAt: null };
    state.addresses.set(addr, record);
  }
  return record;
}

/**
 * Start measuring the dial queue of one torrent. Call it once, straight after
 * the torrent is added and after `limitDialsToConnectionLimit` and
 * `dropRemovedPeersFromQueue`, so this module’s dial loop wrapper is the
 * outermost one. Calling it again on the same torrent changes nothing.
 *
 * Installs three own-property wrappers that call the original and return its
 * result unchanged:
 * - A push onto the dial queue stamps each pushed peer with the clock and an origin:
 *   `s` inside a `torrent.addPeer` call (a source reported the address,
 *   `lib/torrent.js:1036-1073`), else `r` (WebTorrent re-adds an address after
 *   a close, the internal add-peer method at `lib/torrent.js:2122-2150`). Exact because
 *   the internal add-peer method pushes synchronously (`lib/torrent.js:1116`). It is also the only
 *   place that creates the address record of a push, so an address WebTorrent
 *   refused (`lib/torrent.js:1045-1060`, `1081-1085`) gets none; for origin `s`
 *   it sets the record's report time.
 * - `torrent.addPeer` reads the clock before the call and, when the original
 *   returns `false` and the address already has a record, sets that record's
 *   report time: a source repeating a known address is a report. A refused
 *   address with no record gets none.
 * - The dial loop records a dial exactly when the head of the queue, not
 *   destroyed before the call, has a `conn` after it (the dial loop sets `conn`
 *   and nothing else does, `lib/torrent.js:2109-2113`), observes how that
 *   dial ends (design D3), and checks the open resume burst.
 *
 * @param {object} torrent - A WebTorrent torrent, or a fake with the same members.
 * @param {object} [options]
 * @param {import("../../utils/logger.js").ProxyLogger} [options.logger] - Receives the queue measurements.
 * @param {() => number} [options.now] - Clock in ms; default `performance.now`.
 * @param {(() => void) | null} [options.collect] - A full collection for the heap reading; undefined: the default collector; null: none.
 * @param {() => number} [options.heapUsed] - Used heap bytes; undefined: `v8.getHeapStatistics().used_heap_size`.
 * @param {() => boolean} [options.viewerWaits] - True while a viewer of any torrent of this worker waits for bytes (the pool passes `anyUnmetDemand()`); absent: a viewer is taken as waiting and the heap is never read; a throw writes the `heap per queued entry: failed` line.
 * @returns {void}
 */
export function measureDialQueue(torrent, { logger, now = () => performance.now(), collect, heapUsed, viewerWaits } = {}) {
  if (!torrent || states.has(torrent)) return;
  const state = {
    logger,
    now,
    collect,
    heapUsed,
    viewerWaits,
    stamps: new WeakMap(),
    dialled: new WeakSet(),
    addresses: new Map(),
    reporting: false,
    reAdds: { admitted: 0, refused: 0 },
    limitingReAdds: false,
    taken: 0,
    outcomes: { c: 0, o: 0, e: 0, d: 0 },
    repeats: 0,
    window: emptyWindow(now()),
    lastVerifiedAt: null,
    connsAtLastVerified: 0,
    longestGapMs: 0,
    burst: null,
    notMeasuredWritten: false
  };
  states.set(torrent, state);
  wrapPush(torrent, state);
  wrapAddPeer(torrent, state);
  observeDrain(torrent, state);
}

/** A push onto the dial queue: stamp each pushed peer and make its address record (design D2 item 1). */
function wrapPush(torrent, state) {
  observeDialQueuePush(torrent, items => {
    const at = state.now();
    const origin = state.reporting ? "s" : "r";
    for (const item of items) {
      if (!item || typeof item !== "object") continue;
      state.stamps.set(item, { at, origin });
      if (typeof item.addr === "string") {
        const record = addressRecord(state, item.addr);
        if (origin === "s") record.reportedAt = at;
      }
    }
  });
}

/** `torrent.addPeer`: the origin of the pushes it makes, and the report time of a refused address that has a record (D2 item 2). */
function wrapAddPeer(torrent, state) {
  const addPeer = torrent.addPeer;
  if (typeof addPeer !== "function") return;
  torrent.addPeer = function addPeerAndNoteReport(peer, ...rest) {
    const at = state.now();
    const outer = state.reporting;
    state.reporting = true;
    try {
      const result = addPeer.call(this, peer, ...rest);
      if (result === false && typeof peer === "string") {
        const record = state.addresses.get(peer);
        if (record) record.reportedAt = at;
      }
      return result;
    } finally {
      state.reporting = outer;
    }
  };
}

/** The dial loop: record a dial taken, then check the open burst (D2 item 3, D5). */
function observeDrain(torrent, state) {
  wrapDrain(torrent, drain => function drainAndRecord(...args) {
    const next = dialQueue(this)?.[0];
    const destroyedBefore = next?.destroyed;
    const result = drain.apply(this, args);
    if (next && !destroyedBefore && next.conn && !state.dialled.has(next)) recordDial(state, this, next);
    checkBurst(state, this);
    return result;
  });
}

/** One dial taken: the record of D2, and the observation of its outcome (D3). */
function recordDial(state, torrent, peer) {
  state.dialled.add(peer);
  const takenAt = state.now();
  const stamp = state.stamps.get(peer);
  const addr = String(peer.addr ?? peer.id);
  const record = addressRecord(state, addr);
  const before = record.dials;
  record.dials += 1;
  state.taken += 1;
  if (before > 0) state.repeats += 1;
  const age = stamp ? Math.round(takenAt - stamp.at) : null;
  const since = record.reportedAt === null ? null : Math.round(takenAt - record.reportedAt);
  const transport = peer.type === "utpOutgoing" ? "U" : peer.type === "tcpOutgoing" ? "T" : "?";
  const origin = stamp?.origin ?? "r";

  let settled = false;
  const settle = (outcome, detail) => {
    if (settled) return;
    settled = true;
    const settledAt = state.now();
    state.outcomes[outcome] += 1;
    const window = state.window;
    window[outcome] += 1;
    if (before > 0) window.repeats += 1;
    if (outcome === ERRORED) window.codes.set(detail, (window.codes.get(detail) ?? 0) + 1);
    if (outcome === CONNECTED || outcome === TIMED_OUT || outcome === ERRORED) {
      // The record is looked up again: a refused re-add may have deleted it meanwhile.
      const current = state.addresses.get(addr);
      if (current) {
        if (outcome === CONNECTED) current.roundEndedAt = null;
        // WebTorrent's TCP fallback is the one re-add that leaves `retries` at 0 (`lib/torrent.js:2128`);
        // `retries` is read here, not at the take: the internal add-peer method may dial before the close handler sets it.
        else if (origin === "r" && peer.retries === 0) current.roundEndedAt = takenAt;
      }
    }
    window.tokens.push(`${age ?? "-"}.${since ?? "-"}.${before}.${origin}${transport}${outcome}.${Math.round(settledAt - takenAt)}`);
  };

  peer.once("connect", () => {
    settle(CONNECTED);
    checkBurst(state, torrent);
  });
  const destroy = peer.destroy;
  peer.destroy = function destroyAndRecord(...args) {
    if (!settled) {
      const err = args[0];
      if (err === undefined || err === null) settle(DROPPED);
      else if (err.message === CONNECT_TIMEOUT_MESSAGE) settle(TIMED_OUT);
      else settle(ERRORED, String(err.code ?? err.message ?? err));
    }
    return destroy.apply(this, args);
  };
}

// ---------------------------------------------------------------- the re-add rounds

/**
 * End WebTorrent's endless re-add of a failed address (torrent-tv/meta#498,
 * OpenSpec change `end-re-add-rounds`, D1-D2). With uTP on, the close handler
 * of `lib/torrent.js:2122-2150` re-adds an address three times (`retries` 1-3),
 * then once over TCP with `retries = 0` (`2125-2128`); that fallback's close
 * starts the next round, for ever. `peer.js:59` starts `retries` at 0 and
 * `peer.js:231` resets it only on a received handshake.
 *
 * Wraps the torrent's internal add-peer method once. A call with a string address made
 * outside every `addPeer` call is a re-add. It is refused (returns `null`,
 * the original is not called, the address's record is deleted, one refusal is
 * counted) when the torrent is neither destroyed nor paused, the peer registry has no
 * entry for the address (so the original would accept it), the address has a
 * round end (a TCP fallback that timed out or errored, see `recordDial`) and no
 * source reported it at or after that time. Every other call goes to the original with its arguments and result; a
 * re-add that returns a peer counts as admitted. A torrent `measureDialQueue`
 * has not measured, or one already limited, is left as it is.
 *
 * @param {object} torrent
 * @returns {void}
 */
export function limitReAddRounds(torrent) {
  const state = states.get(torrent);
  if (!state || state.limitingReAdds) return;
  state.limitingReAdds = wrapInternalAddPeer(torrent, addPeerInternal => function addPeerWithinRound(addr, ...rest) {
    if (typeof addr !== "string" || state.reporting) return addPeerInternal.call(this, addr, ...rest);
    const record = state.addresses.get(addr);
    // Refuse only a call the original would accept: another peer of the address, a pause or a destroy
    // makes the original refuse it itself, so it passes through and the record stays.
    const wouldAccept = !this.destroyed && !this.paused && !hasPeer(this, addr);
    if (wouldAccept && record && record.roundEndedAt !== null && (record.reportedAt === null || record.reportedAt < record.roundEndedAt)) {
      state.addresses.delete(addr);
      state.reAdds.refused += 1;
      return null;
    }
    const result = addPeerInternal.call(this, addr, ...rest);
    if (result) state.reAdds.admitted += 1;
    return result;
  });
}

// ---------------------------------------------------------------- the window line

/**
 * Write the `window` line of the dials settled since the last line, and, in a
 * pause, the heap line (design D4, D6). The heap is read only when a piece was
 * verified, the open gap is longer than any earlier one, the queue is not
 * empty and `viewerWaits()` is false. Call it exactly when the worker's
 * memory line is written. A torrent not measured is ignored.
 *
 * @param {object} torrent
 * @returns {void}
 */
export function reportDialQueue(torrent) {
  const state = states.get(torrent);
  if (!state) return;
  writeWindow(state, torrent);
  writeHeap(state, torrent);
}

function writeWindow(state, torrent) {
  const window = state.window;
  if (window.tokens.length === 0) return;
  const now = state.now();
  const settled = window.c + window.o + window.e + window.d;
  let line =
    `dial-queue: [${hash8(torrent)}] window ${seconds(now - window.since)}s: ${settled} dial(s) settled ` +
    `(connected ${window.c}, connect timeout ${window.o}, error ${window.e}, dropped ${window.d}), ` +
    `${window.repeats} repeat; queue ${queueLength(torrent)}`;
  if (window.e > 0) line += `; error codes ${[...window.codes].map(([code, count]) => `${code} ${count}`).join(", ")}`;
  if (state.burst) line += `; resume +${seconds(now - state.burst.startedAt)}s`;
  line += `; dials ${window.tokens.join(" ")}`;
  state.window = emptyWindow(now);
  state.logger?.info(line);
}

// ---------------------------------------------------------------- the resume burst

/**
 * A verified piece arrived. After a gap longer than every earlier gap between
 * two verified pieces of this torrent it opens a resume burst (design D5): the
 * target is the connected count at the last piece before the gap, the start is
 * the later of that piece and the moment this piece's first block was asked.
 * It writes the burst line, and the `never reached` line first when an earlier
 * burst is replaced. The first piece of a torrent starts nothing. Call it from
 * the pool's `verified` handler.
 *
 * @param {object} torrent
 * @param {object} [options]
 * @param {number} [options.askedAgoMs] - How long before now this piece's first block was asked (0 when unknown).
 * @returns {void}
 */
export function noteVerifiedForDialQueue(torrent, { askedAgoMs = 0 } = {}) {
  const state = states.get(torrent);
  if (!state) return;
  const now = state.now();
  const conns = Number(connectedPeerCount(torrent)) || 0;
  checkBurst(state, torrent);
  if (state.lastVerifiedAt !== null) {
    const gap = now - state.lastVerifiedAt;
    if (gap > state.longestGapMs) openBurst(state, torrent, { now, gap, conns, askedAgoMs });
  }
  state.lastVerifiedAt = now;
  state.connsAtLastVerified = conns;
}

function openBurst(state, torrent, { now, gap, conns, askedAgoMs }) {
  const tag = `dial-queue: [${hash8(torrent)}] resume:`;
  const open = state.burst;
  if (open) {
    state.logger?.info(
      `${tag} the previous burst never reached ${open.target}; highest connected count ${open.peak} in ${seconds(now - open.startedAt)}s`
    );
  }
  const target = state.connsAtLastVerified;
  const startedAt = Math.max(state.lastVerifiedAt, now - askedAgoMs);
  state.burst = { target, startedAt, peak: conns };
  state.logger?.info(
    `${tag} first piece after ${seconds(gap)}s without one, the longest gap of this torrent so far (${seconds(state.longestGapMs)}s before); ` +
    `connected ${conns} now, ${target} at the last piece before the gap; first block of this piece asked ${seconds(askedAgoMs)}s before; ` +
    `queue ${queueLength(torrent)}, dialling ${countDialsInProgress(torrent)}`
  );
  state.longestGapMs = gap;
  checkBurst(state, torrent);
}

/** Raise the peak of the open burst and write the `reached` line the first time the count is at its target. */
function checkBurst(state, torrent) {
  const burst = state.burst;
  if (!burst) return;
  const conns = Number(connectedPeerCount(torrent)) || 0;
  if (conns > burst.peak) burst.peak = conns;
  if (conns < burst.target) return;
  state.burst = null;
  state.logger?.info(
    `dial-queue: [${hash8(torrent)}] resume: connected count reached ${burst.target} after ${seconds(state.now() - burst.startedAt)}s; ` +
    `connected ${conns}, queue ${queueLength(torrent)}, dialling ${countDialsInProgress(torrent)}`
  );
}

// ---------------------------------------------------------------- the counters on the memory line

/**
 * The `queue dials:` clause of the worker's memory line: the counters of the
 * measurement summed over `torrents`. Reads counters only; a torrent that was
 * never measured adds nothing.
 *
 * @param {Iterable<object>} torrents
 * @returns {string}
 */
export function describeQueueDials(torrents) {
  let taken = 0;
  let repeats = 0;
  let records = 0;
  const outcomes = { c: 0, o: 0, e: 0, d: 0 };
  for (const torrent of torrents ?? []) {
    const state = states.get(torrent);
    if (!state) continue;
    taken += state.taken;
    repeats += state.repeats;
    records += state.addresses.size;
    for (const key of Object.keys(outcomes)) outcomes[key] += state.outcomes[key];
  }
  const unsettled = taken - outcomes.c - outcomes.o - outcomes.e - outcomes.d;
  return (
    `queue dials: taken ${taken} (connected ${outcomes.c}, connect timeout ${outcomes.o}, error ${outcomes.e}, ` +
    `dropped ${outcomes.d}, unsettled ${unsettled}), repeat ${repeats}, address records ${records}`
  );
}

/**
 * The `queue re-adds:` clause of the worker's memory line: the re-adds
 * `limitReAddRounds` let through and refused, summed over `torrents`. A torrent
 * that was never measured adds nothing.
 *
 * @param {Iterable<object>} torrents
 * @returns {string}
 */
export function describeQueueReAdds(torrents) {
  let admitted = 0;
  let refused = 0;
  for (const torrent of torrents ?? []) {
    const state = states.get(torrent);
    if (!state) continue;
    admitted += state.reAdds.admitted;
    refused += state.reAdds.refused;
  }
  return `queue re-adds: admitted ${admitted}, refused ${refused}`;
}

// ---------------------------------------------------------------- heap bytes per queued entry

/** The default collector of design D6, made once: `undefined` not tried yet, `null` none obtainable. */
let defaultCollector;

/**
 * A synchronous full collection, from `vm.runInNewContext("gc")` after
 * `--expose-gc` is set at run time (design D6, fact 9).
 *
 * @returns {(() => void) | null}
 */
function defaultCollect() {
  if (defaultCollector === undefined) {
    try {
      v8.setFlagsFromString("--expose-gc");
      const gc = vm.runInNewContext("gc");
      defaultCollector = typeof gc === "function" ? () => gc({ type: "major", execution: "sync" }) : null;
    } catch {
      defaultCollector = null;
    }
  }
  return defaultCollector;
}

const defaultHeapUsed = () => v8.getHeapStatistics().used_heap_size;

/**
 * Heap bytes one queued entry costs, by a controlled allocation (design D6).
 * Synchronous, so nothing else runs between the readings: a full collection
 * and a reading (a), again (b; `b - a` is the noise), then one clone of every
 * queue entry, a full collection and the third reading (c). A clone is what
 * the internal add-peer method builds before entering the dial loop (`lib/torrent.js:1076-1117`): the
 * class's static outgoing factory for the entry's own transport
 * (`lib/peer.js:378-393`), a fresh copy of the address string, the torrent's
 * `throttleGroups`, the entry's `source`, registered by
 * the peer registration method called on a scratch object (`lib/torrent.js:1183-1217`)
 * and pushed to a scratch queue. The scratch object holds no timer or socket. The real torrent stays unchanged
 * and the clones are released on return.
 *
 * @param {object} torrent
 * @param {object} [options]
 * @param {(() => void) | null} [options.collect] - undefined or null: the default collector.
 * @param {() => number} [options.heapUsed] - Default `v8.getHeapStatistics().used_heap_size`.
 * @param {() => number} [options.now] - Clock in ms, for `tookMs`.
 * @returns {{ entries: number, bytes: number, perEntry: number, noise: number, tookMs: number } | null}
 *   null for an empty queue or when no collection function can be obtained.
 */
export function measureQueuedEntryHeap(torrent, { collect, heapUsed = defaultHeapUsed, now = () => performance.now() } = {}) {
  const queue = dialQueue(torrent);
  if (!Array.isArray(queue) || queue.length === 0) return null;
  const gc = collect ?? defaultCollect();
  if (typeof gc !== "function") return null;
  const entries = queue.length;
  const startedAt = now();
  gc();
  const a = heapUsed();
  gc();
  const b = heapUsed();
  let scratch = createPeerRegistrationScratch();
  for (let index = 0; index < entries; index += 1) {
    const entry = queue[index];
    const Peer = entry.constructor;
    const make = entry.type === "utpOutgoing" ? Peer.createUTPOutgoingPeer : Peer.createTCPOutgoingPeer;
    const addr = Buffer.from(entry.addr, "latin1").toString("latin1");
    const clone = make.call(Peer, addr, scratch, torrent.client.throttleGroups, entry.source);
    registerQueuedPeer(torrent, scratch, clone);
  }
  gc();
  const c = heapUsed();
  scratch = null;
  return { entries, bytes: c - b, perEntry: (c - b) / entries, noise: b - a, tookMs: now() - startedAt };
}

function writeHeap(state, torrent) {
  if (state.lastVerifiedAt === null) return;
  if (!(state.now() - state.lastVerifiedAt > state.longestGapMs)) return;
  if (queueLength(torrent) === 0) return;
  const tag = `dial-queue: [${hash8(torrent)}] heap per queued entry:`;
  try {
    if (typeof state.viewerWaits !== "function" || state.viewerWaits()) return;
  } catch (error) {
    state.logger?.warn(`${tag} failed, ${error?.message ?? error}`);
    return;
  }
  const collect = state.collect === undefined ? defaultCollect() : state.collect;
  if (typeof collect !== "function") {
    if (!state.notMeasuredWritten) {
      state.notMeasuredWritten = true;
      state.logger?.info(`${tag} not measured, no way to run a collection here`);
    }
    return;
  }
  let result;
  try {
    result = measureQueuedEntryHeap(torrent, { collect, heapUsed: state.heapUsed, now: state.now });
  } catch (error) {
    state.logger?.warn(`${tag} failed, ${error?.message ?? error}`);
    return;
  }
  if (!result) return;
  const added = Math.round(result.bytes);
  state.logger?.info(
    `${tag} ${result.entries} queued entries cloned, heap ${added < 0 ? "" : "+"}${added} B after a full collection = ` +
    `${Math.round(result.perEntry)} B per entry; two collections with nothing between differ by ${Math.round(result.noise)} B; ` +
    `took ${Math.round(result.tookMs)} ms; queue ${queueLength(torrent)}, address records ${state.addresses.size}`
  );
}

/**
 * @file WebTorrent client pool.
 *
 * Manages a shared WebTorrent client instance and a map of active torrents
 * keyed by their own infohash (see `utils/torrent-source-key.js`), so a magnet and
 * a `.torrent` file for the same content share one entry. Tracks file-level
 * usage so that only the pieces needed by active streams are selected for
 * download.
 */

import { megabytes } from "../../utils/units.js";
import { IDLE_KEEP_MS, SWARM_HOLD_MS } from "../storage/keep.js";
import dns from "node:dns/promises";
import os from "node:os";
import path from "node:path";
import { rmSync } from "node:fs";
import WebTorrent from "webtorrent";
import { WEBTORRENT_DEFAULT_MAX_CONNS, connectionLimitOf, countDialsInProgress } from "./dials.js";
import { limitReAddRounds, measureDialQueue, noteVerifiedForDialQueue } from "./dial-queue.js";
import { logged } from "../../utils/logged-value.js";
import { escapeLogLine, logger } from "../../utils/logger.js";
import { pieceStoreOf } from "./piece-store-of.js";
import { bytesOfPiece, piecesOf, piecesOfHalfOpen, pieceSpanInFile, pieceStart, pieceEnd } from "./demand/pieces.js";
import { demandProgress } from "./demand-progress.js";
import { Urgency, urgencyName } from "./demand/index.js";
import { demandFor, firstClassStatement, forgetTorrent, holdSpeculative, reconcileAll, hasUnmetDemand, anyUnmetDemand, selectionLimitOf } from "./download/registry.js";
import { applyDownloadRate } from "./download/throttle.js";
import { withdrawClaim } from "./download/withdraw-claim.js";
import { deadlineOfMapZone, levelOfMapZone, priorityOfMapZone } from "./map-zones.js";
import { deriveSourceKey } from "../../utils/torrent-source-key.js";
import { statedMagnet } from "../../utils/stated-magnet.js";
import { noteTorrentDestroyed } from "./destroyed-torrents.js";
import { PieceTimings, describePieceTiming } from "./piece-timing.js";
import { TailRepeat } from "./download/TailRepeat.js";
import {
  WebTorrentTailRepeatAdapter, boundMessages, boundWebAddresses, boundPexAddresses, boundPieceNumbers, holdDescriptionPieces, connectedPeerCount, criticalPieceCount, dialQueue, hasPeer, wireClass,
  askForDescriptionOnce, dropMalformedMetadata, installWireRequestTiming, observeDownloadVerification, observeStartupVerification, readPeerCounts, refuseWrongDescriptions, removeQueuedPeer, selectionItems, shareDescription, torrentOfFile, torrentPeers, wireRequestCount,
  wrapDrain, verifyHeldPieces, wrapOnMetadata, wrapOnStore, wrapStartDiscovery, wrapVerifyPieces,
} from "./worker/WebTorrentTailRepeatAdapter.js";
import { DescriptionRoom } from "./worker/description-room.js";
import { createPublicFetch } from "./worker/public-fetch.js";
import { pendingPieceWrites, tracePieceStorePut } from "./worker/trace-piece-store-put.js";
import { isReadableLocation, linkDownloadDemands } from "./worker/download-work.js";
import { beginSwarmLifecycleTrace, noteSwarmDiscovery, noteSwarmMetadata, noteSwarmPeer, openingSwarm } from "./worker/trace-swarm-lifecycle.js";

const openingSwarms = new WeakMap();
const sourceWorkByTorrent = new WeakMap();
const downloadVerification = new WeakMap();

/**
 * What the check of the held pieces found when a torrent was added. Absent when
 * the check was skipped or done by the library's own path.
 *
 * @type {WeakMap<object, { pieces: number, held: number, good: number, checkMs: number }>}
 */
const checkByTorrent = new WeakMap();

/**
 * The second-peer requests for the last blocks of a piece somebody waits for,
 * one per torrent, made when the torrent is first watched and stopped when it
 * is forgotten (`download/TailRepeat.js`).
 *
 * @type {WeakMap<object, TailRepeat>}
 */
const tailRepeats = new WeakMap();

/** Stop asking second peers for a torrent that is going. */
function dropTailRepeat(torrent) {
  tailRepeats.get(torrent)?.dispose();
  tailRepeats.delete(torrent);
}

/** How a window stated from the priority map names itself. */
const MAP_CLAIMANT = "priority-map";
export const isMergedMapDemand = window => window.claimant.startsWith(`${MAP_CLAIMANT}:`) && typeof window.requestId === "string" && window.requestId.endsWith(":map");

/** Files of a selected torrent requested for background completion. */

/** Claimant prefix for conditional whole-torrent fill demand. */

/** How the two ends of a file name themselves. */

// The DHT's entry points. Two of the three the library ships answer nothing —
// measured 2026-08-21 from the addon host: `router.bittorrent.com` and
// `router.utorrent.com` did not reply to a hand-written `ping` at all, while a
// control datagram to a DNS server came back in 20 ms, so the silence is
// theirs. They stay in the list because they cost nothing and may come back;
// what the list needed was entries that answer today.
//
// The names are RESOLVED HERE, to IPv4, and the addresses are what the library
// is given. That is the second half of the fault: `dht.transmissionbt.com` is
// alive — it answered `find_node` with eight nodes — but on a host with global
// IPv6 its name resolves to an IPv6 address first, and the DHT's socket is
// IPv4, so by name the one live entry was never reached. Measured the same day:
// by name, 0 nodes after 21 s, every run; by address, 22 nodes in 5 s.
//
// Addresses are not written down. They rot exactly as the old list rotted.
const DHT_BOOTSTRAP_NAMES = [
  "dht.transmissionbt.com:6881",
  "dht.libtorrent.org:25401",
  "router.bittorrent.com:6881",
  "router.utorrent.com:6881"
];

// How long after start a still-empty routing table is worth saying out loud.
// Bootstrapping takes seconds; a table empty after this is a list that has died
// and nobody has noticed, which is the state this host was found in.
const DHT_EMPTY_REPORT_MS = 60 * 1000;

// How long one bootstrap name may take to resolve. This is awaited before the
// torrent client is built, so it is time during which the thread answers
// nothing — and the DHT is best-effort, so a name that is slow to resolve is
// worth less than the delay of waiting for it.
const DHT_RESOLVE_TIMEOUT_MS = 2000;

// WebTorrent's default download root (see webtorrent lib/torrent.js: TMP =
// path.join(os.tmpdir(), 'webtorrent')). We use the default store, so all
// torrent data lives under here.
const WEBTORRENT_STORE_ROOT = path.join(os.tmpdir(), "webtorrent");

// How long a torrent may sit with zero active file readers before it is removed
// with its on-disk store. ONE NUMBER for everything nobody is using, shared with
// the produced segments — see `services/disk/keep.js` for why it is one and what
// it stands for. It was fifteen minutes here against thirty for the session it
// feeds, so a viewer returning at the twentieth minute got a session whose source
// had gone.
const TORRENT_IDLE_TTL_MS = IDLE_KEEP_MS;

// Adaptive upload. Seeding to the BitTorrent swarm does not help our viewer (we
// deliver over our own WebRTC/HTTPS channel) — it is pure uplink cost and the
// riskiest legal act (active distribution). So the default is minimal: a
// near-zero keep-alive when nothing is being watched (NOT 0 — that blocks the
// swarm in wt3.x), and only a token upload while actively downloading. BUT zero
// upload can get us choked by tit-for-tat (peers re-rank
// and stop sending) → slower download → the exact starvation we fight. So the
// limit is ADAPTIVE: raised only when download is starving AND the wires show
// reciprocity is the cause (many peers we want data from are choking us).
const UPLOAD_FLOOR_BYTES = 50 * 1024;            // token upload while a reader is active
// Minimal keep-alive upload when NOTHING is being watched. It must NOT be 0:
// in webtorrent 3.x `throttleUpload(0)` blocks ALL swarm exchange client-wide
// (even peer connections and DOWNLOAD), so a torrent still fetching metadata /
// pieces would stall. A few KB/s is negligible seeding but keeps the swarm alive.
const UPLOAD_IDLE_FLOOR_BYTES = 8 * 1024;
const UPLOAD_BOOST_BYTES = 512 * 1024;           // raised to earn tit-for-tat unchoke slots
const UPLOAD_STARVING_SPEED_BYTES = 200 * 1024;  // download below this (with demand) = starving
const UPLOAD_CHOKED_WIRE_THRESHOLD = 2;          // interested-but-choked wires implying reciprocity
const UPLOAD_ADJUST_INTERVAL_MS = 5_000;
/**
 * How long a torrent counts as being in a hurry after it is added, and after
 * the viewer moves to a part of the file that is not downloaded.
 *
 * BitTorrent gives data to peers that give data back: each peer re-ranks whom
 * it serves roughly every 10 s and opens a handful of slots to whoever uploaded
 * most to it, plus one chosen at random. Uploading almost nothing means waiting
 * to be picked at random, one slot per cycle — which is exactly the ramp
 * measured 2026-08-04 on a session with 96 peers already connected: 64 KB/s
 * after 2 s, 1.6 MB/s after 4 s, 4.8 MB/s after 8 s, and the 16 MB the codec
 * probe needs took 8.36 s of the 11.46 s before playback could start.
 *
 * The existing reciprocity boost could not help there: it only fires once the
 * download has all but stopped (below 200 KB/s) with peers visibly choking us,
 * and a ramp is neither. In the same session it first raised the limit 13.3 s
 * after the torrent was added — after the wait it was supposed to shorten — and
 * reached the generous rate at 43.7 s.
 *
 * So the two moments where a viewer is provably waiting get the generous rate
 * outright, for two unchoke cycles, without waiting for evidence of failure.
 */
const UPLOAD_HURRY_MS = 25_000;
// A torrent somebody is reading, that is not finished, and is moving less than
// this, is not downloading. Well below the slowest real swarm seen in the field
// (470 KB/s two seconds after a cold add) and well above idle chatter.
const STALL_SPEED_BYTES = 32 * 1024;
// How long it must stay there before saying so, and how often to repeat.
const STALL_REPORT_AFTER_MS = 10_000;
const STALL_REPORT_INTERVAL_MS = 30_000;

/**
 * How far this torrent has got towards HAVING a swarm: connected, known, and
 * waiting to be tried.
 *
 * The question a stalled download is asked is "were we offered anybody", and
 * until 2026-08-21 nothing could answer it. The line printed `peers=` beside
 * `wires=?`, which read as two quantities of which one was unknown — while in
 * fact WebTorrent's `numPeers` IS `wires.length` (`lib/torrent.js`, both 2.8.5
 * and 3.0.21), so the first was the connection count and the second was a
 * field that has never printed anything. What was missing is the other side:
 * how many peer addresses the client HOLDS but is not connected to. A tracker
 * answering `seeders=5` while `connected=0, known=0` is a different fault from
 * `connected=0, known=5`, and only the second is about connecting.
 *
 * The known and queued counts are WebTorrent internals — a cached counter and a getter in 2.8.5, both getters in 3.0.21,
 * read the same way in each. Read defensively on purpose: if a later version
 * drops them the field says nothing rather than breaking a poll the browser
 * makes every two seconds.
 *
 * @param {import("webtorrent").Torrent} torrent
 * @returns {{ connectedPeers: number, deliveringPeers: number, knownPeers: number | null,
 *   queuedPeers: number | null }}
 */
export function describeSwarmReach(torrent) {
  const wires = Array.isArray(torrent?.wires) ? torrent.wires.length : 0;
  // HOW MANY OF THEM ARE DOING ANYTHING. Connections accumulated without bound
  // in the field — 249 to 596 over one viewing, 15 862 more queued — and
  // whether that helped or merely cost memory and requests is not answerable
  // from a count of wires. A wire that has delivered a byte is the measured
  // unit; the rest are held open for nothing.
  const delivering = Array.isArray(torrent?.wires)
    ? torrent.wires.filter((wire) => Number(wire?.downloaded) > 0).length
    : 0;
  const { knownPeers, queuedPeers } = readPeerCounts(torrent);
  return { connectedPeers: wires, deliveringPeers: delivering, knownPeers, queuedPeers };
}

/**
 * The line of a connection closed for the length of a message it stated (`boundMessages`).
 *
 * @param {{ wire: { remoteAddress?: string }, length: number, longest: number }} refused
 * @returns {string}
 */
export function describeRefusedMessage({ wire, length, longest }) {
  return `torrent-pool: closed the connection to ${peerName(wire)}: it states a message of ${length} bytes, ` +
    `the longest read is ${longest}`;
}

/** How a line names the peer of a connection. */
function peerName(wire) {
  return wire.remoteAddress ? `peer ${escapeLogLine(wire.remoteAddress)}` : "peer of unknown address";
}

/**
 * The line of an extended handshake that cannot be processed (`boundMessages`).
 *
 * @param {{ wire: { remoteAddress?: string }, reason: string }} unread
 * @returns {string}
 */
export function describeUnreadHandshake({ wire, reason }) {
  return `torrent-pool: dropped an extended handshake from ${peerName(wire)} that cannot be processed: ` +
    `${escapeLogLine(reason)}; more of them on this connection are not logged`;
}

/**
 * The line of a number that names no piece of the torrent (`boundPieceNumbers`).
 *
 * @param {{ wire: { remoteAddress?: string }, infoHash: string, message: string, number: number, pieces: number }} skipped
 * @returns {string}
 */
export function describeSkippedPiece({ wire, infoHash, message, number, pieces }) {
  return `torrent-pool: [${infoHash.slice(0, 8)}] ${peerName(wire)} states in ${message} what names no piece of the ` +
    `torrent (pieces known: ${pieces}): ${number}; skipped, more of them on this connection are not logged`;
}

/**
 * The line of a `ut_pex` message whose lists were cut (`boundPexAddresses`).
 *
 * @param {{ wire: { remoteAddress?: string }, infoHash: string, limit: number, added: number, dropped: number }} cut
 * @returns {string}
 */
export function describeCutPeerList({ wire, infoHash, limit, added, dropped }) {
  return `torrent-pool: [${infoHash.slice(0, 8)}] took at most ${limit} added and ${limit} dropped addresses of a ut_pex ` +
    `message of ${peerName(wire)}, which states ${added} and ${dropped}; more of them on this connection are not logged`;
}

/**
 * The line of a web address of a link or a torrent file that is not contacted or gave no description
 * (`boundWebAddresses`).
 *
 * @param {{ kind: "refused" | "dropped", stated: string, origin: string | null, reason: string }} report
 * @returns {string}
 */
export function describeLeftAddress({ kind, stated, origin, reason }) {
  // Bounded JSON text without its quotes, so a line feed is `\n`; `escapeLogLine` takes what JSON leaves.
  const field = (text) => escapeLogLine(logged(text).slice(1, -1));
  const torrent = `torrent-pool: [${stated.slice(0, 8)}]`;
  if (kind === "dropped") return `${torrent} no description from ${field(origin)}: ${field(reason)}`;
  return `${torrent} not contacted: ${origin ? `${field(origin)}: ` : ""}${field(reason)}`;
}

/**
 * How long a torrent waited for its first connected peer.
 *
 * The whole of a cold start can be this one number and nothing else: measured
 * 2026-08-21, a tracker answered `seeders=5` at 13:40:30 and the first wire
 * arrived at 13:44:47 — 257 s during which the stats line repeated, unchanged,
 * every two seconds. Once the peer connected the file's edges arrived at
 * 6.8 MB/s and the plan finished in three seconds. It was never measured,
 * never named, and the viewer saw it as an unexplained wait.
 *
 * @param {number} addedAtMs
 * @param {number} firstPeerAtMs
 * @returns {number | null} Seconds, or null while there is still no peer or
 *   the two moments cannot be compared.
 */
export function secondsToFirstPeer(addedAtMs, firstPeerAtMs) {
  if (!Number.isFinite(addedAtMs) || !Number.isFinite(firstPeerAtMs)) {
    return null;
  }
  const seconds = (firstPeerAtMs - addedAtMs) / 1000;
  return seconds >= 0 ? Number(seconds.toFixed(3)) : null;
}

/**
 * The best answer any tracker has given, out of the answers they have given.
 *
 * A torrent announces to every tracker it lists and each answers separately,
 * so keeping "the last one" makes the reading depend on which tracker replied
 * most recently. A live tracker saying `complete=500` followed two seconds
 * later by a dead one saying `complete=0` would print "nobody offered" — and
 * telling that from "several offered and we reached none" is the entire reason
 * this figure is carried. The best answer is the honest one: a swarm has as
 * many seeders as the most informed tracker knows about.
 *
 * @param {Iterable<{ seeders: number | null, leechers: number | null }>} answers
 * @returns {{ seeders: number | null, leechers: number | null, trackers: number }}
 */
export function bestAnnounce(answers) {
  let seeders = null;
  let leechers = null;
  let trackers = 0;
  for (const answer of answers ?? []) {
    trackers += 1;
    if (typeof answer?.seeders === "number" && (seeders === null || answer.seeders > seeders)) {
      seeders = answer.seeders;
      // Taken from the SAME answer, including when that answer gave no leecher
      // count. Carrying the previous tracker's figure forward would pair one
      // tracker's seeders with another's leechers and present the pair as one
      // reading.
      leechers = typeof answer.leechers === "number" ? answer.leechers : null;
    }
  }
  return { seeders, leechers, trackers };
}

/**
 * What the swarm has been asked for, and what it is doing about it.
 *
 * Answers the question a stalled download cannot answer for itself: were the
 * peers never told what we want, or told and not delivering? Reaches into
 * WebTorrent's own bookkeeping because none of it is exposed.
 * The picker walks the selection list and the wire queue holds outstanding requests.
 *
 * @param {import("webtorrent").Torrent} torrent
 * @returns {string}
 */
function describeSwarmDemand(torrent) {
  const items = selectionItems(torrent);
  let selectedPieces = 0;
  let missingSelected = 0;
  for (const item of items) {
    const from = Number(item?.from);
    const to = Number(item?.to);
    if (!Number.isFinite(from) || !Number.isFinite(to)) {
      continue;
    }
    selectedPieces += to - from + 1;
    for (let index = from; index <= to; index += 1) {
      if (!torrent.bitfield?.get(index)) {
        missingSelected += 1;
      }
    }
  }

  const wires = Array.isArray(torrent?.wires) ? torrent.wires : [];
  let inFlight = 0;
  let asking = 0;
  let choking = 0;
  let interested = 0;
  for (const wire of wires) {
    const requests = wireRequestCount(wire);
    inFlight += requests;
    if (requests > 0) {
      asking += 1;
    }
    if (wire?.peerChoking === true) {
      choking += 1;
    }
    if (wire?.amInterested === true) {
      interested += 1;
    }
  }

  const critical = criticalPieceCount(torrent);

  const firstClassPieces = [];
  const seenFirstClassPieces = new Set();
  let omittedFirstClassPieces = 0;
  for (const item of items) {
    if (!(Number(item?.priority) > 0)) continue;
    const from = Number(item?.from);
    const to = Number(item?.to);
    if (!Number.isSafeInteger(from) || !Number.isSafeInteger(to)) continue;
    for (let index = from; index <= to; index += 1) {
      if (seenFirstClassPieces.has(index) || torrent.bitfield?.get(index)) continue;
      seenFirstClassPieces.add(index);
      if (firstClassPieces.length >= 32) {
        omittedFirstClassPieces += 1;
        continue;
      }
      const holders = wires.filter(wire => !wire?.destroyed && wire?.peerPieces?.get?.(index) === true);
      const ready = holders.filter(wire => wire.peerChoking !== true).length;
      const requests = wires.reduce((count, wire) => count + wireRequestCount(wire, index), 0);
      firstClassPieces.push(`${index}(holders=${holders.length},unchoked=${ready},requests=${requests})`);
    }
  }

  return (
    `${items.length} selection(s) covering ${selectedPieces} piece(s), ` +
    `${missingSelected} of them missing, ${critical} marked critical; ` +
    `${wires.length} peers, ${interested} we want data from, ${choking} choking us, ` +
    `${asking} being asked, ${inFlight} blocks in flight; first-class missing ` +
    `${firstClassPieces.join(", ") || "none"}` +
    (omittedFirstClassPieces > 0 ? `; ${omittedFirstClassPieces} more first-class piece(s)` : "")
  );
}

/**
 * Decide the client-wide upload limit (bytes/sec) from the torrents that
 * currently have an active reader. Pure function so the policy is unit-testable
 * without a live swarm.
 *
 * - No active readers → a MINIMAL keep-alive floor (NOT 0: `throttleUpload(0)`
 *   blocks the whole swarm client-wide in webtorrent 3.x, stalling any torrent
 *   still downloading). Effectively no seeding, just enough to keep peers.
 * - Any active torrent starving (still wants data, download barely trickling)
 *   AND showing reciprocity choke (>= threshold wires we are interested in that
 *   are choking us) → boost, to earn unchoke slots.
 * - Otherwise → floor (token upload, avoids an immediate choke without seeding).
 *
 * - Any active torrent in a HURRY — just added, or the viewer has just moved
 *   somewhere the file is not downloaded — → boost for {@link UPLOAD_HURRY_MS},
 *   because that is when peers must be persuaded to serve us and there is no
 *   time to first prove that they are not.
 *
 * @param {Array<{ wires?: Array<{ amInterested?: boolean, peerChoking?: boolean }>, downloadSpeed?: number, done?: boolean, name?: string, hurryUntil?: number }>} activeTorrents
 * @param {{ floor?: number, idleFloor?: number, boost?: number, starvingSpeed?: number, chokedThreshold?: number, now?: number }} [opts]
 * @returns {{ bytesPerSec: number, reason: string }}
 */
/**
 * The torrents the upload policy is allowed to see.
 *
 * A torrent something is wanted of qualifies for the obvious reason. A torrent
 * in a HURRY qualifies even without that, and that case is the important one:
 * the first seconds of a new torrent are when peers decide whether to serve us,
 * and an upload held at the near-silent idle floor through them costs the whole
 * ramp — 8.36 s of the 11.46 s before playback in the session measured
 * 2026-08-04.
 *
 * @param {Iterable<{ hurryUntil?: number }>} torrents
 * @param {number} now
 * @returns {object[]}
 */
export function torrentsForUploadPolicy(torrents, now) {
  const chosen = [];
  for (const torrent of torrents) {
    const wanted = isWanted(torrent);
    if (wanted || (torrent?.hurryUntil ?? 0) > now) {
      // Recorded so the policy can tell "nothing is arriving and somebody is
      // waiting" from "nothing is arriving because nobody asked".
      torrent.isWanted = wanted;
      // Whether anybody is still short of bytes of it. Upload is bought with
      // reciprocity and reciprocity is only worth buying while something is
      // missing; a torrent whose declared windows are all present wants nothing
      // from the swarm, and what it gives it gives for nobody.
      torrent.hasUnmetDemand = hasUnmetDemand(torrent);
      chosen.push(torrent);
    }
  }
  return chosen;
}

export function decideUploadLimit(activeTorrents, opts = {}) {
  const floor = opts.floor ?? UPLOAD_FLOOR_BYTES;
  const idleFloor = opts.idleFloor ?? UPLOAD_IDLE_FLOOR_BYTES;
  const boost = opts.boost ?? UPLOAD_BOOST_BYTES;
  const starvingSpeed = opts.starvingSpeed ?? UPLOAD_STARVING_SPEED_BYTES;
  const chokedThreshold = opts.chokedThreshold ?? UPLOAD_CHOKED_WIRE_THRESHOLD;
  const now = opts.now ?? Date.now();

  if (!Array.isArray(activeTorrents) || activeTorrents.length === 0) {
    return { bytesPerSec: idleFloor, reason: "idle: minimal keep-alive (0 blocks the swarm in wt3.x)" };
  }

  for (const torrent of activeTorrents) {
    const hurryUntil = typeof torrent?.hurryUntil === "number" ? torrent.hurryUntil : 0;
    if (hurryUntil > now && torrent?.done !== true) {
      const name = typeof torrent?.name === "string" ? torrent.name : "?";
      return {
        bytesPerSec: boost,
        reason: `in a hurry — "${name}" needs data now (${Math.round((hurryUntil - now) / 1000)}s left)`
      };
    }
  }

  for (const torrent of activeTorrents) {
    const wires = Array.isArray(torrent?.wires) ? torrent.wires : [];
    const chokedInterested = wires.filter(
      (wire) => wire && wire.amInterested === true && wire.peerChoking === true
    ).length;
    const downloadSpeed = typeof torrent?.downloadSpeed === "number" ? torrent.downloadSpeed : 0;
    // Use `done` (a plain boolean) — NOT `progress`/`downloaded`, whose getters
    // iterate the piece array and throw on webtorrent 3.x when a piece is null
    // (deselected / mid-verify), which would crash this timer every cycle.
    const notDone = torrent?.done !== true;
    // A torrent nothing is wanted of is not starving, however still its
    // download looks. The encoder is held back once it is far enough ahead of the
    // viewer, and while it is held nothing is requested — measured
    // 2026-08-04: four cycles of 512 -> 50 KB/s in three minutes, each
    // reported as `earn unchoke ... down=0KB/s`, all of them raising the
    // upload at moments when no byte was wanted by anyone.
    const starving = notDone && torrent?.isWanted !== false
      && torrent?.hasUnmetDemand !== false && downloadSpeed < starvingSpeed;
    if (starving && chokedInterested >= chokedThreshold) {
      const name = typeof torrent?.name === "string" ? torrent.name : "?";
      return {
        bytesPerSec: boost,
        reason:
          `earn unchoke — "${name}" choked=${chokedInterested}/${wires.length} ` +
          `down=${Math.round(downloadSpeed / 1024)}KB/s`
      };
    }
  }

  // NOTHING TO BUY. Every torrent here has a reader, and not one of them is
  // short of a byte anybody asked for: the upload would be given for nobody.
  // Field 2026-09-11 — 512 KB/s held for forty-eight minutes on a file that was
  // complete, 596 peers connected and climbing, and every 16 KB served read a
  // 4 MB piece back off the disk.
  if (activeTorrents.every((torrent) => torrent?.hasUnmetDemand === false)) {
    return { bytesPerSec: idleFloor, reason: "nothing anybody asked for is missing — upload buys nothing" };
  }
  return { bytesPerSec: floor, reason: "active readers, not choke-starved" };
}

/**
 * Swarms kept for a while after their last reader went: the timer that lets
 * each go, and when it was set.
 *
 * @type {Map<object, { timer: ReturnType<typeof setTimeout>, since: number }>}
 */
const swarmHolds = new Map();

/**
 * Keep the swarm of a torrent whose last reader has just left, for
 * {@link SWARM_HOLD_MS}, and let it go then if nobody has come back.
 *
 * A reader who comes back within it — a reload, a tab opened again — finds every
 * connection still open, the incoming ones too, which the addresses kept by
 * `leaveSwarm` cannot give back. While held, the torrent downloads nothing:
 * it is added with `deselect: true` and nothing is stated for it.
 *
 * The clock runs from the first departure, as the idle timer's does
 * (torrent-tv/meta#95): a second departure while held does not extend it.
 *
 * A torrent held whole is let go at once. It has nothing to fetch, and a whole
 * file with its swarm open is the 596 connections of 2026-09-11.
 *
 * @param {import("webtorrent").Torrent} torrent
 * @param {number} [holdMs]
 * @returns {boolean} Whether the swarm is held.
 */
export function holdSwarm(torrent, holdMs = SWARM_HOLD_MS) {
  if (!torrent || torrent.destroyed || torrent.paused === true || swarmHolds.has(torrent)) {
    return false;
  }
  if (torrent.progress === 1) {
    leaveSwarm(torrent);
    return false;
  }
  const timer = setTimeout(() => {
    swarmHolds.delete(torrent);
    if (!torrent.destroyed && !isWanted(torrent)) {
      leaveSwarm(torrent);
    }
  }, holdMs);
  timer.unref?.();
  swarmHolds.set(torrent, { timer, since: performance.now() });
  const open = Array.isArray(torrent.wires) ? torrent.wires.length : 0;
  logger.info(
    `torrent-pool: [${String(torrent.infoHash ?? "?").slice(0, 8)}] its last reader went — ` +
    `the swarm is held for ${Math.round(holdMs / 1000)}s, ${open} connection(s) open`
  );
  return true;
}

/**
 * Stop holding a torrent's swarm, saying nothing: for a torrent that is going.
 *
 * Its timer holds the torrent strongly, as the idle timer did when it kept
 * removed torrents alive (field 2026-10-04).
 *
 * @param {object} torrent
 * @returns {number | null} Milliseconds it was held, or null when it was not.
 */
export function releaseSwarmHold(torrent) {
  const held = swarmHolds.get(torrent);
  if (!held) {
    return null;
  }
  clearTimeout(held.timer);
  swarmHolds.delete(torrent);
  return performance.now() - held.since;
}

/**
 * Let go of the swarm of a torrent whose last reader has just left.
 *
 * A PROXY THAT NEEDS NOTHING FROM A SWARM SHOULD NOT BE IN THAT SWARM. While a
 * file is being read every connection is worth keeping — the one that has
 * delivered nothing yet may deliver next — so this is not a limit on
 * connections and never fires during playback.
 *
 * What that state cost until now: WebTorrent enforces `maxConns` only on peers
 * it dials, while the incoming-peer check makes sure the torrent is
 * neither destroyed nor paused and registers the peer. A proxy with its port
 * mapped is reachable, so connections arrive and are never turned away — field
 * 2026-09-11, 249 connected at the start of one viewing and 596 at the end,
 * 15 862 more queued, on a file complete for three quarters of an hour.
 *
 * CALLED FROM THE DEPARTURE ITSELF, not from a pass over every torrent. The
 * first version asked every five seconds whether anybody was reading, and a
 * torrent added three seconds earlier — its edges still being read, its
 * playback plan still being built — answered no. It was taken out of its swarm
 * with 741 connections let go, and nothing rejoined it: rejoining waits for a
 * reader, and the reader was waiting for the header the swarm had been
 * fetching. Playback did not start at all (2.83.1).
 *
 * Asked at the moment the last claim is released, leaving cannot happen
 * spontaneously: it is a consequence of a departure, and a torrent nobody has
 * read yet has nothing to depart from.
 *
 * It runs when the period {@link holdSwarm} keeps the swarm for has passed with
 * nobody back, or at the departure itself for a torrent held whole.
 *
 * `paused` is the library's own word for this and the path it already checks,
 * so nothing here fights it. The pause alone does not close what is already
 * open, so the peers are let go by hand; the data stays exactly where it is,
 * and so do the addresses dialled, for the next rejoin (`rememberSwarmAddresses`).
 *
 * @param {import("webtorrent").Torrent} torrent
 * @returns {number} Connections let go.
 */
export function leaveSwarm(torrent) {
  if (!torrent || torrent.destroyed || torrent.paused === true) {
    return 0;
  }
  torrent.pause();
  const open = Array.isArray(torrent.wires) ? torrent.wires.length : 0;
  const remembered = rememberSwarmAddresses(torrent);
  const unanswered = describeUnansweredRejoin(torrent);
  let closed = 0;
  for (const peer of [...torrentPeers(torrent)]) {
    try {
      peer.destroy();
      closed += 1;
    } catch {
      // A peer already going: nothing to do, and nothing worth failing for.
    }
  }
  logger.info(
    `torrent-pool: [${String(torrent.infoHash ?? "?").slice(0, 8)}] left the swarm — its last reader went, ` +
    `${open} connection(s) open, ${closed} let go, ${remembered} address(es) kept for the next reader` +
    `${unanswered}; the data stays and the next reader rejoins`
  );
  return closed;
}

/**
 * How often, at most, a torrent says it held dials back at the connection limit.
 * CHOSEN, not measured: a drain runs on every peer event, so a line per hold
 * would repeat many times a second; no measured period exists yet.
 */
const HELD_BACK_LOG_INTERVAL_MS = 60_000;

/**
 * Connections dialled for a peer that was already destroyed when the drain
 * shifted it off the queue (torrent-tv/meta#488). The WebTorrent 2.8.5 dial loop
 * dials without checking `destroyed`, so nobody owns such a connection. Weak:
 * it holds no connection alive.
 *
 * @type {WeakSet<object>}
 */
export const connectionsDialledForDestroyedPeer = new WeakSet();

/** Torrents whose dial loop is already wrapped: wrapping twice would count a hold twice. */
const dialLimited = new WeakSet();

/**
 * Make the torrent’s dial loop return without dialling when the connected peers
 * plus the dials in progress already fill the connection limit (see
 * {@link countDialsInProgress} for the cause). Wraps the torrent’s dial loop once, before any peer is added. Logs, at most once per
 * {@link HELD_BACK_LOG_INTERVAL_MS} per torrent, how many dials it held back.
 *
 * @param {import("webtorrent").Torrent} torrent
 * @returns {void}
 */
export function limitDialsToConnectionLimit(torrent) {
  if (!torrent || dialLimited.has(torrent)) return;
  let heldBack = 0;
  let loggedAt = -Infinity;
  const installed = wrapDrain(torrent, drain => function limitedDrain(...args) {
    const limit = connectionLimitOf(this);
    const connected = connectedPeerCount(this) ?? 0;
    const dialling = countDialsInProgress(this);
    if (connected + dialling < limit) {
      const next = dialQueue(this)?.[0];
      const result = drain.apply(this, args);
      if (next?.destroyed && next.conn) connectionsDialledForDestroyedPeer.add(next.conn);
      return result;
    }
    if ((dialQueue(this)?.length ?? 0) > 0) heldBack += 1;
    const now = performance.now();
    if (heldBack > 0 && now - loggedAt >= HELD_BACK_LOG_INTERVAL_MS) {
      logger.info(
        `torrent-pool: [${String(this.infoHash ?? "?").slice(0, 8)}] held back ${heldBack} dial(s) at the ` +
        `connection limit ${limit} (connected ${connected}, dialling ${dialling})`
      );
      heldBack = 0;
      loggedAt = now;
    }
    return undefined;
  });
  if (installed) dialLimited.add(torrent);
}

/** Torrents whose `removePeer` is already wrapped: wrapping twice would run the removal twice. */
const removalsDropQueue = new WeakSet();

/**
 * Make a torrent's `removePeer` take the removed peer out of the dial queue.
 *
 * WebTorrent 2.8.5 `removePeer` (`lib/torrent.js:1220-1236`) destroys the peer,
 * deletes it from the peer registry and calls the dial loop, but never touches the dial queue.
 * The dial loop (`2090-2115`) shifts the head of the queue and dials it without checking
 * `destroyed`, and nothing closes that connection (`lib/peer.js:73,263-265,278`),
 * so a connection is held open that no peer owns (torrent-tv/meta#488). The
 * wrapper resolves the peer as the original does (the object, or the id looked
 * up in the peer registry) and removes it from the dial queue by identity BEFORE the original
 * runs, because the original dial loop would dial a removed head. Wraps
 * the one torrent's own `removePeer` once.
 *
 * @param {import("webtorrent").Torrent} torrent
 * @returns {void}
 */
export function dropRemovedPeersFromQueue(torrent) {
  if (!torrent || typeof torrent.removePeer !== "function" || removalsDropQueue.has(torrent)) return;
  removalsDropQueue.add(torrent);
  const removePeer = torrent.removePeer;
  torrent.removePeer = function removePeerAndDequeue(peer, ...args) {
    removeQueuedPeer(this, peer);
    return removePeer.call(this, peer, ...args);
  };
}

/**
 * The addresses a torrent dialled in its swarm, kept for every later rejoin.
 *
 * `leaveSwarm` destroys every peer, and a destroyed peer leaves the torrent's
 * the peer registry and its dial queue with it, so a torrent that rejoined had nobody to
 * dial: `resume()` only drains that empty queue, and nothing announces again
 * until the periodic discovery round — fifteen minutes by default, longer when
 * a tracker says so. Home Assistant 2026-10-23, torrent 507d1fa9: it rejoined
 * with "0 connected of 0 known", the page got no segment for 73 s, and every
 * later opening of the same film started with no peer (torrent-tv/meta#238).
 *
 * KEPT FOR THE LIFE OF THE TORRENT OBJECT and refreshed at each departure, not
 * consumed by a rejoin: `addPeer` accepts a candidate, it does not connect one,
 * and a torrent that leaves again before a candidate answered would otherwise
 * take an empty snapshot and lose them all.
 *
 * @type {WeakMap<object, string[]>}
 */
const swarmAddresses = new WeakMap();

/**
 * Torrents with a DHT lookup started by a rejoin and not yet answered: a
 * second rejoin meanwhile does not start another.
 *
 * @type {WeakSet<object>}
 */
const swarmLookups = new WeakSet();

/**
 * When each torrent last rejoined, on the monotonic clock, and whether a peer
 * and data have come since — what tells a restored swarm from a rejoin that
 * dialled addresses nobody answers at any more.
 *
 * @type {WeakMap<object, { at: number, firstPeerSeconds: number | null, firstDataSeconds: number | null }>}
 */
const swarmRejoins = new WeakMap();

/**
 * Refresh the addresses kept for a torrent from the peers it has now, before
 * they are let go. Outgoing peers only: an incoming peer's address carries the
 * port its side connected FROM, which nobody listens on. Connected ones first,
 * then the candidates still queued or connecting, then what was kept before;
 * no address twice, and no more than the client may dial at once. A departure
 * that finds no outgoing peer keeps the earlier list.
 *
 * @param {import("webtorrent").Torrent} torrent
 * @returns {number} How many addresses are kept.
 */
export function rememberSwarmAddresses(torrent) {
  const limit = Number(torrent?.client?.maxConns) > 0 ? Number(torrent.client.maxConns) : WEBTORRENT_DEFAULT_MAX_CONNS;
  const outgoing = [...torrentPeers(torrent)]
    .filter((peer) => (peer?.type === "tcpOutgoing" || peer?.type === "utpOutgoing") &&
      typeof peer.addr === "string" && peer.addr.length > 0);
  const kept = [];
  const seen = new Set();
  for (const addr of [
    ...outgoing.filter((peer) => peer.wire).map((peer) => peer.addr),
    ...outgoing.filter((peer) => !peer.wire).map((peer) => peer.addr),
    ...(swarmAddresses.get(torrent) ?? [])
  ]) {
    if (kept.length >= limit) break;
    if (seen.has(addr)) continue;
    seen.add(addr);
    kept.push(addr);
  }
  if (kept.length > 0) swarmAddresses.set(torrent, kept);
  return kept.length;
}

/**
 * Said when a torrent leaves its swarm again: what the previous rejoin got.
 *
 * @param {import("webtorrent").Torrent} torrent
 * @returns {string}
 */
function describeUnansweredRejoin(torrent) {
  const rejoin = swarmRejoins.get(torrent);
  if (!rejoin || rejoin.firstDataSeconds !== null) return "";
  const seconds = ((performance.now() - rejoin.at) / 1000).toFixed(1);
  return rejoin.firstPeerSeconds === null
    ? ` (no peer and no data in the ${seconds}s since it rejoined)`
    : ` (a peer after ${rejoin.firstPeerSeconds.toFixed(1)}s, no data in the ${seconds}s since it rejoined)`;
}

/**
 * Ask the DHT for the torrent's peers again, unless a lookup a rejoin started
 * is still running. A private torrent has no DHT (WebTorrent passes `dht:
 * false` to its discovery), and the kept addresses are then all it has.
 *
 * @param {import("webtorrent").Torrent} torrent
 * @param {() => string} label
 * @returns {string} What was done, for the rejoin line.
 */
function lookUpSwarm(torrent, label) {
  const dht = torrent.discovery?.dht;
  if (!dht || typeof dht.lookup !== "function" || typeof torrent.infoHash !== "string") return "no DHT";
  if (swarmLookups.has(torrent)) return "DHT lookup already running";
  swarmLookups.add(torrent);
  try {
    // Found peers arrive through the discovery's own "peer" listener, which
    // hands them to `addPeer`. The callback only ends the lookup.
    dht.lookup(torrent.infoHash, (error) => {
      swarmLookups.delete(torrent);
      if (error) logger.warn(`torrent-pool: [${label()}] DHT lookup after rejoin failed: ${error?.message ?? error}`);
    });
  } catch (error) {
    swarmLookups.delete(torrent);
    logger.warn(`torrent-pool: [${label()}] DHT lookup after rejoin failed: ${error?.message ?? error}`);
    return "DHT lookup failed";
  }
  return "DHT lookup started";
}

/**
 * Note the first peer, or the first downloaded bytes, since the torrent's last
 * rejoin, once each.
 *
 * @param {import("webtorrent").Torrent} torrent
 * @param {"peer" | "data"} kind
 * @returns {boolean} Whether this was the first of its kind since the rejoin.
 */
export function noteAfterRejoin(torrent, kind) {
  const rejoin = swarmRejoins.get(torrent);
  if (!rejoin) return false;
  const field = kind === "peer" ? "firstPeerSeconds" : "firstDataSeconds";
  if (rejoin[field] !== null) return false;
  rejoin[field] = (performance.now() - rejoin.at) / 1000;
  logger.info(`torrent-pool: [${String(torrent.infoHash ?? "?").slice(0, 8)}] after rejoin: first ` +
    `${kind} after ${rejoin[field].toFixed(1)}s`);
  return true;
}

/**
 * Take the swarm back for a torrent a reader has just arrived at.
 *
 * The other half of the pair: a departure lets a swarm go, an arrival takes it
 * back. Both are acted on at the moment they happen, and neither is discovered
 * by asking.
 *
 * `resume()` in WebTorrent 2.8.5 only clears `paused` and dials what is in the
 * torrent's queue, which `leaveSwarm` emptied; it announces nothing. So the
 * addresses kept at the departure are handed back, and the DHT is asked again.
 * The trackers stay on their own schedule: each sets its own interval, and an
 * announce at every rejoin would not respect it.
 *
 * @param {import("webtorrent").Torrent} torrent
 * @returns {boolean} Whether it had to be taken back.
 */
export function rejoinSwarm(torrent) {
  if (!torrent || torrent.destroyed) {
    return false;
  }
  // Held, not let go: every connection is still open, so there is nothing to
  // resume and nobody to dial.
  const heldMs = releaseSwarmHold(torrent);
  if (heldMs !== null) {
    const open = Array.isArray(torrent.wires) ? torrent.wires.length : 0;
    logger.info(
      `torrent-pool: [${String(torrent.infoHash ?? "?").slice(0, 8)}] a reader came back after ` +
      `${(heldMs / 1000).toFixed(1)}s — the swarm was held, ${open} connection(s) open`
    );
    return false;
  }
  if (torrent.paused !== true) {
    return false;
  }
  torrent.resume();
  const label = () => String(torrent.infoHash ?? "?").slice(0, 8);
  // resume() does not recreate HTTP seeds explicitly closed by leaveSwarm().
  // Their URLs remain in the metadata.
  if (torrent.client?.enableWebSeeds !== false && typeof torrent.addWebSeed === "function") {
    for (const url of torrent.urlList ?? []) {
      if (!hasPeer(torrent, url)) torrent.addWebSeed(url);
    }
  }
  swarmRejoins.set(torrent, { at: performance.now(), firstPeerSeconds: null, firstDataSeconds: null });
  // A torrent held whole has nothing to fetch from anybody: dialling its swarm
  // again would only bring back the connections leaving it was for.
  const whole = torrent.progress === 1;
  const addresses = whole ? [] : swarmAddresses.get(torrent) ?? [];
  let handed = 0;
  if (typeof torrent.addPeer === "function") {
    for (const addr of addresses) {
      try {
        if (torrent.addPeer(addr, "rejoin")) handed += 1;
      } catch {
        // An address the library refuses now: the others are still worth dialling.
      }
    }
  }
  const lookup = whole ? "held whole, no DHT lookup" : lookUpSwarm(torrent, label);
  logger.info(
    `torrent-pool: [${label()}] rejoined the swarm — a reader arrived; ` +
    `${handed} of ${addresses.length} kept address(es) handed back, ${lookup}`
  );
  return true;
}

/**
 * Compute the default disk cap: the smaller of a fixed 10 GB and half of the
 * currently free space on the store's filesystem (so a tiny host is never
 * asked to hold more than it can). Best-effort; falls back to the fixed max
 * when the filesystem cannot be stat'd.
 *
 * Format a WebTorrent warning for logging: message plus a bounded stack.
 * WebTorrent surfaces internal peer-connection failures (e.g. the µTP
 * null-peer NPEs, webtorrent#1932/#1940) as non-fatal "warning" events
 * carrying only a terse message; the stack pinpoints the exact library path,
 * so we log the first few frames to diagnose which failure it is.
 *
 * @param {unknown} warning
 * @returns {string}
 */
function formatWarning(warning) {
  if (!(warning instanceof Error)) {
    return String(warning);
  }
  const stack = typeof warning.stack === "string" ? warning.stack.split("\n").slice(0, 4).join(" | ") : "";
  return stack || warning.message;
}

/**
 * What a torrent is added from, and for a link how many of its parameters were kept and left out.
 *
 * @param {"magnet" | "torrent"} sourceType - How the source is encoded.
 * @param {string} source                   - Magnet URI or base64-encoded .torrent file.
 * @returns {{ torrentId: string | Buffer, kept: number, leftOut: number }}
 */
function decodeTorrentSource(sourceType, source) {
  if (sourceType === "magnet") {
    const { link, kept, leftOut } = statedMagnet(source);
    return { torrentId: link, kept, leftOut };
  }
  if (sourceType === "torrent") {
    return { torrentId: Buffer.from(source, "base64"), kept: 0, leftOut: 0 };
  }
  throw new Error("Unsupported sourceType. Expected magnet or torrent.");
}

/**
 * Downloaded bytes of a single piece, treating a null (deselected) piece as 0.
 *
 * webtorrent 3.x sets `pieces[index] = null` for pieces we removed from the
 * download set via `deselect` (file selection, seek-behind-playhead demotion).
 * Its own `get downloaded` / `get progress` do NOT guard that null and throw
 * `Cannot read properties of null (reading 'length')`, which crashed our
 * disk-cap and stats timers every cycle. A deselected piece has 0 downloaded
 * bytes, so treating null as 0 is the correct value — and keeps the OTHER
 * pieces counted (a blanket try/catch that returned 0 for the whole torrent
 * would under-report disk usage and freeze the progress bar at 0%).
 *
 * @param {import("webtorrent").Torrent} torrent
 * @param {number} index
 * @returns {number}
 */
function pieceDownloadedBytes(torrent, index) {
  const len = index === torrent.pieces.length - 1 ? torrent.lastPieceLength : torrent.pieceLength;
  if (torrent.bitfield.get(index)) {
    return len; // verified
  }
  const piece = torrent.pieces[index];
  return piece ? len - piece.missing : 0; // in-progress, or null (deselected) → 0
}

/**
 * Total downloaded bytes across ALL pieces, null-safe (mirrors webtorrent's
 * `torrent.downloaded` but never throws on a deselected null piece).
 *
 * @param {import("webtorrent").Torrent} torrent
 * @returns {number}
 */
function torrentDownloadedBytes(torrent) {
  if (!torrent?.bitfield || !Array.isArray(torrent.pieces)) {
    return 0;
  }
  let downloaded = 0;
  for (let index = 0; index < torrent.pieces.length; index += 1) {
    downloaded += pieceDownloadedBytes(torrent, index);
  }
  return downloaded;
}

/**
 * Downloaded bytes of a single file, null-safe (mirrors webtorrent's
 * `file.downloaded`, but never throws on a deselected null piece).
 *
 * Counted from the file's own offset and length. A piece at either end of the
 * file can hold bytes of the neighbouring file; what a piece reports as
 * downloaded is a count, not which of its bytes arrived, so those foreign
 * bytes are taken off the count of that piece and what is left is the file's.
 *
 * @param {import("webtorrent").Torrent} torrent
 * @param {{ offset?: number, length?: number } | undefined} file
 * @returns {number}
 */
export function fileDownloadedBytes(torrent, file) {
  if (!torrent?.bitfield || !Array.isArray(torrent.pieces) || !file) {
    return 0;
  }
  const pieceLength = torrent.pieceLength;
  const range = piecesOf({ fileOffset: file.offset, byteStart: 0, byteEnd: file.length - 1, pieceLength });
  if (!range) {
    return 0;
  }
  let downloaded = 0;
  for (let index = range.from; index <= range.to; index += 1) {
    const span = pieceSpanInFile({ index, fileOffset: file.offset, fileLength: file.length, pieceLength });
    if (!span) {
      continue;
    }
    const len = index === torrent.pieces.length - 1 ? torrent.lastPieceLength : pieceLength;
    const foreign = len - (span.end - span.start);
    downloaded += Math.max(0, pieceDownloadedBytes(torrent, index) - foreign);
  }
  return downloaded;
}

/**
 * Where each part of a file lives, as the piece store reports it.
 *
 * Half-open ranges relative to the file, neighbours at the same location
 * merged. Residence is the store's answer and only that: a piece the store
 * does not report is "missing" whatever the library bitfield says, the same
 * rule `worker/held-bytes.js` states for what is held. Download progress is a
 * different quantity and is counted from the bitfield (`pieceDownloadedBytes`).
 *
 * @param {import("webtorrent").Torrent} torrent
 * @param {{ offset: number, length?: number }} file
 * @returns {Array<{ start: number, end: number, location: string }>}
 */
export function residenceOf(torrent, file, pending) {
  const residence = [];
  const fileLength = typeof file.length === "number" ? file.length : 0;
  const pieceLength = torrent.pieceLength;
  const range = piecesOfHalfOpen({ fileOffset: file.offset, byteStart: 0, byteEnd: fileLength, pieceLength });
  if (!range) {
    return residence;
  }
  const store = pieceStoreOf(torrent);
  for (let index = range.from; index <= range.to; index += 1) {
    const span = pieceSpanInFile({ index, fileOffset: file.offset, fileLength, pieceLength });
    if (!span) {
      continue;
    }
    const location = pending?.(index) ? "writing" : (store?.locationOf?.(index) ?? "missing");
    const previous = residence.at(-1);
    if (previous?.location === location && previous.end === span.start) previous.end = span.end;
    else residence.push({ start: span.start, end: span.end, location });
  }
  return residence;
}

/**
 * Shared WebTorrent pool.
 *
 * Torrents are loaded on demand and cached indefinitely (the pool has no
 * eviction policy — callers are responsible for keeping the set small).
 * File-level piece selection is tracked through a reference-count map so
 * that only files with at least one active stream cause downloading.
 */
/**
 * Split a `host` or `host:port` bootstrap entry.
 *
 * @param {unknown} entry
 * @returns {{ host: string, port: number } | null} Null for anything that is
 *   not a usable entry, so a typo drops one node instead of failing the client.
 */
export function parseBootstrapEntry(entry) {
  if (typeof entry !== "string") {
    return null;
  }
  const trimmed = entry.trim();
  if (trimmed.length === 0) {
    return null;
  }
  const colon = trimmed.lastIndexOf(":");
  if (colon < 0) {
    return { host: trimmed, port: 6881 };
  }
  const host = trimmed.slice(0, colon);
  const port = Number(trimmed.slice(colon + 1));
  if (host.length === 0 || !Number.isInteger(port) || port <= 0 || port > 65535) {
    return null;
  }
  return { host, port };
}

/**
 * Turn bootstrap names into `address:port` entries, keeping only IPv4.
 *
 * Why the resolution happens here rather than being left to the library: the
 * DHT's socket is IPv4, and a name that resolves to IPv6 first is silently
 * unreachable through it — which is how a live bootstrap node came to look
 * dead on this host. See {@link DHT_BOOTSTRAP_NAMES}.
 *
 * Best-effort by construction. A name that does not resolve is dropped and
 * said; if none resolve the caller gets an empty list and the library keeps its
 * own defaults, which is no worse than before.
 *
 * @param {string[]} [names]
 * @param {number} [timeoutMs] - How long one name may take before it is
 *   treated as unresolvable.
 * @returns {Promise<string[]>}
 */
export async function resolveDhtBootstrap(names = DHT_BOOTSTRAP_NAMES, timeoutMs = DHT_RESOLVE_TIMEOUT_MS) {
  const entries = names.map(parseBootstrapEntry).filter((entry) => entry !== null);
  const resolved = [];
  const failed = [];
  await Promise.all(
    entries.map(async ({ host, port }) => {
      try {
        // Capped, because this is awaited before the torrent client exists and
        // therefore before this thread will answer anything. `dns.resolve4`
        // talks to the host's resolver with c-ares' own defaults — about five
        // seconds times four tries — so a black-holing resolver would hold the
        // whole worker for twenty seconds with nothing said. A name that does
        // not answer inside the cap is treated exactly like one that fails:
        // dropped, named, and the rest of the list stands.
        const addresses = await Promise.race([
          dns.resolve4(host),
          new Promise((_resolve, reject) => {
            const timer = setTimeout(() => reject(new Error("timed out")), timeoutMs);
            timer.unref?.();
          })
        ]);
        for (const address of addresses) {
          resolved.push(`${address}:${port}`);
        }
      } catch {
        failed.push(`${host}:${port}`);
      }
    })
  );
  if (failed.length > 0) {
    logger.warn(`torrent-pool: DHT bootstrap names that do not resolve to IPv4: ${failed.join(", ")}`);
  }
  return resolved;
}

/**
 * How many nodes the client's DHT knows, or null when it has no DHT at all.
 *
 * @param {{ dht?: { nodes?: { toArray?: () => unknown[] } } }} client
 * @returns {number | null}
 */
export function dhtNodeCount(client) {
  const nodes = client?.dht?.nodes;
  if (!nodes || typeof nodes.toArray !== "function") {
    return null;
  }
  try {
    return nodes.toArray().length;
  } catch {
    return null;
  }
}

// The last shape said out loud per torrent, so an unchanged one is not
// repeated. Held here rather than on the pool because `applyPriorityMap`
// reads nothing but its arguments — which is what lets it be exercised
// without building a pool, a torrent client or a thread.
const lastMapSaid = new WeakMap();

/**
 * Take back what the priority map had stated for one file, from a band onwards.
 *
 * Every band of a map is a claimant of its own, numbered, so a map that has
 * shrunk — or emptied — is applied by withdrawing the numbers it no longer
 * reaches. Written once because both callers need exactly it: the ordinary
 * application, where the count is how many bands there now are, and a file
 * nobody wants any more, where it is none.
 *
 * A function of a torrent rather than of the pool, like `leaveSwarm` beside it:
 * it needs nothing the pool holds, and it can be exercised without building one.
 *
 * @param {object} torrent
 * @param {number} fileIndex
 * @param {number} [keepBelow] - Bands numbered below this are left alone.
 * @returns {number} How many were withdrawn.
 */
function withdrawPriorityMap(torrent, fileIndex, keepBelow = 0) {
  const { register } = demandFor(torrent);
  const prefix = `${MAP_CLAIMANT}:${fileIndex}:`;
  let withdrawn = 0;
  for (const window of register.windows()) {
    const claimant = String(window.claimant);
    if (!claimant.startsWith(prefix)) {
      continue;
    }
    const index = Number(claimant.split(":").pop());
    if (!(index < keepBelow)) {
      register.withdraw(claimant);
      withdrawn += 1;
    }
  }
  if (withdrawn > 0 && keepBelow === 0) {
    // Said, because it is the one statement that cannot be read from what
    // follows it: nothing further is stated about this file, so from here on
    // silence is exactly what it looks like.
    logger.info(
      `torrent-pool: [${String(torrent?.infoHash ?? "?").slice(0, 8)}] nobody wants file ${fileIndex} ` +
      `any more — ${withdrawn} band(s) of the map withdrawn`
    );
  }
  return withdrawn;
}

/**
 * IS ANYTHING WANTED OF THIS TORRENT — the one question asked about a torrent's
 * life, and it is answered by what has been stated, never by counting who is
 * reading.
 *
 * Everything that wants bytes says so in the register: the priority map for
 * every file somebody is watching, the ends of a file that is open, the
 * background fill, and a read that is stopped on a piece. So "nothing is
 * stated" is the whole of "nobody wants this", and it becomes true exactly when
 * the last viewer leaves — because that is when the map is published with
 * nothing in it.
 *
 * **A torrent that cannot yet be stated about is wanted.** Until its metadata
 * arrives it has no files, so nothing can name a byte of it, and it is being
 * fetched precisely because somebody asked for it. Judged by the register alone
 * it would look abandoned three seconds after it was added, which is the
 * failure of 2.83.1 exactly.
 *
 * @param {object} torrent
 * @returns {boolean}
 */
export function isWanted(torrent) {
  if (!torrent || torrent.destroyed) {
    return false;
  }
  if (!Array.isArray(torrent.files) || torrent.files.length === 0) {
    return true;
  }
  return demandFor(torrent).register.size > 0;
}

/**
 * WHAT TO DO ABOUT A TORRENT'S SWARM, from the two facts that decide it.
 *
 * Separated from the doing because this is the rule that has failed twice in
 * the field, and a rule that can only be exercised by building a pool with a
 * live WebTorrent client is a rule nothing checks. Both failures are cases of
 * it: 2.83.1 let a swarm go for a torrent that had never been wanted, and the
 * version before that never let one go at all.
 *
 * @param {{ wanted: boolean, everWanted: boolean }} facts
 * @returns {{ swarm: "take" | "let go" | "leave alone", onTheClock: boolean }}
 *   What to do with the swarm, and whether the idle clock should be running.
 */
export function swarmDecisionFor({ wanted, everWanted }) {
  if (wanted) {
    return { swarm: "take", onTheClock: false };
  }
  return { swarm: everWanted ? "let go" : "leave alone", onTheClock: true };
}

export class TorrentPool {
  /**
   * Adds whose torrent is not ready yet, by the key of `torrents`. Everyone who
   * asks for the source meanwhile gets the one `promise`; `torrent` is what it
   * waits for now, and a `.torrent` file puts its own in place of a link's.
   *
   * @type {Map<string, { promise: Promise<import("webtorrent").Torrent>, resolve: Function, reject: Function,
   *   torrent: import("webtorrent").Torrent | null, fromFile: boolean }>}
   */
  #pending = new Map();

  /**
   * Pending idle-removal timers, keyed by torrent object. A torrent with zero
   * file refcount is scheduled for removal; re-acquiring it cancels the timer.
   *
   * @type {Map<import("webtorrent").Torrent, ReturnType<typeof setTimeout>>}
   */
  #idleTimers = new Map();

  /**
   * Last time each torrent was acquired or fetched, for LRU eviction under
   * the disk cap.
   *
   * @type {Map<import("webtorrent").Torrent, number>}
   */
  #lastAccess = new Map();

  /** When each torrent's download first fell below the stall threshold. */
  #stallSince = new Map();
  /** The first-class line last said. */
  #firstClassSaid = "";
  /** When each torrent's stall was last reported, so it is not repeated hotly. */
  #stallReportedAt = new Map();

  /**
   * Edge prefetches currently running, keyed by infoHash and file index, so two
   * callers asking at the same time share one.
   *
   * @type {Map<string, Promise<void>>}
   */

  /** Memory budget per torrent for resident pieces; undefined = store default. */
  #memoryBytes;

  /** For the web addresses of every torrent: connections only to public addresses. */
  #publicFetch = createPublicFetch();

  /** For the descriptions that arrive from web servers, of all torrents together. */
  #descriptionRoom;

  /** Current client-wide upload limit in bytes/sec (adaptive). -1 = not yet set. */
  #uploadLimit = -1;

  /** Periodic adaptive-upload adjustment timer. */
  #uploadAdjustTimer = null;

  /** One-shot timer that reports the size of the DHT's routing table. */
  #dhtReportTimer = null;

  /**
   * The last announce answer per torrent — what the TRACKER says the swarm
   * holds, as opposed to what we have managed to connect to. Kept because the
   * two disagreeing is the whole diagnosis: five seeders offered and none
   * connected is a connectivity fault, and nobody offered is a supply fault.
   *
   * Kept PER TRACKER, because each answers for itself and the most recent
   * answer is not the most informed one.
   *
   * @type {WeakMap<import("webtorrent").Torrent, Map<string, { seeders: number | null, leechers: number | null, at: number }>>}
   */
  #lastAnnounceByTorrent = new WeakMap();

  /**
   * When each torrent was added, and when its first peer connected.
   *
   * @type {WeakMap<import("webtorrent").Torrent, { addedAt: number, addedAtMonotonic: number, firstPeerAt: number | null,
   *   firstPeerAtMonotonic: number | null, metadataWaitStartedAt: number | null }>}
   */
  #swarmTimingByTorrent = new WeakMap();
  #waitTraceByTorrent = new WeakMap();
  #waitTraceHooks = new WeakSet();

  /**
   * Sources every file of which this proxy holds whole.
   *
   * A torrent added again for one of these has nothing to fetch and nothing to
   * check: what it would verify was written out of pieces this client had
   * already hashed, and the file's size was checked against what the torrent
   * says. So it is added with verification skipped — otherwise a viewer
   * returning to a film waits for a gigabyte and a half to be hashed to learn
   * what we wrote down.
   *
   * @type {Set<string>}
   */
  #wholeSources = new Set();

  /** How many claims this pool has withdrawn, over its whole life. */
  #claimsWithdrawn = 0;

  /**
   * Say that every file of a source is held whole.
   *
   * @param {string} sourceKey
   * @returns {void}
   */
  addWholeSource(sourceKey) {
    this.#wholeSources.add(String(sourceKey));
  }

  /**
   * Anything else every store of this pool is built with.
   *
   * Today: where a piece can be had when neither of the store's own tiers has
   * it — the files this proxy has assembled. Given to the pool rather than
   * discovered by the store, which knows nothing about files.
   *
   * @type {object}
   */
  #storeExtras = {};

  /**
   * Say where a piece can be had when the store has neither a resident nor a
   * spilled copy.
   *
   * @param {object} extras
   * @returns {void}
   */
  buildStoresWith(extras) {
    this.#storeExtras = extras && typeof extras === "object" ? extras : {};
  }

  /**
   * Everything a store of this pool is built with, in ONE place.
   *
   * There were once two `client.add` sites, each with its own literal, and a
   * store built by the second was missing whatever the first had gained. That is
   * how a store came to exist without the whole-file reader it needs.
   *
   * @returns {object}
   */
  #storeOptions() {
    return {
      memoryBytes: this.#memoryBytes,
      ...this.#storeExtras,
      // WIRED BY THE POOL ITSELF, not handed in: withdrawing the claim needs
      // only a torrent, and this class is the one that owns them. Last, so a
      // caller's extras cannot displace the one thing that keeps the library's
      // completion bitfield in step with the bytes.
      onPieceGone: (what) => this.withdrawPieceClaim(what)
    };
  }

  /**
   * Withdraw the claim that this proxy has a piece, because the store that held
   * it no longer can produce it.
   *
   * **Whose job this is.** The store owns the bytes and therefore owns the fact;
   * the library keeps a second copy of that fact in its completion bitfield, and
   * this pool is the only thing here that owns a torrent, so reconciling the two
   * is this class's and nothing else's. The store announces and does not know
   * who listens.
   *
   * **What it costs.** The piece is re-created as incomplete, so the next read
   * that wants it waits for a download instead of failing. Field 2026-09-12,
   * which is what this is for: 565 spilled pieces were dropped behind the read
   * heads — correctly, they were behind every reader — the bitfield went on
   * saying they were verified, the encoder restarted and re-opened its input at
   * byte 0, and `Piece 0 is verified but absent from the store` then answered
   * every read for 92 minutes. Nothing re-downloaded it, because the library
   * does not fetch what it believes it owns.
   *
   * **What it deliberately does not do.** The library’s unverify operation can also re-select
   * the piece, and does not here: every torrent is added with `deselect: true`,
   * which sets the library’s initial deselection mode and makes it skip that
   * call. The download set has one owner — `SwarmSelection`, from the priority
   * map — and a piece withdrawn here is fetched again when a read states it,
   * which is the same statement every other piece waits on.
   *
   * @param {object} what
   * @param {number} what.index
   * @param {object[]} what.files - The store's own, from which the torrent that
   *   owns them is found; the store has no idea what a torrent is.
   * @returns {void}
   */
  withdrawPieceClaim({ index, files }) {
    const torrent = torrentOfFile(files?.[0]);
    if (torrent && !torrent.destroyed) this.observeResidency?.(torrent, index, "withdrawn");
    const outcome = withdrawClaim({
      index,
      files,
      logger
    });
    if (outcome === "withdrawn") {
      this.#claimsWithdrawn += 1;
    }
  }

  /** The chunk store class every torrent is built with. @type {Function} */
  #pieceStore;

  get claimsWithdrawn() {
    return this.#claimsWithdrawn;
  }

  /**
   * @param {object} params
   * @param {number} [params.memoryBytes]
   * @param {string[]} [params.dhtBootstrap]
   * @param {Function} params.pieceStore - The chunk store WebTorrent builds per
   *   torrent: the storage component's implementation, handed in where the
   *   thread is assembled.
   */
  constructor({ memoryBytes, dhtBootstrap, pieceStore, freeBytes, heapBytes } = {}) {
    if (typeof pieceStore !== "function") {
      throw new TypeError("TorrentPool needs the piece store to build torrents with");
    }
    this.#pieceStore = pieceStore;
    this.#descriptionRoom = new DescriptionRoom({ freeBytes, heapBytes });
    this.#memoryBytes = Number.isFinite(memoryBytes) && memoryBytes > 0 ? memoryBytes : undefined;

    // Sweep orphaned torrent data left by a previous hard kill (no graceful
    // shutdown ran, so destroyAll never cleaned the store). Safe here: no
    // torrents are loaded yet at construction. Best-effort, synchronous so it
    // completes before the client starts writing.
    try {
      rmSync(WEBTORRENT_STORE_ROOT, { recursive: true, force: true });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      logger.warn(`torrent-pool: could not sweep orphaned store at startup: ${message}`);
    }

    const bootstrap = Array.isArray(dhtBootstrap) ? dhtBootstrap.filter(Boolean) : [];
    if (bootstrap.length > 0) {
      logger.info(`torrent-pool: DHT bootstrap nodes: ${bootstrap.join(", ")}`);
    } else {
      logger.warn("torrent-pool: no DHT bootstrap nodes resolved; the library's own list is all there is");
    }
    boundMessages(wireClass(), (refused) => logger.warn(describeRefusedMessage(refused)),
      (unread) => logger.warn(describeUnreadHandshake(unread)));
    /** @type {import("webtorrent").WebTorrent} */
    this.client = new WebTorrent(bootstrap.length > 0 ? { dht: { bootstrap } } : undefined);
    // A bootstrap list rots, and it rots silently: the one the library ships
    // had two dead entries and a third that could not be reached by name, and
    // nothing said so for as long as that was true. Say it once, late enough
    // that a slow bootstrap is not mistaken for a dead one.
    this.#dhtReportTimer = setTimeout(() => {
      const nodes = dhtNodeCount(this.client);
      if (nodes === null) {
        return;
      }
      if (nodes === 0) {
        logger.warn(
          "torrent-pool: the DHT knows no nodes a minute after start — its bootstrap list is not " +
          "answering, so a torrent has only its trackers to find peers with"
        );
        return;
      }
      logger.info(`torrent-pool: the DHT knows ${nodes} nodes`);
    }, DHT_EMPTY_REPORT_MS);
    this.#dhtReportTimer.unref?.();

    /**
     * Active torrents keyed by `"${sourceType}:${sha1(source)}"`.
     *
     * @type {Map<string, import("webtorrent").Torrent>}
     */
    this.torrents = new Map();

    /**
     * Per-torrent file usage reference counts.
     * Maps torrent object → (fileIndex → refCount).
     *
     * @type {WeakMap<import("webtorrent").Torrent, Map<number, number>>}
     */

    this.client.on("error", (error) => {
      logger.error(`WebTorrent client error: ${error.message}`);
    });
    this.client.on("warning", (warning) => {
      logger.warn(`torrent-pool: client warning: ${formatWarning(warning)}`);
    });

    // Adaptive upload: start with seeding OFF (nothing is being watched yet),
    // then let the periodic adjuster raise it to the floor while a reader is
    // active and to the boost when download is choke-starved. WebTorrent's
    // default is unlimited upload, which we explicitly do NOT want.
    if (typeof this.client.throttleUpload === "function") {
      this.client.throttleUpload(0);
      this.#uploadLimit = 0;
    }
    this.#uploadAdjustTimer = setInterval(() => this.#adjustUploadLimit(), UPLOAD_ADJUST_INTERVAL_MS);
    this.#uploadAdjustTimer.unref?.();
  }

  /**
   * Re-evaluate and apply the client-wide upload limit from current swarm state
   * (see {@link decideUploadLimit}). Runs on a timer; only calls into WebTorrent
   * when the target changes, and logs each change for field tuning.
   *
   * @returns {void}
   */
  /**
   * Note that a torrent needs data now, and act on it immediately.
   *
   * `hurryUntil` is read by {@link decideUploadLimit}; the re-evaluation is
   * what makes it take effect at once, because the adjuster otherwise runs on a
   * 5 s timer and the whole hurry is only 25 s long.
   *
   * @param {import("webtorrent").Torrent} torrent
   * @param {string} why - For the log line, so the two causes are told apart.
   * @returns {void}
   */
  #markHurry(torrent, why) {
    if (!torrent) {
      return;
    }
    const until = Date.now() + UPLOAD_HURRY_MS;
    if ((torrent.hurryUntil ?? 0) >= until - 1_000) {
      return;
    }
    torrent.hurryUntil = until;
    logger.info(
      // `?? "?"` because one caller is the moment of adding, and `client.add`
      // returns before the torrent id has been parsed — without it the line
      // printed the first eight characters of the word "undefined".
      `torrent-pool: [${String(torrent.infoHash ?? "?").slice(0, 8)}] uploading generously for ` +
        `${Math.round(UPLOAD_HURRY_MS / 1000)}s — ${why}`
    );
    this.#adjustUploadLimit();
  }

  /**
   * Say when a torrent that somebody is reading has stopped downloading.
   *
   * Field 2026-08-05: a session died 32 minutes in because the download fell to
   * **1 KB/s for five minutes** with 186 peer connections open and trackers
   * reporting ~300 seeders, on a torrent that was not finished. ffmpeg then ran
   * out of input and reported itself complete at segment 188 of 624. Not one
   * line of the log said anything was wrong — the collapse had to be recovered
   * afterwards by hand from three unrelated counters.
   *
   * So the stall reports itself, and it reports whether the swarm was asked for
   * anything (pieces selected and still missing, blocks in flight) or was asked
   * and did not answer (peer holders and outstanding requests for each missing
   * first-class piece, plus how many peers are choking us).
   *
   * @returns {void}
   */
  /**
   * The reader windows of a torrent, and whether any of them still wants
   * something. Two questions with one answer, because both callers below need
   * exactly this: the background fill may only run when nothing is wanted, and
   * a download sitting at zero is only worth warning about when something is.
   *
   * @param {import("webtorrent").Torrent} torrent
   * @returns {{ ranges: Array<{ from: number, to: number }>, missing: boolean }}
   */
  #readerDemand(torrent) {
    const store = pieceStoreOf(torrent);
    const ranges = typeof store?.protectedRanges === "function" ? store.protectedRanges() : [];
    let missing = false;
    for (const range of ranges) {
      for (let index = range.from; index <= range.to; index += 1) {
        if (!torrent.bitfield?.get(index)) {
          missing = true;
          break;
        }
      }
      if (missing) {
        break;
      }
    }
    return { ranges, missing };
  }

  /**
   * Take the priority map for one file and state what to fetch from it.
   *
   * THE MAP IS THE ONLY SOURCE. What used to state demand here was the reads
   * themselves: every read declared a window around its own head, so fifteen
   * reads declared fifteen windows on a piece store that holds sixteen pieces —
   * half of all evictions then took a piece a reader had said it wanted, two
   * thirds of reads came back from disk, and the bytes handed out stopped being
   * the file's (field 2026-09-05).
   *
   * Seconds become bytes here, because this is the side that knows how the file
   * is laid out. The map never learns about bytes and the viewer never appears.
   *
   * @param {object} torrent
   * @param {number} fileIndex
   * @param {{ from: number, to: number, priority: number }[]} zones - Seconds of
   *   film against a number, highest first in urgency.
   * @param {number} durationSeconds
   */
  /**
   * How fast every torrent may download in all: the share of the processor
   * the encoders leave (`storage/processor-share.js`, torrent-tv/meta#178).
   * Within it the swarm is asked for what the priority map puts first.
   *
   * @param {number | null} bytesPerSecond - Infinity or null for no limit.
   * @param {string} [because]
   */
  setDownloadRate(bytesPerSecond, because = "") {
    if (!this.client || this.client.destroyed || typeof this.client.throttleDownload !== "function") return;
    const rate = Number.isFinite(bytesPerSecond) ? Math.max(1, Math.round(bytesPerSecond)) : -1;
    if (rate === this.#downloadLimit) return;
    // One block per slice, so a lower limit cannot fail a slice already waiting (download/throttle.js).
    applyDownloadRate(this.client, rate);
    // Said when the limit is set or lifted, and when it moves by a factor of
    // two either way — the scale on which a limit changes what the swarm gives.
    const scale = rate < 0 ? null : Math.round(Math.log2(rate));
    if (scale !== this.#downloadLimitScale) {
      this.#downloadLimitScale = scale;
      logger.info(`torrent-pool: download limit -> ${rate < 0 ? "none" : `${Math.round(rate / 1024)} KB/s`}${because ? ` (${because})` : ""}`);
    }
    this.#downloadLimit = rate;
  }

  /** The download limit in force, -1 for none. */
  #downloadLimit = -1;

  /** The power of two the last limit said was nearest, null for none. */
  #downloadLimitScale = null;

  /**
   * Hold back, or let go, what every torrent downloads speculatively: the
   * film's tail and the gap behind a seek (`download/registry.js`
   * `holdSpeculative`, torrent-tv/meta#180). Said when it changes.
   *
   * @param {boolean} held
   * @param {string} [because]
   */
  setSpeculativeHold(held, because = "") {
    if (!holdSpeculative(held)) return;
    logger.info(`torrent-pool: speculative download ${held === true ? "held" : "let go"}${because ? ` (${because})` : ""}`);
    reconcileAll();
  }

  applyPriorityMap(torrent, fileIndex, zones, durationSeconds) {
    // A MAP WITH NOTHING IN IT IS A STATEMENT, and it is answered before
    // anything else is looked at. It says nobody wants any of this file, and
    // that is true whatever the file's length is or whether the torrent still
    // holds a list — so making it wait on either would be making the departure
    // depend on facts that are gone by the time it is said.
    if (Array.isArray(zones) && zones.length === 0) {
      withdrawPriorityMap(torrent, fileIndex);
      reconcileAll();
      // The ends of the file go with it. They are kept for as long as the file
      // is open, and this is what says it is not.
      // And this may have been the last thing anybody wanted of this torrent.
      // Optional because these two are functions of a torrent and are exercised
      // as such; called on the pool, the pool also acts on what they said.
      this?.followTheDemand?.(torrent);
      return;
    }
    const file = Array.isArray(torrent?.files) ? torrent.files[fileIndex] : null;
    const length = Number(file?.length);
    const duration = Number(durationSeconds);
    if (!file || !(length > 0) || !Array.isArray(zones)) {
      return;
    }
    const { register } = demandFor(torrent);
    // Highest number first, so the stretch a viewer reaches soonest is stated
    // first and the rest fall in behind it.
    const ordered = [...zones]
      .filter((zone) => Number.isSafeInteger(zone?.byteStart) && Number.isSafeInteger(zone?.byteEnd) &&
        zone.byteStart >= 0 && zone.byteEnd >= zone.byteStart && zone.byteStart < length)
      .sort((left, right) => (right.priority ?? 0) - (left.priority ?? 0));
    // Which level each zone is stated at: `map-zones.js`, where the main thread
    // reads the same rule before it sends a map.
    const levelOf = levelOfMapZone;
    ordered.forEach((zone, index) => {
      // Only ranges declared by the container index or metadata read are wanted.
      const byteStart = zone.byteStart;
      const byteEnd = Math.min(length - 1, zone.byteEnd);
      if (byteEnd < byteStart) {
        return;
      }
      register.state({
        claimant: `${MAP_CLAIMANT}:${fileIndex}:${index}`,
        fileIndex,
        byteStart,
        byteEnd,
        urgency: levelOf(zone),
        priority: priorityOfMapZone(zone),
        order: Number.isSafeInteger(zone.order) && zone.order >= 0 ? zone.order : 0,
        deadlineAt: deadlineOfMapZone(zone),
        requestId: zone.requestId ?? `${torrent.infoHash}:${fileIndex}:map`
      });
    });
    // Bands the map no longer has: a viewer moved on, and what they had wanted
    // is not wanted by anybody now.
    withdrawPriorityMap(torrent, fileIndex, ordered.length);
    // THE SWARM IS TOLD WHEN THE MAP IS APPLIED, not at the next piece verified
    // or the pool's timer: on Home Assistant a seek's map was applied and the
    // swarm went on fetching the old first class for 1.16 s, until the next
    // piece happened to be verified (r34, torrent-tv/meta#178).
    reconcileAll();
    // And a new map may make other pieces the ones somebody waits for.
    tailRepeats.get(torrent)?.poke();
    // WHAT THE SWARM WAS ACTUALLY TOLD, said on change and never on a timer.
    // The map was applied in silence: that it had been BUILT was visible in the
    // encoding's own line, and that the download had received it was visible
    // nowhere at all — so "is the map reaching the swarm" could only be taken
    // on trust. Field 2026-09-08: not one line about it in a whole session.
    //
    // Per LEVEL rather than per zone, because the register has five levels and
    // the map has as many bands as the film needs; the fit between them is the
    // one thing here that could be wrong, and this is what shows it. Megabytes,
    // because that is what a swarm delivers.
    const byLevel = new Map();
    for (const zone of ordered) {
      const level = levelOf(zone);
      const byteCount = Math.max(0, Math.min(length - 1, zone.byteEnd) - zone.byteStart + 1);
      const held = byLevel.get(level) ?? { zones: 0, bytes: 0 };
      held.zones += 1;
      held.bytes += byteCount;
      byLevel.set(level, held);
    }
    const shape = [...byLevel.entries()]
      .sort((left, right) => right[0] - left[0])
      .map(([level, held]) => `${urgencyName(level)} ${held.zones} zone(s) ${megabytes(held.bytes)}`)
      .join(", ");
    // Something is wanted of this torrent, which may be news: a map published
    // for a file of a torrent whose swarm was let go is what takes it back.
    this?.followTheDemand?.(torrent);
    const said = `${fileIndex}:${shape}`;
    if (lastMapSaid.get(torrent) !== said) {
      lastMapSaid.set(torrent, said);
      logger.info(
        `torrent-pool: the swarm is told, for "${file.name}": ${shape || "nothing"} ` +
        `(${ordered.length} band(s) of the map, over ${Math.round(duration)}s of film)`
      );
    }
  }

  #reportStalledDownloads() {
    const now = Date.now();
    for (const torrent of this.torrents.values()) {
      if (!isWanted(torrent) || torrent?.done === true) {
        continue;
      }
      const speed = typeof torrent.downloadSpeed === "number" ? torrent.downloadSpeed : 0;
      if (speed >= STALL_SPEED_BYTES) {
        this.#stallSince.delete(torrent);
        continue;
      }
      // Nothing is being downloaded because nothing is wanted: every reader has
      // all the pieces of its window. That is the encoder being held back, not
      // a fault, and it warned all through a healthy session on 2026-08-06 —
      // 65.3% of the file present, the encoder 134-159 s ahead, its window
      // complete. A warning that fires when everything is right teaches the
      // reader to ignore it.
      if (!this.#readerDemand(torrent).missing) {
        this.#stallSince.delete(torrent);
        continue;
      }
      const since = this.#stallSince.get(torrent) ?? now;
      this.#stallSince.set(torrent, since);
      if (now - since < STALL_REPORT_AFTER_MS) {
        continue;
      }
      const lastReport = this.#stallReportedAt.get(torrent) ?? 0;
      if (now - lastReport < STALL_REPORT_INTERVAL_MS) {
        continue;
      }
      this.#stallReportedAt.set(torrent, now);
      logger.warn(
        `torrent-pool: [${String(torrent.infoHash).slice(0, 8)}] download stalled at ` +
        `${Math.round(speed / 1024)}KB/s for ${Math.round((now - since) / 1000)}s — ` +
        describeSwarmDemand(torrent)
      );
    }
  }

  #adjustUploadLimit() {
    if (!this.client || this.client.destroyed || typeof this.client.throttleUpload !== "function") {
      return;
    }
    const active = torrentsForUploadPolicy(this.torrents.values(), Date.now());
    // The one place the swarm is told anything: it reads what everybody has
    // stated and works out for itself what to ask for, including whether the
    // speculative levels may be stated at all — which is a question about every
    // torrent at once, because they share the link.
    reconcileAll();
    // What is fetched FIRST, said on change: everything else waits for a wire
    // with nothing first-class left to take (torrent-tv/meta#151).
    const firstClass = firstClassStatement();
    if (firstClass !== this.#firstClassSaid) {
      this.#firstClassSaid = firstClass;
      logger.info(`download: first class ${firstClass}`);
    }
    for (const torrent of this.torrents.values()) {
      if (!isWanted(torrent) || torrent?.done === true) {
        continue;
      }
      this.followTheDemand(torrent);
    }
    this.#reportStalledDownloads();
    const { bytesPerSec, reason } = decideUploadLimit(active);
    if (bytesPerSec === this.#uploadLimit) {
      return;
    }
    this.#uploadLimit = bytesPerSec;
    this.client.throttleUpload(bytesPerSec);
    logger.info(`torrent-pool: upload limit -> ${Math.round(bytesPerSec / 1024)} KB/s (${reason})`);
  }

  /**
   * Attach peer-discovery diagnostics to a freshly added torrent: tracker
   * announce results (seeders/leechers per announce) and torrent-level
   * warnings (tracker rejections/errors surface here). Without these a
   * zero-peer torrent gives no clue WHY it has no peers.
   *
   * @param {import("webtorrent").Torrent} torrent
   * @returns {void}
   */
  observeWork(torrent, context) {
    sourceWorkByTorrent.set(torrent, context);
    this.#attachSwarmDiagnostics(torrent);
  }

  observeResidency(torrent, piece, phase) {
    const context = sourceWorkByTorrent.get(torrent);
    if (!context?.active() || torrent.destroyed) return;
    const store = pieceStoreOf(torrent);
    if (phase === "readable" && (!isReadableLocation(store?.locationOf?.(piece)) || pendingPieceWrites(store)?.(piece))) return;
    const length = Math.min(torrent.length, pieceEnd(piece, torrent.pieceLength)) - pieceStart(piece, torrent.pieceLength);
    if (!(length > 0)) return;
    const work = context.work("W9", "piece-residence");
    if (!work) return;
    linkDownloadDemands(torrent, work, piece, 0, length);
    work.range(phase, "piece", piece, 0, length);
    for (const { fileIndex, start, end } of bytesOfPiece(torrent, piece)) work.range(phase, "file", fileIndex, start, end + 1);
    work.end();
  }

  observedResidence(torrent, file, stats) {
    const pending = pendingPieceWrites(pieceStoreOf(torrent));
    return pending ? residenceOf(torrent, file, pending) : stats?.residence;
  }

  #attachSwarmDiagnostics(torrent, waitTrace = null, skipVerify = false) {
    if (waitTrace?.openingTrace && !openingSwarms.has(torrent)) {
      const opening = openingSwarm(torrent, waitTrace);
      openingSwarms.set(torrent, opening);
      if (skipVerify) opening.skipVerification();
      observeStartupVerification(torrent, () => opening.verification());
      torrent.on("metadata", opening.metadata);
      torrent.on("wire", opening.wire);
      torrent.once("ready", opening.ready);
    }
    if (waitTrace?.trace === true && typeof waitTrace.sourceKey === "string") {
      this.#waitTraceByTorrent.set(torrent, waitTrace);
    }
    if (waitTrace?.active?.()) sourceWorkByTorrent.set(torrent, waitTrace);
    const alreadyTracked = this.#swarmTimingByTorrent.has(torrent);
    if (!alreadyTracked) {
      this.#swarmTimingByTorrent.set(torrent, { addedAt: Date.now(), addedAtMonotonic: performance.now(),
        firstPeerAt: null, firstPeerAtMonotonic: null, peerWaitStartedAt: null, metadataWaitStartedAt: null });
    }
    const trace = (process, phase, fields = {}) => {
      const context = this.#waitTraceByTorrent.get(torrent);
      if (context?.trace === true) return context.emitWaitTrace?.(context.sourceKey, process, phase, fields);
    };
    if (sourceWorkByTorrent.has(torrent)) {
      let verification = downloadVerification.get(torrent);
      if (!verification) {
        verification = observeDownloadVerification(torrent, (piece, length, attempt) => {
          const work = sourceWorkByTorrent.get(torrent)?.work("W8", "piece-verification");
          if (!work) return;
          if (work.source !== attempt.source) {
            work.gap?.();
            work.end("failed", "missing-identity");
            return;
          }
          linkDownloadDemands(torrent, work, piece, 0, length);
          work.relate("predecessor", attempt);
          work.range("verified", "piece", piece, 0, length);
          work.end();
        });
        downloadVerification.set(torrent, verification);
      }
      // WebTorrent installs its outer store while handling metadata. Revisit
      // the seam once ready (and on a typed subscription to a ready torrent).
      verification.attach(torrent.store);
    }
    if (this.#waitTraceByTorrent.has(torrent) || sourceWorkByTorrent.has(torrent)) {
      tracePieceStorePut(pieceStoreOf(torrent), (process, phase, fields) => {
        trace(process, phase, fields);
        if (phase !== "begin") return;
        const work = sourceWorkByTorrent.get(torrent)?.work("W9", "piece-store");
        if (work) linkDownloadDemands(torrent, work, fields.piece, 0, fields.bytes);
        return work;
      });
    }
    const pool = this;
    const traceCall = process => (original, discoveryOf) => function (...args) {
      const opening = openingSwarms.get(torrent);
      const finish = opening?.call(process);
      const previousDiscovery = finish && discoveryOf?.();
      const conclude = value => {
        const discovered = process !== "W2" || value === true || (!previousDiscovery && Boolean(discoveryOf?.()));
        finish?.(discovered ? "success" : "no-change", discovered ? undefined : "no-change");
      };
      const startedAt = performance.now();
      trace(process, "begin", { startedAt });
      try {
        const result = original.apply(this, args);
        const noteDiscoveryEnd = () => {
          if (process === "W2" && result !== false) {
            const timing = pool.#swarmTimingByTorrent.get(torrent);
            if (timing) noteSwarmDiscovery(timing, trace, performance.now());
          }
        };
        if (result && typeof result.then === "function") {
          return result.then(value => {
            noteDiscoveryEnd();
            conclude(value);
            const endedAt = performance.now();
            trace(process, "end", { startedAt, endedAt, durationMs: endedAt - startedAt, outcome: "resolved" });
            return value;
          }, error => {
            finish?.("failed");
            const endedAt = performance.now();
            trace(process, "end", { startedAt, endedAt, durationMs: endedAt - startedAt, outcome: "error",
              error: String(error?.message ?? error) });
            throw error;
          });
        }
        noteDiscoveryEnd();
        conclude(result);
        const endedAt = performance.now();
        trace(process, "end", { startedAt, endedAt, durationMs: endedAt - startedAt, outcome: "returned" });
        return result;
      } catch (error) {
        finish?.("failed");
        const endedAt = performance.now();
        trace(process, "end", { startedAt, endedAt, durationMs: endedAt - startedAt, outcome: "error",
          error: String(error?.message ?? error) });
        throw error;
      }
    };
    if ((waitTrace?.trace === true || waitTrace?.openingTrace) && !this.#waitTraceHooks.has(torrent)) {
      this.#waitTraceHooks.add(torrent);
      wrapStartDiscovery(torrent, traceCall("W2"));
      wrapOnStore(torrent, traceCall("W6"));
      wrapVerifyPieces(torrent, verify => function (callback, ...args) {
        const startedAt = performance.now();
        trace("W5", "begin", { startedAt });
        let finished = false;
        const finish = (outcome, fields = {}) => {
          if (finished) return;
          finished = true;
          const endedAt = performance.now();
          trace("W5", "end", { startedAt, endedAt, durationMs: endedAt - startedAt, outcome, ...fields });
        };
        try {
          return verify.call(this, (...results) => {
            const error = results[0];
            finish(error ? "error" : "verified", error ? { error: String(error?.message ?? error) } : {});
            callback?.(...results);
          }, ...args);
        } catch (error) {
          finish("error", { error: String(error?.message ?? error) });
          throw error;
        }
      });
      const timing = this.#swarmTimingByTorrent.get(torrent);
      if (timing) beginSwarmLifecycleTrace(timing, trace, Boolean(torrent.metadata));
      torrent.on("metadata", metadata => {
        const current = this.#swarmTimingByTorrent.get(torrent);
        if (current) noteSwarmMetadata(current, trace, metadata?.files?.length ?? null);
      });
      torrent.on("wire", wire => {
        trace("W3", "event", { peer: String(wire?.remoteAddress ?? "?") });
        const current = this.#swarmTimingByTorrent.get(torrent);
        if (current) noteSwarmPeer(current, trace, Boolean(torrent.metadata));
      });
    }
    // Attached ONCE per torrent. This is called again when the torrent is ready
    // and whenever it is asked for, and once ran in full each time: a
    // torrent with twelve connections and a first peer five minutes old had its
    // timing record reset, so it began reporting "no peer yet" and the next
    // connection printed "first peer connected after 0.3s" — a false statement
    // about a swarm that had been healthy for minutes. Trace hooks above are
    // installed separately and only for an explicitly traced source.
    if (alreadyTracked) {
      return;
    }
    // A torrent nobody has asked for yet does not exist: this is called the
    // moment one is added, which is the moment a viewer started waiting.
    this.#markHurry(torrent, "just added");
    // ONE name for a torrent, and it is the infohash. These lines used to be
    // labelled with the first eight characters of a sha1 of the SOURCE BYTES,
    // while the neighbouring lines used the infohash and the stats line used
    // the registry's own key — three different hashes of one film, in the same
    // second, none of them matching. Correlating a swarm across three lines
    // cost a guess every time. The infohash is the one identifier every side
    // of this system already shares.
    //
    // Read at the moment of PRINTING, not now. `client.add` returns before the
    // torrent id has been parsed — measured against the vendored 2.8.5, both a
    // magnet and a .torrent buffer have `infoHash === undefined` on the line
    // after `add` returns — so a label captured here would be the string "?"
    // for the whole life of the torrent, which is the same fault as three
    // different hashes with the hash removed.
    const label = () => String(torrent.infoHash ?? "?").slice(0, 8);
    torrent.on("download-request-cancelled", ({ piece, offset, length, reason, requestId }) => {
      logger.info(`download request=${requestId ?? `${torrent.infoHash ?? "unknown"}:${piece}:${offset}`} cancel bytes=${length} reason=${reason}`);
    });
    torrent.on("download-request-cancel-failed", ({ piece, offset, length, error }) => {
      logger.warn(`download request=${torrent.infoHash ?? "unknown"}:${piece}:${offset} cancel bytes=${length} failed: ${error}`);
    });
    // WHEN each piece arrived, which decides how far an encoder reading the
    // file can go before it meets a piece still missing (torrent-tv/meta#151),
    // and WHY it came when it did: when its first block was asked and how long
    // its blocks were in flight, and from whom (`piece-timing.js`). One line
    // per piece: a 2.3 GB film is 563.
    const timings = new PieceTimings();
    const waitTracePieceStarts = new Map();
    tailRepeats.set(torrent, new TailRepeat({ adapter: new WebTorrentTailRepeatAdapter(torrent),
      requiredPieces: () => demandFor(torrent).selection.requiredPieces(),
      logger: {
        info: line => logger.info(`download ${label()} ${line}`),
        warn: line => logger.warn(`download ${label()} ${line}`),
        error: line => logger.error(`download ${label()} ${line}`)
      }
    }));
    torrent.on("wire", (wire) => {
      // WebTorrent asks a wire for a block by calling `request` and states
      // nothing; a request the wire refuses (choked, closed) is not queued and
      // not counted.
      const peer = String(wire?.remoteAddress ?? "?");
      const installed = installWireRequestTiming(wire, (index, offset, length, askedAt) => {
        const work = sourceWorkByTorrent.get(torrent)?.work("W8", "swarm");
        if (timings.asked(index, offset, peer, askedAt)) {
          const startedAt = performance.now();
          waitTracePieceStarts.set(index, startedAt);
          trace("W8", "begin", { piece: index, startedAt, firstOffset: offset, blockLength: length });
        }
        if (!work) return;
        const attempt = work.job;
        linkDownloadDemands(torrent, work, index, offset, offset + length);
        work.range("requested", "piece", index, offset, offset + length, { attempt });
        work.member("join", "competing");
        const finish = (phase, bytes) => {
          if (phase === "arrived" && (!Number.isSafeInteger(bytes) || bytes <= 0 || bytes > length)) phase = "failed";
          const arrived = phase === "arrived";
          work.range(phase, "piece", index, offset, offset + (arrived ? bytes : length), { attempt });
          // Dispatch-to-delivery bounds the wait, not active link service.
          work.service("download", { reason: "not-measured" });
          work.member("leave", "competing");
          work.end(arrived ? "success" : phase);
          return arrived;
        };
        const verification = downloadVerification.get(torrent);
        if (verification) finish.deliver = (callback, owner, args) => verification.deliver(index, work, callback, owner, args);
        return finish;
      });
      if (!installed) return;
      wire.on("piece", (index, offset) => {
        timings.arrived(index, offset, peer, Date.now());
      });
    });
    torrent.on("verified", (piece) => {
      const pieceTiming = timings.verified(piece, Date.now());
      const startedAt = waitTracePieceStarts.get(piece);
      if (startedAt !== undefined) {
        waitTracePieceStarts.delete(piece);
        const endedAt = performance.now();
        trace("W8", "end", { piece, startedAt, endedAt, durationMs: endedAt - startedAt,
          outcome: "verified", asks: pieceTiming?.asks ?? null, peers: pieceTiming?.peers ?? null,
          askedAgain: pieceTiming?.askedAgain ?? null, slowestBlockMs: pieceTiming?.slowestMs ?? null });
      }
      logger.info(`download ${label()} verified piece=${piece}${describePieceTiming(pieceTiming)}`);
      noteVerifiedForDialQueue(torrent, { askedAgoMs: pieceTiming?.askedAgoMs ?? 0 });
    });

    // The first connected peer, said once, because the wait for it can BE the
    // whole cold start and nothing else measures it.
    torrent.on("wire", () => {
      const timing = this.#swarmTimingByTorrent.get(torrent);
      if (!timing || timing.firstPeerAt !== null) {
        return;
      }
      timing.firstPeerAt = Date.now();
      timing.firstPeerAtMonotonic ??= performance.now();
      const waited = secondsToFirstPeer(timing.addedAt, timing.firstPeerAt);
      const byTracker = this.#lastAnnounceByTorrent.get(torrent);
      const offered = bestAnnounce(byTracker ? byTracker.values() : []);
      logger.info(
        `torrent-pool: [${label()}] first peer connected after ${waited === null ? "?" : waited.toFixed(1)}s` +
          (offered.trackers > 0
            ? ` (${offered.trackers} tracker(s) had answered, best seeders=${offered.seeders ?? "?"} ` +
              `leechers=${offered.leechers ?? "?"})`
            : " (no tracker answer had arrived)")
      );
    });

    // What a rejoin restored: its first connection and its first downloaded
    // bytes, once each per rejoin (torrent-tv/meta#238).
    torrent.on("wire", () => noteAfterRejoin(torrent, "peer"));
    torrent.on("download", () => noteAfterRejoin(torrent, "data"));

    torrent.on("warning", (warning) => {
      logger.warn(`torrent-pool: [${label()}] warning: ${formatWarning(warning)}`);
    });

    // Counted from here until the collector takes it, which is the only way a
    // destroyed torrent that something still holds can be seen at all.
    torrent.once("close", () => noteTorrentDestroyed(torrent));

    // A TORRENT THAT DIED WITHOUT US ASKING LEAVES ITS RECORD BEHIND, and the
    // record goes on answering. Field 2026-09-11: the store refused a block,
    // the client destroyed the torrent, and for the rest of the process every
    // read answered `File 1 not found in torrent:d4022ff4…` while `/stats`
    // reported `peers=0 connected of 1186 known` — so the browser's own remedy,
    // adding the source again, returned the corpse and the viewer could not
    // open anything until the addon was restarted.
    //
    // Forgetting the record is the whole fix: the next request builds the
    // torrent again, from the same magnet, against the same data on disk.
    torrent.on("error", (error) => {
      logger.error(`torrent-pool: [${label()}] died: ${formatWarning(error)}`);
      this.#forgetDeadTorrent(torrent);
    });

    // Everything below needs the torrent to have been PARSED, and `add` returns
    // before that: `announce`, `files` and `private` are all still empty, and
    // `discovery` — which owns the tracker client — is not created until
    // the discovery call, which runs immediately before `ready` is emitted.
    // Attaching the tracker listener at add-time therefore attaches it to
    // nothing at all, and every announce answer is lost. The two listeners
    // above stay where they are, because `wire` and `warning` live on the
    // torrent from construction and both fire before `ready`: the peer that
    // DELIVERS a magnet's metadata connects first, and `wire` is emitted on
    // connection and never replayed.
    const describeOnce = () => {
      const trackerCount = Array.isArray(torrent.announce) ? torrent.announce.length : 0;
      const check = checkByTorrent.get(torrent);
      // From the add to ready; for a link it holds the wait for the description.
      const addedAt = this.#swarmTimingByTorrent.get(torrent)?.addedAtMonotonic;
      const addMs = addedAt === undefined ? "n/a" : Math.round(performance.now() - addedAt);
      logger.info(
        `torrent-pool: [${label()}] added: files=${torrent.files?.length ?? 0} ` +
          `private=${torrent.private ? "yes" : "no"} trackers=${trackerCount} ` +
          `pieces=${torrent.pieces?.length ?? "n/a"} held=${check?.held ?? "n/a"} good=${check?.good ?? "n/a"} ` +
          `checkMs=${check ? Math.round(check.checkMs) : "n/a"} addMs=${addMs}`
      );
      this.#attachTrackerDiagnostics(torrent, label);
    };
    if (torrent.ready === true) {
      describeOnce();
    } else {
      torrent.once("ready", describeOnce);
    }
  }

  /**
   * Watch what the trackers answer.
   *
   * Separated from the rest because it can only be done once the torrent has
   * been parsed — see the reasoning at the call site.
   *
   * @param {import("webtorrent").Torrent} torrent
   * @param {() => string} label
   * @returns {void}
   */
  #attachTrackerDiagnostics(torrent, label) {
    // bittorrent-tracker's Client emits "update" with each announce response.
    // `complete`/`incomplete` are the tracker's seeder/leecher counts — the
    // authoritative answer to "does the tracker accept us and does the swarm
    // have anyone in it". Internal API, so strictly best-effort.
    const tracker = torrent.discovery?.tracker;
    if (tracker && typeof tracker.on === "function") {
      tracker.on("update", (data) => {
        // Private trackers embed the account passkey in the announce URL —
        // strip the query string before logging.
        const announceUrl =
          typeof data?.announce === "string" ? data.announce.split("?", 1)[0] : "?";
        const seeders = typeof data?.complete === "number" ? data.complete : null;
        const leechers = typeof data?.incomplete === "number" ? data.incomplete : null;
        // Kept, not only printed: what the tracker says the swarm holds is one
        // half of every later question about why nothing is arriving, and a
        // number that exists only in a log line cannot be put beside the other
        // half two minutes later.
        let byTracker = this.#lastAnnounceByTorrent.get(torrent);
        if (!byTracker) {
          byTracker = new Map();
          this.#lastAnnounceByTorrent.set(torrent, byTracker);
        }
        byTracker.set(announceUrl, { seeders, leechers, at: Date.now() });
        logger.info(
          `torrent-pool: [${label()}] announce ${announceUrl}: ` +
            `seeders=${seeders ?? "?"} leechers=${leechers ?? "?"}`
        );
      });
    } else {
      logger.info(`torrent-pool: [${label()}] tracker client not exposed; announce results not logged`);
    }
  }

  /**
   * Return the torrent for the given source, loading it if necessary.
   * Resolves once the torrent metadata is ready.
   *
   * @param {"magnet" | "torrent"} sourceType
   * @param {string} source - Magnet URI or base64-encoded .torrent bytes.
   * @returns {Promise<import("webtorrent").Torrent>}
   */
  async getTorrent(sourceType, source, waitTrace = null) {
    // Keyed by the torrent's own infohash, not the source bytes — a magnet
    // and a `.torrent` file for the same content must name the same swarm.
    const key = await deriveSourceKey(sourceType, source);

    // Already resolved — return immediately.
    const existing = this.torrents.get(key);
    if (existing) {
      this.#attachSwarmDiagnostics(existing, waitTrace);
      this.#lastAccess.set(existing, Date.now());
      return existing;
    }

    const waiting = this.#pending.get(key);
    // A link's torrent has no metadata until its swarm gives it, and a swarm may
    // never answer; a `.torrent` file has it. The file's add takes the place of
    // the link's, and whoever waits for the link is answered with it. Metadata
    // that has already arrived needs no file.
    const fileOverLink = waiting && sourceType === "torrent" && !waiting.fromFile && !waiting.torrent.metadata;
    if (waiting && !fileOverLink) {
      return waiting.promise;
    }

    const { torrentId, kept, leftOut } = decodeTorrentSource(sourceType, source);
    const label = key.slice("torrent:".length).slice(0, 8);
    // Counts, not names: the names are the link's own text. A link that got this
    // far names `xt`, so only a bare infohash or a `.torrent` has none kept.
    if (kept > 0) {
      logger.info(`torrent-pool: [${label}] link: ${kept} parameter(s) kept, ${leftOut} left out`);
    }

    const add = waiting ?? { ...Promise.withResolvers(), torrent: null, fromFile: false };
    this.#pending.set(key, add);
    add.fromFile = sourceType === "torrent";
    try {
      if (fileOverLink) {
        const link = add.torrent;
        const waitedMs = performance.now() - this.#swarmTimingByTorrent.get(link).addedAtMonotonic;
        logger.info(`torrent-pool: [${label}] a .torrent file came for a link without metadata after ` +
          `${(waitedMs / 1000).toFixed(1)}s: the link's torrent is closed and the file is added`);
        // No longer the one waited for, so its end answers nobody.
        add.torrent = null;
        // It leaves the client before this returns, so the file is no duplicate;
        // without metadata it has no store.
        link.destroy();
      }
      this.#startAdd(key, add, torrentId, waitTrace);
    } catch (error) {
      this.#pending.delete(key);
      add.reject(error);
    }
    return add.promise;
  }

  /**
   * Add a torrent for the requests that wait under `key`, and answer them when
   * it is ready or has ended. Only the torrent itself is listened to: an error
   * of the client is either not the end of any torrent (its uTP server) or
   * closes every one of them.
   *
   * @param {string} key
   * @param {{ resolve: Function, reject: Function, torrent: import("webtorrent").Torrent | null }} add
   * @param {string | Buffer} torrentId
   * @param {object | null} waitTrace
   * @returns {void}
   */
  #startAdd(key, add, torrentId, waitTrace) {
    // Our own store, and WebTorrent's piece cache switched off in front of it
    // (`storeCacheSlots: 0`). That cache is what made the thread split fail:
    // it hands out the buffer it keeps and re-slices it later, so moving a
    // piece across threads detached memory still in use. Ours owns what it
    // hands out, holds pieces in shared memory the main thread can read
    // directly, and spills to disk instead of losing them.
    const skipVerify = this.#wholeSources.has(key);
    if (skipVerify && waitTrace?.trace === true) {
      waitTrace.emitWaitTrace?.(waitTrace.sourceKey, "W5", "event", { outcome: "skipped" });
    }
    const added = this.client.add(torrentId, {
      store: this.#pieceStore,
      storeCacheSlots: 0,
      storeOpts: this.#storeOptions(),
      // Nothing is fetched until somebody says they want it. WebTorrent's own
      // default is `this.select(0, this.pieces.length - 1)` — the whole
      // torrent — and this proxy used to undo that afterwards by deselecting
      // the files nobody had opened. On a season pack that meant every
      // episode was being fetched for as long as the viewer took to choose
      // one. The download set is built up from stated needs instead.
      deselect: true,
      // Nothing to check when every file of this source is already here
      // whole: what would be verified was written out of pieces this client
      // had hashed, and the file's size was checked against what the torrent
      // says. See `#wholeSources`.
      skipVerify
    }, (ready) => {
      if (add.torrent !== ready) return;
      added.off("error", onEnded);
      added.off("close", onEnded);
      this.torrents.set(key, added);
      this.#lastAccess.set(added, Date.now());
      this.#pending.delete(key);
      // Again, for a trace: the store exists only now.
      this.#attachSwarmDiagnostics(added, waitTrace);
      // On the clock from the moment it exists. A torrent nobody ever states
      // anything about — a file list fetched and never played — used to be
      // held for the life of the process, because the only thing that ever
      // started the idle timer was a reader letting go.
      this.followTheDemand(added);
      add.resolve(added);
    });
    add.torrent = added;
    const onEnded = (error) => {
      added.off("error", onEnded);
      added.off("close", onEnded);
      // It never entered `torrents`, so `#forgetDeadTorrent` does not find it.
      forgetTorrent(added);
      dropTailRepeat(added);
      if (add.torrent !== added) return;
      add.torrent = null;
      this.#pending.delete(key);
      add.reject(error ?? new Error("The torrent was closed before it was ready."));
    };
    added.on("error", onEnded);
    added.on("close", onEnded);
    wrapOnMetadata(added);
    // Before the library has read the source, so before either request to a web server.
    boundWebAddresses(added, {
      fetch: this.#publicFetch,
      room: this.#descriptionRoom,
      onLeft: (report) => logger.warn(describeLeftAddress(report))
    });
    // Before the diagnostics, so their traces of startup verification stay around it.
    verifyHeldPieces(added, (counts) => checkByTorrent.set(added, counts));
    // Before any peer is added: the peers come with discovery, after these lines.
    refuseWrongDescriptions(added, ({ wire, stated, real, asksAgain }) => logger.warn(
      `torrent-pool: [${stated.slice(0, 8)}] refused a description from peer ${escapeLogLine(wire.remoteAddress)}: ` +
      `its infohash is ${real}, the link's is ${stated}; ${asksAgain ? "asked again" : "not asked again on this connection"}`
    ));
    askForDescriptionOnce(added, ({ wire, stated, pieces }) => logger.info(
      `torrent-pool: [${stated.slice(0, 8)}] peer ${escapeLogLine(wire.remoteAddress)} repeated its extended handshake ` +
      `while its description is asked for: the ${pieces} piece(s) are not asked for again; ` +
      `more repeats on this connection are not logged`
    ));
    dropMalformedMetadata(added, ({ wire, stated, reason }) => logger.warn(
      `torrent-pool: [${stated.slice(0, 8)}] dropped a metadata message from peer ${escapeLogLine(wire.remoteAddress)} ` +
      `that cannot be processed: ${escapeLogLine(reason)}; more of them on this connection are not logged`
    ));
    // After the two wrappers of the exchange above, on whose functions it stands.
    holdDescriptionPieces(added);
    shareDescription(added);
    boundPieceNumbers(added, (skipped) => logger.warn(describeSkippedPiece(skipped)));
    boundPexAddresses(added, (cut) => logger.warn(describeCutPeerList(cut)));
    limitDialsToConnectionLimit(added);
    dropRemovedPeersFromQueue(added);
    // After the two wrappers above, so its dial loop wrapper is the outermost (torrent-tv/meta#498).
    measureDialQueue(added, { logger, viewerWaits: () => anyUnmetDemand() });
    // Ends the endless re-add of a failed address (meta#498, OpenSpec change end-re-add-rounds).
    limitReAddRounds(added);
    // Attached to what `add` returns, NOT inside its callback. That callback
    // is `torrent.once("ready")`, and for a magnet everything this watches
    // has already happened by then: peer discovery starts before the metadata
    // arrives, so the tracker's answers land before any listener exists, and
    // the peer that DELIVERED the metadata connected before `ready` fired —
    // `wire` is emitted at the moment of connection and never replayed. The
    // torrent that waited minutes for its first peer would have been the one
    // case this could not measure.
    this.#attachSwarmDiagnostics(added, waitTrace, skipVerify);
  }

  /**
   * Torrents something has been wanted of at least once, which is what tells a
   * departure from a beginning.
   *
   * @type {WeakSet<object>}
   */
  #wasWanted = new WeakSet();

  /**
   * ACT ON WHAT IS WANTED OF THIS TORRENT, and on nothing else.
   *
   * Called wherever what is wanted changes — a priority map applied or emptied,
   * the ends of a file stated — because those are the moments, and a pass that
   * asks every torrent every few seconds has the wrong answer between two of
   * them. That is not a theory: 2.83.1 asked such a question every five seconds
   * and a torrent added three seconds earlier answered "nobody", so it left its
   * swarm with 741 connections let go and playback never started.
   *
   * What it does NOT do is decide whether a torrent is wanted. That is
   * {@link isWanted}, which reads what has been stated, and the only reason
   * this is a method at all is that the idle timer and the eviction order are
   * the pool's own.
   *
   * @param {import("webtorrent").Torrent} torrent
   * @returns {void}
   */
  followTheDemand(torrent) {
    if (!torrent || torrent.destroyed) {
      return;
    }
    const { swarm, onTheClock } = swarmDecisionFor({
      wanted: isWanted(torrent),
      everWanted: this.#wasWanted.has(torrent)
    });
    if (swarm === "take") {
      this.#wasWanted.add(torrent);
      this.#cancelIdleRemoval(torrent);
      // When it was last wanted, which is the order the disk cap evicts in.
      this.#lastAccess.set(torrent, Date.now());
      rejoinSwarm(torrent);
    }
    // A PROXY THAT NEEDS NOTHING FROM A SWARM SHOULD NOT BE IN THAT SWARM —
    // once the viewer has had the time to come back (`holdSwarm`). The data
    // stays on disk; the next thing that wants a byte of it takes the swarm back.
    if (swarm === "let go") {
      holdSwarm(torrent);
    }
    if (onTheClock) {
      this.#scheduleIdleRemoval(torrent);
    }
  }

  /**
   * Schedule removal of a torrent (with its on-disk store) after
   * {@link TORRENT_IDLE_TTL_MS} of nothing being wanted of it. The clock runs
   * from when it stopped being wanted, so a timer already running is kept:
   * replacing it on every report of the same state extended the time without
   * end, and the withdrawal of one map's 4900 zones replaced it 3524 times in
   * four seconds (Home Assistant 2026-10-07, torrent-tv/meta#95).
   *
   * @param {import("webtorrent").Torrent} torrent
   * @returns {void}
   */
  #scheduleIdleRemoval(torrent) {
    if (!torrent || this.#idleTimers.has(torrent)) {
      return;
    }
    const name = typeof torrent.name === "string" ? torrent.name : "(unknown)";
    const infoHashShort = String(torrent.infoHash ?? "?").slice(0, 8);
    logger.info(`torrent-pool: scheduling idle removal for "${name}" [${infoHashShort}] in ${TORRENT_IDLE_TTL_MS / 1000}s`);
    const timer = setTimeout(() => {
      this.#idleTimers.delete(torrent);
      // Re-check: anything stated since would have cancelled this timer, but
      // guard anyway against a race.
      if (isWanted(torrent)) {
        logger.info(
          `torrent-pool: idle timer fired for "${name}" [${infoHashShort}] but ` +
          `${demandFor(torrent).register.size} thing(s) are stated for it — keep`
        );
        return;
      }
      logger.warn(`torrent-pool: idle TTL fired for "${name}" [${infoHashShort}] — removing torrent (reason=idle-ttl caller=scheduleIdleRemoval)`);
      this.#removeTorrent(torrent, "idle-ttl");
    }, TORRENT_IDLE_TTL_MS);
    timer.unref?.();
    this.#idleTimers.set(torrent, timer);
  }

  /**
   * Cancel a pending idle-removal timer for a torrent, if any.
   *
   * @param {import("webtorrent").Torrent} torrent
   * @returns {void}
   */
  #cancelIdleRemoval(torrent) {
    const timer = this.#idleTimers.get(torrent);
    if (timer) {
      clearTimeout(timer);
      this.#idleTimers.delete(torrent);
    }
  }

  /**
   * Remove a torrent from the pool together with its on-disk store, freeing
   * disk while the proxy keeps running. Best-effort.
   *
   * @param {import("webtorrent").Torrent} torrent
   * @param {string} [reason="unknown"] - Why removal was requested (idle-ttl, disk-cap, evict, api).
   * @returns {void}
   */
  /**
   * Forget a torrent that died on its own, keeping its bytes.
   *
   * NOT `#removeTorrent`: that one destroys the store as well, and the data on
   * disk is the expensive thing here — re-downloading a film costs the swarm
   * and the viewer, while re-adding a torrent costs a tracker announce. What
   * has to go is only the RECORD, which otherwise answers every later request
   * with a corpse.
   *
   * @param {import("webtorrent").Torrent} torrent
   * @returns {void}
   */
  #forgetDeadTorrent(torrent) {
    if (!torrent) {
      return;
    }
    let forgotten = false;
    for (const [key, value] of this.torrents) {
      if (value === torrent) {
        this.torrents.delete(key);
        forgotten = true;
        break;
      }
    }
    if (!forgotten) {
      return;
    }
    forgetTorrent(torrent);
    dropTailRepeat(torrent);
    this.#forgetBookkeeping(torrent);
    const name = typeof torrent.name === "string" ? torrent.name : "(unknown)";
    logger.warn(
      `torrent-pool: forgot "${name}" [${String(torrent.infoHash ?? "?").slice(0, 8)}] — ` +
      "it died without being asked to; its data stays on disk and the next request adds it again"
    );
  }

  /**
   * Remove a torrent and its store, by name of the reason.
   *
   * The public form of what the idle timer and the disk cap already do. Taking
   * the store with it is the point where a torrent downloaded whole is
   * concerned: its pieces are a duplicate of the files kept elsewhere.
   *
   * @param {import("webtorrent").Torrent} torrent
   * @param {string} reason
   * @returns {void}
   */
  remove(torrent, reason) {
    this.#removeTorrent(torrent, reason);
  }

  /**
   * Drop everything this pool keeps per torrent, for one that is going.
   *
   * Every one of these holds the torrent strongly, and the idle timer above all:
   * left running, it kept each removed torrent — its pieces, its wires, the
   * whole object — for the hour it was set for, then fired on the corpse and
   * logged a second removal. Field 2026-10-04: 184 such removals of a torrent
   * already gone, and 595 destroyed copies of it alive in one heap.
   *
   * @param {import("webtorrent").Torrent} torrent
   * @returns {void}
   */
  #forgetBookkeeping(torrent) {
    this.#cancelIdleRemoval(torrent);
    releaseSwarmHold(torrent);
    this.#lastAccess.delete(torrent);
    this.#stallSince.delete(torrent);
    this.#stallReportedAt.delete(torrent);
  }

  #removeTorrent(torrent, reason = "unknown") {
    // Everything anybody stated for this torrent goes with it.
    forgetTorrent(torrent);
    dropTailRepeat(torrent);
    if (!torrent) {
      return;
    }
    const infoHash = String(torrent.infoHash ?? "?").slice(0, 8);
    const name = typeof torrent.name === "string" ? torrent.name : "(unknown)";
    const stated = demandFor(torrent).register.size;
    const hasData = (() => { try { return torrentDownloadedBytes(torrent); } catch { return -1; } })();
    // Capture caller for diagnostics — not for control flow.
    const caller = new Error().stack?.split("\n")[2]?.trim() ?? "";
    // Drop it from the source→torrent map so a later request re-adds it.
    for (const [key, value] of this.torrents) {
      if (value === torrent) {
        this.torrents.delete(key);
        break;
      }
    }
    this.#forgetBookkeeping(torrent);
    logger.warn(`torrent-pool: removing torrent "${name}" [${infoHash}] reason=${reason} stated=${stated} downloaded=${hasData}B caller=${caller}`);
    try {
      torrent.destroy({ destroyStore: true }, () => {
        logger.info(`torrent-pool: removed torrent "${name}" [${infoHash}] reason=${reason} and its store`);
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      logger.warn(`torrent-pool: failed to remove torrent "${name}" [${infoHash}] reason=${reason}: ${message}`);
    }
  }

  /**
   * Return download statistics for a torrent and optionally a specific file.
   *
   * @param {import("webtorrent").Torrent} torrent
   * @param {number | null} [fileIndex] - Zero-based file index, or null for torrent-level only.
   * @returns {{
   *   numPeers: number,
   *   downloadSpeed: number,
   *   uploadSpeed: number,
   *   fileProgress: number | null,
   *   fileDownloaded: number | null,
   *   fileLength: number | null,
   *   connectedPeers: number,
   *   knownPeers: number | null,
   *   queuedPeers: number | null,
   *   trackerSeeders: number | null,
   *   trackerLeechers: number | null,
   *   trackersAnswered: number,
   *   secondsToFirstPeer: number | null,
   *   secondsWaitingForFirstPeer: number | null
   * }}
   */
  getFileStats(torrent, fileIndex = null) {
    const numPeers = typeof torrent?.numPeers === "number" ? torrent.numPeers : 0;
    const downloadSpeed = typeof torrent?.downloadSpeed === "number" ? torrent.downloadSpeed : 0;
    const uploadSpeed = typeof torrent?.uploadSpeed === "number" ? torrent.uploadSpeed : 0;

    // Everything the caller needs to tell "nobody was offered" from "several
    // were offered and we connected to none". All of it is read HERE, on the
    // thread that owns the torrent: the handle the routes hold is a proxy
    // across a worker boundary, where `torrent.wires` simply does not exist —
    // which is why the line that tried to print it printed a question mark in
    // every line it has ever written.
    const reach = describeSwarmReach(torrent);
    const byTracker = this.#lastAnnounceByTorrent.get(torrent);
    const announce = bestAnnounce(byTracker ? byTracker.values() : []);
    const timing = this.#swarmTimingByTorrent.get(torrent) ?? null;

    const base = {
      numPeers,
      downloadSpeed,
      uploadSpeed,
      // Bytes and time split by whether our own selection held a connection
      // back: what the swarm can give is read from the rest (`SelectionLimit`).
      selectionLimit: selectionLimitOf(torrent),
      connectedPeers: reach.connectedPeers,
      deliveringPeers: reach.deliveringPeers,
      knownPeers: reach.knownPeers,
      queuedPeers: reach.queuedPeers,
      trackerSeeders: announce.seeders,
      trackerLeechers: announce.leechers,
      trackersAnswered: announce.trackers,
      secondsToFirstPeer: timing ? secondsToFirstPeer(timing.addedAt, timing.firstPeerAt) : null,
      // How long this torrent has been waiting, when it is still waiting. The
      // figure above answers "how long did it take"; this one answers "how long
      // has it been", which is the question during the wait itself.
      secondsWaitingForFirstPeer:
        timing && timing.firstPeerAt === null ? secondsToFirstPeer(timing.addedAt, Date.now()) : null
    };

    if (fileIndex === null || !Number.isInteger(fileIndex) || !Array.isArray(torrent?.files)) {
      return { ...base, fileProgress: null, fileDownloaded: null, fileLength: null };
    }

    const file = torrent.files[fileIndex];
    if (!file) {
      return { ...base, fileProgress: null, fileDownloaded: null, fileLength: null };
    }

    // Current map demand is the only source of preparation progress.
    const resume = demandProgress({ windows: demandFor(torrent).register.windows()
      .filter(window => window.fileIndex === fileIndex && window.urgency <= Urgency.NEAR),
      file, pieceLength: torrent.pieceLength, locationOf: pieceStoreOf(torrent)?.locationOf?.bind(pieceStoreOf(torrent)) });

    // Null-safe downloaded/progress (webtorrent's own getters throw on a
    // deselected null piece — see fileDownloadedBytes).
    const fileLength = typeof file.length === "number" ? file.length : 0;
    const fileDownloaded = fileDownloadedBytes(torrent, file);
    const residence = residenceOf(torrent, file);

    return {
      ...base,
      fileProgress: fileLength > 0 ? Math.max(0, Math.min(1, fileDownloaded / fileLength)) : 0,
      fileDownloaded,
      fileLength,
      fileOffset: file.offset,
      pieceLength: torrent.pieceLength,
      residence,
      fileAvailable: fileLength > 0 && residence.length > 0 && residence.every(range => range.location !== "missing"),
      // Compatibility fields report the same current urgent map demand.
      resumeNeededBytes: resume ? resume.totalBytes : null,
      resumeDownloadedBytes: resume ? resume.downloadedBytes : null,
      resumeAnchorByteStart: null,
      headerBytes: resume ? resume.totalBytes : null,
      headerDownloadedBytes: resume ? resume.downloadedBytes : null
    };
  }

  /**
   * Destroy every torrent together with its on-disk store, then tear down the
   * WebTorrent client. Called from the proxy's graceful-shutdown `onClose`
   * hook so downloaded torrent data does not linger under `os.tmpdir()` after
   * the process stops.
   *
   * `client.destroy()` on its own destroys the torrents but only *closes* their
   * stores (data stays on disk), so each torrent is removed explicitly with
   * `{ destroyStore: true }` first. Best-effort: never rejects and never hangs
   * on a single store-removal error during shutdown.
   *
   * @returns {Promise<void>}
   */
  async destroyAll() {
    // Stop periodic adaptive-upload adjustment.
    if (this.#uploadAdjustTimer) {
      clearInterval(this.#uploadAdjustTimer);
      this.#uploadAdjustTimer = null;
    }
    if (this.#dhtReportTimer) {
      clearTimeout(this.#dhtReportTimer);
      this.#dhtReportTimer = null;
    }
    // Cancel any pending idle-removal timers — destroyAll handles teardown.
    for (const timer of this.#idleTimers.values()) {
      clearTimeout(timer);
    }
    this.#idleTimers.clear();
    this.#lastAccess.clear();
    for (const torrent of this.torrents.values()) {
      releaseSwarmHold(torrent);
    }

    if (!this.client || this.client.destroyed) {
      return;
    }

    // Destroy each torrent with its store so downloaded pieces are removed
    // from disk. This also removes the torrent from `client.torrents`, so the
    // subsequent `client.destroy()` only tears down the client internals.
    const torrents = [...this.client.torrents];
    await Promise.all(
      torrents.map(
        (torrent) =>
          new Promise((resolve) => {
            try {
              torrent.destroy({ destroyStore: true }, () => resolve());
            } catch (error) {
              const message = error instanceof Error ? error.message : String(error);
              logger.warn(`failed to destroy torrent store: ${message}`);
              resolve();
            }
          })
      )
    );

    // Tear down the client itself (DHT, connection pool, TCP server).
    await new Promise((resolve) => {
      try {
        this.client.destroy(() => resolve());
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        logger.warn(`failed to destroy WebTorrent client: ${message}`);
        resolve();
      }
    });

    this.torrents.clear();
    this.#pending.clear();
  }
}

export { connectionLimitOf, countDialsInProgress };

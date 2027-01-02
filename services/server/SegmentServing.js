/**
 * Answering one request for a file of an output: a playlist, the init segment
 * or a segment.
 *
 * A segment is served from the store when it is made and whole; otherwise the
 * request is held until it is, or until its requester goes, and a hold that
 * lasts says why. A request is an operation on material that exists; where
 * encoders work is the plan's, and a request does not move one. A player's held
 * request is told to its viewer (`noteHeld`), and the map reads it from there.
 */

import { deliveryCall, deliveryOutcome, deliveryOutput, deliveryRef, deliverySize } from "../../utils/delivery-observation.js";
import { createReadStream } from "node:fs";
import { access, readFile, stat, unlink } from "node:fs/promises";
import { Readable } from "node:stream";
import path from "node:path";
import { escapeLogLine, logger } from "../../utils/logger.js";
import { createReadParts, createThreadTime } from "../../utils/thread-time.js";
import { cutsAtGivenTimes, failureDetail, isOutputName, PLAYLIST_FILE_NAME } from "../encode/output/index.js";
// The index of variants. Served from the same route as the media playlist, so
// it needs no path of its own.
const MASTER_PLAYLIST_FILE_NAME = "master.m3u8";
// Read segment files in large blocks so the body is delivered to the data
// channel in few, big chunks. On a busy ARM host the in-process WebTorrent
// hashing starves the event loop in bursts, so fewer read iterations means
// far less time lost between chunks while serving the first segments.
const SEGMENT_READ_HIGH_WATER_MARK = 4 * 1024 * 1024;
/**
 * What the input of a held segment waits for, in the words of its line.
 *
 * @param {ReturnType<import("../encode/EncodeInputs.js").EncodeInputs["waitOf"]> | undefined} wait
 * @returns {string}
 */
function describeInputWait(wait) {
  if (!wait) return "no input is asked for";
  const { kind, ranges = [], bytes, reason, isIndex } = wait;
  switch (kind) {
    case "needs-ranges":
    case "needs-bytes": {
      if (!ranges.length) break;
      const total = ranges.reduce((sum, [start, end]) => sum + end - start + 1, 0);
      return `its input waits for ${isIndex && kind === "needs-ranges" ? "the file's index" : "bytes of the film"}, ` +
        `${ranges.length} range(s) of ${total} bytes, first ${ranges[0][0]}-${ranges[0][1]}`;
    }
    case "needs-memory": return `its input waits for memory, ${bytes} bytes`;
    case "needs-source": return "its input waits for the source file";
    case "preparing": return "its input is being prepared";
    case "result": return "its input is ready";
  }
  return `its input has no answer: ${escapeLogLine(reason ?? kind)}`;
}

/**
 * Resolve after a given number of milliseconds.
 *
 * @param {number} ms
 * @returns {Promise<void>}
 */
/**
 * Guard against path traversal by restricting file names to the known
 * playlist and segment patterns produced by ffmpeg. Which segment names are
 * legal depends on the active container, so the format decides.
 *
 * @param {string} fileName
 * @param {import("../encode/segment-formats/index.js").SegmentFormat} segmentFormat
 * @returns {boolean}
 */
function isSafeFileName(fileName, segmentFormat) {
  return (
    fileName === PLAYLIST_FILE_NAME ||
    fileName === MASTER_PLAYLIST_FILE_NAME ||
    (segmentFormat.initFileName !== null && fileName === segmentFormat.initFileName) ||
    segmentFormat.isSegmentFileName(fileName)
  );
}
const readBytes = bytes => bytes?.length ? deliverySize(bytes.length) :
  { ...deliverySize(bytes?.length), ...deliveryOutcome("failed", "unavailable") };

export class SegmentServing {
  /** Serving state keyed by the output object it belongs to. */
  #states = new WeakMap();
  /** The header derivation of each output in progress, so concurrent requests share it. @type {Map<string, Promise<Buffer | null>>} */
  #derivations = new Map();
  #derivationEvidence = new WeakMap();
  /** Origin of exact bytes already read or kept, not evidence of a store wake. */
  #initOrigins = new WeakMap();
  /** The pieces of each output waiting for their turn to keep its header. @type {Map<string, Promise<void>>} */
  #headerTurns = new Map();
  /** What this reads and asks of the rest of the proxy, and nothing else. @type {object} */
  #host;
  /** Readings of this thread, for the `[fragment-file]` line. */
  #threadTime;

  /**
   * @param {object} host - `buildMasterPlaylist`, `declaredTracks`, `publishedGridFor`, `runStartTimeFor`, `cushion`, `encodeOrchestrator`, `encodeRuns`, `coldStarts`, `outputTimes`, `outputs`, `segmentStore`, `startupWaitMs`, `viewers`; `threadTime` and `inputWaitOf` (what the input of a piece waits for, `EncodeInputs.waitOf`) are optional
   */
  constructor(host) {
    this.#host = host;
    this.#threadTime = host.threadTime ?? createThreadTime();
  }

  #stateFor(output) {
    let state = this.#states.get(output);
    if (!state) {
      state = {
        holdExplainedAt: new Map(),
        waitListeners: new Set()
      };
      this.#states.set(output, state);
    }
    return state;
  }

  /**
   * Something this output's held requests wait on has changed — its production
   * or input failed, a segment was given to another output, the output is being
   * disposed of. Each of them looks at its output again; none is ended here.
   *
   * @param {object} output
   * @returns {void}
   */
  invalidateWaits(output) {
    const state = this.#stateFor(output);
    for (const wake of state.waitListeners) wake(true);
    state.waitListeners.clear();
  }

  /** Identity of the live output-key lifetime named by this session. */
  waitIdentity(sessionId) {
    return this.#host.outputs.waitIdentity(sessionId);
  }

  /** Record a completed wait through the ledger operation wired by the server. */
  noteWait(ranked, waitedMs, identity) {
    this.#host.noteWait?.(ranked, waitedMs, identity);
  }

  waitBandOf(rank, topRank) {
    return this.#host.waitBandOf?.(rank, topRank) ?? "later";
  }

  /** Observe storage and lifecycle before a request checks file availability. */
  subscribeFileChange(sessionId, publication) {
    const output = isOutputName(sessionId) ? this.#host.outputs.get(sessionId) : null;
    if (!output) return { changed: Promise.resolve(), release: () => {} };
    const state = this.#stateFor(output);
    let wake;
    const changed = new Promise((resolve) => { wake = resolve; });
    state.waitListeners.add(wake);
    const stop = this.#host.segmentStore.subscribeChanges(output.outputKey ?? "", publication ? index => wake(publication(index)) : wake);
    return { changed, release: () => { state.waitListeners.delete(wake); stop(); } };
  }

  /** A live output object's alias cannot survive disposal/recreation of its address. */
  observeFile(sessionId, fileName, delivery) {
    const session = this.#host.outputs.get(sessionId);
    if (!session || !isSafeFileName(fileName, session.segmentFormat)) return null;
    const { segmentFormat, spec } = session;
    const index = segmentFormat.segmentIndexFromName(fileName);
    const init = fileName === segmentFormat.initFileName;
    const audio = spec.carries === "audio-only";
    const output = deliveryOutput(session);
    const sn = init ? "init" : index;
    const coords = { output, item: index >= 0 || init ? `${output}-${sn}` : `${output}-list`,
      stream: audio ? "alt-audio" : spec.carries === "muxed" ? "muxed" : "main",
      ...(index >= 0 || init ? { sn } : {}) };
    const row = init ? (audio ? "P13.a" : "P13.v") : (audio ? "P12.a" : "P12.v");
    const begin = init ? "init-lookup" : "fragment-route";
    const isMaterial = index >= 0 || init;
    const route = isMaterial ? crypto.randomUUID() : null;
    if (route) delivery.mark(row, route, begin, "begin", coords);
    let waitingSince;
    let bytes;
    let origin;
    return {
      delivery, session, coords, row,
      setBytes(value) { bytes = value; },
      setInit: buffer => {
        bytes = buffer.length;
        const source = this.#initOrigins.get(buffer);
        origin = source?.session === session ? source.publication : undefined;
      },
      published: publishedIndex => {
        if (this.#host.outputs.get(sessionId) !== session || !Number.isInteger(publishedIndex)) return undefined;
        if (init ? !cutsAtGivenTimes(session) : index < 0 || publishedIndex !== index) return undefined;
        const publication = init ? this.#host.segmentStore.observedPublicationOf(session.outputKey ?? "", publishedIndex) : undefined;
        if (init && !publication) return undefined;
        const record = delivery.operation(row, init ? begin : "fragment-ready", coords)("observe", { reason: "file-published" });
        return { record, publication };
      },
      hold() {
        if (!route) return;
        const recheck = waitingSince !== undefined;
        waitingSince ??= delivery.now();
        delivery.mark(row, route, init ? begin : "fragment-held", "block", { ...coords, startedAt: waitingSince,
          ...(init ? { initMode: "pending-unknown", reason: "size-unknown" } :
            { reason: recheck ? "generic-notification" : "producer-pending" }) });
      },
      finish: (kind, publication) => {
        if (!route) return;
        if (kind === "file" && this.#host.outputs.get(sessionId) !== session) kind = "reassigned";
        if (kind === "file") {
          if (waitingSince !== undefined) {
            // For init, a published piece can wake the request without being
            // the piece whose header it actually served.
            const matching = publication?.record && (!init || publication.publication === origin);
            delivery.mark(row, route, init ? begin : "file-released", "release", { ...coords,
              startedAt: waitingSince, endedAt: delivery.now(),
              ...(matching ? { reason: "file-published", predecessor: deliveryRef(publication.record) } :
                { reason: "missing-publication" }) });
          }
          delivery.mark(row, route, init ? begin : "fragment-ready", "end", { ...coords, ...deliverySize(bytes), outcome: "success" });
        } else {
          const outcome = kind === "cancelled" ? deliveryOutcome("cancelled", "aborted") :
            ["superseded", "reassigned"].includes(kind) ? deliveryOutcome("superseded", "replaced") :
              deliveryOutcome("failed", kind === "not-found" ? "refused" : "failed");
          delivery.mark(row, route, begin, "discard", { ...coords, ...outcome });
        }
      }
    };
  }

  /**
   * Open a read stream for an HLS segment or playlist file from a session.
   *
   * @param {string} sessionId
   * @param {string} fileName - Must match the playlist or segment name pattern.
   * @param {{ consumerId?: string }} [options] -
   *   `consumerId` says WHICH viewer is asking, so a session
   *   shared by several of them can tell their positions apart; absent from a
   *   browser or a transport that does not carry it, and then everything falls
   *   back to the one shared position.
   * @returns {Promise<
   *   | { kind: "not-found" }
   *   | { kind: "warming-up"; reason?: string }
   *   | { kind: "failed"; message: string }
   *   | { kind: "file"; stream: import("node:fs").ReadStream; contentType: string; isPlaylist: boolean }
   * >}
   */
  async getFileStream(sessionId, fileName, options = {}) {
    const output = this.#host.outputs.get(sessionId);
    if (!output) return { kind: "not-found" };
    const isInit = output.segmentFormat?.initFileName !== null && fileName === output.segmentFormat?.initFileName;
    const startedAt = performance.now();
    const answer = await this.#withMaterialRead(output.outputKey, () => this.#getFileStream(sessionId, fileName, options));
    if (isInit && typeof output.file?.sourceKey === "string") {
      const process = output.spec?.carries === "audio-only" ? "P13.a" : "P13.v";
      const fields = { output: output.outputKey, fileName, outcome: answer?.kind ?? "unknown" };
      this.#host.observeWait?.(output.file.sourceKey, "process", { ...fields, process, phase: "begin", at: startedAt });
      this.#host.observeWait?.(output.file.sourceKey, "process", { ...fields, process, phase: "end",
        at: performance.now(), startedAt, endedAt: performance.now() });
    }
    return answer;
  }

  async #withMaterialRead(key, read) {
    const release = this.#host.segmentStore.holdRead?.(key) ?? (() => {});
    let streaming = false;
    try {
      const answer = await read();
      if (answer?.stream) {
        streaming = true;
        answer.stream.once("end", release);
        answer.stream.once("close", release);
        answer.stream.once("error", release);
        if (answer.stream.destroyed || answer.stream.readableEnded) release();
      }
      return answer;
    } finally {
      if (!streaming) release();
    }
  }

  async #getFileStream(sessionId, fileName, options = {}) {
    let observation = options.observation;
    const consumerId = typeof options.consumerId === "string" ? options.consumerId : "";
    if (!isOutputName(sessionId)) {
      return { kind: "not-found" };
    }
    const session = this.#host.outputs.get(sessionId);
    // The session is looked up BEFORE the name is validated, because what
    // counts as a valid segment name depends on the container this session
    // chose — `.mp4` for fMP4, `.ts` for MPEG-TS.
    if (!session || !isSafeFileName(fileName, session.segmentFormat)) {
      return { kind: "not-found" };
    }
    // WHETHER PRODUCTION FAILED IS NOT ASKED HERE. It explains a piece that is
    // ABSENT and says nothing about one that is on disk: a segment under its
    // served name is whole by construction, whoever wrote it and whatever has
    // become of the encoder since. Asked at the door, as it was, a failed run
    // answered 500 to every request for material it had already finished — the
    // viewer lost what was made as well as what was not, and a seek back into
    // it could not be served either. It is asked where the answer is needed:
    // where the file is not there (`#holdForProduction`, and the init's own
    // absent branch).
    this.#host.outputs.touch(session);
    if (observation?.session !== session) observation = undefined;
    const delivery = observation?.delivery;
    const coords = observation?.coords;
    const measure = (row, kind, run, describe) => deliveryCall(delivery, row, kind, coords, run, describe);
    const readInit = () => measure("FileRead", "read-file", () =>
      readFile(path.join(this.#host.segmentStore.pathFor(session.outputKey ?? ""), session.segmentFormat.initFileName)), readBytes);

    // The index of variants. Served from here rather than a route of its own,
    // because to a player it is simply another playlist under the session.
    if (fileName === MASTER_PLAYLIST_FILE_NAME) {
      const masterText = this.#host.buildMasterPlaylist(sessionId, consumerId, delivery);
      if (!masterText) {
        return { kind: "not-found" };
      }
      return {
        kind: "file",
        stream: Readable.from([masterText]),
        contentType: "application/vnd.apple.mpegurl",
        isPlaylist: true
      };
    }

    // Serve the synthetic VOD playlist (full duration, terminated with
    // #EXT-X-ENDLIST) so the player gets the correct total length and a fully
    // seekable timeline up-front, independent of how far ffmpeg has encoded.
    if (fileName === PLAYLIST_FILE_NAME && session.useSyntheticPlaylist) {
      delivery?.operation("MediaList", "list-retained", coords)("end",
        { outcome: "success", ...deliverySize(Buffer.byteLength(session.playlistText)) });
      return {
        kind: "file",
        stream: Readable.from([session.playlistText]),
        contentType: "application/vnd.apple.mpegurl",
        isPlaylist: true
      };
    }

    // The init segment (fMP4 only; referenced by #EXT-X-MAP). Each seek-restart
    // run REWRITES it, so cache the FIRST one and always serve that — the
    // player fetches it once and never re-fetches, so it must stay stable for
    // the session's lifetime. (What that costs, and why segments must therefore
    // carry their own position, is documented in `encode/segment-formats/mp4-boxes.js`
    // `stampSegmentStartTime`.)
    //
    // ffmpeg creates init.mp4 before it has finished writing the fMP4 header
    // boxes into it (unlike segments, its write is not gated behind an atomic
    // rename), so a read can race a moment where the file EXISTS but is still
    // EMPTY. Root cause of a real incident: that empty read used to be cached
    // as the output's init — a zero-length Buffer is still a truthy object,
    // so a check on its presence treated it as "already resolved" and served
    // the empty file for the rest of the session's life, permanently breaking
    // playback (hls.js can never initialize its SourceBuffer from an empty
    // init segment) while the transcode itself kept encoding normally. Guard
    // on non-empty content on both the cache check and the fresh read, so an
    // empty read is treated as not-yet-ready: the caller holds the request and looks
    // again when the output's files change, until the header is written.
    const { initFileName } = session.segmentFormat;
    if (initFileName !== null && fileName === initFileName) {
      const kept = this.#host.segmentStore.initOf(session.outputKey ?? "");
      if (kept) {
        delivery?.operation(observation.row, "init-retained", coords)("end",
          { outcome: "success", initMode: "proxy-retained", sizeBytes: kept.length, reason: "retained-proxy" });
        observation?.setInit(kept);
        return {
          kind: "file",
          stream: Readable.from([kept]),
          contentType: session.segmentFormat.initContentType,
          isPlaylist: false
        };
      }
      try {
        // With explicit cut times there is no init file: that muxer writes each
        // piece self-contained, header and all. The header is identical in every
        // piece, so the first one to exist supplies it.
        const derived = cutsAtGivenTimes(session);
        const bytes = derived ? await this.#initFromFirstSegment(session, observation) : await readInit();
        const standing = this.#standingInit(session, bytes);
        if (!standing) {
          // Nothing usable yet. On the branch that lifts the header out of the
          // first piece there is no file to be missing, so "not produced yet"
          // arrives HERE and not in the catch below: `#initFromFirstSegment`
          // answers null rather than throwing `ENOENT`. A production that has
          // ended in an error is not going to produce one either, and saying
          // "still warming up" to that holds the request until the requester goes.
          return this.#failedOrWarming(session, "no published piece carries the header yet");
        }
        if (observation) {
          observation.setInit(standing);
          if (!derived) delivery.operation(observation.row, "init-file", coords)("end",
            { outcome: "success", initMode: "opening-file", sizeBytes: standing.length });
        }
        return {
          kind: "file",
          stream: Readable.from([standing]),
          contentType: session.segmentFormat.initContentType,
          isPlaylist: false
        };
      } catch (error) {
        if (error?.code === "ENOENT") {
          // Not produced yet — the encode run started at session creation
          // writes it early; the caller holds the request until it appears. Unless
          // production has ended in an error, in which case nothing is going to
          // write it and holding the request only spends the viewer's patience.
          return this.#failedOrWarming(session, "the header is not written yet");
        }
        logger.error(
          `transcode ${session.id} could not serve ${escapeLogLine(initFileName)}: ${escapeLogLine(error?.message ?? error)}` +
          (error?.stack ? `\n${error.stack}` : "")
        );
        return {
          kind: "failed",
          message: failureDetail(`Could not serve ${initFileName}`, error)
        };
      }
    }

    // Which run's copy answers, when several have written this name. Chosen by
    // what the copies CARRY, not by which run is newest — see #chooseProducedCopy.
    const mediaIndex = session.segmentFormat.segmentIndexFromName(fileName);
    const filePath = mediaIndex >= 0 ? this.#host.segmentStore.pathOfName(session.outputKey ?? "", fileName) :
      path.join(this.#host.segmentStore.pathFor(session.outputKey ?? ""), fileName);
    const isPlaylist = fileName === PLAYLIST_FILE_NAME;
    if (!isPlaylist) {
      // A REQUEST SAYS THE VIEWER IS HERE, AND NOTHING ELSE. It does not say
      // where they are — that is what they state themselves — and it steers no
      // encoder: the segment either exists and is served, or does not and is
      // waited for (`noteHeld`).
      const requested = session.segmentFormat.segmentIndexFromName(fileName);
      if (requested >= 0) {
        this.#noteViewerSeen(session, consumerId);
        // A viewer who has caught up must not wait out the monitor's interval —
        // but only if they HAVE caught up, which is why this re-evaluates the
        // same condition instead of resuming outright.
        this.#host.cushion.reportCushionFor(session);
      }
    }
    // Whether the file is there is asked on its own, and nothing else shares
    // this catch. Everything below is PREPARATION of a file that exists, and a
    // failure there means something entirely different from "not produced yet"
    // — but for one release the two were caught together, so an undeclared name
    // in the fMP4 path read as "the segment is not ready". Every poll threw the
    // same ReferenceError, every poll answered "wait", and playback never began
    // on any file cut at keyframes (2.9.124; measured 2026-08-08: segment #0
    // held for 45 281 ms with twelve finished segments on disk).
    const look = createReadParts();
    try {
      const beforeLook = this.#threadTime.read();
      if (!filePath) return this.#holdForProduction(session, fileName, isPlaylist, options);
      if (delivery) await measure("FileRead", "locate", () => access(filePath));
      else await access(filePath);
      look.add(beforeLook, this.#threadTime.read());
    } catch {
      // Not produced yet.
      return this.#holdForProduction(session, fileName, isPlaylist, options);
    }
    try {
      // Existing is not the same as finished. The `hls` muxer writes each
      // segment to a temporary name and renames it when it ends the segment —
      // at its cut, but also on SIGTERM and when its input stops, so a file
      // appearing there proves only that the muxer let go of it. Every output
      // with a grid is therefore cut by the `segment` muxer, whose file appears
      // when writing begins and is served only once it is published below.
      if (!isPlaylist && cutsAtGivenTimes(session)) {
        // WHAT PROVES A PIECE IS WHOLE is the encoder's own word for it: it
        // names each file on a channel of its own the moment it closes it, and
        // the store keeps those names.
        //
        // What stood here instead was the existence of the NEXT file, with two
        // exceptions bolted on because it is not true. It is never true of the
        // last piece of a run — nothing is producing a next one — so the first
        // segment of every run was held: measured 2026-08-09, #807 held while
        // it lay on disk, and in August the same shape held #317 for 46 seconds
        // and then answered 404 to a browser that had given up.
        const index = session.segmentFormat.segmentIndexFromName(fileName);
        if (!this.#host.segmentStore.isClosed(session.outputKey ?? "", index)) {
          this.#explainHold(session, fileName, "the encoder has not closed it yet");
          return { kind: "warming-up", reason: "the encoder has not closed it yet" };
        }
      }

      // Formats whose segments need correcting before they are valid against
      // the session's cached init are read whole and passed through the format
      // module; the rest stream straight off disk.
      if (!isPlaylist && session.segmentFormat.needsSegmentRewrite) {
        const index = session.segmentFormat.segmentIndexFromName(fileName);
        // Players may fetch the init and first media segment concurrently.
        // Both responses must use the same retained init before rewriting.
        let derivedInit = null;
        const keptInit = this.#host.segmentStore.initOf(session.outputKey ?? "");
        if (!keptInit) {
          const init = cutsAtGivenTimes(session)
            ? await this.#initFromFirstSegment(session, observation)
            : await readInit();
          derivedInit = this.#standingInit(session, init);
          if (!derivedInit) {
            return this.#failedOrWarming(session, "no published piece carries the header yet");
          }
        }
        const read = createReadParts();
        const beforeRead = this.#threadTime.read();
        const raw = delivery ? await measure("FileRead", "read-file", () =>
          this.#host.segmentStore.readSegmentBytes(session.outputKey ?? "", index, filePath), readBytes) :
          await this.#host.segmentStore.readSegmentBytes(session.outputKey ?? "", index, filePath);
        if (!raw) return this.#holdForProduction(session, fileName, isPlaylist, options);
        read.add(beforeRead, this.#threadTime.read());
        // Self-contained pieces carry the init header; a media segment must not.
        const bytes = cutsAtGivenTimes(session) && session.segmentFormat.stripInit
          ? measure("Rewrite", "strip-init", () => session.segmentFormat.stripInit(raw), bytes => deliverySize(bytes?.length))
          : raw;
        // The header both the judgement and the rewrite use: the kept one, or
        // the one derived for this request when none is kept (computed once).
        const initBytes = keptInit ?? derivedInit;
        // WHOLE OR SHORT IS A JUDGEMENT ABOUT BYTES, and the format that
        // knows how to read them makes it (`judgeTracks`). What is done about
        // the answer is this path's business and stays here: a whole piece is
        // served, a short one is removed so it can be made again.
        const verdict = session.segmentFormat.judgeTracks ? measure("Rewrite", "judge",
          () => session.segmentFormat.judgeTracks(raw, bytes, initBytes), result => result?.whole ? {} :
            deliveryOutcome("failed", !result ? "unavailable" : result.serve ? "non-whole" : "non-servable")) : null;
        if (verdict && !verdict.whole) {
          logger.warn(
            `transcode ${session.id} segment #${index} is short of a track — ` +
            `${filePath}, ${raw.length} bytes on disk, ${bytes.length} of body, ` +
            `${verdict.fragmentTracks} track(s) in its fragments against ` +
            `${verdict.sessionTracks} the session's header declares and ` +
            `${verdict.ownTracks} its own declares — ${verdict.because}`
          );
          if (!verdict.serve) {
            try {
              await unlink(filePath);
            } catch {
              // Already gone: either way nothing to do.
            }
            // What the store remembers of this directory is stale the moment a
            // file is taken out of it.
            this.#host.segmentStore.forget(session.outputKey ?? "");
            return { kind: "warming-up", reason: "the piece on disk was short of a track and was removed to be made again" };
          }
        }
        // Where this segment REALLY begins, taken from the piece itself, and
        // only from the playlist when the piece does not say.
        //
        // The playlist's own answer is built from the container's keyframe
        // index, and an index can be wrong: measured 2026-08-06 on a Matroska
        // file whose index claimed a keyframe at 157.99 s where the real ones
        // were 153.82 and 164.247. ffmpeg cut at 153.82, and stamping that
        // picture with 157.99 told the player it belonged four seconds later
        // than it did — while subtitles, extracted straight from the source,
        // kept the true times. Speech and text drifted apart by 4.17 s.
        //
        // Read from `raw`, before the header is stripped: the position lives
        // in an empty edit in the piece's own `moov`, which `stripInit`
        // removes. Identical to the playlist's figure whenever the index is
        // honest, so nothing changes for a well-formed file.
        const trueStart = cutsAtGivenTimes(session)
          ? session.segmentFormat.readSegmentStartSeconds?.(raw) ?? null
          : null;
        const declaredStart = this.#host.outputTimes.segmentStartTime(session, index);
        if (trueStart !== null) {
          this.#host.outputTimes.noteRunLanding(session, index, trueStart);
          this.#host.outputTimes.noteIndexAccuracy(session, index, trueStart, declaredStart);
        }
        // WHERE THE PLAYER WAS TOLD THIS SEGMENT BEGINS, which is the playlist
        // it holds and nothing else. The published text is fixed when the
        // session is created; `#segmentStartTime` reads a table that a
        // correction may since have moved, and a stamp taken from the moved
        // table describes a timeline the player has never seen.
        const publishedStart = this.#host.outputTimes.publishedStartTime(session, index);
        // A player places a fragment by the playlist. If the bytes claim a
        // different position, the fragment does not land where the fragment was
        // expected, hls.js finds the range still unbuffered and asks for the
        // same fragment again — for ever. Measured 2026-08-17: a seek to
        // 1590.4 s produced audio segments #292/#293 whose own timeline said
        // 1587.892 and 1592.692 against a playlist saying 1585.376 and
        // 1590.585, and the browser fetched those two segments 1908 times each
        // over ten minutes, every one of them served in 4 ms. The film was dead
        // and no line said why.
        //
        // So the stamp follows the playlist whenever the two disagree by more
        // than a player will bridge. hls.js bridges up to `maxBufferHole`,
        // which it defaults to 0.5 s — that is the player's own published
        // figure, not a number chosen here. Within it the file's own position
        // is kept, because it is the honest one and it is what keeps speech and
        // subtitles together on a file whose index is slightly out (2026-08-06,
        // 4.17 s of drift on a Matroska index that lied).
        // STAMPED WITH ITS OWN TRUE START, always. Two attempts at moving it
        // toward the playlist both made things worse, and the reason is in what
        // the first segment of a run is: it is not CUT at all — it begins where
        // ffmpeg's seek landed. The picture must land on a keyframe; the sound
        // needs none and starts at the instant asked for. So after every
        // restart the two runs genuinely begin at different real times, and the
        // whole run carries that difference (field 2026-08-17: the sound's
        // #292 began at 1587.892 s and #293 at 1592.692 s — exactly one segment
        // apart, the whole run shifted 2.5 s from the grid).
        //
        // Labelling each track with its own true time is therefore what keeps
        // picture and sound together in real time. Moving them onto the
        // published grid — separately (2.24.1) or by one family offset (2.25.0)
        // — closes a gap that is real and opens one that is not: it desynced
        // playback in the field within the hour, twice.
        //
        // What that leaves unsolved is the reason those attempts were made: a
        // playlist that disagrees with the media by more than a player bridges
        // makes hls.js refetch the same fragment for ever (1908 times each for
        // two segments, measured). The answer to THAT is to make the published
        // grid agree with where the runs really begin — not to relabel the
        // media. Recorded as its own roadmap item rather than guessed at here.
        const stampStart = trueStart ?? publishedStart;
        if (trueStart !== null) {
          this.#host.outputTimes.notePlaylistDisagreement(session, index, trueStart, publishedStart);
        }
        const prepared = measure("Rewrite", "rewrite", () => session.segmentFormat.prepareSegmentBytes(bytes, {
          startSeconds: stampStart,
          rawBytes: raw,
          initBytes
        }), value => deliverySize(value?.length));
        observation?.setBytes(prepared.length);
        this.#noteSegmentServed(session);
        this.#host.encodeRuns.noteRunProducedSegment(session, filePath);
        logger.info(
          `[fragment-file] transcode ${session.id} ${fileName} bytes=${prepared.length} ` +
          `lookMs=${look.wallMs.toFixed(1)} look=${look.text()} ` +
          `readMs=${read.wallMs.toFixed(1)} read=${read.text()}`
        );
        return {
          kind: "file",
          stream: Readable.from([prepared]),
          contentType: session.segmentFormat.segmentContentType,
          isPlaylist: false
        };
      }
      if (!isPlaylist) {
        if (this.#host.segmentStore.pathOfName(session.outputKey ?? "", fileName) !== filePath)
          return this.#holdForProduction(session, fileName, isPlaylist, options);
        this.#noteSegmentServed(session);
        this.#host.encodeRuns.noteRunProducedSegment(session, filePath);
      }
      const stream = isPlaylist ? createReadStream(filePath) :
        createReadStream(filePath, { highWaterMark: SEGMENT_READ_HIGH_WATER_MARK });
      if (delivery) {
        const mark = delivery.operation(isPlaylist ? "MediaList" : "FileRead", isPlaylist ? "list-physical" : "read-stream", coords);
        const startedAt = delivery.now();
        mark("begin", { startedAt });
        stream.once("end", () => mark("end", { startedAt, endedAt: delivery.now(), outcome: "success", sizeBytes: stream.bytesRead }));
        stream.once("close", () => {
          if (!stream.readableEnded) mark("discard", { startedAt, endedAt: delivery.now(), ...deliverySize(stream.bytesRead),
            ...deliveryOutcome("cancelled", "aborted") });
        });
      }
      return {
        kind: "file",
        stream,
        contentType: isPlaylist
          ? "application/vnd.apple.mpegurl"
          : session.segmentFormat.segmentContentType,
        isPlaylist
      };
    } catch (error) {
      if (error?.code === "ENOENT") {
        // The file went away between the check and the read — a leftover being
        // removed so it can be produced again. Means exactly what never having
        // existed means.
        return this.#holdForProduction(session, fileName, isPlaylist, options);
      }
      // Anything else is a fault in producing the answer. Name it: a request
      // answered "wait" for ever tells the viewer nothing and leaves no trace
      // of what actually happened.
      logger.error(
        `transcode ${session.id} could not serve ${escapeLogLine(fileName)}: ${escapeLogLine(error?.message ?? error)}` +
        (error?.stack ? `\n${error.stack}` : "")
      );
      return {
        kind: "failed",
        message: failureDetail(`Could not serve ${fileName}`, error)
      };
    }
  }

  #noteSegmentServed(session) {
    // Cold-start: the time from the create request to a playable first
    // segment, measured once per output.
    const coldStartMs = this.#host.coldStarts.noteSegmentServed(session);
    if (coldStartMs !== null) {
      // Data is flowing again, so the next loss starts its backoff afresh
      // rather than inheriting the delay of the last one.
      this.#host.encodeRuns.resetInputRetry(session);
      logger.info(`cold-start ${session.id.slice(0, 8)}: first-segment ready +${coldStartMs}ms`);
    }
  }

  /**
   * Whether a piece already given to a viewer can still be served from what is
   * stored under the key of the output that made it, after that output has
   * gone.
   *
   * WHY THIS EXISTS (roadmap item 97, step 11). A repeat of an address must be
   * answered by what answered it the first time: the player holds that
   * output's header, and a piece of another output under the same address may
   * not decode under it. When the output itself has been disposed, its pieces
   * and its header stay in the store until the disk needs the room — so the
   * very bytes that were given can be given again.
   *
   * @param {string} goneKey
   * @param {string} fileName
   * @returns {boolean}
   */
  hasStoredPiece(goneKey, fileName) {
    const format = this.#host.segmentFormatOfKey(goneKey);
    if (!format) {
      return false;
    }
    if (format.initFileName !== null && fileName === format.initFileName) {
      return Boolean(this.#host.segmentStore.initOf(goneKey));
    }
    if (!format.isSegmentFileName(fileName)) {
      return false;
    }
    const index = format.segmentIndexFromName(fileName);
    return this.#host.segmentStore.isClosed(goneKey, index) &&
      Boolean(this.#host.segmentStore.pathOfName(goneKey, fileName));
  }

  /**
   * That stored piece, prepared exactly as it would have been served while its
   * output lived: its header stripped where the piece carries one, and stamped
   * with where it truly begins or, where it does not say, where the playlist
   * the player holds puts it.
   *
   * `like` is the picture the address belongs to. Every output interchangeable
   * with it publishes one timeline, so its playlist is the gone output's too.
   *
   * @param {string} goneKey
   * @param {string} likeId - The picture the address belongs to.
   * @param {string} fileName
   * @returns {Promise<{ kind: "file", stream: Readable, contentType: string, isPlaylist: false } | null>}
   */
  async storedPieceOf(goneKey, likeId, fileName, delivery) {
    return this.#withMaterialRead(goneKey, () => this.#storedPieceOf(goneKey, likeId, fileName, delivery));
  }

  async #storedPieceOf(goneKey, likeId, fileName, delivery) {
    const like = isOutputName(likeId) ? this.#host.outputs.get(likeId) : null;
    const format = this.#host.segmentFormatOfKey(goneKey);
    const spec = this.#host.specOfKey(goneKey);
    if (!format || !spec || !like || !this.hasStoredPiece(goneKey, fileName)) {
      return null;
    }
    const retained = delivery?.operation("HTTP", "handler");
    const answer = (bytes, contentType) => {
      // The former output is not the live output used for its geometry.
      // Retain the actual reads, without giving that output's alias to these bytes.
      retained?.("end", { ...deliverySize(bytes?.length), outcome: "success", reason: "missing-identity" });
      return { kind: "file", stream: Readable.from([bytes]), contentType, isPlaylist: false };
    };
    if (format.initFileName !== null && fileName === format.initFileName) {
      return answer(this.#host.segmentStore.initOf(goneKey), format.initContentType);
    }
    const index = format.segmentIndexFromName(fileName);
    let raw;
    try {
      raw = delivery ? await deliveryCall(delivery, "FileRead", "read-held", { sn: index },
        () => this.#host.segmentStore.readSegmentBytes(goneKey, index), readBytes) :
        await this.#host.segmentStore.readSegmentBytes(goneKey, index);
      if (!raw) return null;
    } catch {
      return null;
    }
    if (!format.needsSegmentRewrite) {
      return answer(raw, format.segmentContentType);
    }
    const view = { segmentFormat: format, spec, timeline: like.timeline };
    const selfContained = cutsAtGivenTimes(view);
    const bytes = selfContained && format.stripInit ? deliveryCall(delivery, "Rewrite", "strip-init", { sn: index },
      () => format.stripInit(raw), value => deliverySize(value?.length)) : raw;
    const trueStart = selfContained ? format.readSegmentStartSeconds?.(raw) ?? null : null;
    const prepared = deliveryCall(delivery, "Rewrite", "rewrite", { sn: index }, () => format.prepareSegmentBytes(bytes, {
      startSeconds: trueStart ?? this.#host.outputTimes.publishedStartTime(like, index),
      rawBytes: raw,
      initBytes: this.#host.segmentStore.initOf(goneKey)
    }), value => deliverySize(value?.length));
    logger.info(`[hold] ${fileName} served from the stored pieces of ${goneKey}, the output that first answered it`);
    return answer(prepared, format.segmentContentType);
  }

  /**
   * Whether a piece of `liveKey` may stand where a piece of `goneKey` was
   * given: the two headers compared by the product's own rule
   * (`init-compat.js`), which refuses anything it cannot show a decoder
   * ignores. A header not yet made is no proof, and so is a refusal.
   *
   * @param {string} goneKey
   * @param {string} liveKey
   * @returns {{ compatible: boolean, differences: string[] }}
   */
  headersCompatible(goneKey, liveKey) {
    const verdict = this.#host.compareInits(
      this.#host.segmentStore.initOf(goneKey),
      this.#host.segmentStore.initOf(liveKey)
    );
    return { compatible: verdict.compatible === true, differences: verdict.differences ?? [] };
  }

  /**
   * Say WHY a segment is being held, at most once every few seconds per file.
   *
   * A hold is silent today, and that silence has now cost three releases: a
   * file that exists, a route that answers "not yet", and nothing anywhere
   * saying which of the several reasons applied. Measured 2026-08-09: a run
   * begun mid-file at segment #317 produced two minutes of video from #317
   * upwards at 10.5x, and #317 itself was held 46 s and then answered 404 once
   * the browser had given up — with not one line about the cause.
   *
   * @param {HlsSession} session
   * @param {string} fileName
   * @param {string} reason
   * @returns {void}
   */
  #explainHold(session, fileName, reason) {
    const now = Date.now();
    const state = this.#stateFor(session);
    const last = state.holdExplainedAt.get(fileName) ?? 0;
    if (now - last < 5_000) {
      return;
    }
    state.holdExplainedAt.set(fileName, now);
    const index = session.segmentFormat.segmentIndexFromName(fileName);
    // What the encoder has actually DONE since it restarted. "Alive at the right
    // index" was as far as the old line went, and it left the two possible
    // causes indistinguishable: an encoder waiting for torrent pieces looks
    // exactly like one that is encoding and simply has not finished. The
    // difference is whether its position has moved at all.
    // Where this run began, from the run — the same reckoning
    // `processedSeconds` is counted in. A table lookup here can disagree with
    // it by the distance between the two grids, which is enough to print a
    // negative "produced" and send the reader after the torrent when the
    // encoder is the subject.
    const progress = this.#host.encodeRuns.progressOf(session, index);
    const runStartSeconds = Number.isFinite(progress?.startPositionSeconds)
      ? progress.startPositionSeconds
      : this.#host.runStartTimeFor(session, this.#host.encodeRuns.earliestStartOf(session) ?? 0);
    const position = Number(progress?.processedSeconds);
    const produced = Number.isFinite(position) ? position - runStartSeconds : null;
    const liveRuns = this.#host.encodeRuns.liveRunsOf(session);
    const measured = liveRuns
      .reduce((best, run) => Math.max(best, run.speedX || 0), 0);
    const speed = measured > 0 ? `${measured.toFixed(2)}x` : "n/a";
    const why = liveRuns.length === 0 ? ` — no encoder runs${index >= 0 ? `: ${describeInputWait(this.#host.inputWaitOf?.(session, index))}` : ""}`
      : produced !== null && produced <= 0 ? " — the encoder has not moved, so it is waiting on its input" : "";
    logger.warn(
      `transcode ${session.id} holding ${fileName}: ${reason} ` +
      `(runs from #${this.#host.encodeRuns.earliestStartOf(session) ?? "?"}, viewer at #${this.#host.outputTimes.segmentIndexForTime(session, this.#host.viewerSecondsOn(session))}, ` +
      `encoder ${liveRuns.length > 0 ? "alive" : "stopped"}, index #${index}, ` +
      `produced ${produced === null ? "nothing yet — no position reported" : `${produced.toFixed(1)}s`} ` +
      `at ${speed}${why})`
    );
  }

  /**
   * What an absent file answers when production has failed.
   *
   * @param {object} session
   * @param {string} [reason] - What a request that is held waits for.
   * @returns {{ kind: "failed", message: string } | { kind: "warming-up", reason?: string }}
   */
  #failedOrWarming(session, reason) {
    if (!this.#host.encodeRuns.hasFailed(session)) {
      return reason ? { kind: "warming-up", reason } : { kind: "warming-up" };
    }
    return {
      kind: "failed",
      message: this.#host.encodeRuns.lastErrorOf(session) || "ffmpeg failed for this transcode session."
    };
  }

  #holdForProduction(session, fileName, isPlaylist, options) {
    let ranked = null;
    if (!isPlaylist) {
      const index = session.segmentFormat.segmentIndexFromName(fileName);
      const address = session.outputKey ?? "";
      const { rank, topRank } = this.#host.encodeOrchestrator.rankAt(address, index);
      ranked = { address, rank, topRank };
      if (Number.isFinite(index) && topRank > 0 && rank === 0) {
        return { kind: "superseded", ranked };
      }
    }
    // The file is not there and production has ended in an error: nothing is
    // going to write it, so the viewer is told instead of held.
    if (this.#host.encodeRuns.hasFailed(session)) {
      return this.#failedOrWarming(session);
    }
    if (this.#host.encodeRuns.isWaitingForInput(session)) {
      // The data went away and is being fetched again. Holding the request is
      // the truthful answer: nothing is broken and there is nothing for the
      // viewer to retry. Only what is NOT on disk is held for it — a piece that
      // exists is whole, and it is served whatever the encoder is doing.
      return { kind: "warming-up", ranked, reason: "its input is being fetched again" };
    }
    if (!isPlaylist) {
      this.#explainHold(session, fileName, "the file is not on disk");
    }
    // A segment was requested that ffmpeg has not produced yet. The caller holds
    // the request; where encoders work is the plan's, and nothing here moves one.
    if (!isPlaylist) {
      const requestedIndex = session.segmentFormat.segmentIndexFromName(fileName);
      // A segment in nobody's zone has been refused above and is not held:
      // nothing is going to produce it, and holding it only spends the player's
      // patience.
      //
      // Of a watched film no segment is in nobody's zone: since `ea9d1edc` the
      // map gives every one of them at least rank 1, those behind the viewer
      // included. So a request for segment #0 is held like any other, and a
      // player that asked a new track for it would wait for a segment it does
      // not need (measured 2026-08-15: 63 s of spinner after a track that had
      // been made ready in 7). It is the page that starts a new track at the
      // playhead.
      //
      // WHETHER ANYBODY IS COMING FOR IT, asked of the encoding (`rankAt`,
      // which also tells "in nobody's zone" from "no map yet"). The same walk
      // was written out here and could answer only yes or no, so the RANK was
      // discarded at the one point where a viewer measurably waits for a named
      // segment; it goes back out with the answer, because the wait is measured
      // by whoever holds the request.
      this.#noteWanted(session, requestedIndex);
    }
    return { kind: "warming-up", ranked, reason: this.#reasonNotOnDisk(session, fileName, isPlaylist) };
  }

  /**
   * What a file that is not on disk waits for, in words for the log: the
   * segment is not made yet, and whether an encoder is making it, is running
   * elsewhere, or does not run at all. Only what changes with the state is
   * named, so a request woken again with the same state says nothing new.
   *
   * @param {HlsSession} session
   * @param {string} fileName
   * @param {boolean} isPlaylist
   * @returns {string}
   */
  #reasonNotOnDisk(session, fileName, isPlaylist) {
    if (isPlaylist) {
      return "the playlist is not written yet";
    }
    const index = session.segmentFormat.segmentIndexFromName(fileName);
    const live = this.#host.encodeRuns.liveRunsOf(session);
    if (live.length === 0) {
      return "the segment is not made yet and no encoder is running for this output";
    }
    const covering = this.#host.encodeRuns.liveRunCovering(session, index);
    if (covering) {
      return `the segment is not made yet; an encoder is making it (run from #${covering.from})`;
    }
    return "the segment is not made yet and no running encoder covers it";
  }

  /**
   * Record that a segment nobody has made yet is wanted, and say so when it lies
   * behind every encoder of this output.
   *
   * A REQUEST STEERS NO ENCODER. This used to be where one did: a request far
   * from the encode head restarted ffmpeg there, and in the field one seek
   * produced nine restarts in a minute, because a player holds a couple of
   * dozen requests open at once and none of them is "the one the viewer ended
   * on". What is missing in front of a viewer is stated by the priority map,
   * and placing encoders on it is the plan's work. What is left here is a
   * record for the restart accounting and a line for whoever reads the log.
   *
   * The map does count one held request: the one for the segment just before
   * its viewer's place, which is the same place read on the player's own times
   * (`noteHeld`, torrent-tv/meta#261). Being one step from the place, it cannot
   * send an encoder from one request to another.
   *
   * @param {HlsSession} session
   * @param {number} index
   * @returns {void}
   */
  #noteWanted(session, index) {
    // When this segment was FIRST asked for and nobody was producing it. The
    // restart itself costs 0.7-1.3 s (measured 2.9.132), while a seek costs
    // 5-8 s end to end — so most of the wait happens before a restart is even
    // decided on, and that is what this records.
    this.#host.encodeRuns.noteWanted(session, index);
    if (!this.#host.encodeRuns.isLive(session) || index < 0) {
      return;
    }
    const head = this.#host.encodeRuns.earliestStartOf(session) ?? 0;
    if (index < head) {
      // Nothing running goes backwards, so nothing running will make it.
      this.#explainHold(
        session,
        session.segmentFormat.segmentFileName(index),
        `it is behind the run (#${head}); where the viewers are is what places encoders`
      );
    }
  }

  /**
   * The init header of an output whose pieces carry their own, derived from
   * the pieces already published.
   *
   * The header is a fact of production and is kept when the first piece that
   * carries it is published (`keepHeaderOfPublished`); this derivation stays
   * for an output published before that listener existed and for a piece that
   * was not seen by it. It reads the proven pieces ONE AT A TIME, in order, and
   * stops at the first whose header carries the tracks the output declares (when
   * nothing is declared it never stops early and returns the header with the
   * most tracks, which no one keeps): no
   * earlier piece is kept while the next is read, and the cost does not grow
   * with how far production has run ahead of the first request. Concurrent
   * callers for one output share one derivation.
   *
   * Scans in order rather than assuming segment 0: a run started by a seek
   * begins at whatever index the viewer asked for.
   *
   * @param {HlsSession} session
   * @returns {Promise<Buffer | null>}
   */
  #initFromFirstSegment(session, observation) {
    const key = session.outputKey ?? "";
    let pending = this.#derivations.get(key);
    const joined = pending !== undefined;
    if (!pending) {
      const delivery = observation?.delivery;
      const mark = delivery?.operation(session.spec.carries === "audio-only" ? "P13.a" : "P13.v", "init-derived",
        observation.coords.sn === "init" ? observation.coords : { ...observation.coords, sn: "init", item: `${observation.coords.output}-init` });
      const startedAt = delivery?.now();
      mark?.("begin", { startedAt, initMode: "first-piece" });
      const evidence = mark ? {} : null;
      pending = this.#deriveInitFromPieces(session, observation);
      if (mark) pending = pending.then(bytes => {
        evidence.result = mark("end", { startedAt, endedAt: delivery.now(), initMode: "first-piece", ...(bytes?.length ?
          { outcome: "success", sizeBytes: bytes.length } : deliveryOutcome("failed", "missing-publication")) });
        return bytes;
      }, error => {
        mark("end", { startedAt, endedAt: delivery.now(), initMode: "first-piece", ...deliveryOutcome("failed", "failed") });
        throw error;
      });
      pending = pending.finally(() => this.#derivations.delete(key));
      if (evidence) this.#derivationEvidence.set(pending, evidence);
      this.#derivations.set(key, pending);
    }
    if (joined && observation?.coords.sn === "init") {
      const evidence = this.#derivationEvidence.get(pending);
      const { delivery } = observation;
      const mark = delivery.operation(observation.row, "init-lookup", observation.coords);
      return pending.then(bytes => {
        if (bytes?.length) {
          const result = evidence?.result;
          const exact = result && ["page", "action", "revision", "consumer", "seekId", "generation"]
            .every(key => result.scope[key] === delivery.scope[key]) && observation.coords.output === result.output;
          mark("ready", { sizeBytes: bytes.length, ...(exact ?
            { predecessor: deliveryRef(result) } : { reason: "missing-predecessor" }) });
        }
        return bytes;
      });
    }
    return pending;
  }

  /**
   * How many tracks a complete header must declare, ANSWERED and not assumed.
   *
   * The probe already knows the source's stream list, and the output maps at
   * most one of each (`-map 0:v:0? -map 0:a:0?`), so the count follows from
   * what the source actually has. A film with no soundtrack expects one; an
   * ordinary file expects two; neither is a convention. Zero means unknown (no
   * cached probe of the file).
   *
   * Deriving it from the produced pieces instead reads correctly only once a
   * piece carrying every track exists, and the whole point is the moment BEFORE
   * that: early pieces written before the video was muxed would set the
   * requirement to one and wave through exactly the header this exists to
   * reject. Only the piece in hand is consulted by the keeper; the
   * derivation reads one piece at a time and prefers a piece carrying more
   * than the probe led us to expect.
   *
   * @param {HlsSession} session
   * @returns {number} 0 when unknown, otherwise 1 or 2.
   */
  #declaredTrackCount(session) {
    const declared = this.#host.declaredTracks(session);
    // Zero is "unknown": no cached probe of the file. No piece then proves the
    // set complete, so no header is kept for the output on a guess.
    return (declared.video ? 1 : 0) + (declared.audio ? 1 : 0);
  }

  /**
   * The header a request serves: kept for the output when its declared tracks
   * are known, served as it is (and derived again by the next request) when
   * they are not.
   *
   * @param {HlsSession} session
   * @param {Buffer | null} init
   * @returns {Buffer | null}
   */
  #standingInit(session, init) {
    if (this.#declaredTrackCount(session) === 0) return init ?? null;
    return this.#host.segmentStore.keepInit(session.outputKey ?? "", init);
  }

  /**
   * The header one piece carries, as the output shares it.
   *
   * @param {HlsSession} session
   * @param {Buffer} bytes - The whole piece.
   * @returns {{ init: Buffer, tracks: number | null } | null} Null when the piece
   *   carries no header; `tracks` is null for a format that cannot count them.
   */
  initFromPiece(session, bytes) {
    const format = session.segmentFormat;
    if (typeof format.extractInit !== "function") {
      return null;
    }
    const ownInit = format.extractInit(bytes);
    const init = ownInit && format.prepareSharedInit ?
      format.prepareSharedInit(ownInit, {
        audioEncoderDelay: session.spec.transcodesAudio ? 1024 : 0
      }) : ownInit;
    if (!init || init.length === 0) {
      return null;
    }
    return {
      init,
      tracks: typeof format.countInitTracks === "function" ? format.countInitTracks(init) : null
    };
  }

  async #deriveInitFromPieces(session, observation) {
    if (typeof session.segmentFormat.extractInit !== "function") {
      return null;
    }
    const key = session.outputKey ?? "";
    const declaredCount = this.#declaredTrackCount(session);
    let expectedTracks = declaredCount;
    let best = null;
    let bestTracks = 0;
    let numbers;
    try {
      numbers = this.producedNumbers(session);
    } catch {
      return null;
    }
    for (const index of numbers) {
      try {
        // The first copy WITH BYTES IN IT, not the first name: a run stopped
        // with a piece open leaves an empty file under the same name, and
        // taking that one skips a number whose header is sitting in the run
        // before it.
        const found = await this.#firstCopyWithBytes(session, session.segmentFormat.segmentFileName(index));
        if (!found) {
          continue;
        }
        const publication = observation || this.#host.openingTraceFor?.(session.file.sourceKey) ?
          this.#host.segmentStore.observedPublicationOf(key, index) : undefined;
        const bytes = observation ? await deliveryCall(observation.delivery, "FileRead", "read-file", observation.coords,
          () => this.#host.segmentStore.readSegmentBytes(key, index, found), readBytes) :
          await this.#host.segmentStore.readSegmentBytes(key, index, found);
        if (!bytes) continue;
        if (typeof session.segmentFormat.countSegmentTracks === "function") {
          expectedTracks = Math.max(expectedTracks, session.segmentFormat.countSegmentTracks(bytes));
        }
        const derived = this.initFromPiece(session, bytes);
        if (!derived) {
          continue;
        }
        // The requirement is APPLIED here: the first header found is not taken,
        // because a piece written before the video was muxed supplies an
        // audio-only header, and that header is kept for the output's whole
        // life, because the player fetches `#EXT-X-MAP` once. Measured
        // 2026-08-11: `videoWidth=0`, `totalVideoFrames=0`, `readyState=4` —
        // sound playing and no picture, for as long as the session lasted.
        const tracks = derived.tracks ?? expectedTracks;
        if (publication && this.#host.segmentStore.observedPublicationOf(key, index) === publication) {
          this.#initOrigins.set(derived.init, { session, publication });
        }
        if (declaredCount > 0 && tracks >= expectedTracks) {
          return this.#host.segmentStore.keepInit(key, derived.init);
        }
        if (tracks > bestTracks) {
          best = derived.init;
          bestTracks = tracks;
        }
      } catch {
        // Being written right now — try the next one.
      }
    }
    if (best !== null && declaredCount > 0) {
      // Nothing carried the full set. The source is probably missing a stream;
      // serving the richest header found is right, and saying so makes the
      // other possibility — every piece so far written before the video was
      // muxed — visible rather than silent.
      logger.warn(
        `transcode ${session.id} no piece declared ${expectedTracks} tracks; ` +
        `serving an init with ${bestTracks}`
      );
    }
    return best;
  }

  /**
   * A piece of an output has been published: when the output has no header kept
   * and this piece carries the tracks it declares, keep the header from it.
   * When the output's declared tracks are unknown (no cached probe) nothing is
   * kept: no piece proves the set complete.
   *
   * Production owns the header, so it is recorded when production publishes the
   * piece that proves it, before anybody asks for a file. Pieces are taken one
   * at a time, in the order they were published, and one already kept ends it.
   *
   * @param {string} key - The output's address.
   * @param {number} index - The piece published.
   * @returns {void}
   */
  keepHeaderOfPublished(key, index) {
    if (this.#host.segmentStore.initOf(key)) {
      return;
    }
    const turn = (this.#headerTurns.get(key) ?? Promise.resolve())
      .then(() => this.#keepHeaderFrom(key, index))
      .catch((error) => {
        logger.warn(`segment store: header of ${key} not kept from #${index}: ${error instanceof Error ? error.message : String(error)}`);
      })
      .finally(() => {
        if (this.#headerTurns.get(key) === turn) this.#headerTurns.delete(key);
      });
    this.#headerTurns.set(key, turn);
  }

  async #keepHeaderFrom(key, index) {
    if (this.#host.segmentStore.initOf(key)) {
      return;
    }
    const session = this.#host.outputs.outputsOn(key).find((one) => cutsAtGivenTimes(one));
    if (!session || typeof session.segmentFormat.extractInit !== "function") {
      return;
    }
    const found = await this.#firstCopyWithBytes(session, session.segmentFormat.segmentFileName(index));
    if (!found) {
      return;
    }
    const publication = this.#host.openingTraceFor?.(session.file.sourceKey) ?
      this.#host.segmentStore.observedPublicationOf(key, index) : undefined;
    const bytes = await this.#host.segmentStore.readSegmentBytes(key, index, found);
    if (!bytes) return;
    const derived = this.initFromPiece(session, bytes);
    if (!derived) {
      return;
    }
    let expectedTracks = this.#declaredTrackCount(session);
    if (expectedTracks === 0) {
      return;
    }
    if (typeof session.segmentFormat.countSegmentTracks === "function") {
      expectedTracks = Math.max(expectedTracks, session.segmentFormat.countSegmentTracks(bytes));
    }
    if ((derived.tracks ?? expectedTracks) < expectedTracks) {
      return;
    }
    const standing = this.#host.segmentStore.keepInit(key, derived.init);
    if (standing === derived.init) {
      if (publication && this.#host.segmentStore.observedPublicationOf(key, index) === publication) {
        this.#initOrigins.set(standing, { session, publication });
      }
      logger.info(
        `segment store: header of ${key} kept from #${index} ` +
        `(${derived.tracks ?? expectedTracks} track(s))`
      );
    }
  }

  /**
   * A produced file that has anything in it, or null.
   *
   * For callers that need a file's CONTENTS and cannot judge them — deriving
   * the session's header is the case, since the header is what judging would
   * need. An empty file answers no question, so it is passed over.
   *
   * @param {HlsSession} session
   * @param {string} fileName
   * @returns {Promise<string | null>}
   */
  async #firstCopyWithBytes(session, fileName) {
    const held = this.#host.segmentStore.pathOfName(session.outputKey ?? "", fileName);
    if (held === null) {
      return null;
    }
    try {
      const info = await stat(held);
      return info.size > 0 ? held : null;
    } catch {
      return null;
    }
  }

  /**
   * Note that one viewer of this session is still here.
   *
   * A REQUEST IS NOT A POSITION. It says the viewer is still here and nothing
   * more: where they are is what they themselves state, on the viewer, and a
   * request cannot reach it. Asking for a segment used to write the position,
   * so two writers filled one field in turn and the priority map jumped
   * backwards several times a second — measured 2026-09-13, 77 encoder starts
   * and 141 stops in six minutes while both viewers sat frozen.
   *
   * Presence is established by arrival or an explicit opening and ends with
   * the connection. A queued request cannot restore a viewer who has left.
   *
   * @param {HlsSession} session
   * @param {string} consumerId
   * @returns {void}
   */
  #noteViewerSeen(session, consumerId) {
    // A request that names nobody is evidence about nobody.
    if (!consumerId) {
      return;
    }
    this.#host.viewers.join(session, consumerId)?.seen();
  }

  /**
   * A request of a viewer's player is held: the viewer keeps which segment it
   * waits for until `noteReleased`, and the encoders are planned again when that
   * is the segment just before their place, the one the map counts them from
   * (`PriorityOrchestrator`). Asked again on every look at a held request: one
   * the viewer already keeps changes nothing. One a seek dropped is kept again
   * under the seek it was made after, and the map counts nobody from it.
   *
   * A playlist or an init segment belongs to no position, and a request that
   * names nobody states nothing about anybody.
   *
   * @param {{ sessionId: string, fileName: string, consumerId: string, seekId: string | null }} request -
   *   The same object until the request ends.
   * @returns {void}
   */
  noteHeld(request) {
    const session = isOutputName(request.sessionId) ? this.#host.outputs.get(request.sessionId) : null;
    const viewer = session ? this.#host.viewers.getForOutput(session, request.consumerId) : null;
    const segment = session?.segmentFormat.segmentIndexFromName(request.fileName) ?? -1;
    if (!viewer || !(segment >= 0)) {
      return;
    }
    const isNew = viewer.startsWaiting(request, { outputId: session.id, segment, seekId: request.seekId });
    if (isNew && segment === this.#segmentOfPlace(session, request.consumerId) - 1) {
      this.#host.encodeRuns.planEncodersSoon();
    }
  }

  /**
   * A held request has ended, whichever way it did. Where its viewer was counted
   * from it the encoders are planned again: the viewer is counted from their place,
   * or still from that segment while another request for it is held.
   *
   * @param {{ consumerId: string }} request - The object given to `noteHeld`.
   * @returns {void}
   */
  noteReleased(request) {
    if (this.#host.viewers.get(request.consumerId)?.stopsWaiting(request)) {
      this.#host.encodeRuns.planEncodersSoon();
    }
  }

  /**
   * The seek a viewer stands after now, asked when their request comes.
   *
   * @param {string} consumerId
   * @returns {string | null}
   */
  seekIdOf(consumerId) {
    return this.#host.viewers.get(consumerId)?.seek?.id ?? null;
  }

  /** The segment of the player's grid a viewer stands in. @returns {number} */
  #segmentOfPlace(session, consumerId) {
    return this.#host.outputTimes.segmentIndexForTime(session, this.#host.viewerSecondsOn(session, consumerId));
  }

  /**
   * Wait for the requested segment to be published, without polling the disk.
   *
   * Ends on the publication, on the waits of this output being invalidated, on
   * the deadline, or when the requester goes — and whichever ends it, the
   * waiter is taken out of the store, so a wait with no deadline cannot outlive
   * the request it was for. Returns false at once for playlists and init files,
   * whose readiness has a different owner.
   *
   * @param {string} sessionId
   * @param {string} fileName
   * @param {number} timeoutMs - May be infinite.
   * @param {Promise<unknown> | null} [requesterGone]
   * @returns {Promise<boolean>} Whether it is worth asking for the file again.
   */
  async waitForSegment(sessionId, fileName, timeoutMs, requesterGone = null) {
    const session = isOutputName(sessionId) ? this.#host.outputs.get(sessionId) : null;
    const index = session?.segmentFormat?.segmentIndexFromName?.(fileName) ?? -1;
    if (!session || index < 0) return false;
    const state = this.#stateFor(session);
    let wake;
    const invalidated = new Promise((resolve) => {
      wake = resolve;
      state.waitListeners.add(resolve);
    });
    let finished = () => {};
    const over = new Promise((resolve) => {
      finished = resolve;
    });
    try {
      return await Promise.race([
        this.#host.segmentStore.waitFor(session.outputKey ?? "", index, timeoutMs, over),
        invalidated,
        ...(requesterGone ? [requesterGone.then(() => false)] : [])
      ]);
    } finally {
      state.waitListeners.delete(wake);
      finished();
    }
  }

  /**
   * Answer the player's report that a delivered fragment sits far from the edge
   * of its buffer, with the one fact only this side holds: which boundary the
   * segment of that number really begins at.
   *
   * The player can say the gap; it cannot say whether the cause is its own
   * loading or a run whose output no longer matches its numbering. Here both
   * are in hand — the time the playlist gave that segment, and, when the
   * segment has been served, the time it truly began at — so the line either
   * names a shifted run or clears this side of it.
   *
   * Diagnostic only: nothing is repositioned on the strength of a browser's
   * reading, deliberately, because a wrong answer here would restart an encoder
   * the viewer is waiting on.
   *
   * @param {string} sessionId
   * @param {{ sn: number, track?: string, fragStartSec: number, bufferEndSec: number, currentTimeSec: number }} report
   * @returns {boolean} False when no such session exists.
   */
  recordFragmentFar(sessionId, { sn, track, fragStartSec, bufferEndSec, currentTimeSec }) {
    const named = this.#host.outputs.get(sessionId);
    if (!named) {
      return false;
    }
    // Which of the two streams the report is about. The browser addresses
    // everything to the video session's id — the soundtrack is served under
    // `/a/<n>/` on that same id — but it is a session of its own, with its own
    // run and its own position, and that is exactly the pair this report exists
    // to tell apart. Answering an audio report from the picture's records would
    // state, confidently, something about the wrong stream.
    const onScreen = this.#host.activeOutputFor({ base: named, outputs: this.#host.outputs });
    const session = track === "audio"
      ? ([...this.#host.outputs.familyOf(onScreen)].find((member) => member.spec.carries === "audio-only") ?? onScreen)
      : onScreen;
    const gap = fragStartSec - bufferEndSec;
    const declared = this.#host.outputTimes.publishedStartTime(session, sn);
    const trueStart = this.#host.outputTimes.trueStartAt(session, sn);
    const verdict = trueStart === undefined
      // Where a segment truly began is only ever read off one that was cut on
      // an explicit list — a uniform grid has nothing to read back — so this is
      // "not recorded", which is not the same as "not produced", and the line
      // must not claim the second.
      ? "where that segment began is not recorded on this side, so the gap cannot be attributed here"
      : (() => {
        const at = this.#host.outputTimes.boundaryIndexAt(session, trueStart, this.#host.publishedGridFor(session));
        if (at === null) {
          return `it really began at ${trueStart.toFixed(3)}s, which is no boundary of this grid`;
        }
        if (at === sn) {
          return `it really began at boundary #${sn}, where it should — the gap is not this run's`;
        }
        return `it really began at boundary #${at}, ${sn - at} place(s) before its own number — ` +
          "this run's output does not match its numbering";
      })();
    logger.warn(
      `transcode ${session.id} the player is stuck: ${session.spec.carries === "audio-only" ? "sound" : "picture"} ` +
      `fragment #${sn} starts ${gap.toFixed(1)}s past ` +
      `the end of its buffer (${bufferEndSec.toFixed(1)}s, viewer at ${currentTimeSec.toFixed(1)}s, ` +
      `the playlist puts it at ${declared.toFixed(3)}s) — ${verdict}`
    );
    return true;
  }

  /**
   * Every segment number this session's OUTPUT holds, whoever produced it.
   *
   * Public because it is the one thing worth asserting about the address
   * change: two sessions of one output answer with the same list, including
   * segments the other one's encoder made.
   *
   * @param {HlsSession} session
   * @returns {number[]}
   */
  producedSegmentNumbers(session) {
    return new Set(this.producedNumbers(session));
  }

  /**
   * What this session's OUTPUT holds, asked of the one thing that owns it.
   *
   * There were two owners of this fact over one directory: the store, addressed
   * by the output's own key, and a `ProducedIndex` built per SESSION over a
   * path the store had handed out. Two viewers of one output therefore built
   * two indexes over one directory, each with its own idea of what was in it.
   *
   * @param {HlsSession} session
   * @returns {number[]} Every segment number it holds, in order.
   */
  producedNumbers(session) {
    return this.#host.segmentStore.provenNumbers(session.outputKey ?? "");
  }
}

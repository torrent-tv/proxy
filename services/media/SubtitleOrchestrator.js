/**
 * @file Subtitle orchestrator — the packet read of an embedded track and the text of a subtitle file, behind the
 * Container/Track abstraction.
 *
 * The lines a packet read finds are handed to their owner (`TrackCues.js`), which the walk hands to as well. A subtitle
 * file is converted here to WebVTT.
 */

import { subtractInclusive } from "../../utils/byte-ranges.js";
import { escapeLogLine, logger } from "../../utils/logger.js";
import { observedSubtitlePackets, observedSubtitleRanges, subtitleObservationWriter } from "../../utils/opening-owner.js";
import { createHash } from "node:crypto";
import { firstWhere } from "./container/first-where.js";
import { SubtitleFileContainer } from "./container/SubtitleFileContainer.js";
import { TextSubtitleTrack } from "./tracks/TextSubtitleTrack.js";
import { isUnavailable, strictReader } from "./container/unavailable.js";
import { sayRefusedTimestampScales } from "./SubtitleCues.js";
import { isStated, Statement } from "../../utils/own-words.js";

/** One packet of a track, as the decoded cues are kept by. */
function packetIdentity(packet) {
  return JSON.stringify([packet.ranges, packet.pts, packet.duration]);
}

/**
 * How many packets of a stretch were read, and where those lie. A run is asked for its packets at the addresses read, or
 * for each of its own when they are fewer: the work is the runs and the packets read, not the packets the runs state.
 *
 * @param {Iterable<{ count: number, address: number, size: number, at: (offset: number) => object }>} runs
 * @param {{ packets: Map<string, object>, addresses: number[] }} state - `addresses` ascends.
 */
function readAmong(runs, { packets, addresses }) {
  const ranges = [];
  let count = 0;
  const note = packet => {
    if (!packets.has(packetIdentity(packet))) return;
    count++;
    for (const range of packet.ranges) ranges.push(range);
  };
  for (const { count: stated, address, size, at } of runs) {
    const low = firstWhere(0, addresses.length, read => addresses[read] >= address);
    const high = firstWhere(low, addresses.length, read => addresses[read] >= address + stated * size);
    if (stated === 1 || stated <= high - low) {
      for (let offset = 0; offset < stated; offset++) note(at(offset));
      continue;
    }
    for (let read = low; read < high; read++) {
      // One address may have been read at several times, and one inside a packet belongs to another run.
      if (read > low && addresses[read] === addresses[read - 1]) continue;
      const offset = (addresses[read] - address) / size;
      if (Number.isInteger(offset)) note(at(offset));
    }
  }
  return { count, ranges };
}

export class SubtitleOrchestrator {
  #documents = new Map();
  #documentListeners = new Map();
  /**
   * What the packet reads hold, by `sourceKey:fileIndex` and then by track number. A read takes its file's before its first
   * await, as it takes the reading of the lines' owner: forgetting drops it, with whatever such a read still puts in it.
   *
   * @type {Map<string, Map<number, object>>}
   */
  #packetCues = new Map();
  #trackCues;
  #forget;

  /** Decode only the indexed subtitle packets whose bytes are already held. */
  async inspectPackets(params) {
    const statement = "subtitle-cues";
    const revision = params.onReadStart?.(statement);
    const requestId = params.requestId;
    const observation = params.observation ?? params;
    const observe = subtitleObservationWriter(observation, params.subtitleTrackIndex, params);
    const stale = () => params.isCurrent?.() === false || observation.isDemandCurrent?.() === false;
    let result;
    let packetCount;
    try {
      // Taken before the first read: what this read finds of a source forgotten meanwhile is dropped.
      const reading = this.#trackCues.readingOf(params.sourceKey);
      const file = `${params.sourceKey}:${params.fileIndex}`;
      let held = this.#packetCues.get(file);
      if (!held) this.#packetCues.set(file, held = new Map());
      const container = await this.containers.containerFor(params);
      const track = (await container.readTracks()).find(track => track.type === "subtitle" && track.declaredIndex === params.subtitleTrackIndex);
      sayRefusedTimestampScales(container);
      if (track?.isTextBased?.() !== true) throw new Statement("The selected subtitle track is not supported.");
      const packetResult = typeof this.containers.inspect === "function"
        ? await this.containers.inspect({ ...params, onReadStart: undefined, onReadResult: undefined,
          onNeedsRanges: undefined, onTracks: undefined }, "packets")
        : { kind: "result", value: await container.readPacketIndex(params.packetInterval) };
      const input = packetResult.kind === "result"
        ? packetResult.value.inputFor({ trackId: track.trackNumber, ...params.packetInterval }) : packetResult;
      if (input.kind !== "result") result = { ...input, requestId };
      else {
        packetCount = input.packetCount;
        observe?.({ phase: "list", packets: packetCount, ...observedSubtitleRanges(input.ranges),
          ...observedSubtitlePackets(input.packets) });
        let state = held.get(track.trackNumber);
        if (!state) held.set(track.trackNumber, state = { track, packets: new Map(), addresses: [] });
        const read = strictReader(params.readRange, params.fileSize);
        const pending = [];
        let readBytes = 0;
        const startedAt = performance.now();
        for (const packet of input.packets) {
          const identity = packetIdentity(packet);
          if (state.packets.has(identity)) continue;
          const portions = [];
          for (const [from, to] of packet.ranges) portions.push(await read(from, to));
          const bytes = Buffer.concat(portions);
          readBytes += bytes.length;
          if (packet.expectedHash && createHash("sha256").update(bytes).digest("hex") !== packet.expectedHash) {
            throw new Statement("Subtitle packet bytes do not match the declared source addresses.");
          }
          const text = container.cueTextOf(bytes, track.codecId);
          const cue = { startSeconds: packet.pts,
            endSeconds: packet.duration > 0 ? packet.pts + packet.duration : null, text };
          pending.push({ identity, cue, address: packet.ranges[0][0] });
        }
        if (pending.length > 0) {
          const completedAt = performance.now();
          this.#noteCueRead(state, params, { startedAt, completedAt, packets: pending.length, bytes: readBytes });
          observe?.({ phase: "read", packets: pending.length, serviceStart: startedAt, serviceEnd: completedAt });
        }
        // A cue read from the file is a fact about the file, not about where
        // the viewer stood when the read began. A position report moves that
        // stand every 1.5 s, so a read that crossed one used to throw away the
        // cues it had read, and those lines never reached the page
        // (torrent-tv/meta#7). They are kept and handed on. Those of a source
        // forgotten meanwhile go into what was taken of it before the first
        // read, which is held no more, and the owner of the lines drops them.
        const obsolete = params.isCurrent?.() === false;
        if (pending.length > 0) {
          for (const { identity, cue, address } of pending) {
            if (!state.packets.has(identity)) state.addresses.push(address);
            state.packets.set(identity, cue);
          }
          state.addresses.sort((first, second) => first - second);
          this.#trackCues.packets(reading, { sourceKey: params.sourceKey, fileIndex: params.fileIndex, name: params.label },
            track, [...state.packets.values()].sort((first, second) => first.startSeconds - second.startSeconds),
            observe ? observe : undefined);
        } else {
          observe?.({ phase: "unchanged" });
        }
        if (obsolete || this.#packetCues.get(file) !== held || observation.isDemandCurrent?.() === false) {
          observe?.({ phase: "stale" });
        }
        if (obsolete || this.#packetCues.get(file) !== held) {
          return { kind: "terminal", reason: "request-obsolete", requestId };
        }
        result = { kind: "result", value: { cues: [...state.packets.values()], track }, requestId };
      }
    } catch (error) {
      if (isUnavailable(error)) {
        result = { kind: "needs-ranges", ranges: [[error.start, error.end]], requestId };
      } else {
        const message = error?.message ?? String(error);
        logger.warn(`subtitle cues ${escapeLogLine(params.sourceKey)}:${params.fileIndex} track ${params.subtitleTrackIndex} ` +
          `could not be read: ${escapeLogLine(message)}`);
        result = { kind: "terminal", reason: "subtitle-cue-read-failed", requestId,
          ...(isStated(error) ? { message } : {}) };
      }
    }
    if (observe && result.kind === "needs-ranges") {
      observe({ phase: "missing", packets: packetCount, ...observedSubtitleRanges(result.ranges) });
      if (stale()) observe({ phase: "stale" });
    }
    if (observe && result.kind === "terminal") observe({ phase: "failed" });
    if (observe && result.kind === "needs-source") observe({ phase: "index-pending" });
    await params.onReadResult?.(statement, result, revision);
    return result;
  }

  /**
   * A cue read that read a packet has ended: it is said, and kept with the track's cues as the measurement that prices
   * the next read of the same track. A read during which the clock did not advance measures no rate.
   */
  #noteCueRead(state, { sourceKey, fileIndex }, { startedAt, completedAt, packets, bytes }) {
    const trackIndex = state.track.declaredIndex;
    const elapsedMs = completedAt - startedAt;
    logger.info(`subtitle cues read ${fileIndex}:${trackIndex}: packets=${packets} bytes=${bytes} in ${Number(elapsedMs.toFixed(1))}ms`);
    if (!(elapsedMs > 0)) return;
    state.sample = { id: JSON.stringify([sourceKey, fileIndex, trackIndex, startedAt, completedAt]),
      owner: "subtitle-orchestrator", clockEpoch: performance.timeOrigin, startedAt, completedAt, packets, bytes,
      rate: packets / (elapsedMs / 1000) };
  }

  /**
   * The work a pending cue read still has: its record for `scheduleStartupWork`, and the bytes it needs.
   *
   * The unit is the packet, because `inspectPackets` awaits one packet after another. The rate is that of the last
   * measured read of the same track of the same source; without one `service` is null, which the scheduler reports as
   * an unknown service.
   *
   * @param {{ operationId: string | null, sourceKey: string, fileIndex: number, trackIndex: number,
   *   packets: { count: number, ranges: number[][], runs: () => Iterable<object> } | null }} read - What
   *   `SourcePreparation.subtitleReadOf` states: how many packets, where they lie, and their runs (`PacketIndex.inputFor`).
   * @param {string | null} actionId
   * @returns {{ record: object, ranges: Array<{ start: number, end: number }> } | null} `ranges` are the file's bytes
   *   of the packets not yet decoded, with exclusive ends. Null while the packets are not known.
   */
  cueWorkOf({ operationId, sourceKey, fileIndex, trackIndex, packets }, actionId) {
    if (!packets) return null;
    const state = this.#packetCuesOf(sourceKey, fileIndex, trackIndex);
    const read = state ? readAmong(packets.runs(), state) : { count: 0, ranges: [] };
    const id = `C3/${JSON.stringify([sourceKey, fileIndex, trackIndex])}`;
    const amount = packets.count - read.count;
    const unit = "subtitle-packets";
    const sample = state?.sample;
    const service = sample?.clockEpoch === performance.timeOrigin ? {
      key: "proxy-main-thread", unit, rate: sample.rate, rateKey: sample.id,
      appliesTo: { id, actionId, operationId, amount, unit },
      capture: { ...sample, validity: "valid", ageMs: performance.now() - sample.completedAt }
    } : null;
    return {
      record: { id, actionId, operationId, kind: "work", state: "pending", remainingWork: { amount, unit }, service },
      ranges: subtractInclusive(packets.ranges, read.ranges).map(([from, to]) => ({ start: from, end: to + 1 }))
    };
  }

  /** Read a text document through the same missing-byte declarations as media. */
  async inspectFile(params) {
    const statement = "subtitle-file";
    const revision = params.onReadStart?.(statement);
    const key = `${params.sourceKey}:${params.fileIndex}`;
    const requestId = params.requestId ?? key;
    let result = this.#documents.get(key);
    if (result) result = { ...result, requestId };
    else {
      try {
        const extension = String(params.label ?? "").slice(String(params.label ?? "").lastIndexOf(".")).toLowerCase();
        if (![".srt", ".ass", ".ssa", ".vtt", ".webvtt"].includes(extension)) {
          result = { kind: "terminal", reason: "subtitle-format-not-supported", requestId };
        } else if (!Number.isSafeInteger(params.fileSize) || params.fileSize < 0 || params.fileSize > 8 * 1024 * 1024) {
          result = { kind: "terminal", reason: "subtitle-size-not-supported", requestId };
        } else {
          const bytes = await strictReader(params.readRange, params.fileSize)(0, params.fileSize - 1);
          const value = this.fileAsVtt(bytes, extension);
          result = value ? { kind: "result", value, requestId }
            : { kind: "terminal", reason: "subtitle-document-invalid", requestId };
        }
      } catch (error) {
        if (isUnavailable(error)) {
          result = { kind: "needs-ranges", ranges: [[error.start, error.end]], requestId };
        } else {
          const message = error?.message ?? String(error);
          logger.warn(`subtitle file ${escapeLogLine(params.sourceKey)}:${params.fileIndex} could not be read: ` +
            escapeLogLine(message));
          result = { kind: "terminal", reason: "subtitle-read-failed", requestId,
            message: isStated(error) ? message : "Could not read the subtitle file." };
        }
      }
      if (params.isCurrent?.() === false) return { kind: "terminal", reason: "request-obsolete", requestId };
      if (result.kind !== "needs-ranges") {
        this.#documents.set(key, result);
        for (const listener of [...(this.#documentListeners.get(key) ?? [])]) listener();
      }
    }
    await params.onReadResult?.(statement, result, revision);
    return result;
  }

  documentFor(sourceKey, fileIndex) {
    return this.#documents.get(`${sourceKey}:${fileIndex}`) ?? null;
  }

  /** What is held of the track declared at this index: the cues are kept by the container's own track number. */
  #packetCuesOf(sourceKey, fileIndex, declaredIndex) {
    const held = [...this.#packetCues.get(`${sourceKey}:${fileIndex}`)?.values() ?? []];
    return held.find(state => state.track.declaredIndex === declaredIndex) ?? null;
  }

  /** Subscribe before checking, so publication cannot be missed. */
  waitForDocument(sourceKey, fileIndex, signal) {
    const key = `${sourceKey}:${fileIndex}`;
    return new Promise((resolve, reject) => {
      let listeners = this.#documentListeners.get(key);
      if (!listeners) this.#documentListeners.set(key, listeners = new Set());
      const cleanup = () => {
        listeners.delete(check);
        if (!listeners.size) this.#documentListeners.delete(key);
        signal?.removeEventListener("abort", cancelled);
      };
      const cancelled = () => {
        cleanup();
        reject(signal?.reason ?? new DOMException("Subtitle request cancelled.", "AbortError"));
      };
      const check = () => {
        const result = this.#documents.get(key);
        if (!result) return;
        cleanup();
        resolve(result);
      };
      listeners.add(check);
      signal?.addEventListener("abort", cancelled, { once: true });
      if (signal?.aborted) cancelled(); else check();
    });
  }
  /**
   * @param {import("./ContainerOrchestrator.js").ContainerOrchestrator} containerOrchestrator
   * @param {object} [parts]
   * @param {ReturnType<typeof import("./TrackCues.js").createTrackCues>} [parts.trackCues] - The owner of the lines of the
   *   embedded tracks; absent where only subtitle files are read.
   * @param {(sourceKey: string, fileIndex?: number) => void} [parts.forget] - Forgets what the walk holds of a source.
   */
  constructor(containerOrchestrator, { trackCues, forget } = {}) {
    this.containers = containerOrchestrator;
    this.#trackCues = trackCues;
    this.#forget = forget;
  }

  /**
   * A subtitle FILE as WebVTT, and the language its words are in.
   *
   * The language is read from the CONVERTED document, not from the file. The
   * conversion has already dropped everything that is not the words — and on
   * an ASS file that is half of it, in Latin letters, which is what made a
   * Russian track answer `en` (field 2026-09-01,
   * `research/subtitle-language-ass-markup-2026-09-01.md`).
   *
   * @param {Buffer} bytes
   * @param {string} extension - With its dot, lower case.
   * @returns {{ vtt: string, language: string | null } | null} Null for a
   *   format this cannot convert.
   */
  fileAsVtt(bytes, extension) {
    const text = SubtitleFileContainer.decodeBytes(bytes);
    const vtt = SubtitleFileContainer.toVtt(text, extension);
    if (!vtt) {
      return null;
    }
    return { vtt, language: TextSubtitleTrack.detectLanguageFromVtt(vtt) };
  }

  forget(sourceKey, fileIndex) {
    for (const key of this.#packetCues.keys()) {
      if (fileIndex === undefined ? key.startsWith(`${sourceKey}:`) : key === `${sourceKey}:${fileIndex}`) this.#packetCues.delete(key);
    }
    for (const key of this.#documents.keys()) {
      if (fileIndex === undefined ? key.startsWith(`${sourceKey}:`) : key === `${sourceKey}:${fileIndex}`) this.#documents.delete(key);
    }
    for (const [key, listeners] of [...this.#documentListeners]) {
      if (fileIndex === undefined ? key.startsWith(`${sourceKey}:`) : key === `${sourceKey}:${fileIndex}`) {
        this.#documents.set(key, { kind: "terminal", reason: "source-forgotten" });
        for (const listener of [...listeners]) listener();
        this.#documents.delete(key);
      }
    }
    this.#forget?.(sourceKey, fileIndex);
    this.containers.forget(sourceKey, fileIndex);
  }
}

import { unionInclusive } from "../../../utils/byte-ranges.js";
import { PacketRecords } from "./PacketRecords.js";
import { PacketRecordsChain } from "./PacketRecordsChain.js";
import { IndexMemoryUnavailable } from "./memory-unavailable.js";
import { isMp3Codec, mp3PacketFacts } from "./mp3-packet-dependencies.js";

/** Exact packet addresses and decode order, owned by one immutable source file. */
export class PacketIndex {
  #tracks = new Map();
  #packetMemory;
  #deferMemory;
  #pending = [];
  #pendingAt = 0;

  constructor({ packetMemory, deferMemory = false } = {}) {
    this.#packetMemory = packetMemory;
    this.#deferMemory = deferMemory;
  }

  declareTrack(id, { type, codecId = "", codecRanges = [], prerollSeconds = 0, reorderDepth = 0 }) {
    if (this.#tracks.has(id)) throw new Error(`Packet track ${id} was already declared.`);
    if (!["video", "audio", "subtitle"].includes(type) ||
      !Number.isFinite(prerollSeconds) || prerollSeconds < 0 ||
      !Number.isSafeInteger(reorderDepth) || reorderDepth < 0) {
      throw new TypeError("Invalid packet track parameters.");
    }
    const prerollFrames = isMp3Codec(codecId) || ["aac", "aac_latm", "mp4a"].includes(codecId) || /^A_AAC(?:\/|$)/.test(codecId) ? 1 : 0;
    this.#tracks.set(id, { type, codecId, codecRanges: normalizeRanges(codecRanges), prerollSeconds, prerollFrames, reorderDepth, packets: new PacketRecords(this.#packetMemory), coveredThrough: 0, complete: false, endStated: true,
      heldBack: 0, settled: null });
  }

  /**
   * The track's end is not stated by its own records: its last record's
   * duration was filled in from the container's declared duration. A track
   * has a stated end unless its reader says so; such a track gives no
   * `sourceEndSeconds` (torrent-tv/meta#239).
   */
  endNotStated(id) {
    this.#track(id).endStated = false;
  }

  append(id, packet) {
    const track = this.#track(id);
    if (track.complete) throw new Error("Cannot append to a completed packet index.");
    const ranges = validatePacket(packet);
    if (packet.decodeFromIndex !== undefined && (!Number.isSafeInteger(packet.decodeFromIndex) || packet.decodeFromIndex < 0 ||
        packet.decodeFromIndex > track.packets.length + track.heldBack)) {
      throw new TypeError("A packet decoder dependency must name an existing or current packet.");
    }
    const record = { pts: packet.pts, duration: packet.duration, keyframe: packet.keyframe === true, ranges,
      ...(packet.expectedHash === undefined ? {} : { expectedHash: packet.expectedHash }),
      ...(packet.discardPaddingSeconds === undefined ? {} : { discardPaddingSeconds: packet.discardPaddingSeconds }),
      ...(packet.bitOffset === undefined ? {} : { bitOffset: packet.bitOffset, bitLength: packet.bitLength }),
      ...(packet.dts === undefined ? {} : { dts: packet.dts }) };
    if (packet.decodeFromIndex !== undefined) record.decodeFromIndex = packet.decodeFromIndex;
    if (packet.decodeDependencyUnknown) record.decodeDependencyUnknown = true;
    if (track.type === "audio" && isMp3Codec(track.codecId) && record.decodeFromIndex === undefined) {
      record.decodeFromIndex = track.packets.length + track.heldBack;
      record.decodeDependencyUnknown = true;
    }
    if (this.#pending.length) { this.#holdBack(id, record); return; }
    try { track.packets.push(record); }
    catch (error) {
      if (!this.#deferMemory || !(error instanceof IndexMemoryUnavailable)) throw error;
      this.#holdBack(id, record);
    }
  }

  /** Keep a record until memory admits it, counted on its track. */
  #holdBack(id, record) {
    this.#pending.push({ id, record });
    this.#track(id).heldBack++;
  }

  /** Drain facts from the last transport read before accepting another read. */
  flushPending() {
    if (!this.#pending.length) return;
    while (this.#pendingAt < this.#pending.length) {
      const { id, record } = this.#pending[this.#pendingAt];
      const track = this.#track(id);
      track.packets.push(record);
      track.heldBack--;
      this.#pending[this.#pendingAt++] = null;
    }
    this.#pending = [];
    this.#pendingAt = 0;
  }

  /** The progressive parser and its interval views share one packet allocation. */
  async prepareAudioDependencies(interval, readRange) {
    this.flushPending();
    for (const [id, track] of this.#tracks) {
      if (track.type !== "audio" || !isMp3Codec(track.codecId) ||
          (interval?.trackIds && !interval.trackIds.includes(id)) || interval?.modes?.[id] === "copy") continue;
      const records = track.packets;
      // As in inputFor: records in time order are searched rather than read
      // in full; one that starts too early to reach the interval is skipped
      // below unless a record its preroll frames ahead does reach it.
      const ordered = interval && records.ptsAscending;
      const scanFrom = ordered ? Math.max(0, records.firstAtOrAfter(interval.from - records.longestDuration) - track.prerollFrames) : 0;
      const scanTo = ordered ? records.firstAtOrAfter(interval.to) : records.length;
      for (let position = scanFrom; position < scanTo; position++) {
        const packet = records.at(position);
        if (!packet.decodeDependencyUnknown || (interval &&
            (packet.pts >= interval.to || (packet.pts < interval.from && packet.pts + packet.duration <= interval.from &&
              (position + track.prerollFrames >= records.length || records.ptsAt(position + track.prerollFrames) + records.durationAt(position + track.prerollFrames) <= interval.from))))) continue;
        const facts = await mp3PacketFacts(packet, readRange);
        let required = facts.required, first = position;
        while (required > 0 && first > 0) {
          first--;
          required -= (await mp3PacketFacts(records.at(first), readRange)).capacity;
        }
        if (required > 0) throw new Error("MP3 bit reservoir refers to bytes before the indexed source.");
        records.setDecodeFromIndex(position, first);
      }
    }
  }

  /**
   * The progressive parser and its interval views share one packet allocation.
   * A chain of a container's own tables was checked record by record as each
   * was written; read again in full for every request, a two-hour soundtrack
   * would be 340 thousand records per request (torrent-tv/meta#178).
   */
  sharePackets(id, records) {
    const track = this.#track(id);
    const chain = records instanceof PacketRecordsChain;
    if (track.complete || track.packets.length || !(records instanceof PacketRecords || chain)) {
      throw new TypeError("Only an empty unfinished track may adopt packet records.");
    }
    if (!chain) for (const packet of records) validatePacket(packet);
    track.packets.dispose();
    track.packets = records;
  }

  dispose() {
    for (const track of this.#tracks.values()) track.packets.dispose();
    this.#tracks.clear();
    this.#pending = [];
    this.#pendingAt = 0;
  }

  reservePackets(id, count) {
    const track = this.#track(id);
    track.packets.reserveCapacity(count, isMp3Codec(track.codecId) ? 76 : 72);
  }

  complete(id) {
    const track = this.#track(id);
    track.packets.releaseUnusedCapacity();
    track.complete = true;
  }
  extendLastPresentation(id, seconds) {
    const track = this.#track(id);
    if (track.complete || track.type !== "video" || !Number.isFinite(seconds) || seconds <= 0) throw new TypeError("Only an unfinished video packet may extend its presentation.");
    track.packets.extendLastPresentation(seconds);
  }
  refuse(id, reason) {
    if (typeof reason !== "string" || !reason) throw new TypeError("A packet refusal requires a reason.");
    const track = this.#track(id);
    track.refusal = reason;
    track.complete = true;
  }
  isComplete() { return [...this.#tracks.values()].every(track => track.complete); }

  allocatedBytes() { return [...this.#tracks.values()].reduce((bytes, track) => bytes + track.packets.allocatedBytes, 0); }

  boundsOf(id) {
    this.flushPending();
    const track = this.#track(id);
    if (track.bounds) return track.bounds;
    const packets = track.packets;
    if (!packets.length) return null;
    let start = Infinity, end = -Infinity;
    for (let index = 0; index < packets.length; index++) {
      const pts = packets.ptsAt(index);
      start = Math.min(start, pts);
      end = Math.max(end, pts + packets.durationAt(index));
    }
    const bounds = { start, end };
    if (track.complete) track.bounds = bounds;
    return bounds;
  }

  /** How many packets of the track the index holds, those held back for memory included. */
  frameCountOf(id) {
    this.flushPending();
    return this.#track(id).packets.length;
  }

  keyframesOf(id) {
    this.flushPending();
    const packets = this.#track(id).packets, times = [];
    for (let index = 0; index < packets.length; index++) if (packets.keyframeAt(index)) times.push(packets.ptsAt(index));
    return times.sort((a, b) => a - b);
  }

  coverThrough(id, seconds) {
    const track = this.#track(id);
    if (!Number.isFinite(seconds) || seconds < track.coveredThrough) throw new TypeError("Index coverage must advance.");
    track.coveredThrough = seconds;
  }

  /**
   * The same calculation is used to order source bytes and admit an encode.
   *
   * `endsWithSource` says this is the output's last piece: it ends where the
   * source ends, and a copy of it needs no keyframe at `to`. Its `to` is the
   * file's declared duration, and the track's end, its last frame's start plus
   * that frame's duration added in floating point, can land past it: 314.96 s
   * declared, 314.88 + 0.04 = 314.96000000000004 indexed. Compared with that
   * end, the last piece of a copied MP4 was refused, the viewer got HTTP 500 at
   * the end of the film and reopening near the end was refused at once (Home
   * Assistant 2026-10-26, `2026-08-03 QUICK RELIEF 0364 BY KARA_C.mp4`,
   * torrent-tv/meta#239).
   */
  inputFor(request) {
    const { trackId, from, to, endsWithSource = false } = request;
    const track = this.#askedTrack(request);
    const { answer, first, last } = this.#decide(track, request);
    if (first === undefined) return answer;
    const packets = track.packets, input = packets.slice(first, last + 1);
    return {
      kind: "result",
      trackId,
      ranges: normalizeRanges([...track.codecRanges, ...input.flatMap(packet => packet.ranges)]),
      decodeFrom: packets.ptsAt(first),
      from,
      to,
      ...(track.complete && track.endStated && (endsWithSource || to >= this.boundsOf(trackId).end) ? { sourceEndSeconds: this.boundsOf(trackId).end } : {}),
      packets: input
    };
  }

  /**
   * The `kind` of what `inputFor` answers, with nothing built. A reader asks it
   * after every packet, so the last answer that no later packet can change is
   * kept: an append only adds records after those the answer rests on, and
   * coverage only grows (torrent-tv/meta#582). While no record falls inside the
   * interval, how many were examined is kept instead, and the next question
   * reads the later ones. Such an index only appends to its tables: those a
   * container shares, and may truncate, are read through `inputFor`.
   *
   * @returns {"result" | "needs-index" | "terminal"}
   */
  kindFor(request) {
    const { from, to, mode = "transcode" } = request;
    const track = this.#askedTrack(request);
    const { settled } = track;
    const known = settled?.from === from && settled.to === to && settled.mode === mode ? settled : null;
    if (!track.complete && known?.kind) return known.kind;
    const { answer: { kind }, lasting, examined } = this.#decide(track, request, known?.examined);
    if (lasting) track.settled = { from, to, mode, kind };
    else if (examined !== undefined) track.settled = { from, to, mode, examined };
    return kind;
  }

  /** The track of a valid request, with every record held back for memory in its table. */
  #askedTrack({ trackId, from, to, mode = "transcode" }) {
    this.flushPending();
    if (!["copy", "transcode"].includes(mode)) throw new TypeError("Unknown segment input mode.");
    if (!Number.isFinite(from) || !Number.isFinite(to) || from < 0 || to <= from) {
      throw new TypeError("A segment requires a finite nonempty presentation interval.");
    }
    return this.#track(trackId);
  }

  /**
   * What a request is answered: the whole answer, or, when it needs packets, its
   * kind and the first and last of them. `lasting` marks an answer that stands
   * until the track is complete. `examined` is how many records are known to
   * lie outside the interval: given, only the later ones are read, and the last
   * of them again, because `extendLastPresentation` can lengthen it; returned,
   * when no record lies inside.
   */
  #decide(track, { trackId, from, to, mode = "transcode", endsWithSource = false }, examined = 0) {
    if (track.refusal) return { answer: { kind: "terminal", reason: track.refusal, trackId } };
    const packets = track.packets;
    const startAt = from - (track.type === "audio" && mode === "transcode" ? track.prerollSeconds : 0);
    const needsIndex = { kind: "needs-index", trackId, from: startAt, to };
    const covered = track.complete || track.coveredThrough >= to;
    if (!covered) return { answer: needsIndex };
    const videoCopy = track.type === "video" && mode === "copy";
    let copyEnd = -1;
    if (videoCopy) {
      const syncAt = seconds => packets.firstAtTime(seconds, index => packets.keyframeAt(index));
      const copyStart = syncAt(from);
      copyEnd = syncAt(to);
      const bounds = track.complete ? this.boundsOf(trackId) : null;
      const reachesEnd = bounds && (endsWithSource || to >= bounds.end);
      // A presentation-time filter cannot own copied pictures: one whose PTS
      // is past the cut can precede its sync record in decode order (#604).
      // Adjacent copies meet at the same exact record, not at a time-rounded
      // position or at the first picture that presents inside the interval.
      if (copyStart >= 0) {
        if (copyEnd >= 0 && copyEnd <= copyStart) return copyCutRefusal({ from, to, endsWithSource, start: from, copyEnd, bounds, backwards: true });
        const end = reachesEnd ? packets.length : copyEnd;
        if (end > copyStart) return { answer: { kind: "result" }, first: copyStart, last: end - 1 };
        // Coverage of [from, to) alone need not include the closing sync at
        // to. A final piece without that sync needs the completed table.
        if (!track.complete && copyEnd < 0 && (endsWithSource || track.coveredThrough === to)) return { answer: needsIndex };
        return copyCutRefusal({ from, to, endsWithSource, start: from, copyEnd, bounds });
      }
      // Keep the existing empty-interval and missing-decode-start diagnoses
      // when no exact starting sync exists. Neither can admit a copy.
    }
    const selected = [];
    // Records in time order are searched: only one starting within the
    // longest duration before the interval can reach into it. Read in full,
    // a two-hour soundtrack is 340 thousand records per interval, and the
    // download map asked for two thousand intervals at once: the proxy's main
    // thread stopped for minutes (Home Assistant 2026-10-10, torrent-tv/meta#166).
    const ordered = packets.ptsAscending;
    const scanFrom = ordered ? packets.firstAtOrAfter(startAt - packets.longestDuration) : 0;
    const scanTo = ordered ? packets.firstAtOrAfter(to) : packets.length;
    const consider = (index, pts = packets.ptsAt(index)) => {
      if (pts < to && (pts >= startAt ||
        ((mode === "transcode" || track.type === "audio") && pts + packets.durationAt(index) > startAt))) selected.push(index);
    };
    if (ordered || examined) for (let index = Math.max(scanFrom, examined - 1); index < scanTo; index++) consider(index);
    else packets.forEachInTimeRange(startAt, to, consider);
    if (selected.length === 0) {
      if (track.type === "subtitle") {
        return { answer: { kind: "result", trackId, ranges: [], packets: [], from, to, decodeFrom: from }, lasting: mode !== "copy" };
      }
      // Video copy already has coverage beyond its opening cut, so an
      // absent opening cannot become present on a later append.
      if (track.complete || videoCopy) return { answer: { kind: "terminal", reason: "track-has-no-packets-in-interval" } };
      return { answer: needsIndex, examined: packets.length };
    }
    let first = selected[0];
    let last = selected[selected.length - 1];
    if (track.type === "audio" && mode === "transcode") {
      const firstPlayed = selected.find(index => packets.ptsAt(index) + packets.durationAt(index) > from);
      if (firstPlayed !== undefined) first = Math.min(first, Math.max(0, firstPlayed - track.prerollFrames));
      for (let index = first; index <= last; index++) first = Math.min(first, packets.at(index).decodeFromIndex ?? index);
    }
    if (track.type === "video") {
      while (first >= 0 && (!packets.keyframeAt(first) || packets.ptsAt(first) > from)) first--;
      if (first < 0) return track.complete || videoCopy
        ? { answer: { kind: "terminal", reason: "video-interval-has-no-decode-start" } }
        : { answer: needsIndex, lasting: !videoCopy };
      if (videoCopy) return copyCutRefusal({ from, to, endsWithSource, start: packets.ptsAt(first), copyEnd,
        bounds: track.complete ? this.boundsOf(trackId) : null });
    }
    // A transcoder needs the first audio packet at or after the cut to flush
    // samples decoded from the packet before it. The output filter still trims
    // that lookahead to the requested interval. Video and copied audio do not
    // need a packet beyond the cut.
    if (track.type === "audio" && mode === "transcode" && ordered) {
      const trailing = packets.firstAtOrAfter(to);
      if (trailing < packets.length) last = Math.max(last, trailing);
    }
    return { answer: { kind: "result" }, lasting: mode !== "copy", first, last: Math.min(last, packets.length - 1) };
  }

  #track(id) {
    const track = this.#tracks.get(id);
    if (!track) throw new Error(`Packet track ${id} is not declared.`);
    return track;
  }
}

function copyCutRefusal({ from, to, endsWithSource, start, copyEnd, bounds, backwards = false }) {
  return { answer: { kind: "terminal", reason: "video-copy-cut-is-not-a-keyframe",
    message: `copy of ${from}..${to}${endsWithSource ? " (the last piece)" : ""} begins at the keyframe of ` +
      `${start}, ${backwards ? "ends at a keyframe earlier in decode order" : copyEnd >= 0 ? "ends at a keyframe" : "ends at no keyframe"}; ` +
      (bounds ? `the track ends at ${bounds.end}` : "the track is not indexed to its end yet") } };
}

function validatePacket(packet) {
  if (!Number.isFinite(packet.pts) || !Number.isFinite(packet.duration) || packet.duration < 0) {
    throw new TypeError("Packet presentation time and duration are required.");
  }
  const ranges = normalizeRanges(packet.ranges);
  if (ranges.length === 0) throw new TypeError("Packet byte addresses are required.");
  if (packet.dts !== undefined && !Number.isFinite(packet.dts)) throw new TypeError("Packet decode time must be finite.");
  if (packet.discardPaddingSeconds !== undefined && !Number.isSafeInteger(Math.round(packet.discardPaddingSeconds * 1e9))) {
    throw new TypeError("Packet discard padding must have an exact finite duration.");
  }
  if (packet.expectedHash !== undefined && !/^[a-f0-9]{64}$/.test(packet.expectedHash)) throw new TypeError("Packet SHA-256 must be hexadecimal.");
  if ((packet.bitOffset === undefined) !== (packet.bitLength === undefined)) throw new TypeError("Packet bit addresses need both offset and length.");
  if (packet.bitOffset !== undefined && (!Number.isSafeInteger(packet.bitOffset) || packet.bitOffset < 0 ||
      !Number.isSafeInteger(packet.bitLength) || packet.bitLength <= 0 || packet.bitLength % 8 !== 0 ||
      packet.bitOffset + packet.bitLength > ranges.reduce((sum, [start, end]) => sum + end - start + 1, 0) * 8)) {
    throw new TypeError("Packet payload bit addresses are invalid.");
  }
  return ranges;
}

/** Inclusive byte ranges, merged without filling gaps between separate packets. */
function normalizeRanges(ranges) {
  for (const [start, end] of ranges) {
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || end < start) {
      throw new TypeError("Invalid packet byte range.");
    }
  }
  return unionInclusive(ranges);
}

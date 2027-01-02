import { RANGE_COST_BYTES, RangeUnion, unionInclusive } from "../../../utils/byte-ranges.js";
import { firstWhere } from "./first-where.js";
import { PacketExcerpt } from "./PacketExcerpt.js";
import { PacketRecords } from "./PacketRecords.js";
import { PacketRecordsChain } from "./PacketRecordsChain.js";
import { SampleRuns } from "./SampleRuns.js";
import { IndexMemoryUnavailable } from "./memory-unavailable.js";
import { isMp3Codec, mp3PacketFacts } from "./mp3-packet-dependencies.js";
import { Statement } from "../../../utils/own-words.js";

/** Keyframe times built before the thread is given back: 64 KiB of them, the largest block of the record tables. */
const KEYFRAMES_A_SLICE = 65536 / 8;
/** A gap of up to `RANGE_COST_BYTES` is inside a range: how far after the end of one the next may begin. */
const INPUT_REACH = RANGE_COST_BYTES + 1;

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
      const spans = spansToPrepare(records, track.prerollFrames, interval);
      // The runs of an interval that state more packets than the bytes they lie in read the same bytes again, and
      // `inputFor` refuses them. A run of one packet has a record of its own.
      const long = spans.filter(([first, end]) => end - first > 1);
      if (long.reduce((sum, [first, end]) => sum + end - first, 0) >
          bytesOfRuns(records, long)) continue;
      for (const [from, end] of spans) for (let position = from; position < end; position++) {
        const packet = records.at(position);
        if (!packet.decodeDependencyUnknown) continue;
        const facts = await mp3PacketFacts(packet, readRange);
        let required = facts.required, first = position;
        while (required > 0 && first > 0) {
          first--;
          required -= (await mp3PacketFacts(records.at(first), readRange)).capacity;
        }
        if (required > 0) throw new Statement("MP3 bit reservoir refers to bytes before the indexed source.");
        records.setDecodeFromIndex(position, first);
      }
    }
  }

  /**
   * The progressive parser and its interval views share one packet allocation.
   * A chain of a container's own tables was checked record by record as each
   * was written; read again in full for every request, a two-hour soundtrack
   * would be 340 thousand records per request (torrent-tv/meta#178). The runs
   * of an MP4 were checked by their reader, whole runs at a time.
   */
  sharePackets(id, records) {
    const track = this.#track(id);
    const checked = records instanceof PacketRecordsChain || records instanceof SampleRuns;
    if (track.complete || track.packets.length || !(records instanceof PacketRecords || checked)) {
      throw new TypeError("Only an empty unfinished track may adopt packet records.");
    }
    if (!checked) for (const packet of records) validatePacket(packet);
    track.packets.dispose();
    track.packets = records;
  }

  dispose() {
    for (const track of this.#tracks.values()) track.packets.dispose();
    this.#tracks.clear();
    this.#pending = [];
    this.#pendingAt = 0;
  }

  /** Memory for `count` packets of a track in all, those it holds included. */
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
  /** Answer a track's intervals `terminal`, with what was found in its own words when `message` says it. */
  refuse(id, reason, message) {
    if (typeof reason !== "string" || !reason) throw new TypeError("A packet refusal requires a reason.");
    const track = this.#track(id);
    track.refusal = { reason, trackId: id, ...(message === undefined ? {} : { message }) };
    track.complete = true;
  }
  /** The refusal of each track that has one, the same object each time. */
  refusals() { return [...this.#tracks.values()].flatMap(track => track.refusal ?? []); }
  isComplete() { return [...this.#tracks.values()].every(track => track.complete); }

  allocatedBytes() { return [...this.#tracks.values()].reduce((bytes, track) => bytes + track.packets.allocatedBytes, 0); }

  boundsOf(id) {
    this.flushPending();
    const track = this.#track(id);
    if (track.bounds) return track.bounds;
    const packets = track.packets;
    if (!packets.length) return null;
    let start = Infinity, end = -Infinity;
    for (let index = 0; index < packets.length;) {
      const last = packets.runEnd(index) - 1;
      start = Math.min(start, packets.ptsAt(index));
      end = Math.max(end, packets.ptsAt(last) + packets.durationAt(last));
      index = last + 1;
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
    for (const [first, end] of keyframeSpans(packets)) for (let index = first; index < end; index++) times.push(packets.ptsAt(index));
    return times.sort((a, b) => a - b);
  }

  /** How many keyframes the track has, counted by its runs. */
  keyframeCountOf(id) {
    this.flushPending();
    let count = 0;
    for (const [first, end] of keyframeSpans(this.#track(id).packets)) count += end - first;
    return count;
  }

  /**
   * `keyframesOf` for a track that may state any number of them: the thread is given back after each slice of the list. The
   * caller has admitted the list's memory, and is told by its admission when the index was let go of between two slices.
   */
  async keyframeTimesOf(id) {
    this.flushPending();
    const packets = this.#track(id).packets, times = [];
    let ascending = true, previous = -Infinity;
    for (const [first, end] of keyframeSpans(packets)) {
      for (let index = first; index < end; index++) {
        const pts = packets.ptsAt(index);
        if (pts < previous) ascending = false;
        times.push(previous = pts);
        if (times.length % KEYFRAMES_A_SLICE !== 0) continue;
        await new Promise(resolve => setImmediate(resolve));
        if (packets.length < end) return times;
      }
    }
    return ascending ? times : Array.from(Float64Array.from(times).sort());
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
   *
   * The packets of a `result` are stated by their number and their ranges, and given by `packets` (`PacketExcerpt`), one at a
   * time or by the runs of the table: no list of them is built. The `ranges` and `packetRanges` hold every gap of at most
   * `RANGE_COST_BYTES`; each packet keeps its own.
   */
  inputFor(request) {
    const { trackId, from, to, endsWithSource = false } = request;
    const track = this.#askedTrack(request);
    const { answer, first, last } = this.#decide(track, request);
    if (answer.kind !== "result") return answer;
    const packets = track.packets, empty = first === undefined;
    const packetCount = empty ? 0 : last - first + 1;
    const union = new RangeUnion(INPUT_REACH);
    if (!empty) packets.rangesOf(first, last, union);
    const packetRanges = union.list();
    // A sample takes a byte at least: more of them than bytes means the same bytes are read again. Text is bounded for its
    // whole track instead (`refuseRepeatedText`), since several empty lines may point at one text of three bytes.
    if (track.type !== "subtitle" && packetCount > bytesIn(packetRanges)) {
      return { kind: "terminal", reason: "packets-exceed-their-bytes", trackId,
        message: `track ${trackId} states ${packetCount} packets of ${from}..${to} in ${bytesIn(packetRanges)} bytes of the file` };
    }
    return {
      kind: "result",
      trackId,
      ranges: empty || !track.codecRanges.length ? packetRanges : unionInclusive([...track.codecRanges, ...packetRanges], INPUT_REACH),
      decodeFrom: empty ? from : packets.ptsAt(first),
      from,
      to,
      ...(!empty && track.complete && track.endStated && (endsWithSource || to >= this.boundsOf(trackId).end) ? { sourceEndSeconds: this.boundsOf(trackId).end } : {}),
      packetCount,
      packetRanges,
      packets: empty ? new PacketExcerpt(new PacketRecords(), 0, -1) : packets.excerpt(first, last)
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
   * What a request is answered: the whole answer, or, for a `result`, its kind and
   * the first and last of its packets when it has any. `lasting` marks an answer that stands
   * until the track is complete. `examined` is how many records are known to
   * lie outside the interval: given, only the later ones are read, and the last
   * of them again, because `extendLastPresentation` can lengthen it; returned,
   * when no record lies inside.
   */
  #decide(track, { trackId, from, to, mode = "transcode", endsWithSource = false }, examined = 0) {
    if (track.refusal) return { answer: { kind: "terminal", ...track.refusal } };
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
    let first = -1, last = -1, firstPlayed = -1;
    // Records in time order are searched: only one starting within the
    // longest duration before the interval can reach into it. Read in full,
    // a two-hour soundtrack is 340 thousand records per interval, and the
    // download map asked for two thousand intervals at once: the proxy's main
    // thread stopped for minutes (Home Assistant 2026-10-10, torrent-tv/meta#166).
    const ordered = packets.ptsAscending;
    const scanFrom = ordered ? packets.firstAtOrAfter(startAt - packets.longestDuration) : 0;
    const scanTo = ordered ? packets.firstAtOrAfter(to) : packets.length;
    const endsAfter = (index, seconds) => packets.ptsAt(index) + packets.durationAt(index) > seconds;
    const mayReachIn = mode === "transcode" || track.type === "audio";
    // A copied sound packet ends where the next one starts: its own duration is
    // longer than that where the container rounds the starts (torrent-tv/meta#634).
    const copiedSound = track.type === "audio" && mode === "copy";
    const startsNextBy = (index, seconds) => index + 1 < packets.length &&
      packets.ptsAt(index + 1) >= packets.ptsAt(index) && packets.ptsAt(index + 1) <= seconds;
    const reachesIn = index => mayReachIn && endsAfter(index, startAt) && !(copiedSound && startsNextBy(index, startAt));
    // Within a run times never go back, so its packets inside the interval adjoin and are found by search.
    const consider = (runFirst, runEnd) => {
      const low = firstWhere(runFirst, runEnd, index => packets.ptsAt(index) >= startAt || reachesIn(index));
      const high = firstWhere(low, runEnd, index => packets.ptsAt(index) >= to);
      if (low === high) return;
      if (first < 0) first = low;
      last = high - 1;
      if (firstPlayed >= 0) return;
      const played = firstWhere(low, high, index => endsAfter(index, from));
      if (played < high) firstPlayed = played;
    };
    if (ordered || examined) {
      for (let index = Math.max(scanFrom, examined - 1); index < scanTo;) {
        const end = Math.min(packets.runEnd(index), scanTo);
        consider(index, end);
        index = end;
      }
    } else packets.forEachRunInTimeRange(startAt, to, consider);
    if (first < 0) {
      if (track.type === "subtitle") return { answer: { kind: "result" }, lasting: mode !== "copy" };
      // Video copy already has coverage beyond its opening cut, so an
      // absent opening cannot become present on a later append.
      if (track.complete || videoCopy) return { answer: { kind: "terminal", reason: "track-has-no-packets-in-interval" } };
      return { answer: needsIndex, examined: packets.length };
    }
    if (track.type === "audio" && mode === "transcode") {
      if (firstPlayed >= 0) first = Math.min(first, Math.max(0, firstPlayed - track.prerollFrames));
      first = packets.decodeStart(first, last);
    }
    if (track.type === "video") {
      first = lastKeyframeBy(packets, first, from);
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

/**
 * The runs, `[first, end)`, of the packets whose decoder dependencies an interval may need, or all of them without one: those
 * that reach the interval, and those the frame `prerollFrames` after which does.
 */
function spansToPrepare(packets, prerollFrames, interval) {
  const { from, to } = interval ?? { from: -Infinity, to: Infinity };
  const endsAfter = index => index < packets.length && packets.ptsAt(index) + packets.durationAt(index) > from;
  const reaches = index => packets.ptsAt(index) >= from || endsAfter(index) || endsAfter(index + prerollFrames);
  // As in `inputFor`: records in time order are searched rather than read in full.
  const ordered = packets.ptsAscending, spans = [];
  const scanTo = ordered ? packets.firstAtOrAfter(to) : packets.length;
  let index = ordered ? Math.max(0, packets.firstAtOrAfter(from - packets.longestDuration) - prerollFrames) : 0;
  while (index < scanTo) {
    const end = Math.min(packets.runEnd(index), scanTo);
    const low = firstWhere(index, end, reaches), high = firstWhere(low, end, at => packets.ptsAt(at) >= to);
    if (low < high) spans.push([low, high]);
    index = end;
  }
  return spans;
}

/** The keyframes of a track, `[first, end)`: only the first packet of a run may differ from the others. */
function* keyframeSpans(packets) {
  for (let index = 0; index < packets.length;) {
    const end = packets.runEnd(index);
    const first = packets.keyframeAt(index) ? index : index + 1;
    const after = index + 1 < end && packets.keyframeAt(index + 1) ? end : index + 1;
    if (first < after) yield [first, after];
    index = end;
  }
}

/** The last keyframe up to packet `index` that is presented at or before `seconds`, -1 when there is none. */
function lastKeyframeBy(packets, index, seconds) {
  while (index >= 0) {
    const start = packets.runStart(index);
    if (index > start && packets.keyframeAt(index)) {
      const last = firstWhere(start, index + 1, at => packets.ptsAt(at) > seconds) - 1;
      if (last > start) return last;
    }
    if (packets.keyframeAt(start) && packets.ptsAt(start) <= seconds) return start;
    index = start - 1;
  }
  return -1;
}

const bytesIn = ranges => ranges.reduce((sum, [start, end]) => sum + end - start + 1, 0);

/** The bytes of the ranges of the runs `[first, end)`, as `inputFor` states ranges. */
function bytesOfRuns(records, runs) {
  const union = new RangeUnion(INPUT_REACH);
  for (const [first, end] of runs) records.rangesOf(first, end - 1, union);
  return bytesIn(union.list());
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

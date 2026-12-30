import { createHash } from "node:crypto";
import { RANGE_COST_BYTES, rangeAt } from "../../utils/byte-ranges.js";
import { takeTurns } from "../../utils/take-turns.js";
import { matroskaInput, matroskaTrackIdentity } from "./MatroskaInput.js";
import { COPIED_PICTURE_RECORD_BYTES } from "./copied-picture-evidence.js";
import { assertWholeSamples, pcmNormalization, normalizedPcmParts } from "./pcm-normalization.js";

const INPUT_WRITE_BATCH_BYTES = 64 * 1024;
// The records a block of the media component's record table holds, 65536 bytes of 56 each (`PacketRecords.js`): the packets
// whose bytes are summed in one step.
const PACKETS_SUMMED_AT_ONCE = Math.floor(65536 / 56);

/** Acquire complete source ranges before any process can consume the input. */
export async function admitInput({ sources, reserve, readRanges, matroskaIdOf }) {
  if (!Array.isArray(sources) || sources.length === 0 || typeof reserve !== "function" || typeof readRanges !== "function") {
    throw new TypeError("Admission requires resolved source inputs, memory reservation and an available-only reader.");
  }
  const bytes = sources.reduce((total, source) => total + source.input.ranges.reduce((sum, [start, end]) => sum + end - start + 1, 0), 0);
  if (!Number.isSafeInteger(bytes) || bytes <= 0) throw new TypeError("Input byte count must be a positive safe integer.");
  // What the encoder is given is more than the ranges hold where packets share bytes, and is reserved as that.
  // And the records of the evidence a copied picture may be proved by, which its writing fills.
  // Each range costs memory of its own on top of the bytes it holds.
  const rangeCount = sources.reduce((count, source) => count + source.input.ranges.length, 0);
  const reserved = Math.max(bytes, await bytesOfPackets(sources)) + recordBytesOfCopiedPictures(sources) +
    rangeCount * RANGE_COST_BYTES;
  const release = await reserve(reserved);
  if (typeof release !== "function") return release?.kind === "terminal" ? release : { kind: "needs-memory", bytes: reserved };
  let retained = false;
  try {
    const hash = createHash("sha256");
    const tracks = [];
    const held = new Map();
    const turn = takeTurns();
    let originSeconds = Infinity;
    let released = false;
    for (const source of sources) {
      const buffers = await readRanges(source, source.input.ranges, bytes);
      if (buffers === null) return { kind: "needs-bytes", sourceKey: source.sourceKey, fileIndex: source.fileIndex, ranges: source.input.ranges };
      if (!Array.isArray(buffers) || buffers.length !== source.input.ranges.length || buffers.some((buffer, index) =>
        !Buffer.isBuffer(buffer) || buffer.length !== source.input.ranges[index][1] - source.input.ranges[index][0] + 1)) {
        throw new Error("Available-only input reader returned incomplete ranges.");
      }
      // Named by the source and what is stated about its packets below, not by
      // the bytes: verified pieces and strict reads make the same ranges of the
      // same source the same bytes (torrent-tv/meta#178). The check that each
      // packet's address holds its expected payload (`expectedHash`) stays: a
      // verified piece does not prove an address inside it was worked out right.
      hash.update(JSON.stringify([source.sourceKey, source.fileIndex, source.input.ranges]));
      const seconds = source.timeShiftSeconds ?? 0;
      for (const input of source.input.tracks) {
        const track = { ...input,
          ...(Number.isFinite(input.sourceEndSeconds) ? { sourceEndSeconds: input.sourceEndSeconds - seconds } : {}),
          packets: shiftedBy(input.packets, seconds) };
        const format = pcmNormalization(input.track);
        tracks.push(track);
        held.set(track, { ranges: source.input.ranges, buffers, format });
        hash.update(matroskaTrackIdentity(input.track, matroskaIdOf));
        // Each packet is looked at once, and the text of what is stated about it goes to the hash a batch at a time: the
        // text of them all is the size of their number.
        let stated = "[", separator = "";
        // The earliest and the latest time shown, which answer whether a copied picture needs a proof.
        track.shown = { from: Infinity, to: -Infinity };
        for (const packet of track.packets) {
          originSeconds = Math.min(originSeconds, packet.pts);
          track.shown.from = Math.min(track.shown.from, packet.pts);
          track.shown.to = Math.max(track.shown.to, packet.pts + packet.duration);
          stated += separator + JSON.stringify([packet.pts, packet.dts ?? null,
            packet.duration, packet.keyframe === true, packet.ranges, packet.discardPaddingSeconds ?? 0,
            packet.bitOffset ?? null, packet.bitLength ?? null]);
          separator = ",";
          if (packet.expectedHash !== undefined) {
            const payloadHash = createHash("sha256");
            for (const slice of packetSlices(track, packet)) payloadHash.update(slice);
            if (payloadHash.digest("hex") !== packet.expectedHash) {
              return { kind: "terminal", reason: "packet-address-does-not-match-payload", trackId: input.track.trackNumber,
                ranges: packet.ranges };
            }
          } else for (const range of packet.ranges) heldAt(source.input.ranges, range);
          if (format) assertWholeSamples(packet.ranges, format);
          if (stated.length < INPUT_WRITE_BATCH_BYTES) continue;
          hash.update(stated);
          stated = "";
          await turn();
        }
        hash.update(`${stated}]`);
      }
    }
    if (!Number.isFinite(originSeconds)) throw new Error("Admitted input contains no packets.");
    function packetSlices(input, packet) {
      if (released) throw new Error("Admitted input has been released.");
      const source = held.get(input);
      if (!source) throw new Error("Packet does not belong to this admitted input.");
      return packet.ranges.map(range => {
        const position = heldAt(source.ranges, range), from = source.ranges[position][0];
        return source.buffers[position].subarray(range[0] - from, range[1] - from + 1);
      });
    }
    const readPacket = (input, packet) => {
      const slices = packetSlices(input, packet);
      return slices.length === 1 ? slices[0] : Buffer.concat(slices);
    };
    retained = true;
    let evidence = null;
    return {
      kind: "result", matroskaIdOf, bytes, fingerprint: hash.digest("hex"), originSeconds, tracks, readPacket, readPacketSlices: packetSlices,
      // The hold of the reservation it was made under, which names its memory in the memory ledger.
      hold: release.hold ?? null,
      stream: options => matroskaInput({ tracks, matroskaIdOf, readPacket: packetSlices,
        payloadParts: (input, packet, slices) => {
          const { format } = held.get(input);
          if (format) return normalizedPcmParts(slices, format, INPUT_WRITE_BATCH_BYTES);
          return evidence?.input === input ? evidence.parts(packet, slices, options?.originSeconds ?? originSeconds) : slices;
        },
        originSeconds, ...options }),
      /** The evidence that the copy of its picture is proved by, filled as the packets are written. */
      attachEvidence: value => { evidence = value; },
      release: () => {
        if (released) return;
        released = true;
        // An entry can stay referenced after the map let go of it (by the engine's background compiler on Node 24.23.0, which
        // kept the source bytes until the next input was awaited), so each lets go of its bytes itself.
        for (const source of held.values()) source.buffers = null;
        held.clear();
        // The records of evidence that is still needed stay reserved, and it is the evidence that gives them back.
        const kept = evidence && !evidence.discarded ? release.keep(evidence.bytes) : undefined;
        if (kept) evidence.keptBy(kept);
        else release();
      }
    };
  } finally {
    if (!retained) release();
  }
}

/** The bytes of all packets of the inputs together, asked of their views, with no packet made. */
async function bytesOfPackets(sources) {
  const turn = takeTurns();
  let bytes = 0, since = 0;
  for (const source of sources) {
    for (const { packets } of source.input.tracks) {
      for (let first = 0; first < packets.length; first += PACKETS_SUMMED_AT_ONCE) {
        const last = Math.min(first + PACKETS_SUMMED_AT_ONCE, packets.length) - 1;
        // The thread is given back before a step's worth is passed, over all tracks together.
        if (since + last - first + 1 > PACKETS_SUMMED_AT_ONCE) {
          await turn();
          since = 0;
        }
        bytes += packets.bytesOf(first, last);
        since += last - first + 1;
      }
    }
  }
  return bytes;
}

/** The bytes of a record for each picture of the tracks that were planned as copies of a picture. */
function recordBytesOfCopiedPictures(sources) {
  let records = 0;
  for (const source of sources) {
    for (const { track, mode, packets } of source.input.tracks) {
      if (mode === "copy" && track.type === "video") records += packets.length;
    }
  }
  return records * COPIED_PICTURE_RECORD_BYTES;
}

/** A track's packets on the clock of the encoder's input, each made when it is asked for. */
function shiftedBy(packets, seconds) {
  const shifted = packet => packet && { ...packet, pts: packet.pts - seconds,
    ...(packet.dts === undefined ? {} : { dts: packet.dts - seconds }) };
  return { get length() { return packets.length; }, at: index => shifted(packets.at(index)),
    *[Symbol.iterator]() { for (const packet of packets) yield shifted(packet); } };
}

/** The place among the ranges held of the one that a packet's range lies in. */
function heldAt(ranges, [start, end]) {
  const position = rangeAt(ranges, start);
  if (position < 0 || end > ranges[position][1]) throw new Error("Packet is outside its admitted ranges.");
  return position;
}

/**
 * Respect stdin backpressure and release input on every completion path.
 *
 * `waiting(true)` and `waiting(false)` bracket each wait for the next input:
 * the encoder has nothing to read then, and that time is not its work. Counted
 * as work, a soundtrack copy fed a segment at a time read 0.43x while ffmpeg
 * used 0.014 s of processor per second of film, and the start forecast charged
 * the download a second time through it (Home Assistant 2026-10-12,
 * torrent-tv/meta#178).
 */
export async function writeAdmittedInput(input, stdin, { next = null, waiting = null, onFirstInputBytes = null } = {}) {
  if (input?.kind !== "result") throw new TypeError("Only complete input may be written to an encoder.");
  const originSeconds = input.originSeconds;
  const declarations = JSON.stringify(input.tracks.map(track => matroskaTrackIdentity(track.track, input.matroskaIdOf)));
  let written = null;
  let firstInputBytesNoted = false;
  let current = input, includeHeader = true;
  const turn = takeTurns();
  try {
    while (current) {
      if (JSON.stringify(current.tracks.map(track => matroskaTrackIdentity(track.track, current.matroskaIdOf))) !== declarations) {
        throw new Error("Consecutive encoder input changed its declared tracks.");
      }
      for (let index = 0; index < current.tracks.length; index++) {
        const end = current.tracks[index].sourceEndSeconds;
        if (Number.isFinite(end)) input.tracks[index].sourceEndSeconds = end;
      }
      let batch = Buffer.allocUnsafe(INPUT_WRITE_BATCH_BYTES);
      let used = 0;
      const flush = async () => {
        if (used === 0) return;
        const chunk = batch.subarray(0, used);
        batch = Buffer.allocUnsafe(INPUT_WRITE_BATCH_BYTES);
        used = 0;
        await writeChunk(stdin, chunk);
        if (!firstInputBytesNoted) {
          firstInputBytesNoted = true;
          onFirstInputBytes?.(chunk.length);
        }
        // The callback of a write can come in the same turn of the event loop, so waiting for it lets no other work run.
        await turn();
      };
      for await (const chunk of current.stream({ originSeconds, includeHeader, written })) {
        if (!Buffer.isBuffer(chunk)) throw new TypeError("Admitted input stream yielded a non-buffer chunk.");
        let offset = 0;
        while (offset < chunk.length) {
          const copied = Math.min(INPUT_WRITE_BATCH_BYTES - used, chunk.length - offset);
          chunk.copy(batch, used, offset, offset + copied);
          used += copied;
          offset += copied;
          if (used === INPUT_WRITE_BATCH_BYTES) await flush();
        }
      }
      await flush();
      current.release();
      written = current.tracks.map(track => track.packets);
      if (next) {
        waiting?.(true);
        try {
          current = await next();
        } finally {
          waiting?.(false);
        }
      } else current = null;
      includeHeader = false;
    }
    stdin.end();
  } finally {
    current?.release();
    input.release();
  }
}

function writeChunk(stdin, chunk) {
  return new Promise((resolve, reject) => {
    const failed = error => { stdin.off("error", failed); reject(error); };
    stdin.once("error", failed);
    stdin.write(chunk, error => {
      stdin.off("error", failed);
      if (error) reject(error);
      else resolve();
    });
  });
}

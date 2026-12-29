import { createHash } from "node:crypto";
import { matroskaInput, matroskaTrackIdentity } from "./MatroskaInput.js";
import { pcmNormalization, normalizePcmSlices } from "./pcm-normalization.js";

const INPUT_WRITE_BATCH_BYTES = 64 * 1024;

/** Acquire complete source ranges before any process can consume the input. */
export async function admitInput({ sources, reserve, readRanges, matroskaIdOf }) {
  if (!Array.isArray(sources) || sources.length === 0 || typeof reserve !== "function" || typeof readRanges !== "function") {
    throw new TypeError("Admission requires resolved source inputs, memory reservation and an available-only reader.");
  }
  const bytes = sources.reduce((total, source) => total + source.input.ranges.reduce((sum, [start, end]) => sum + end - start + 1, 0) +
    source.input.tracks.reduce((sum, input) => sum + (pcmNormalization(input.track)
      ? input.packets.reduce((size, packet) => size + packet.ranges.reduce((n, [start, end]) => n + end - start + 1, 0), 0) : 0), 0), 0);
  if (!Number.isSafeInteger(bytes) || bytes <= 0) throw new TypeError("Input byte count must be a positive safe integer.");
  const release = await reserve(bytes);
  if (typeof release !== "function") return release?.kind === "terminal" ? release : { kind: "needs-memory", bytes };
  let retained = false;
  try {
    const hash = createHash("sha256");
    const tracks = [];
    const held = new Map();
    const normalized = new Map();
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
      for (const input of source.input.tracks) {
        const shifted = { ...input,
          ...(Number.isFinite(input.sourceEndSeconds) ? { sourceEndSeconds: input.sourceEndSeconds - (source.timeShiftSeconds ?? 0) } : {}),
          packets: input.packets.map(packet => ({ ...packet,
          pts: packet.pts - (source.timeShiftSeconds ?? 0),
          ...(packet.dts === undefined ? {} : { dts: packet.dts - (source.timeShiftSeconds ?? 0) }) })) };
        tracks.push(shifted);
        hash.update(matroskaTrackIdentity(input.track, matroskaIdOf));
        hash.update(JSON.stringify(shifted.packets.map(packet => [packet.pts, packet.dts ?? null,
          packet.duration, packet.keyframe === true, packet.ranges, packet.discardPaddingSeconds ?? 0,
          packet.bitOffset ?? null, packet.bitLength ?? null])));
        held.set(shifted, { ranges: source.input.ranges, buffers });
      }
    }
    let released = false;
    const originSeconds = tracks.reduce((origin, input) => input.packets.reduce((value, packet) => Math.min(value, packet.pts), origin), Infinity);
    if (!Number.isFinite(originSeconds)) throw new Error("Admitted input contains no packets.");
    const packetSlices = (input, packet) => {
      if (released) throw new Error("Admitted input has been released.");
      const source = held.get(input);
      if (!source) throw new Error("Packet does not belong to this admitted input.");
      return packet.ranges.map(([start, end]) => {
        const position = source.ranges.findIndex(([from, to]) => from <= start && end <= to);
        if (position < 0) throw new Error("Packet is outside its admitted ranges.");
        return source.buffers[position].subarray(start - source.ranges[position][0], end - source.ranges[position][0] + 1);
      });
    };
    const readPacket = (input, packet) => {
      const slices = packetSlices(input, packet);
      return slices.length === 1 ? slices[0] : Buffer.concat(slices);
    };
    for (const input of tracks) {
      for (const packet of input.packets) {
        const slices = packetSlices(input, packet);
        if (packet.expectedHash !== undefined) {
          const payloadHash = createHash("sha256");
          for (const slice of slices) payloadHash.update(slice);
          if (payloadHash.digest("hex") !== packet.expectedHash) {
            return { kind: "terminal", reason: "packet-address-does-not-match-payload", trackId: input.track.trackNumber,
              ranges: packet.ranges };
          }
        }
        const format = pcmNormalization(input.track);
        if (format) normalized.set(packet, normalizePcmSlices(slices, format));
      }
    }
    retained = true;
    return {
      kind: "result", matroskaIdOf, bytes, fingerprint: hash.digest("hex"), originSeconds, tracks, readPacket, readPacketSlices: packetSlices,
      // The hold of the reservation it was made under, which names its memory in the memory ledger.
      hold: release.hold ?? null,
      stream: options => matroskaInput({ tracks, matroskaIdOf,
        readPacket: (input, packet) => normalized.has(packet) ? [normalized.get(packet)] : packetSlices(input, packet),
        originSeconds, ...options }),
      release: () => {
        if (released) return;
        released = true;
        held.clear();
        normalized.clear();
        release();
      }
    };
  } finally {
    if (!retained) release();
  }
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
  const seen = new Map();
  let firstInputBytesNoted = false;
  let current = input, includeHeader = true;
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
      };
      for await (const chunk of current.stream({ originSeconds, includeHeader, seen })) {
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

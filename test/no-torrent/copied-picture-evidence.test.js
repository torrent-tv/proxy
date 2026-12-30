/**
 * @file The evidence that a closed copied piece is compared with is taken from the bytes given to the encoder, while they are
 * given (torrent-tv/meta#588, OpenSpec change `copied-picture-evidence`). Packets and closed samples are built by the test;
 * no torrent and no encoder.
 */

import { asView } from "./helpers/packet-views.js";
import assert from "node:assert/strict";
import test from "node:test";
import { Writable } from "node:stream";
import { admitInput, writeAdmittedInput } from "../../services/encode/AdmittedInput.js";
import { packetPayload } from "../../services/encode/MatroskaInput.js";
import { proveCopyBoundary } from "../../services/encode/copy-boundary-proof.js";
import { micros, rescale } from "../../services/encode/segment-formats/copy-boundary-record.js";
import { PacketRecords } from "../../services/media/container/PacketRecords.js";
import { numbersFrom, upTo } from "./helpers/mp4-samples.js";
import { countedPackets } from "./helpers/packet-tables.js";
import { uncountedReserve } from "./helpers/admitted-input.js";
import { matroskaIdOf } from "./support/codec-lookup.js";

const moduleUnderTest = () => import("../../services/encode/copied-picture-evidence.js");

/** The options of one piece: pictures of 1 s to 2 s, the run's origin at 0.95 s. */
const PIECE = { from: 1, to: 2, origin: 0.95, index: 1, address: "output", run: "run", hasNextCut: true };

/**
 * An admitted input of one copied picture track, as `admitInput` gives it: its packets, the earliest and latest time shown,
 * the bytes of a packet, and the evidence attached to it.
 */
function admittedOf(packets, bytesOf, { listed = null } = {}) {
  const shown = { from: Math.min(...packets.map(p => p.pts)), to: Math.max(...packets.map(p => p.pts + p.duration)) };
  const track = { track: { type: "video" }, packets: listed ?? packets, shown };
  const admitted = { tracks: [track], reads: 0, attached: null, attachEvidence(evidence) { admitted.attached = evidence; },
    readPacketSlices: (_input, packet) => { admitted.reads++; return [bytesOf(packet)]; } };
  return admitted;
}

/** Give each packet to the evidence, as the writer does; the bytes it passes on. */
function write(evidence, admitted, origin, count = admitted.tracks[0].packets.length) {
  const [track] = admitted.tracks, given = [];
  for (let at = 0; at < count; at++) {
    const packet = track.packets.at(at);
    for (const part of evidence.parts(packet, packetPayload(track, packet, admitted.readPacketSlices(track, packet)), origin)) {
      given.push(Buffer.from(part));
    }
  }
  return Buffer.concat(given);
}

/** Pictures of `length` bytes, 40 ms each from 0.96 s: the first is shown before the cut at 1 s. */
const pictures = (count, length = 1) => upTo(count).map(at => ({ pts: 0.96 + at * 0.04, duration: 0.04, keyframe: at === 0,
  ranges: [[at * length, at * length + length - 1]] }));

test("attaching the evidence reads no picture", async () => {
  const { copiedPictureEvidence } = await moduleUnderTest();
  const admitted = admittedOf(pictures(50), () => Buffer.alloc(1));
  const evidence = copiedPictureEvidence(admitted, PIECE);
  assert.equal(admitted.reads, 0);
  assert.equal(admitted.attached, evidence);
  assert.equal(evidence.whole, false);
});

for (const count of [100, 10_000]) {
  test(`the evidence of ${count} pictures is 17 bytes for each and no list is made of them`, async () => {
    const { copiedPictureEvidence } = await moduleUnderTest();
    const packets = pictures(count), { view, asked } = countedPackets(packets);
    const admitted = admittedOf(packets, () => Buffer.alloc(1), { listed: view });
    const evidence = copiedPictureEvidence(admitted, PIECE);
    assert.equal(evidence.bytes, 17 * count);
    write(evidence, admitted, PIECE.origin);
    assert.deepEqual([asked.listed, evidence.whole, evidence.count], [0, true, count]);
  });
}

test("the evidence states the piece it was taken for and a record of each picture as written", async () => {
  const { copiedPictureEvidence } = await moduleUnderTest();
  const packets = [{ pts: 0.96, duration: 0.0400004, keyframe: true, ranges: [[0, 0]] },
    { pts: 1.2, duration: 0.04, keyframe: false, ranges: [[1, 1]] },
    { pts: 1.98, duration: 0.0400006, keyframe: false, ranges: [[2, 2]] }];
  const admitted = admittedOf(packets, () => Buffer.alloc(1));
  const evidence = copiedPictureEvidence(admitted, PIECE);
  write(evidence, admitted, PIECE.origin);
  assert.deepEqual([evidence.index, evidence.address, evidence.run, evidence.originMicros, evidence.fromMicros, evidence.toMicros],
    [1, "output", "run", 950_000, 1_000_000, 2_000_000]);
  assert.deepEqual([0, 1, 2].map(at => evidence.at(at)), [
    { stamp: 10_000, duration: 40_000, durationFloor: 40_000, durationCeil: 40_001, before: true, after: false, sync: true },
    { stamp: 250_000, duration: 40_000, durationFloor: 40_000, durationCeil: 40_000, before: false, after: false, sync: false },
    { stamp: 1_030_000, duration: 40_001, durationFloor: 40_000, durationCeil: 40_001, before: false, after: true, sync: false }]);
});

test("whether a proof is taken follows the earliest and the latest picture, to the microsecond", async () => {
  const { copiedPictureEvidence } = await moduleUnderTest();
  const inside = { pts: 1.2, duration: 0.04, keyframe: true, ranges: [[0, 0]] };
  const early = micros => ({ ...inside, pts: (1_000_000 + micros) / 1e6 });
  const late = micros => ({ ...inside, pts: (1_960_000 + micros) / 1e6 });
  const taken = (extra, options = PIECE) => {
    const packets = [inside, extra, inside], admitted = admittedOf(packets, () => Buffer.alloc(1));
    const evidence = copiedPictureEvidence(admitted, options);
    assert.equal(admitted.attached, evidence);
    return evidence !== null;
  };
  assert.deepEqual([taken(early(0)), taken(early(-1)), taken(late(0)), taken(late(1))], [false, true, false, true]);
  assert.deepEqual([taken(early(-1), { ...PIECE, index: 0 }), taken(late(1), { ...PIECE, hasNextCut: false })], [false, false]);
  assert.equal(copiedPictureEvidence({ tracks: [{ track: { type: "audio" }, packets: [inside] }] }, PIECE), null);
});

test("the bytes of two pictures divided at another place are not the same pictures", async () => {
  const { copiedPictureEvidence } = await moduleUnderTest();
  const bytes = [Buffer.from([1, 2, 3]), Buffer.from([4, 5])];
  const packets = [{ pts: 0.96, duration: 0.04, keyframe: true, ranges: [[0, 2]] },
    { pts: 1, duration: 0.04, keyframe: false, ranges: [[3, 4]] }];
  const admitted = admittedOf(packets, packet => bytes[packet.ranges[0][0] ? 1 : 0]);
  const evidence = copiedPictureEvidence(admitted, PIECE);
  write(evidence, admitted, PIECE.origin);
  const closed = (first, second) => ({ samples: [{ bytes: first }, { bytes: second }] });
  assert.equal(evidence.holds(closed(...bytes).samples), true);
  assert.equal(evidence.holds(closed(Buffer.from([1, 2]), Buffer.from([3, 4, 5])).samples), false);
  assert.equal(proveCopyBoundary({ readCopySamples: () => ({ id: 1, timescale: 1000n,
    samples: closed(Buffer.from([1, 2]), Buffer.from([3, 4, 5])).samples }) }, Buffer.alloc(0),
  { tracks: [{ id: 1, kind: "vide", timescale: 1000n, ranges: [{ start: 0n, end: 1n, frame: 1n }] }] }, evidence).reason,
  "copy-boundary-sample-identity");
});

test("a duration worked out again after the picture was written does not change what was written", async () => {
  const { copiedPictureEvidence } = await moduleUnderTest();
  const records = new PacketRecords();
  records.push({ pts: 0.96, duration: 0.04, keyframe: true, ranges: [[0, 0]] });
  records.push({ pts: 1.96, duration: 0.08, keyframe: false, ranges: [[1, 1]] });
  const listed = records.excerpt(0, 1);
  const admitted = admittedOf([...listed], () => Buffer.alloc(1), { listed });
  const evidence = copiedPictureEvidence(admitted, PIECE);
  write(evidence, admitted, PIECE.origin);
  records.setDuration(1, 0.05, true);
  assert.equal(evidence.at(1).duration, 80_000);
});

test("an input given up before all its pictures were written is refused", async () => {
  const { copiedPictureEvidence } = await moduleUnderTest();
  const length = 65_536, count = 8;
  const payload = Buffer.alloc(length * count, 7);
  const admitted = await admitInput({ matroskaIdOf, sources: [{ sourceKey: "source", fileIndex: 0, input: {
    ranges: [[0, payload.length - 1]], tracks: [{ track: { type: "video", trackNumber: 1, codecId: "vp8", width: 64, height: 64 },
      mode: "copy", packets: asView(pictures(count, length)) }] } }], reserve: uncountedReserve, readRanges: async () => [payload] });
  const evidence = copiedPictureEvidence(admitted, PIECE);
  let writes = 0;
  const stdin = new Writable({ write(_chunk, _encoding, done) { setImmediate(done, ++writes > 3 ? new Error("closed") : null); } });
  stdin.on("error", () => {});
  await assert.rejects(writeAdmittedInput(admitted, stdin), /closed/);
  assert.equal(evidence.whole, false);
  assert.equal(proveCopyBoundary({ readCopySamples: () => ({ samples: [] }) }, Buffer.alloc(0), null, evidence).reason,
    "copy-boundary-source-identity-unavailable");
});

// ---------------------------------------------------------------------------------------------------------------
// The answers, against a comparison picture by picture
// ---------------------------------------------------------------------------------------------------------------

const IDENTITY = /^copy-boundary-(sample-count|sample-identity|sample-sync|sample-position|sample-duration)/;

/**
 * The first reason a picture-by-picture comparison of closed samples with the written pictures gives, or null when they are
 * the pictures of the input: the count, then the bytes of every picture, then each picture's sync mark, time and duration.
 */
function compared(written, samples, scale, originMicros) {
  if (samples.length !== written.length) return "copy-boundary-sample-count";
  if (samples.some((sample, at) => !sample.bytes.equals(written[at].bytes))) return "copy-boundary-sample-identity";
  for (const [at, sample] of samples.entries()) {
    const picture = written[at];
    if (sample.sync !== picture.sync) return "copy-boundary-sample-sync";
    if (sample.start !== rescale(originMicros, scale) + rescale(picture.stamp, scale)) return "copy-boundary-sample-position";
    const stated = rescale(micros(picture.seconds), scale);
    const shortest = BigInt(Math.floor(picture.seconds * 1e6)) * scale / 1_000_000n;
    const longest = (BigInt(Math.ceil(picture.seconds * 1e6)) * scale + 999_999n) / 1_000_000n;
    if (sample.duration <= 0n || longest <= 0n || (sample.duration !== stated && (at === written.length - 1 ||
        ((picture.before || picture.after) && (sample.duration < shortest || sample.duration > longest))))) {
      return "copy-boundary-sample-duration";
    }
  }
  return null;
}

/** The ranges a format reading states of the samples: those that meet or overlap are one. */
function rangesOf(samples) {
  const ranges = [];
  for (const sample of [...samples].sort((a, b) => (a.start < b.start ? -1 : a.start > b.start ? 1 : 0))) {
    const end = sample.start + sample.duration, last = ranges.at(-1);
    if (last && sample.start <= last.end) {
      if (end > last.end) last.end = end;
      if (sample.duration > last.frame) last.frame = sample.duration;
    } else ranges.push({ start: sample.start, end, frame: sample.duration });
  }
  return ranges;
}

/** The closed samples made wrong in one way, or null where this slice has no such way. */
const WRONG = {
  "changed byte": (samples, random) => change(samples, random(0, samples.length - 1), sample => {
    const bytes = Buffer.from(sample.bytes);
    bytes[random(0, bytes.length - 1)] ^= 1;
    return { bytes };
  }),
  "changed sync mark": (samples, random) => change(samples, random(0, samples.length - 1), sample => ({ sync: !sample.sync })),
  "moved time": (samples, random) => change(samples, random(0, samples.length - 1), sample => ({ start: sample.start + 5n })),
  "longer duration": (samples, random) => change(samples, random(0, samples.length - 1), sample => ({ duration: sample.duration * 2n + 2n })),
  "picture left out": (samples, random) => (samples.length > 1 ? samples.toSpliced(random(0, samples.length - 1), 1) : null),
  "picture given twice": (samples, random) => {
    const at = random(0, samples.length - 1);
    return samples.toSpliced(at, 0, samples[at]);
  },
  "pictures out of order": samples => (samples.length > 1 ? [samples[1], samples[0], ...samples.slice(2)] : null),
  "a byte of one picture given to the next": samples => (samples.length > 1 && samples[0].bytes.length > 1
    ? [{ ...samples[0], bytes: samples[0].bytes.subarray(0, -1) },
      { ...samples[1], bytes: Buffer.concat([samples[0].bytes.subarray(-1), samples[1].bytes]) }, ...samples.slice(2)] : null)
};
const change = (samples, at, made) => samples.toSpliced(at, 1, { ...samples[at], ...made(samples[at]) });

test("generated slices get the answers of a comparison picture by picture", { timeout: 60_000 }, async () => {
  const { copiedPictureEvidence } = await moduleUnderTest();
  const random = numbersFrom(588), seen = new Map();
  let proved = 0;
  for (let scene = 0; scene < 600; scene++) {
    const scale = [1000n, 90_000n, 1_000_000n][random(0, 2)];
    const count = random(1, 12);
    const written = upTo(count).map(at => {
      const pts = (900_000 + at * 100_000 + random(-60_000, 60_000)) / 1e6;
      const seconds = (100_000 + random(-30, 30)) / 1e6;
      return { pts, seconds, sync: at === 0 || random(0, 3) === 0, bytes: Buffer.from(upTo(random(1, 5)).map(() => random(0, 255))) };
    });
    let address = 0;
    const packets = written.map(({ pts, seconds, sync, bytes }) => {
      const ranges = [[address, address + bytes.length - 1]];
      address += bytes.length;
      return { pts, duration: seconds, keyframe: sync, ranges };
    });
    const options = { ...PIECE, to: 1 + random(1, 12) / 10, origin: 0.8 };
    const admitted = admittedOf(packets, packet => written[packets.findIndex(p => p.ranges[0][0] === packet.ranges[0][0])].bytes);
    const evidence = copiedPictureEvidence(admitted, options);
    if (!evidence) continue;
    write(evidence, admitted, options.origin);
    const originMicros = micros(options.origin);
    for (const picture of written) {
      picture.stamp = Math.round((picture.pts - options.origin) * 1e6);
      picture.before = micros(picture.pts) < micros(options.from);
      picture.after = micros(picture.pts + picture.seconds) > micros(options.to);
    }
    const right = written.map(({ stamp, seconds, sync, bytes }) => ({ start: rescale(originMicros, scale) + rescale(stamp, scale),
      duration: rescale(micros(seconds), scale), sync, bytes }));
    const tracks = [{ id: 1, kind: "vide", timescale: scale, positionErrorTicks: 0n, ranges: rangesOf(right) }];
    for (const [kind, make] of [["right copy", samples => samples], ...Object.entries(WRONG)]) {
      const samples = make(right, random);
      if (!samples) continue;
      seen.set(kind, (seen.get(kind) ?? 0) + 1);
      const result = proveCopyBoundary({ readCopySamples: () => ({ id: 1, timescale: scale, samples }) }, Buffer.from([1]), { tracks }, evidence);
      const expected = compared(written, samples, scale, originMicros);
      const identity = result.reason && IDENTITY.exec(result.reason)?.[0];
      // A slice may also be refused for how its ranges lie, or for a guarded component; neither is the pictures' identity.
      if (expected) assert.equal(identity, expected, `scene ${scene}, ${kind}: ${result.reason}`);
      else assert.ok(!identity || /exceeds guarded component/.test(result.reason), `scene ${scene}, ${kind}: ${result.reason}`);
      if (result.proof) proved++;
    }
  }
  for (const kind of ["right copy", ...Object.keys(WRONG)]) assert.ok(seen.get(kind) > 50, `${kind}: ${seen.get(kind) ?? 0}`);
  assert.ok(proved > 50, `${proved} slices proved`);
});

test("a picture is marked past a cut only where that cut is one of the piece's, and past it, not on it", async () => {
  const { copiedPictureEvidence } = await moduleUnderTest();
  // Shown before the cut at 1 s, up to the cut at 2 s exactly, and past it.
  const packets = [{ pts: 0.96, duration: 0.04, keyframe: true, ranges: [[0, 0]] },
    { pts: 1.96, duration: 0.04, keyframe: false, ranges: [[1, 1]] },
    { pts: 1.98, duration: 0.04, keyframe: false, ranges: [[2, 2]] }];
  const marks = options => {
    const admitted = admittedOf(packets, () => Buffer.alloc(1));
    const evidence = copiedPictureEvidence(admitted, options);
    write(evidence, admitted, options.origin);
    return [0, 1, 2].map(at => [evidence.at(at).before, evidence.at(at).after]);
  };
  assert.deepEqual(marks(PIECE), [[true, false], [false, false], [false, true]]);
  // The first piece has no cut before it, and the last none after it.
  assert.deepEqual(marks({ ...PIECE, index: 0 }), [[false, false], [false, false], [false, true]]);
  assert.deepEqual(marks({ ...PIECE, hasNextCut: false }), [[true, false], [false, false], [false, false]]);
});

test("the origin of the evidence is the one the encoder is told, rounded as its text is", async () => {
  const { copiedPictureEvidence } = await moduleUnderTest();
  // Given to FFmpeg as "0.950001", while the number itself rounds to 950002 microseconds.
  const evidence = copiedPictureEvidence(admittedOf(pictures(2), () => Buffer.alloc(1)), { ...PIECE, origin: 0.9500014999999999 });
  assert.equal(evidence.originMicros, 950_001);
});

test("a picture of which only a part was taken is not written", async () => {
  const { copiedPictureEvidence } = await moduleUnderTest();
  const admitted = admittedOf(pictures(1, 200_000), () => Buffer.alloc(200_000));
  const evidence = copiedPictureEvidence(admitted, PIECE);
  const [track] = admitted.tracks, [packet] = track.packets;
  evidence.parts(packet, admitted.readPacketSlices(track, packet), PIECE.origin).next();
  assert.equal(evidence.whole, false);
});

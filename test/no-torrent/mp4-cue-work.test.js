/**
 * @file What is left of the cue read of an MP4's stretch: the samples not read and their bytes, found from the runs of the
 * stretch and the samples read (torrent-tv/meta#588, OpenSpec change `stated-samples`, "Packets as runs").
 *
 * The packets of the stretch are those the real `PreparationReads` keeps of the real packet index, and the reads before it are
 * made by the real `SubtitleOrchestrator`. The files are built byte by byte; no torrent boundary is imported or constructed.
 */

import assert from "node:assert/strict";
import test from "node:test";
import { Mp4Container } from "../../services/media/container/Mp4Container.js";
import { PreparationReads } from "../../services/server/PreparationReads.js";
import { logger } from "../../utils/logger.js";
import { movieHead, numbersFrom, sparseFile, upTo } from "./helpers/mp4-samples.js";
import { walkOver } from "./support/cue-readers.js";
import { joinedByCost } from "./helpers/joined-ranges.js";

const MEDIA = 2 ** 20;
const FILM = { sourceKey: "source", fileIndex: 0 };

/** A film of one text track, every sample of it the text "a" and bytes after it. */
function filmOf(track, end) {
  const file = sparseFile([[0, movieHead([{ id: 3, kind: "text", ...track }])]], end);
  const container = new Mp4Container(file);
  const { subtitles } = walkOver({ containerFor: async () => container, forget() {} });
  return { container,
    /** Reads the cues of a stretch. */
    async read(from, to) {
      const { kind } = await subtitles.inspectPackets({ ...FILM, subtitleTrackIndex: 0, fileSize: end,
        packetInterval: { from, to, trackIds: [3] }, readRange: async (start, last) => {
          const bytes = Buffer.alloc(last - start + 1, "a");
          bytes.writeUInt16BE(1, 0);
          return bytes;
        } });
      assert.equal(kind, "result");
    },
    /** What the preparation keeps of the stretch's packets. */
    async packetsOf(from, to) {
      let params = null;
      const preparation = { accepts: () => true, demandFor: () => ({}), result() {}, bytesChanged() {}, urgentReadyFor: () => true };
      const reads = new PreparationReads({ paramsFor: async () => (params = {}),
        containers: { containerFor: async () => container, inspect: async () => ({ kind: "result", value: { startTimeSeconds: 0 } }) },
        subtitles: {}, fileLengthOf: () => end, viewersOf: () => [], segmentSeconds: 1, preparationInterval: () => ({ from, to }),
        segmentInputs: () => ({}), nativeMaps: {}, maps: { metadata: async () => {} }, record() {}, planEncodersSoon() {} });
      const work = { ...FILM, requestId: "asked", statement: "packets", role: "subtitle-embedded", ownerFileIndex: 0, trackIndex: 0 };
      await reads.inspect(work, preparation);
      await params.onReadResult("packets", { kind: "result", value: await container.readPacketIndex() }, {});
      return work.cuePackets;
    },
    /** The samples left of a read of these packets, and the bytes they need, with exclusive ends. */
    leftOf(packets) {
      const { record, ranges } = subtitles.cueWorkOf({ operationId: "operation", ...FILM, trackIndex: 0, packets }, "action");
      return { amount: record.remainingWork.amount, ranges: union(ranges.map(({ start, end: after }) => [start, after])) };
    } };
}

/** Ranges with exclusive ends, touching ones merged. */
function union(ranges) {
  const merged = [];
  for (const [start, end] of ranges.toSorted((one, other) => one[0] - other[0])) {
    if (merged.length && start <= merged.at(-1)[1]) merged.at(-1)[1] = Math.max(merged.at(-1)[1], end);
    else merged.push([start, end]);
  }
  return merged;
}

/**
 * The samples of a stretch: all between the first and the last that begin in it or reach into it, whatever the times of
 * those between.
 */
function samplesIn(samples, [from, to]) {
  const reaching = [...samples.keys()].filter(at => samples[at].from < to && (samples[at].from >= from || samples[at].to > from));
  return reaching.length ? samples.slice(reaching[0], reaching.at(-1) + 1) : [];
}

/** A sample as the reads know it: two of one text, time and length are one. */
const nameOf = ({ start, size, from, to }) => [start, size, from, to].join();
const bytesOf = ({ start, size }) => upTo(size).map(at => start + at);

/**
 * What is left of a stretch, counted sample by sample and byte by byte: the bytes of its packets' ranges, those gaps no
 * longer than a range costs included, less the bytes of its own samples already read.
 */
function expectedLeft(samples, stretch, read) {
  const asked = samplesIn(samples, stretch), left = asked.filter(sample => !read.has(nameOf(sample)));
  const held = new Set(asked.filter(sample => read.has(nameOf(sample))).flatMap(bytesOf));
  const stated = joinedByCost(asked.map(({ start, size }) => [start, start + size - 1]));
  const missing = stated.flatMap(([start, end]) => upTo(end - start + 1).map(at => start + at)).filter(byte => !held.has(byte));
  return { amount: left.length, ranges: union(missing.map(byte => [byte, byte + 1])) };
}

test("the samples left of generated cue reads and their bytes equal a count sample by sample", async t => {
  t.mock.method(logger, "info", () => {});
  let partly = 0;
  for (let seed = 1; seed <= 200; seed++) {
    const within = numbersFrom(seed);
    const inChunk = upTo(within(1, 10)).map(() => within(1, 9));
    const count = inChunk.reduce((sum, samples) => sum + samples, 0);
    // One size makes long runs, stated sizes make a run of each sample.
    const one = seed % 4 ? within(3, 12) : 0;
    const sizes = upTo(count).map(() => one || within(3, 12));
    // Whole seconds and halves, now and then no length at all: a short line may stand between two long ones.
    const times = [];
    for (let left = count; left > 0; left -= times.at(-1)[0]) times.push([Math.min(left, within(1, 12)), [0, 200, 1500, 4000][within(0, 3)]]);
    const lengths = times.flatMap(([stated, lasts]) => upTo(stated).map(() => lasts));
    // The chunks lie in the file in an order of their own; one may lie on the bytes of another, or in the middle of its texts.
    let end = MEDIA, first = 0;
    const byChunk = inChunk.map(inOne => { first += inOne; return sizes.slice(first - inOne, first); });
    const chunks = [];
    for (const chunk of [...byChunk.keys()].sort((chunk, other) => (chunk * 7 + seed) % 11 - (other * 7 + seed) % 11)) {
      end += within(0, 20);
      chunks[chunk] = end;
      end += byChunk[chunk].reduce((sum, size) => sum + size, 0);
    }
    if (one && chunks.length > 1 && within(0, 1)) chunks[1] = chunks[0] + within(0, 1) * within(0, one);
    end = Math.max(end, chunks[1] + 9 * 12 || 0);
    const samples = [];
    let ticks = 0;
    byChunk.forEach((texts, chunk) => {
      let start = chunks[chunk];
      for (const size of texts) {
        const lasts = lengths[samples.length];
        samples.push({ start, size, from: ticks / 1000, to: (ticks + lasts) / 1000 });
        start += size;
        ticks += lasts;
      }
    });
    const film = filmOf({ times, ...(one ? { size: one } : { sizes }), perChunk: inChunk.map((inOne, chunk) => [chunk + 1, inOne]), chunks }, end);
    const read = new Set();
    for (let step = 0; step < 4; step++) {
      const stretch = () => { const from = within(0, 60) / 2; return [from, from + within(1, 16) / 2]; };
      const wanted = stretch();
      const left = film.leftOf(await film.packetsOf(...wanted));
      assert.deepEqual(left, expectedLeft(samples, wanted, read), `film ${seed}, step ${step}, ${wanted}`);
      if (left.amount && left.amount < expectedLeft(samples, wanted, new Set()).amount) partly++;
      const next = stretch();
      await film.read(...next);
      for (const sample of samplesIn(samples, next)) read.add(nameOf(sample));
    }
  }
  assert.ok(partly > 50, `${partly} stretches were read in part`);
});

test("a text read at one time and due again at another is one sample left with no byte to arrive", async t => {
  t.mock.method(logger, "info", () => {});
  const film = filmOf({ times: [[4, 1000]], size: 5, perChunk: [[1, 1]], chunks: [MEDIA, MEDIA + 5, MEDIA, MEDIA + 10] }, MEDIA + 15);
  await film.read(0, 2);
  assert.deepEqual(film.leftOf(await film.packetsOf(0, 3)), { amount: 1, ranges: [] });
  assert.deepEqual(film.leftOf(await film.packetsOf(0, 4)), { amount: 2, ranges: [[MEDIA + 10, MEDIA + 15]] });
});

for (const [where, second, start] of [["at the same bytes", 0, MEDIA + 6 * 4], ["from the middle of its texts", 2, MEDIA + 6 * 4 + 2]]) {
  test(`one text read of each of two chunks, the second ${where}, is two samples read`, async t => {
    t.mock.method(logger, "info", () => {});
    // Ten texts of 4 bytes a chunk, one a second; the seventh of each is read.
    const film = filmOf({ times: [[20, 1000]], size: 4, perChunk: [[1, 10]], chunks: [MEDIA, MEDIA + second] }, MEDIA + 40 + second);
    await film.read(6, 7);
    await film.read(16, 17);
    assert.deepEqual(film.leftOf(await film.packetsOf(0, 20)), { amount: 18, ranges: [[MEDIA, MEDIA + 24], [start + 4, MEDIA + 40 + second]] });
  });
}

/** How many samples are looked at to find what is left of a stretch of `count` samples of which ten were read. */
async function lookedAt(count) {
  const film = filmOf({ times: [[count, 1000]], size: 4, perChunk: [[1, count]], chunks: [MEDIA] }, MEDIA + 4 * count);
  await film.read(50, 60);
  const packets = await film.packetsOf(0, count);
  assert.equal(typeof packets.runs, "function", "a stretch keeps every packet of it, not its runs");
  let samples = 0, runs = 0;
  const left = film.leftOf({ ...packets, runs: () => [...packets.runs()].map(run => {
    runs++;
    return { ...run, at: offset => { samples++; return run.at(offset); } };
  }) });
  assert.deepEqual(left, { amount: count - 10, ranges: [[MEDIA, MEDIA + 200], [MEDIA + 240, MEDIA + 4 * count]] });
  return { samples, runs };
}

test("finding what is left of a cue read looks at the samples read, whatever number the stretch states", async t => {
  t.mock.method(logger, "info", () => {});
  const few = await lookedAt(1000);
  assert.equal(few.runs, 1);
  assert.ok(few.samples <= 10, `${few.samples} samples looked at for ten read`);
  assert.deepEqual(await lookedAt(16_000), few);
});

/**
 * @file The one reader of an MP4 track's sample table (ISO/IEC 14496-12 §8.6.1.2, §8.6.1.3, §8.7.3 to §8.7.5).
 *
 * Its tables are run-length encoded: a few bytes state any number of samples. Every stated count is compared here with the
 * other tables, with the bytes that carry it and with the file, and the samples are given as runs, so no reader takes a step
 * for each stated sample (torrent-tv/meta#588).
 */

import { compositionOffsetOf } from "./composition-offset.js";
import { Statement } from "../../../utils/own-words.js";

/**
 * @typedef {object} SampleRun - Samples one after another in the file, of one size, one duration and one composition offset.
 * @property {number} count
 * @property {number} ticks - Decode time of the first sample, in media ticks.
 * @property {number} duration - Of each sample, in media ticks.
 * @property {number} composition - Composition offset, in media ticks.
 * @property {number} address - Where the first sample lies in the file.
 * @property {number} size - Of each sample, in bytes.
 * @property {boolean} keyframe - Whether the first sample is a sync sample.
 * @property {boolean} restKeyframe - Whether each of the others is.
 */

/**
 * @param {Buffer} bytes - The `moov` box.
 * @param {object} boxes - The boxes of the track's `stbl`; `ctts` and `stss` are optional.
 * @param {number} [fileSize] - What the samples of a track are together held against; text is judged by
 *   {@link refuseRepeatedText} instead, which refuses its track alone.
 * @returns {{ count: number, uniform: number, runsAtMost: number, runs: () => Iterable<SampleRun> }} `uniform` is the one
 *   stated size, 0 where each sample states its own.
 */
export function readSampleTable(bytes, { stsz, stts, ctts = null, stsc, chunks, stss = null }, fileSize = Number.POSITIVE_INFINITY) {
  const u32 = at => bytes.readUInt32BE(at);
  const heldFrom = (box, at, width) => Math.floor((Math.min(box.end, bytes.length) - box.dataOffset - at) / width);
  const entriesOf = (box, width) => {
    const entries = u32(box.dataOffset + 4), held = heldFrom(box, 8, width);
    if (entries > held) throw new Statement(`MP4 sample table is truncated: ${entries} entries stated, ${held} held.`);
    return entries;
  };

  const uniform = u32(stsz.dataOffset + 4), count = u32(stsz.dataOffset + 8), sizesHeld = heldFrom(stsz, 12, 4);
  if (sizesHeld < 0 || (!uniform && count > sizesHeld)) {
    throw new Statement(`MP4 sample sizes are truncated: ${count} stated, ${sizesHeld} held.`);
  }
  // Held against the file together: several samples may name one place, and each is read whole.
  let stated = count * uniform;
  if (!uniform) for (let at = stsz.dataOffset + 12, end = at + count * 4; at < end; at += 4) stated += u32(at);
  if (stated > fileSize) throw new Statement(`MP4 sample sizes exceed the file: ${count} samples of ${stated} bytes in ${fileSize}.`);

  const assertSamples = (samples, what) => {
    if (samples !== count) throw new Statement(`MP4 ${what} count differs from its size count: ${samples} against ${count}.`);
  };
  const timeEntries = entriesOf(stts, 8);
  let timed = 0, ticksInAll = 0;
  for (let entry = 0, at = stts.dataOffset + 8; entry < timeEntries; entry++, at += 8) {
    timed += u32(at);
    ticksInAll += u32(at) * u32(at + 4);
  }
  assertSamples(timed, "sample timing");
  if (!Number.isSafeInteger(ticksInAll)) throw new Statement("MP4 sample times exceed their integer range.");

  const compositionEntries = ctts ? entriesOf(ctts, 8) : 0;
  if (ctts) {
    if (bytes[ctts.dataOffset] > 1) throw new Statement("MP4 composition table version is invalid.");
    let composed = 0;
    for (let entry = 0; entry < compositionEntries; entry++) composed += u32(ctts.dataOffset + 8 + entry * 8);
    if (composed > count) throw new Statement(`MP4 composition count exceeds its size count: ${composed} against ${count}.`);
    assertSamples(composed, "sample composition");
  }

  const chunkWidth = chunks.type === "co64" ? 8 : 4;
  const chunkCount = entriesOf(chunks, chunkWidth), chunkRuns = entriesOf(stsc, 12);
  let placed = 0, previousChunk = 0;
  for (let run = 0, at = stsc.dataOffset + 8; run < chunkRuns; run++, at += 12) {
    const first = u32(at), perChunk = u32(at + 4), next = run + 1 < chunkRuns ? u32(at + 12) : chunkCount + 1;
    if (first > chunkCount) throw new Statement(`MP4 sample-to-chunk run begins at chunk ${first} of ${chunkCount}.`);
    if (first <= previousChunk || (run === 0 && first !== 1) || !perChunk) throw new Statement("MP4 sample-to-chunk run is invalid.");
    // A run that begins past the last chunk, or before this one, is refused when it is read itself.
    placed += Math.max(0, next - first) * perChunk;
    previousChunk = first;
  }
  assertSamples(placed, "chunk sample");

  const syncEntries = stss ? entriesOf(stss, 4) : 0;
  const syncAt = entry => u32(stss.dataOffset + 8 + entry * 4);
  for (let entry = 0, previous = 0; entry < syncEntries; entry++) {
    const sample = syncAt(entry);
    if (sample > count) throw new Statement(`MP4 sync sample is outside the sample table: ${sample} of ${count}.`);
    if (sample <= previous) throw new Statement("MP4 sync samples are unordered.");
    previous = sample;
  }

  /** In decode order: a run ends where the time, the offset or the chunk does and before a sync sample. */
  function* runs() {
    let timeAt = stts.dataOffset, timeLeft = 0, duration = 0, ticks = 0;
    let offsetAt = ctts?.dataOffset, offsetLeft = ctts ? 0 : Number.POSITIVE_INFINITY, composition = 0;
    let chunk = 0, chunkRun = 0, chunkLeft = 0, address = 0, sync = 0;
    for (let sample = 0; sample < count;) {
      while (!timeLeft) {
        timeAt += 8;
        timeLeft = u32(timeAt);
        duration = u32(timeAt + 4);
      }
      while (!offsetLeft) {
        offsetAt += 8;
        offsetLeft = u32(offsetAt);
        composition = compositionOffsetOf(bytes, offsetAt);
      }
      if (!chunkLeft) {
        const at = chunks.dataOffset + 8 + chunk * chunkWidth;
        address = chunkWidth === 8 ? Number(bytes.readBigUInt64BE(at)) : u32(at);
        chunk++;
        while (chunkRun + 1 < chunkRuns && u32(stsc.dataOffset + 8 + (chunkRun + 1) * 12) <= chunk) chunkRun++;
        chunkLeft = u32(stsc.dataOffset + 12 + chunkRun * 12);
      }
      const keyframe = !stss || (sync < syncEntries && syncAt(sync) === sample + 1);
      if (stss && keyframe) sync++;
      const untilSync = sync < syncEntries ? syncAt(sync) - 1 - sample : Number.POSITIVE_INFINITY;
      const run = uniform ? Math.min(timeLeft, offsetLeft, chunkLeft, untilSync) : 1;
      const size = uniform || u32(stsz.dataOffset + 12 + sample * 4);
      yield { count: run, ticks, duration, composition, address, size, keyframe, restKeyframe: !stss };
      ticks += run * duration;
      address += run * size;
      sample += run;
      timeLeft -= run;
      offsetLeft -= run;
      chunkLeft -= run;
    }
  }

  const entries = timeEntries + compositionEntries + chunkCount + syncEntries;
  return { count, uniform, runsAtMost: uniform ? Math.min(count, entries + 1) : count, runs };
}

/**
 * How many times the bytes they cover a track's text samples may be together. Chosen: a muxer may point several samples at
 * one stored text, an empty or a repeated line, and what is read again is then no more than the text itself.
 */
const TEXT_READ_AT_MOST = 2;

/** The reason a track refused by {@link refuseRepeatedText} is answered with. */
export const TEXT_REFUSED = "subtitle-samples-overlap";

/** Whether a sample of this many bytes holds a text: a `tx3g` sample begins with the two bytes of its text's length. */
export const holdsText = size => size > 2;

/**
 * Refuse a text track whose samples lie past the end of the file, or are together more than {@link TEXT_READ_AT_MOST} times
 * the bytes they cover. Text stays decoded on the main thread's heap for as long as its file is open, so what a track may
 * state is bounded by its bytes.
 *
 * @param {() => Iterable<{ address: number, count: number, size: number }>} runs - In decode order; asked for again only
 *   when their addresses go back.
 * @param {number} trackNumber
 * @param {number} fileSize
 */
export function refuseRepeatedText(runs, trackNumber, fileSize) {
  const refusal = why => new Statement(`subtitle track ${trackNumber} is not read: it states ${why}`);
  let extents = 0, stated = 0, previousEnd = 0, ascending = true;
  for (const [start, end] of textExtents(runs)) {
    if (end > fileSize) throw refusal(`samples up to byte ${end} of a file of ${fileSize}`);
    if (start < previousEnd) ascending = false;
    previousEnd = end;
    extents++;
    stated += end - start;
  }
  if (ascending) return;
  const starts = new Float64Array(extents), ends = new Float64Array(extents);
  let extent = 0;
  for (const [start, end] of textExtents(runs)) {
    starts[extent] = start;
    ends[extent++] = end;
  }
  // How many extents hold a byte depends on how many start and end before it, not on which end belongs to which start.
  starts.sort();
  ends.sort();
  let covered = 0;
  for (let at = 0, reached = 0; at < extents; at++) {
    covered += Math.max(0, ends[at] - Math.max(reached, starts[at]));
    reached = ends[at];
  }
  if (stated > TEXT_READ_AT_MOST * covered) {
    throw refusal(`${stated} bytes of samples in ${covered} bytes of the file, more than ${TEXT_READ_AT_MOST} times them`);
  }
}

/**
 * Where the runs of a text track lie, `[start, end)`. A sample without a text that a table entry of its own states is left
 * out: the table carries it. A run of several is one, since their count is a stated one.
 */
function* textExtents(runs) {
  for (const { address, count, size } of runs()) {
    if (holdsText(size) || count > 1) yield [address, address + count * size];
  }
}

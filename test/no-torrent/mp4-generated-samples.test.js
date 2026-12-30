/**
 * @file Generated MP4 files whose tables agree are read as a reading sample by sample: packets, bounds, keyframe times, the
 * input of an interval and the cues (torrent-tv/meta#588, OpenSpec change `stated-samples`, "Valid MP4 files are read as
 * before").
 *
 * The expected answers come from the format (ISO/IEC 14496-12 §8.6 to §8.8), one sample after another over the values the
 * file was built from; the interval's packets by a look at every one of them, those of a copied picture as the requirement
 * "Copied video is bounded by exact sync records in decode order" of `packet-reading` states. No torrent boundary is imported.
 */

import assert from "node:assert/strict";
import test from "node:test";
import { Mp4Container } from "../../services/media/container/Mp4Container.js";
import { PacketIndex } from "../../services/media/container/PacketIndex.js";
import { fragmentedFile, movieHead, numbersFrom, sparseFile, upTo } from "./helpers/mp4-samples.js";

/** Files of each kind: this test file ends in about two seconds (Node 24.23.0, Apple M5 Pro, 2026-12-28). */
const FILES = 400;
const ASKS = 12;
const NOT_A_KEYFRAME = 0x10000;

// ---------------------------------------------------------------------------------------------------------------
// The files
// ---------------------------------------------------------------------------------------------------------------

/** `count` split into parts of 1 to `most`. */
function split(within, count, most) {
  const parts = [];
  for (let left = count; left > 0; left -= parts.at(-1)) parts.push(Math.min(left, within(1, most)));
  return parts;
}

/** A run-length table with an entry of no samples put in now and then. */
const withEmpty = (within, runs) => runs.flatMap(run => (chance(within, 10) ? [[0, within(0, 3003)], run] : [run]));

const sum = values => values.reduce((total, value) => total + value, 0);
const chance = (within, percent) => within(1, 100) <= percent;

/** The value of each sample of a run-length table. */
const expanded = runs => runs.flatMap(([count, value]) => upTo(count).map(() => value));

/** A track of a movie with sample tables, its chunks not placed yet: the samples in each, and which repeat the one before. */
function tableTrack(within, id, kind, repeats) {
  const count = within(1, 120);
  const size = chance(within, 50) ? within(2, 40) : 0;
  const one = kind === "text" ? () => [0, 2, within(3, 30)][within(0, 2)] : () => (chance(within, 5) ? 0 : within(2, 50));
  const sizes = size ? upTo(count).map(() => size) : upTo(count).map(one);
  // Some tracks have chunks of one length, which may repeat.
  const even = within(1, 6);
  const inChunk = chance(within, 50) ? split(within, count, within(1, 40))
    : upTo(Math.ceil(count / even)).map(chunk => Math.min(even, count - chunk * even));
  const again = inChunk.map(() => false);
  for (let chunk = 1, first = inChunk[0]; repeats && chunk < inChunk.length; first += inChunk[chunk], chunk++) {
    if (again[chunk - 1] || inChunk[chunk] !== inChunk[chunk - 1] || chance(within, 40)) continue;
    again[chunk] = true;
    for (let sample = first; sample < first + inChunk[chunk]; sample++) sizes[sample] = sizes[sample - inChunk[chunk]];
  }
  // Pictures shown one frame apart, out of decode order: many share a time, and one of a later time may come before a sync sample.
  const frame = kind === "video" && chance(within, 40) ? within(1, 3003) : 0;
  const ticks = frame ? [[count, frame]] : withEmpty(within, split(within, count, within(1, 100)).map(samples => [samples, chance(within, 5) ? 0 : within(1, 3003)]));
  return { id, kind, again, inChunk, count, timescale: [1000, 24000, 48000, 90000][within(0, 3)], times: ticks,
    codec: { video: "avc1", audio: [".mp3", "sowt", "mp4a"][within(0, 2)], text: "tx3g" }[kind],
    offsets: frame ? { version: 0, runs: split(within, count, 3).map(samples => [samples, frame * within(0, 4)]) } : kind === "video" && chance(within, 60)
      ? { version: within(0, 1), runs: withEmpty(within, split(within, count, 6).map(samples => [samples, within(-2000, 6000)])) } : null,
    sync: kind === "video" && chance(within, 80) ? upTo(count).map(at => at + 1).filter(sample => sample === 1 || chance(within, frame ? 30 : 10)) : null,
    ...(size ? { size } : { size: 0, sizes }), everySize: sizes, wide: chance(within, 30),
    perChunk: inChunk.map((samples, chunk) => [chunk + 1, samples]).filter(([chunk, samples]) => chunk === 1 || inChunk[chunk - 2] !== samples),
    edits: chance(within, 60) ? [...(chance(within, 50) ? [[within(1, 3000), -1]] : []), [1000, within(0, 3000)]] : null };
}

/** A picture, a sound and a text track whose chunks lie among each other, in and out of order. */
function tableFile(seed, repeats) {
  const within = numbersFrom(seed);
  const tracks = ["video", "audio", "text"].map((kind, at) => tableTrack(within, at + 1, kind, repeats));
  const media = 2 ** 16;
  let at = media;
  const waiting = tracks.map(track => ({ track, chunk: 0, first: 0, chunks: track.chunks = [] }));
  while (waiting.some(({ track, chunk }) => chunk < track.inChunk.length)) {
    const next = waiting[within(0, 2)], { track, chunk, first, chunks } = next;
    if (chunk === track.inChunk.length) continue;
    const bytes = sum(track.everySize.slice(first, first + track.inChunk[chunk]));
    if (track.again[chunk]) {
      // The bytes of the chunk before once more, whole or from a place inside it on.
      chunks.push(chunks.at(-1) + (bytes > 1 && chance(within, 30) ? within(1, bytes - 1) : 0));
      at = Math.max(at, chunks.at(-1) + bytes);
    } else {
      if (chance(within, 20)) at += within(1, 9);
      chunks.push(at);
      at += bytes;
    }
    next.chunk++;
    next.first += track.inChunk[chunk];
  }
  // Two chunks that hold as many bytes change places: the chunks are then out of file order.
  for (const { chunks, inChunk, size } of tracks) {
    if (size && chunks.length > 2 && !repeats && inChunk[0] === inChunk[1]) [chunks[0], chunks[1]] = [chunks[1], chunks[0]];
  }
  const samples = new Map(tracks.map(track => [track.id, tableSamples(track)]));
  // Every byte is a letter but the length before each text.
  const text = Buffer.alloc(at - media + 1, 0x61);
  for (const { start, size } of samples.get(3)) if (size > 1) text.writeUInt16BE(size - 2, start - media);
  const head = movieHead(tracks);
  const codecRange = id => {
    let found = -1;
    for (let track = 0; track < id; track++) found = head.indexOf("stsd", found + 1);
    return [found + 4, found - 4 + head.readUInt32BE(found - 4) - 1];
  };
  return { file: sparseFile([[0, head], [media, text]], at + 1), samples, bytesOf: (start, size) => text.subarray(start - media, start - media + size),
    tracks: tracks.map(track => ({ ...track, codecRanges: track.kind === "text" ? [] : [codecRange(track.id)] })) };
}

/** A picture and a sound track in fragments, their fields stated per sample, per fragment or per file. */
function fragmentFile(seed) {
  const within = numbersFrom(seed);
  const defaults = [1, 2].map(id => ({ id, duration: within(1, 3000), size: within(2, 60), flags: within(0, 1) * NOT_A_KEYFRAME }));
  const tracks = [{ id: 1, kind: "video", timescale: within(1, 4) * 12000 }, { id: 2, kind: "audio", codec: [".mp3", "mp4a"][within(0, 1)], timescale: 48000 }]
    .map(track => ({ ...track, codecRanges: [], edits: chance(within, 50) ? [[within(1, 900), -1], [0, within(0, 900)]] : null }));
  const samples = new Map(tracks.map(track => [track.id, []]));
  const clocks = new Map(tracks.map(track => [track.id, 0]));
  const fragments = upTo(within(1, 5)).map(() => {
    let bytes = 0;
    const stated = tracks.map(({ id }) => {
      const own = { duration: chance(within, 30) ? within(1, 3000) : undefined, size: chance(within, 30) ? within(2, 60) : undefined,
        flags: chance(within, 30) ? within(0, 1) * NOT_A_KEYFRAME : undefined };
      // The clock goes on, or the fragment states another one, now and then an earlier one.
      const time = chance(within, 40) ? Math.max(0, clocks.get(id) + within(-3000, 6000)) : undefined;
      const runs = upTo(within(1, 4)).map(() => {
        const count = within(1, 30);
        const listed = (percent, value) => (chance(within, percent) ? upTo(count).map(value) : undefined);
        const run = { at: bytes, count, version: within(0, 1), firstFlags: chance(within, 50) ? within(0, 1) * NOT_A_KEYFRAME : undefined,
          durations: listed(30, () => within(1, 3000)), sizes: listed(30, () => within(2, 50)),
          flags: listed(30, () => within(0, 1) * NOT_A_KEYFRAME), offsets: listed(30, () => within(0, 4000)) };
        bytes += run.sizes ? sum(run.sizes) : count * (own.size ?? defaults[id - 1].size);
        return run;
      });
      return { id, time, ...own, runs };
    });
    for (const { id, time } of stated) if (time !== undefined) clocks.set(id, time);
    for (const track of stated) clocks.set(track.id, clocks.get(track.id) + sum(track.runs.map(run =>
      run.durations ? sum(run.durations) : run.count * (track.duration ?? defaults[track.id - 1].duration))));
    return { bytes, stated };
  });
  const place = (stated, first) => stated.map(track => ({ ...track, runs: track.runs.map(({ at, ...run }) => ({ ...run, address: first + at })) }));
  const { pieces, fileSize } = fragmentedFile(movieHead(tracks, defaults),
    fragments.map(({ bytes, stated }) => ({ bytes, tracks: first => place(stated, first) })));
  // Where the media of each fragment begin: after its `moof` and the header of its `mdat`.
  fragments.forEach(({ stated }, at) => {
    const [start, head] = pieces[at + 1];
    for (const track of place(stated, start + head.length)) {
      fragmentSamples(samples.get(track.id), track, defaults[track.id - 1], tracks[track.id - 1]);
    }
  });
  return { file: sparseFile(pieces, fileSize), tracks, samples };
}

// ---------------------------------------------------------------------------------------------------------------
// The files read sample by sample
// ---------------------------------------------------------------------------------------------------------------

/** The samples of a movie track in decode order, those without a byte included: times of a sample number are ticks. */
function tableSamples({ kind, codec, timescale, times, offsets, sync, everySize, inChunk, chunks, edits }) {
  const durations = expanded(times), compositions = offsets ? expanded(offsets.runs) : [];
  const empty = edits?.length === 2 ? edits[0][0] / 1000 : 0, mediaTime = edits?.at(-1)[1] ?? 0;
  const samples = [];
  let ticks = 0, number = 0;
  chunks.forEach((address, chunk) => {
    let start = address;
    for (let left = inChunk[chunk]; left > 0; left--, number++) {
      const duration = durations[number] / timescale, size = everySize[number];
      const pts = (ticks + (compositions[number] ?? 0) - mediaTime) / timescale + empty;
      // Sound that begins before the edit's media is not played.
      const discard = kind === "audio" ? -Math.min(duration, Math.max(0, empty - pts)) : 0;
      samples.push({ number, start, size, startSeconds: ticks / timescale, endSeconds: (ticks + durations[number]) / timescale,
        packet: { pts, dts: (ticks - mediaTime) / timescale + empty, duration, keyframe: !sync || sync.includes(number + 1),
          ranges: [[start, start + size - 1]], ...(discard ? { discardPaddingSeconds: discard } : {}) } });
      start += size;
      ticks += durations[number];
    }
  });
  if (codec === ".mp3") {
    samples.filter(({ size }) => size).forEach(({ packet }, at) => Object.assign(packet, { decodeFromIndex: at, decodeDependencyUnknown: true }));
  }
  return samples;
}

/** Adds the samples of one `traf` to those of its track. */
function fragmentSamples(samples, { time, duration, size, flags, runs }, defaults, { codec, timescale, edits }) {
  const shift = edits ? edits[0][0] / 1000 - edits[1][1] / timescale : 0;
  let ticks = time ?? samples.at(-1)?.after ?? 0;
  for (const run of runs) {
    let start = run.address;
    for (let at = 0; at < run.count; at++) {
      const lasts = run.durations?.[at] ?? duration ?? defaults.duration, bytes = run.sizes?.[at] ?? size ?? defaults.size;
      const stated = run.flags?.[at] ?? (at === 0 ? run.firstFlags : undefined) ?? flags ?? defaults.flags;
      samples.push({ size: bytes, after: ticks + lasts, packet: { pts: (ticks + (run.offsets?.[at] ?? 0)) / timescale + shift,
        dts: ticks / timescale + shift, duration: lasts / timescale, keyframe: (stated & NOT_A_KEYFRAME) === 0,
        ranges: [[start, start + bytes - 1]],
        ...(codec === ".mp3" ? { decodeFromIndex: samples.length, decodeDependencyUnknown: true } : {}) } });
      start += bytes;
      ticks += lasts;
    }
  }
}

function union(ranges) {
  const merged = [];
  for (const [start, end] of ranges.toSorted((one, other) => one[0] - other[0])) {
    if (merged.length && start <= merged.at(-1)[1] + 1) merged.at(-1)[1] = Math.max(merged.at(-1)[1], end);
    else merged.push([start, end]);
  }
  return merged;
}

const terminal = reason => ({ kind: "terminal", reason });

/**
 * The places of the packets of a copied picture, `[first, after]`: from the first sync record at exactly `from` to the first at
 * exactly `to` in decode order, or to the end of the track where the interval ends with it. Null without a sync record at
 * `from`; no packet when neither end is found after it, or the closing record is not after the opening one.
 */
function copiedPlaces(packets, { from, to, endsWithSource }) {
  const syncAt = seconds => packets.findIndex(packet => packet.keyframe && packet.pts === seconds);
  const opening = syncAt(from), closing = syncAt(to);
  if (opening < 0) return null;
  if (closing >= 0 && closing <= opening) return [opening, opening];
  if (endsWithSource || to >= Math.max(...packets.map(packet => packet.pts + packet.duration))) return [opening, packets.length];
  return [opening, Math.max(opening, closing)];
}

/** What the packets of a whole track answer to an interval, every one of them looked at. */
function expectedInput(packets, { kind, codec, codecRanges }, { from, to, mode, endsWithSource }) {
  const ends = packet => packet.pts + packet.duration;
  const end = Math.max(...packets.map(ends));
  const input = (first, after) => ({ kind: "result", ranges: union([...codecRanges, ...packets.slice(first, after).flatMap(packet => packet.ranges)]),
    packets: packets.slice(first, after), decodeFrom: packets[first].pts, ...(endsWithSource || to >= end ? { sourceEndSeconds: end } : {}) });
  const copied = kind === "video" && mode === "copy" ? copiedPlaces(packets, { from, to, endsWithSource }) : null;
  if (copied) return copied[0] < copied[1] ? input(...copied) : terminal("video-copy-cut-is-not-a-keyframe");
  const reaches = mode === "transcode" || kind === "audio";
  const inside = [...packets.keys()].filter(at => packets[at].pts < to && (packets[at].pts >= from || (reaches && ends(packets[at]) > from)));
  if (!inside.length) {
    return kind === "text" ? { kind: "result", ranges: [], packets: [], decodeFrom: from } : terminal("track-has-no-packets-in-interval");
  }
  let first = inside[0], last = inside.at(-1);
  if (kind === "audio" && mode === "transcode") {
    // The decoder of AAC and of MP3 needs the packet before the first one played.
    const played = inside.find(at => ends(packets[at]) > from);
    if (played !== undefined && codec !== "sowt") first = Math.min(first, Math.max(0, played - 1));
    // The packet at the end of the interval lets the decoder give out the one before it.
    const after = packets.findIndex(packet => packet.pts >= to);
    if (after > last && packets.every((packet, at) => at === 0 || packet.pts >= packets[at - 1].pts)) last = after;
  }
  if (kind === "video") {
    first = packets.findLastIndex((packet, at) => at <= first && packet.keyframe && packet.pts <= from);
    if (first < 0) return terminal("video-interval-has-no-decode-start");
    // Without a sync record at its start a copy is not made; why depends on what lies in the interval.
    if (mode === "copy") return terminal("video-copy-cut-is-not-a-keyframe");
  }
  return input(first, last + 1);
}

/** What a copy of a picture out of time order meets at its ends, by the names under which it is counted. */
function copyCases(packets, { from, to, mode, endsWithSource }) {
  const places = mode === "copy" ? copiedPlaces(packets, { from, to, endsWithSource }) : null;
  if (!places) return [];
  const [first, after] = places, given = packets.slice(first, after);
  const closing = packets.findIndex(packet => packet.keyframe && packet.pts === to);
  return [
    ["the end is a sync record before the start", closing >= 0 && closing < first],
    ["a picture later than the cut comes before its sync record", after === closing && given.some(packet => packet.pts > to)],
    ["a picture at the time of the cut comes before its sync record", after === closing && given.some(packet => packet.pts === to)],
    ["a picture at the time of the start comes before its sync record", given.length > 0 && packets.slice(0, first).some(packet => packet.pts === from)],
    ["a picture earlier than the start comes after its sync record", given.some(packet => packet.pts < from)],
    ["two sync records have the time of the cut", after === closing && packets.filter(packet => packet.keyframe && packet.pts === to).length > 1]
  ].filter(([, met]) => met).map(([name]) => name);
}

// ---------------------------------------------------------------------------------------------------------------
// The comparison
// ---------------------------------------------------------------------------------------------------------------

/** Intervals of a track: anywhere in it, and between two of its keyframes. */
function intervalsOf(within, packets) {
  const start = Math.max(0, Math.min(...packets.map(packet => packet.pts)));
  const length = Math.max(0.001, Math.max(...packets.map(packet => packet.pts + packet.duration)) - start);
  const keyframes = packets.filter(packet => packet.keyframe && packet.pts >= 0).map(packet => packet.pts);
  return upTo(ASKS).map(ask => {
    const between = ask % 3 === 0 && keyframes.length > 1;
    const place = () => (between ? keyframes[within(0, keyframes.length - 1)] : start + (within(0, 1000) / 1000) * length);
    const [from, to] = [place(), place()].sort((one, other) => one - other);
    return { from, to: to > from ? to : from + within(1, 1000) / 1000, mode: ask % 2 ? "copy" : "transcode", endsWithSource: chance(within, 20) };
  });
}

/** Asks one index for the tracks of a file and compares; `seen` counts what was asked and answered. */
function assertIndexed(index, { tracks, samples }, seed, seen) {
  const within = numbersFrom(seed + 1);
  for (const track of tracks) {
    const packets = samples.get(track.id).filter(({ size }) => size).map(({ packet }) => packet);
    const at = `file ${seed}, track ${track.id}`;
    assert.equal(index.frameCountOf(track.id), packets.length, at);
    if (!packets.length) continue;
    assert.deepEqual(index.boundsOf(track.id), { start: Math.min(...packets.map(packet => packet.pts)),
      end: Math.max(...packets.map(packet => packet.pts + packet.duration)) }, at);
    assert.deepEqual(index.keyframesOf(track.id), packets.filter(packet => packet.keyframe).map(packet => packet.pts)
      .sort((one, other) => one - other), at);
    for (const interval of intervalsOf(within, packets)) {
      const expected = expectedInput(packets, track, interval);
      const { kind, reason, ranges, packets: given, decodeFrom, sourceEndSeconds } = index.inputFor({ trackId: track.id, ...interval });
      assert.deepEqual(kind === "result" ? { kind, ranges, packets: given, decodeFrom, ...(sourceEndSeconds === undefined ? {} : { sourceEndSeconds }) }
        : { kind, reason }, expected, `${at}, ${JSON.stringify(interval)}`);
      const answer = reason ?? (given.length ? "packets" : "no packet");
      for (const met of [answer, ...(track.kind === "video" ? copyCases(packets, interval) : [])]) seen[met] = (seen[met] ?? 0) + 1;
    }
  }
}

/** Every answer an interval of a whole track has was compared. */
const assertAllSeen = (seen, more = []) => assert.deepEqual(["packets", "track-has-no-packets-in-interval", "video-copy-cut-is-not-a-keyframe",
  "video-interval-has-no-decode-start", ...more].filter(answer => !(seen[answer] > 10)), [], JSON.stringify(seen));

for (const [what, repeats] of [["", false], [" that repeat a chunk whole or in part", true]]) {
  test(`generated sample tables${what} give the packets, bounds, keyframes and intervals of a reading sample by sample`, async () => {
    const seen = {};
    for (let seed = 1; seed <= FILES; seed++) {
      const film = tableFile(seed, repeats);
      assertIndexed(await new Mp4Container(film.file).readPacketIndex(), film, seed, seen);
    }
    assertAllSeen(seen, ["the end is a sync record before the start", "a picture later than the cut comes before its sync record",
      "a picture at the time of the cut comes before its sync record", "a picture at the time of the start comes before its sync record",
      "a picture earlier than the start comes after its sync record", "two sync records have the time of the cut"]);
    assert.ok(seen["no packet"] > 10, `intervals without a text: ${seen["no packet"]}`);
  });
}

test("generated fragments give the packets, bounds, keyframes and intervals of a reading sample by sample", async () => {
  const seen = {};
  for (let seed = 1; seed <= 2 * FILES; seed++) {
    const film = fragmentFile(seed);
    const container = new Mp4Container(film.file);
    const index = await container.readPacketIndex();
    assertIndexed(index, film, seed, seen);
    const times = film.samples.get(1).map(({ packet }) => packet);
    assert.deepEqual((await container.parseKeyframeIndex()).times, times.filter(packet => packet.keyframe).map(packet => packet.pts)
      .sort((one, other) => one - other), `file ${seed}`);
    const { startTimeSeconds, durationSeconds } = await container.readMediaInfo();
    const start = Math.min(...times.map(packet => packet.pts));
    assert.deepEqual([startTimeSeconds, durationSeconds], [start, Math.max(...times.map(packet => packet.pts + packet.duration)) - start]);
  }
  assertAllSeen(seen);
});

test("the keyframe times of generated tables are to the bit the times of their packets, none before 0", async () => {
  let compared = 0;
  for (let seed = 1; seed <= FILES; seed++) {
    const { file, tracks: [picture], samples } = tableFile(seed, false);
    const expected = picture.sync && samples.get(1).filter(({ number }) => picture.sync.includes(number + 1))
      .map(({ packet }) => packet.pts).filter(seconds => seconds >= 0);
    assert.deepEqual(await Mp4Container.readKeyframeTimes(file.readRange, file.fileSize), expected, `file ${seed}`);
    if (expected?.length > 1) compared++;
  }
  assert.ok(compared > FILES / 2, `${compared} files with several keyframes`);
});

/** Held ranges of a file, more of it in each of four passes, all of it in the last. */
function heldRanges(within, fileSize, pass) {
  if (pass === 3) return [[0, fileSize - 1]];
  const ranges = [];
  for (let at = 2 ** 16; at < fileSize; at = ranges.at(-1)[1] + within(2, 300)) ranges.push([at, Math.min(fileSize - 1, at + within(1, 400))]);
  return ranges;
}

/** Four walks over each file, compared with one that looks at every sample. */
async function assertWalked(repeats) {
  let cues = 0, shared = 0;
  for (let seed = 1; seed <= FILES; seed++) {
    const { file, samples, bytesOf } = tableFile(seed, repeats);
    const within = numbersFrom(seed + 2);
    const container = new Mp4Container(file);
    const plan = await container.readSubtitlePlan();
    const texts = samples.get(3).filter(({ size }) => size > 2);
    if (new Set(texts.map(({ start }) => start)).size < texts.length) shared++;
    assert.deepEqual(plan.tracks[0].samples.map(sample => [sample.offset, sample.size, sample.startSeconds, sample.endSeconds]),
      texts.map(({ start, size, packet }) => [start, size, packet.pts, packet.pts + packet.duration]), `file ${seed}`);
    const progress = {}, read = new Set();
    for (let pass = 0; pass < 4; pass++) {
      const ranges = heldRanges(within, file.fileSize, pass);
      const isHeld = (start, end) => ranges.some(([from, to]) => from <= start && end <= to);
      const fresh = texts.filter(sample => !read.has(sample) && isHeld(sample.start, sample.start + sample.size - 1));
      // A line has the time of its packet: the edit list and the composition offset count.
      const expected = fresh.map(({ start, size, packet }) => ({ startSeconds: packet.pts, endSeconds: packet.pts + packet.duration, source: start,
        // A length larger than the bytes after it is cut at the sample's end.
        text: bytesOf(start + 2, Math.min(size - 2, bytesOf(start, 2).readUInt16BE())).toString("utf8").trim() })).filter(cue => cue.text);
      for (const sample of fresh) read.add(sample);
      const { found, covered, indexed } = await container.readHeldCues(plan, plan.tracks[0], progress,
        { ranges, isHeld, read: file.readRange, portionBytes: Infinity, wantedSeconds: () => [] });
      assert.deepEqual(found.get(3) ?? [], expected, `file ${seed}, pass ${pass}`);
      assert.deepEqual([covered, indexed], [read.size, texts.length], `file ${seed}, pass ${pass}`);
      cues += expected.length;
    }
  }
  return { cues, shared };
}

test("the walks of generated text tracks give each cue once its bytes are held", async () => {
  const { cues } = await assertWalked(false);
  assert.ok(cues > 10 * FILES, `${cues} cues`);
});

test("the walks of generated text tracks that share their text give a cue for each sample", async () => {
  const { shared } = await assertWalked(true);
  assert.ok(shared > FILES / 5, `${shared} files with a shared text`);
});

// ---------------------------------------------------------------------------------------------------------------
// The other forms of an interval's packets
// ---------------------------------------------------------------------------------------------------------------

/** The count, the bytes, the packets one at a time and the packets by runs agree with the list. */
function assertForms(input) {
  const { packets } = input;
  assert.equal(input.packets, packets, "the list is built once");
  assert.equal(input.packetCount, packets.length);
  assert.equal(input.packetBytes, sum(packets.flatMap(packet => packet.ranges.map(([start, end]) => end - start + 1))));
  assert.deepEqual([...input.eachPacket()], packets);
  const runs = [...input.packetRuns()];
  assert.equal(sum(runs.map(run => run.count)), packets.length);
  assert.deepEqual(runs.flatMap(run => upTo(run.count).map(offset => run.at(offset))), packets);
  for (const run of runs) for (const offset of upTo(run.count)) {
    assert.equal(run.at(offset).ranges[0][0], run.address + offset * run.size);
  }
}

test("the input of an interval states its packets' count and bytes, and gives them one at a time and by runs", async () => {
  for (let seed = 1; seed <= 20; seed++) {
    for (const film of [tableFile(seed, true), fragmentFile(seed)]) {
      const index = await new Mp4Container(film.file).readPacketIndex();
      for (const { id } of film.tracks) {
        const input = index.inputFor({ trackId: id, from: 0, to: 1000, endsWithSource: true });
        if (input.kind === "result") assertForms(input);
      }
    }
  }
  const records = new PacketIndex();
  records.declareTrack(1, { type: "audio" });
  for (const pts of upTo(5)) records.append(1, { pts, duration: 1, ranges: [[pts * 100, pts * 100 + 9], [pts * 100 + 50, pts * 100 + 69]] });
  records.complete(1);
  assertForms(records.inputFor({ trackId: 1, from: 1, to: 4 }));
});

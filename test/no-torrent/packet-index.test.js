import test, { mock } from "node:test";
import assert from "node:assert/strict";
import { PacketIndex } from "../../services/media/container/PacketIndex.js";
import { PacketRecords } from "../../services/media/container/PacketRecords.js";
import { PacketRecordsChain } from "../../services/media/container/PacketRecordsChain.js";
import { SampleRuns } from "../../services/media/container/SampleRuns.js";
import { RangeUnion } from "../../utils/byte-ranges.js";
import { RANGE_COST } from "./helpers/joined-ranges.js";
import { IndexMemoryUnavailable } from "../../services/media/container/memory-unavailable.js";
import { ready } from "../../services/media/container/mpeg-ts-packets.js";
import { IndexMemory } from "../../services/storage/IndexMemory.js";
import { assertProportional } from "./helpers/packet-growth.js";

test("a final copied interval retains all video packets when the movie ends after the proven video end", () => {
  const index = new PacketIndex();
  index.declareTrack(1, { type: "video" });
  for (let pts = 0; pts < 4; pts++) index.append(1, {
    pts, duration: 1, keyframe: pts === 0 || pts === 2, ranges: [[pts * 10, pts * 10 + 9]]
  });
  assert.equal(index.inputFor({ trackId: 1, from: 2, to: 4.064, mode: "copy" }).kind, "needs-index",
    "an unfinished index cannot prove that no more video follows");
  index.complete(1);
  const final = index.inputFor({ trackId: 1, from: 2, to: 4.064, mode: "copy" });
  assert.equal(final.kind, "result");
  assert.equal(final.sourceEndSeconds, 4);
  assert.deepEqual([...final.packets].map(packet => packet.pts), [2, 3]);
  assert.equal(index.inputFor({ trackId: 1, from: 2, to: 3.5, mode: "copy" }).reason,
    "video-copy-cut-is-not-a-keyframe", "an interior non-keyframe cut still fails");
});

test("a completed transport read retains its packet facts until memory admits them", () => {
  const owner = new IndexMemory({});
  const index = new PacketIndex({ deferMemory: true, packetMemory: owner.forFile("source", 0) });
  index.declareTrack(1, { type: "audio" });
  index.append(1, { pts: 0, duration: 1, keyframe: true, ranges: [[10, 19]] });
  index.append(1, { pts: 1, duration: 1, keyframe: true, ranges: [[1_030, 1_039]] });
  index.coverThrough(1, 2);
  index.complete(1);
  assert.throws(() => index.inputFor({ trackId: 1, from: 0, to: 2 }), error =>
    error instanceof IndexMemoryUnavailable && error.bytes === 8192);
  assert.equal(index.allocatedBytes(), 0);
  const refused = [owner.held(), owner.packetBytes(), owner.required()];
  owner.allow(8192);
  index.flushPending();
  const input = index.inputFor({ trackId: 1, from: 0, to: 2 });
  assert.equal(input.kind, "result");
  assert.deepEqual([...input.packets].map(packet => packet.pts), [0, 1]);
  assert.deepEqual(input.ranges, [[10, 19], [1_030, 1_039]]);
  assert.deepEqual(refused, [0, 0, 8192], "the refused transport read still requires its first packet blocks");
  assert.deepEqual([owner.held(), owner.packetBytes()], [8192, 8192], "the recovered records are held by the owner");
  index.dispose();
  assert.deepEqual([owner.held(), owner.packetBytes()], [0, 0]);
});

test("progressive interval views borrow the source's single binary packet allocation", () => {
  const records = new PacketRecords();
  records.push({ pts: 0, duration: 0.1, keyframe: true, ranges: [[0, 2]] });
  const index = new PacketIndex();
  index.declareTrack(1, { type: "audio" });
  index.sharePackets(1, records);
  assert.equal(index.allocatedBytes(), records.allocatedBytes);
  records.push({ pts: 0.1, duration: 0.1, keyframe: true, ranges: [[3, 5]] });
  index.coverThrough(1, 0.2);
  assert.equal(index.inputFor({ trackId: 1, from: 0, to: 0.2 }).packets.length, 2);
  assert.equal(index.allocatedBytes(), records.allocatedBytes);
});

test("an empty subtitle interval is a fact only after its index covers that interval", () => {
  const index = new PacketIndex();
  index.declareTrack(1, { type: "subtitle" });
  assert.equal(index.inputFor({ trackId: 1, from: 2, to: 4 }).kind, "needs-index");
  index.coverThrough(1, 4);
  const result = index.inputFor({ trackId: 1, from: 2, to: 4 });
  assert.equal(result.kind, "result");
  assert.deepEqual(result.ranges, []);
  assert.deepEqual([...result.packets], []);
});

test("an empty subtitle interval asked for a copy is not a fact before its index covers it", () => {
  const index = new PacketIndex();
  index.declareTrack(1, { type: "subtitle" });
  const request = { trackId: 1, from: 2, to: 4, mode: "copy" };
  assert.equal(index.inputFor(request).kind, "needs-index");
  assert.equal(index.kindFor(request), "needs-index");
});

test("a video segment includes its decode start, reordering and codec bytes without filling file gaps", () => {
  const index = new PacketIndex();
  index.declareTrack(1, { type: "video", codecRanges: [[0, 9]], reorderDepth: 1 });
  for (const [order, pts] of [0, 3, 1, 2, 4].entries()) {
    index.append(1, { pts, duration: 1, keyframe: order === 0 || order === 4, ranges: [[1_000 + order * 1_000, 1_009 + order * 1_000]] });
  }
  index.complete(1);
  const result = index.inputFor({ trackId: 1, from: 1, to: 3 });
  assert.equal(result.kind, "result");
  assert.equal(result.decodeFrom, 0);
  assert.deepEqual(result.ranges, [[0, 9], [1_000, 1_009], [2_000, 2_009], [3_000, 3_009], [4_000, 4_009]]);
});

test("copy input excludes the next keyframe and audio preroll", () => {
  const index = new PacketIndex();
  index.declareTrack(1, { type: "video" });
  index.declareTrack(2, { type: "audio", prerollSeconds: 1 });
  for (let pts = 0; pts < 4; pts++) {
    index.append(1, { pts, duration: 1, keyframe: pts % 2 === 0, ranges: [[pts * 10, pts * 10 + 9]] });
    index.append(2, { pts, duration: 1, ranges: [[100 + pts * 10, 109 + pts * 10]] });
  }
  index.complete(1);
  index.complete(2);
  assert.deepEqual(index.inputFor({ trackId: 1, from: 0, to: 2, mode: "copy" }).ranges, [[0, 19]]);
  assert.equal(index.inputFor({ trackId: 1, from: 1, to: 2, mode: "copy" }).reason, "video-copy-cut-is-not-a-keyframe");
  assert.deepEqual(index.inputFor({ trackId: 2, from: 1, to: 2, mode: "copy" }).ranges, [[110, 119]]);
});

test("AAC transcoding includes decoder packets on both sides of the requested interval", () => {
  for (const codecId of ["aac", "aac_latm", "mp4a", "A_AAC", "A_AAC/MPEG4/LC"]) {
    const index = new PacketIndex();
    index.declareTrack(1, { type: "audio", codecId });
    for (const [pts, duration, address] of [[0, 0.1, 0], [0.1, 0.3, 10], [0.4, 0.2, 20], [0.6, 0.1, 30]]) {
      index.append(1, { pts, duration, ranges: [[address, address + 9]] });
    }
    index.complete(1);
    assert.deepEqual(index.inputFor({ trackId: 1, from: 0.4, to: 0.6 }).ranges, [[10, 39]], codecId);
    assert.deepEqual(index.inputFor({ trackId: 1, from: 0.4, to: 0.6, mode: "copy" }).ranges, [[20, 29]], codecId);
    assert.deepEqual(index.inputFor({ trackId: 1, from: 0.45, to: 0.6 }).ranges, [[10, 39]], codecId);
  }
});

test("audio transcoding includes one packet after the cut to flush the final decoded samples", () => {
  const index = new PacketIndex();
  index.declareTrack(1, { type: "audio" });
  for (let pts = 0; pts < 4; pts++) index.append(1, {
    pts, duration: 1, ranges: [[pts * 10, pts * 10 + 9]]
  });
  index.complete(1);
  assert.deepEqual([...index.inputFor({ trackId: 1, from: 1, to: 2, mode: "transcode" }).packets].map(packet => packet.pts),
    [1, 2], "the following packet is available to the decoder, then the output filter trims it at the cut");
  assert.deepEqual([...index.inputFor({ trackId: 1, from: 1, to: 2, mode: "copy" }).packets].map(packet => packet.pts),
    [1], "copied audio does not need decoder lookahead");
});

test("audio decoder preroll is included and adjacent byte ranges are merged", () => {
  const index = new PacketIndex();
  index.declareTrack(2, { type: "audio", prerollSeconds: 1 });
  for (let pts = 0; pts < 4; pts++) index.append(2, { pts, duration: 1, ranges: [[pts * 10, pts * 10 + 9]] });
  index.complete(2);
  assert.deepEqual(index.inputFor({ trackId: 2, from: 2, to: 4 }).ranges, [[10, 39]]);
});

test("copied audio includes a packet crossing the interval start without adding earlier preroll", () => {
  const index = new PacketIndex();
  index.declareTrack(1, { type: "audio", prerollSeconds: 0.08 });
  index.append(1, { pts: -0.0265, duration: 0.02, ranges: [[0, 9]] });
  index.append(1, { pts: -0.0065, duration: 0.02, ranges: [[10, 19]] });
  index.append(1, { pts: 0.0135, duration: 0.02, ranges: [[20, 29]] });
  index.complete(1);
  assert.deepEqual(index.inputFor({ trackId: 1, from: 0, to: 0.0335, mode: "copy" }).ranges, [[10, 29]]);
});

test("a future timestamp is not proof that every reordered packet has been indexed", () => {
  const index = new PacketIndex();
  index.declareTrack(1, { type: "video" });
  index.append(1, { pts: 0, duration: 1, keyframe: true, ranges: [[0, 9]] });
  index.append(1, { pts: 3, duration: 1, ranges: [[10, 19]] });
  assert.equal(index.inputFor({ trackId: 1, from: 0, to: 2 }).kind, "needs-index");
  index.append(1, { pts: 1, duration: 1, ranges: [[20, 29]] });
  index.coverThrough(1, 2);
  assert.deepEqual(index.inputFor({ trackId: 1, from: 0, to: 2 }).ranges, [[0, 29]]);
});

test("the last piece of a copied MP4 ends with the source when the indexed end lands past the declared duration", () => {
  // `2026-08-03 QUICK RELIEF 0364 BY KARA_C.mp4`, read from its own moov
  // (Home Assistant 2026-10-26, torrent-tv/meta#239): video timescale 25000,
  // one frame every 1000 ticks, keyframes every 25 frames, the last at
  // 314.28 s; the movie declares 314960 ms. The cut grid ends the last piece
  // at that duration; the index adds the last frame's duration to its start.
  const scale = 25000, tick = 1000;
  const index = new PacketIndex();
  index.declareTrack(1, { type: "video" });
  for (let frame = 7857; frame < 7874; frame++) {
    index.append(1, { pts: (frame * tick) / scale, dts: (frame * tick) / scale, duration: tick / scale,
      keyframe: frame === 7857, ranges: [[frame * 10, frame * 10 + 9]] });
  }
  index.complete(1);
  const declared = 314960 / 1000;
  const from = (7857 * tick) / scale;
  assert.equal(index.boundsOf(1).end, 314.96000000000004, "the field's indexed end, past the declared one");
  assert.equal(declared, 314.96);

  const refused = index.inputFor({ trackId: 1, from, to: declared, mode: "copy" });
  assert.equal(refused.reason, "video-copy-cut-is-not-a-keyframe", "unmarked, it is still an interior cut");
  assert.match(refused.message, /copy of 314\.28\.\.314\.96 begins at the keyframe of 314\.28, ends at no keyframe; the track ends at 314\.96000000000004/);

  const last = index.inputFor({ trackId: 1, from, to: declared, mode: "copy", endsWithSource: true });
  assert.equal(last.kind, "result");
  assert.equal(last.packets.length, 17, "every frame from the keyframe to the end of the track");
  assert.equal(last.sourceEndSeconds, 314.96000000000004);
});

test("a last piece is not taken as reaching the end before the track is indexed to its end", () => {
  const index = new PacketIndex();
  index.declareTrack(1, { type: "video" });
  for (let pts = 0; pts < 4; pts++) index.append(1, { pts, duration: 1, keyframe: pts === 0 || pts === 2, ranges: [[pts * 10, pts * 10 + 9]] });
  const early = index.inputFor({ trackId: 1, from: 2, to: 3.5, mode: "copy", endsWithSource: true });
  assert.equal(early.kind, "needs-index");
});

// torrent-tv/meta#582: the records held back for memory are counted without reading them all, and whether an interval
// can be read is asked after every packet without building the answer.

const addressed = (at, extra = {}) => ({ pts: at, duration: 1, keyframe: true, ranges: [[at * 10, at * 10 + 9]], ...extra });
const DEPENDENCY = /must name an existing or current packet/;

test("a decoder dependency counts its own track's records, written and held back, across a refused and a resumed drain", () => {
  const owner = new IndexMemory({});
  const index = new PacketIndex({ deferMemory: true, packetMemory: owner.forFile("source", 0) });
  index.declareTrack(1, { type: "audio", codecId: "mp3" });
  index.declareTrack(2, { type: "audio", codecId: "mp3" });
  for (const [id, at] of [[1, 0], [2, 1], [1, 2], [2, 3], [1, 4]]) index.append(id, addressed(at));
  // The first record of a table takes 8 KiB: track 1's table is written and track 2's is refused.
  owner.allow(8192);
  assert.throws(() => index.flushPending(), IndexMemoryUnavailable);
  const partial = [owner.held(), owner.packetBytes(), owner.required()];
  assert.throws(() => index.append(1, addressed(5, { decodeFromIndex: 4 })), DEPENDENCY);
  index.append(1, addressed(5, { decodeFromIndex: 3 }));
  assert.throws(() => index.append(2, addressed(6, { decodeFromIndex: 3 })), DEPENDENCY);
  index.append(2, addressed(6, { decodeFromIndex: 2 }));
  index.append(1, addressed(7));
  owner.allow(16384);
  index.flushPending();
  for (const [id, expected, times] of [[1, [0, 1, 2, 3, 4], [0, 2, 4, 5, 7]], [2, [0, 1, 2], [1, 3, 6]]]) {
    index.complete(id);
    const input = index.inputFor({ trackId: id, from: 0, to: 8, mode: "copy" });
    assert.deepEqual([...input.packets].map(packet => packet.decodeFromIndex), expected, `track ${id}`);
    assert.deepEqual([...input.packets].map(packet => packet.pts), times, `track ${id} order`);
  }
  assert.deepEqual(partial, [8192, 8192, 16384], "only one track is held on the partial grant");
  assert.deepEqual([owner.held(), owner.packetBytes()], [16384, 16384], "both tracks are held after the resumed drain");
});

test("a record refused and not held back is not counted as a packet a decoder may depend on", () => {
  const owner = new IndexMemory({});
  const index = new PacketIndex({ packetMemory: owner.forFile("source", 0) });
  index.declareTrack(1, { type: "audio" });
  assert.throws(() => index.append(1, addressed(0)), IndexMemoryUnavailable);
  const refused = [owner.held(), owner.packetBytes(), owner.required()];
  owner.allow(8192);
  assert.throws(() => index.append(1, addressed(0, { decodeFromIndex: 1 })), DEPENDENCY);
  assert.deepEqual(refused, [0, 0, 8192], "an immediate refusal records need, not ownership");
});

test("disposing an index forgets the records it held back", () => {
  const owner = new IndexMemory({});
  const index = new PacketIndex({ deferMemory: true, packetMemory: owner.forFile("source", 0) });
  index.declareTrack(1, { type: "audio" });
  index.append(1, addressed(0));
  index.append(1, addressed(1));
  index.dispose();
  index.declareTrack(1, { type: "audio" });
  assert.throws(() => index.append(1, addressed(0, { decodeFromIndex: 1 })), DEPENDENCY);
  owner.allow(8192);
  index.append(1, addressed(2));
  index.complete(1);
  const input = index.inputFor({ trackId: 1, from: 0, to: 3 });
  assert.deepEqual([...input.packets].map(packet => packet.pts), [2], "only the new packet can be read");
  assert.deepEqual([owner.held(), owner.packetBytes()], [8192, 8192], "only the redeclared track owns storage");
});

for (const [sound, declaration, packetAt] of [
  ["that state their decoder dependency", { type: "audio" }, at => addressed(at, { decodeFromIndex: at })],
  ["of MP3, whose dependency the index names", { type: "audio", codecId: "mp3" }, at => addressed(at)]
]) {
  test(`n appends ${sound} while memory is refused are counted in time proportional to n`, { timeout: 90_000 }, async () => {
    await assertProportional(1500, {
      build: n => Array.from({ length: n }, (_, at) => packetAt(at)),
      work: packets => {
        const owner = new IndexMemory({});
        const index = new PacketIndex({ deferMemory: true, packetMemory: owner.forFile("source", 0) });
        index.declareTrack(1, declaration);
        for (const packet of packets) index.append(1, packet);
        assert.equal(index.allocatedBytes(), 0);
        assert.deepEqual([owner.held(), owner.packetBytes(), owner.required()], [0, 0, 8192],
          "the pending packets record only one first-block requirement");
      }
    });
  });
}

/** A generator of the same numbers on every run. */
function numbers(seed) {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 2 ** 32;
  };
}

/** What a question answers: the kind, or the error it throws. */
function outcomeOf(ask) {
  try { return ask(); }
  catch (error) { return `${error.constructor.name}: ${error.message}`; }
}

/**
 * Runs one generated life of an index of a video, a soundtrack and a subtitle track, calling `check` after every step
 * with the index, the requests asked of it, the same ones again and again, the step and what it did.
 *
 * In every second life the tracks are covered from the start and their times go anywhere, so that a record can enter an
 * asked interval late. One request is asked there after step upon step, now and then replaced by one of the same track
 * for another interval or mode.
 */
function generatedIndexStates(seed, check) {
  const random = numbers(seed);
  const whole = count => Math.floor(random() * count);
  const half = count => whole(count) / 2;
  const index = new PacketIndex();
  index.declareTrack(1, { type: "video" });
  index.declareTrack(2, { type: "audio", codecId: "aac", prerollSeconds: random() < 0.5 ? 0.5 : 0 });
  index.declareTrack(3, { type: "subtitle" });
  const clock = { 1: half(4), 2: half(4), 3: half(4) }, covered = { 1: 0, 2: 0, 3: 0 }, closed = new Set();
  const wandering = seed % 2 === 0;
  const keyframes = random() < 0.2 ? 0 : wandering ? 0.7 : 0.3;
  const requests = Array.from({ length: 6 }, () => {
    const from = half(12);
    return { trackId: 1 + whole(3), from, to: from + 0.5 + half(8), ...(random() < 0.3 ? {} : { mode: random() < 0.5 ? "copy" : "transcode" }),
      ...(random() < 0.2 ? { endsWithSource: true } : {}) };
  });
  if (wandering && random() < 0.5) requests[0].trackId = 1;
  // A second request of one track, so that a remembered answer is asked for another interval and mode.
  requests.push({ ...requests[0], from: requests[0].from + 1, to: requests[0].to + 1 },
    { ...requests[0], mode: requests[0].mode === "copy" ? "transcode" : "copy" });
  const alternatives = [requests[0], ...requests.slice(-2), { ...requests[0], from: Math.max(0, requests[0].from - 2) },
    { ...requests[0], to: requests[0].to + 2 }];
  let asked = requests[0];
  if (wandering) for (const id of [1, 2, 3]) index.coverThrough(id, covered[id] = 40);
  if (random() < 0.2) requests.push({ trackId: 1, from: 2, to: 2 }, { trackId: 9, from: 0, to: 1 }, { trackId: 1, from: 0, to: 1, mode: "other" });
  for (let step = 0; step < 40; step++) {
    const id = wandering && random() < 0.8 ? asked.trackId : 1 + whole(3), which = random();
    let done = "nothing";
    if (closed.has(id)) {
      if (which < 0.05) index.refuse(id, "unreadable");
    } else if (which < 0.65) {
      // Times mostly advance, sometimes stay and now and then go back.
      const pts = wandering ? half(24) : random() < 0.1 ? Math.max(0, clock[id] - half(5)) : clock[id];
      index.append(id, { pts, duration: (1 + whole(2)) / 2, keyframe: id !== 1 || random() < keyframes,
        ranges: [[step * 10, step * 10 + 9]] });
      clock[id] += random() < 0.15 ? 0 : (1 + whole(2)) / 2;
      done = "append";
    } else if (id === 1 && which < (wandering ? 0.9 : 0.7)) {
      index.extendLastPresentation(id, 0.5 + half(6));
      done = "extend";
    } else if (which < 0.93) {
      covered[id] += half(5);
      index.coverThrough(id, covered[id]);
    } else if (which < 0.97) {
      index.complete(id);
      closed.add(id);
    } else if (which < 0.975) {
      index.refuse(id, "unreadable");
      closed.add(id);
    }
    if (wandering && random() < 0.15) asked = alternatives[whole(alternatives.length)];
    check(index, wandering ? [asked] : requests, step, done);
  }
}

test("kindFor answers the kind inputFor answers, errors included, for generated index states in every mode",
  () => {
    const answered = {}, entered = { append: 0, extend: 0, nothing: 0 };
    for (let seed = 1; seed <= 2000; seed++) {
      const last = new Map();
      generatedIndexStates(seed, (index, requests, step, done) => {
        for (const request of requests) {
          const kind = outcomeOf(() => index.kindFor(request));
          const expected = outcomeOf(() => index.inputFor(request).kind);
          assert.equal(kind, expected, `seed ${seed}, step ${step}: ${JSON.stringify(request)}`);
          const key = `${request.mode ?? "unstated"} ${expected}`;
          answered[key] = (answered[key] ?? 0) + 1;
          if (requests.length === 1 && last.get(request) === "needs-index" && kind === "result") entered[done]++;
          last.set(request, kind);
        }
      });
    }
    for (const mode of ["copy", "transcode", "unstated"]) for (const kind of ["result", "needs-index", "terminal"]) {
      assert.ok(answered[`${mode} ${kind}`] > 100, `${mode} ${kind} was generated: ${answered[`${mode} ${kind}`]}`);
    }
    assert.ok(entered.append > 30 && entered.extend > 10,
      `a covered interval got its first record by an append and by a longer presentation: ${JSON.stringify(entered)}`);
  });

/** A video with no keyframe, or with one at the start, indexed and covered through 6 s. */
function videoCoveredToSix({ keyframe }) {
  const index = new PacketIndex();
  index.declareTrack(1, { type: "video" });
  for (let at = 0; at < 6; at++) index.append(1, addressed(at, { keyframe: keyframe && at === 0 }));
  index.coverThrough(1, 6);
  return index;
}

test("a remembered answer of kindFor gives way to a refusal and to the end of the track", () => {
  const request = { trackId: 1, from: 2, to: 4 };
  const undecodable = videoCoveredToSix({ keyframe: false });
  assert.equal(undecodable.kindFor(request), "needs-index");
  assert.equal(undecodable.kindFor(request), "needs-index");
  undecodable.complete(1);
  assert.equal(undecodable.kindFor(request), "terminal");
  const readable = videoCoveredToSix({ keyframe: true });
  assert.equal(readable.kindFor(request), "result");
  assert.equal(readable.kindFor(request), "result");
  readable.refuse(1, "unreadable");
  assert.equal(readable.kindFor(request), "terminal");
});

test("an interval no record falls inside needs the index until the track is complete, and is terminal then", () => {
  const index = videoCoveredToSix({ keyframe: true });
  index.coverThrough(1, 9);
  const request = { trackId: 1, from: 7, to: 9 };
  assert.equal(index.kindFor(request), "needs-index");
  index.complete(1);
  assert.equal(index.kindFor(request), "terminal");
});

test("kindFor waits for a video copy whose missing cuts are not yet proved", () => {
  const index = new PacketIndex();
  index.declareTrack(1, { type: "video" });
  index.append(1, addressed(0));
  index.append(1, addressed(1, { keyframe: false }));
  const request = { trackId: 1, from: 1, to: 2, mode: "copy" };
  assert.equal(index.kindFor(request), "needs-index");
  assert.equal(index.kindFor({ trackId: 1, from: 1, to: 2 }), "needs-index");
  index.coverThrough(1, 2.5);
  assert.equal(index.kindFor(request), "terminal");
  assert.equal(index.inputFor(request).reason, "video-copy-cut-is-not-a-keyframe");
});

test("kindFor refuses as inputFor does while records are held back for memory", () => {
  const owner = new IndexMemory({});
  const index = new PacketIndex({ deferMemory: true, packetMemory: owner.forFile("source", 0) });
  index.declareTrack(1, { type: "audio" });
  index.append(1, addressed(0));
  index.coverThrough(1, 1);
  const request = { trackId: 1, from: 0, to: 1 };
  assert.throws(() => index.kindFor(request), IndexMemoryUnavailable);
  assert.throws(() => index.inputFor(request), error => error instanceof IndexMemoryUnavailable && error.bytes === 8192);
  owner.allow(8192);
  assert.equal(index.kindFor(request), "result");
  assert.equal(index.inputFor(request).kind, "result");
  assert.deepEqual([owner.held(), owner.packetBytes()], [8192, 8192], "both request APIs read the admitted record");
});

const pictureAndSound = [{ type: "video", trackNumber: 1 }, { type: "audio", trackNumber: 2 }];

/** The rule before this change: stop when any asked track is terminal or every one has its interval. */
function readyByRule(index, tracks, interval) {
  const results = tracks.filter(track => ["audio", "video"].includes(track.type) &&
    (!interval.trackIds || interval.trackIds.includes(track.trackNumber))).map(track =>
    index.inputFor({ trackId: track.trackNumber, from: interval.from, to: interval.to }));
  return results.some(result => result.kind === "terminal") || results.every(result => result.kind === "result");
}

test("the reading of an interval stops at the same generated index states as by the answers of inputFor", () => {
  // A program table may state one number more than once.
  const tracks = [{ type: "video", trackNumber: 1 }, { type: "audio", trackNumber: 2 }, { type: "subtitle", trackNumber: 3 },
    { type: "audio", trackNumber: 2 }, { type: "video", trackNumber: 1 }];
  const answers = { true: 0, false: 0 };
  for (let seed = 1; seed <= 600; seed++) {
    generatedIndexStates(seed, (index, requests, step) => {
      for (const { from, to, trackId } of requests.slice(0, 6)) {
        for (const interval of [{ from, to }, { from, to, trackIds: [trackId] }, { from, to, trackIds: [trackId, 1, trackId] }]) {
          const actual = ready(index, tracks, interval);
          assert.equal(actual, readyByRule(index, tracks, interval), `seed ${seed}, step ${step}: ${JSON.stringify(interval)}`);
          answers[actual]++;
        }
      }
    });
  }
  assert.ok(answers.true > 1000 && answers.false > 1000, `both answers were generated: ${JSON.stringify(answers)}`);
});

test("an interval that asks for no video and no audio track is ready before any packet", () => {
  const index = new PacketIndex();
  index.declareTrack(1, { type: "video" });
  index.declareTrack(3, { type: "subtitle" });
  const tracks = [{ type: "video", trackNumber: 1 }, { type: "subtitle", trackNumber: 3 }];
  for (const trackIds of [[], [3], [3, 3], [9]]) assert.equal(ready(index, tracks, { from: 0, to: 1, trackIds }), true, `${trackIds}`);
  assert.equal(ready(index, tracks, { from: 0, to: 1, trackIds: [3, 1] }), false);
});

test("asking whether to stop reading builds no list of packets", t => {
  const index = videoCoveredToSix({ keyframe: true });
  const lists = mock.method(PacketRecords.prototype, "slice");
  t.after(() => lists.mock.restore());
  assert.equal(ready(index, [pictureAndSound[0]], { from: 2, to: 4 }), true);
  assert.equal(lists.mock.callCount(), 0);
});

/** A video and a soundtrack of which only the video gets packets, asked after each whether `interval` can be read. */
function askedAfterEachPacket(n, { interval, packetAt, coveredAt }) {
  const index = new PacketIndex();
  index.declareTrack(1, { type: "video" });
  index.declareTrack(2, { type: "audio" });
  let stopped = 0;
  for (let at = 0; at < n; at++) {
    index.append(1, packetAt(at));
    if (coveredAt) index.coverThrough(1, coveredAt(at));
    if (ready(index, pictureAndSound, interval)) stopped++;
  }
  assert.equal(stopped, 0);
}

for (const [name, n, shape] of [
  ["whose time stamps do not advance", 1000,
    () => ({ interval: { from: 0, to: 10 }, packetAt: at => addressed(0, { keyframe: at === 0, ranges: [[at, at]] }) })],
  ["with no keyframe, asked for an interval in its middle", 1500,
    count => ({ interval: { from: count / 4, to: count / 2 }, packetAt: at => addressed(at, { keyframe: false }),
      coveredAt: at => at + 1 })],
  ["that is ready beside a soundtrack with no packet", 200,
    count => ({ interval: { from: 0, to: count / 2 }, packetAt: at => addressed(at, { keyframe: at === 0 }),
      coveredAt: at => at + 1 })]
]) {
  test(`n packets of a video ${name} are asked about in time proportional to n`, { timeout: 90_000 }, async () => {
    await assertProportional(n, {
      build: count => shape(count),
      work: (built, count) => askedAfterEachPacket(count, built)
    });
  });
}

for (const [name, extended] of [["", false], [" while the presentation of its last picture grows", true]]) {
  test(`n pictures on both sides of a covered interval, their times going back, are asked about in time proportional to n${name}`,
    { timeout: 90_000 }, async () => {
      await assertProportional(250, {
        build: n => Array.from({ length: n }, (_, at) => addressed(at % 2 ? 0 : 50, { ranges: [[at, at]] })),
        work: pictures => {
          const index = new PacketIndex(), request = { trackId: 1, from: 10, to: 20 };
          index.declareTrack(1, { type: "video" });
          index.coverThrough(1, 40);
          for (const picture of pictures) {
            index.append(1, picture);
            assert.equal(index.kindFor(request), "needs-index");
            if (!extended) continue;
            index.extendLastPresentation(1, 0.5);
            assert.equal(index.kindFor(request), "needs-index");
          }
        }
      });
    });
}

// The packet numbers, times, durations and sync flags 302–307 are the field measurement in meta#604.
// The remaining records enclose that exact sequence in two synthetic copy intervals.
const COPY_SCALE = 11988;
const CUTS = [120400, 121200, 123200].map(ticks => ticks / COPY_SCALE);
const measuredCopyPackets = [
  [301, 120400, 400, true], [302, 120800, 400, false], [303, 121600, 1, false],
  [304, 121200, 399, true], [305, 122800, 400, false], [306, 122000, 400, false], [307, 121600, 400, false],
  [308, 123600, 1, false], [309, 123200, 399, true], [310, 123600, 400, false]
].map(([number, pts, duration, keyframe]) => ({ pts: pts / COPY_SCALE, duration: duration / COPY_SCALE,
  keyframe, ranges: [[number * 1_000, number * 1_000 + 4]] }));

function copyIndex(parts) {
  const index = new PacketIndex();
  index.declareTrack(1, { type: "video", codecRanges: [[0, 3]] });
  const records = parts.map(packets => {
    const table = new PacketRecords();
    for (const packet of packets) table.push(packet);
    return table;
  });
  index.sharePackets(1, records.length === 1 ? records[0] : new PacketRecordsChain(records));
  index.complete(1);
  return index;
}

const copyRequest = (from, to, options = {}) => ({ trackId: 1, from, to, mode: "copy", ...options });

function assertCopy(index, request, expected) {
  assert.equal(index.kindFor(request), "result", `kind of copy ${request.from}..${request.to}`);
  const actual = index.inputFor(request);
  assert.equal(actual.kind, "result", actual.message);
  const packets = [...actual.packets];
  assert.deepEqual(packets, expected, `decode records of copy ${request.from}..${request.to}`);
  assert.deepEqual(actual.ranges, [[0, 3], ...expected.flatMap(packet => packet.ranges)], "only the codec and selected packet bytes");
  assert.equal(actual.decodeFrom, request.from);
  return packets;
}

for (const [shape, parts] of [
  ["contiguous records", [measuredCopyPackets]],
  ["records split at and inside sync boundaries", [measuredCopyPackets.slice(0, 3), measuredCopyPackets.slice(3, 6),
    measuredCopyPackets.slice(6, 8), measuredCopyPackets.slice(8)]],
  ["records spanning storage blocks", [[...Array.from({ length: 55 }, (_, number) => ({
    pts: number / COPY_SCALE, duration: 1 / COPY_SCALE, keyframe: number === 0, ranges: [[1_000 + number * 1_000, 1_004 + number * 1_000]]
  })), ...measuredCopyPackets]]]
]) {
  test(`adjacent copied intervals retain decode-order packet identities in ${shape}`, () => {
    const index = copyIndex(parts);
    const preceding = assertCopy(index, copyRequest(CUTS[0], CUTS[1]), measuredCopyPackets.slice(0, 3));
    const following = assertCopy(index, copyRequest(CUTS[1], CUTS[2]), measuredCopyPackets.slice(3, 8));
    const combined = assertCopy(index, copyRequest(CUTS[0], CUTS[2]), measuredCopyPackets.slice(0, 8));
    assert.deepEqual([...preceding, ...following], combined);
  });
  test(`a copy starting at the field sync excludes earlier decode records in ${shape}`, () => {
    assertCopy(copyIndex(parts), copyRequest(CUTS[1], CUTS[2]), measuredCopyPackets.slice(3, 8));
  });
  test(`a combined copy ending at a reordered boundary includes the last preceding record in ${shape}`, () => {
    assertCopy(copyIndex(parts), copyRequest(CUTS[0], CUTS[2]), measuredCopyPackets.slice(0, 8));
  });
}

test("the first exact sync owns the boundary even when non-sync and another sync have the same timestamp", () => {
  const packets = [0, 1, 1, 1, 1.5, 2].map((pts, position) => ({ pts, duration: 0.5,
    keyframe: [0, 2, 3, 5].includes(position), ranges: [[1_000 + position * 1_000, 1_004 + position * 1_000]] }));
  const index = copyIndex([packets.slice(0, 2), packets.slice(2, 3), packets.slice(3)]);
  assertCopy(index, copyRequest(1, 2), packets.slice(2, 5));
  assertCopy(index, copyRequest(0, 1), packets.slice(0, 2));
});

test("two exact sync boundaries in backwards decode order cannot describe a copy interval", () => {
  const packets = [2, 1, 1.5].map((pts, position) => ({ pts, duration: 0.5,
    keyframe: position < 2, ranges: [[1_000 + position * 1_000, 1_004 + position * 1_000]] }));
  const index = copyIndex([packets]);
  const request = copyRequest(1, 2);
  assert.equal(index.kindFor(request), "terminal");
  assert.equal(index.inputFor(request).kind, "terminal");
});

function assertNeedIndex(index, request) {
  assert.equal(index.kindFor(request), "needs-index");
  assert.equal(index.inputFor(request).kind, "needs-index");
}

for (const [which, request, initial, arriving] of [
  ["start", copyRequest(1, 3), [[0, true], [1.5, false]], [[1, true], [2, false], [3, true]]],
  ["end", copyRequest(0, 1), [[0, true], [1.5, false]], [[1, true], [2, false]]]
]) {
  test(`a reordered prefix waits for a missing copy ${which} sync until it arrives and coverage is proved`, () => {
    const index = new PacketIndex();
    index.declareTrack(1, { type: "video", codecRanges: [[0, 3]] });
    const packets = [...initial, ...arriving].map(([pts, keyframe], position) => ({ pts, keyframe, duration: 0.5,
      ranges: [[1_000 + position * 1_000, 1_004 + position * 1_000]] }));
    for (const packet of packets.slice(0, initial.length)) index.append(1, packet);
    assertNeedIndex(index, request);
    for (const packet of packets.slice(initial.length)) index.append(1, packet);
    assertNeedIndex(index, request);
    index.coverThrough(1, request.to + 0.5);
    assertCopy(index, request, which === "start" ? packets.slice(2, 4) : packets.slice(0, 2));
  });
  test(`coverage proves an absent exact ${which} sync is a genuine refusal rather than a wait`, () => {
    const index = new PacketIndex();
    index.declareTrack(1, { type: "video" });
    for (const [position, [pts, keyframe]] of [...initial, [2, false], [3, which === "start"]].entries()) {
      index.append(1, { pts, keyframe, duration: 0.5, ranges: [[1_000 + position * 1_000, 1_004 + position * 1_000]] });
    }
    assertNeedIndex(index, request);
    index.coverThrough(1, request.to + 0.5);
    assert.equal(index.kindFor(request), "terminal");
    assert.equal(index.inputFor(request).reason, "video-copy-cut-is-not-a-keyframe");
  });
}

test("a final copied interval includes the remainder in decode order despite a later presenting last packet", () => {
  const packets = [0, 1, 1.5, 2 + Number.EPSILON * 2].map((pts, position) => ({ pts, duration: position === 3 ? 0.000001 : 0.5,
    keyframe: position === 0 || position === 1, ranges: [[1_000 + position * 1_000, 1_004 + position * 1_000]] }));
  const index = copyIndex([packets]);
  assertCopy(index, copyRequest(1, 2, { endsWithSource: true }), packets.slice(1));
});

test("coverage through exactly the closing cut waits for its sync and admits after that record arrives", () => {
  const index = new PacketIndex();
  index.declareTrack(1, { type: "video", codecRanges: [[0, 3]] });
  const packets = [0, 1.5, 1].map((pts, position) => ({ pts, duration: 0.5,
    keyframe: position !== 1, ranges: [[1_000 + position * 1_000, 1_004 + position * 1_000]] }));
  const request = copyRequest(0, 1);
  index.append(1, packets[0]);
  index.append(1, packets[1]);
  index.coverThrough(1, 1);
  assertNeedIndex(index, request);
  index.append(1, packets[2]);
  assertCopy(index, request, packets.slice(0, 2));
});

for (const endsWithSource of [false, true]) {
  test(`coverage alone cannot prove the final copied source end (last piece: ${endsWithSource})`, () => {
    const index = new PacketIndex();
    index.declareTrack(1, { type: "video", codecRanges: [[0, 3]] });
    const packets = [0, 1].map((pts, position) => ({ pts, duration: 0.5,
      keyframe: position === 0, ranges: [[1_000 + position * 1_000, 1_004 + position * 1_000]] }));
    for (const packet of packets) index.append(1, packet);
    const request = copyRequest(0, 2, { endsWithSource });
    index.coverThrough(1, endsWithSource ? 2.5 : 2);
    assertNeedIndex(index, request);
    index.complete(1);
    assertCopy(index, request, packets);
  });
}

for (const [shape, times, syncs] of [
  ["ordered", [0, 1, 1, 1, 1.5, 2], [0, 2, 3, 5]],
  ["reordered", [0, 1.5, 1, 1, 1, 2], [0, 3, 4, 5]]
]) {
  test(`the first matching sync owns duplicate timestamps inside one ${shape} table`, () => {
    const packets = times.map((pts, position) => ({ pts, duration: 0.5,
      keyframe: syncs.includes(position), ranges: [[1_000 + position * 1_000, 1_004 + position * 1_000]] }));
    const first = syncs[1];
    const index = copyIndex([packets]);
    assertCopy(index, copyRequest(0, 1), packets.slice(0, first));
    assertCopy(index, copyRequest(1, 2), packets.slice(first, -1));
  });
}

for (const [shape, times] of [
  ["ordered", [0, 1, 1.000001, 2]],
  ["reordered", [0, 1.000001, 1, 2]]
]) {
  test(`a nearby sync is not an exact copy cut in an ${shape} table`, () => {
    const packets = times.map((pts, position) => ({ pts, duration: 0.5,
      keyframe: pts !== 1, ranges: [[1_000 + position * 1_000, 1_004 + position * 1_000]] }));
    const index = copyIndex([packets]);
    for (const request of [copyRequest(0, 1), copyRequest(1, 2)]) {
      assert.equal(index.kindFor(request), "terminal");
      assert.equal(index.inputFor(request).reason, "video-copy-cut-is-not-a-keyframe");
    }
  });
}

test("a sync within a later table is selected using its own global decode position", () => {
  const packets = [0, 0.5, 1, 1, 2].map((pts, position) => ({ pts, duration: 0.5,
    keyframe: [0, 3, 4].includes(position), ranges: [[1_000 + position * 1_000, 1_004 + position * 1_000]] }));
  const index = copyIndex([packets.slice(0, 2), packets.slice(2)]);
  assertCopy(index, copyRequest(1, 2), packets.slice(3, 4));
});

test("copied audio with sync packets retains its packet that crosses the opening cut", () => {
  const index = new PacketIndex();
  index.declareTrack(1, { type: "audio", codecRanges: [[0, 3]] });
  const packets = [0.75, 1.25, 2].map((pts, position) => ({ pts, duration: 0.5,
    keyframe: true, ranges: [[1_000 + position * 1_000, 1_004 + position * 1_000]] }));
  for (const packet of packets) index.append(1, packet);
  index.complete(1);
  const request = copyRequest(1, 2);
  assert.equal(index.kindFor(request), "result");
  const actual = index.inputFor(request);
  assert.equal(actual.kind, "result");
  assert.deepEqual([...actual.packets], packets.slice(0, 2));
});

test("the boolean time lookup finds the first record and rejects an absent time in both table views", () => {
  const first = new PacketRecords();
  first.push({ pts: 0, duration: 1, keyframe: true, ranges: [[10, 14]] });
  const second = new PacketRecords();
  second.push({ pts: 1, duration: 1, keyframe: true, ranges: [[20, 24]] });
  for (const records of [first, new PacketRecordsChain([first, second])]) {
    assert.equal(records.someAtTime(0, index => records.keyframeAt(index)), true);
    assert.equal(records.someAtTime(0.5, index => records.keyframeAt(index)), false);
  }
});

test("a completed last piece refuses an exact closing sync before its opening sync in decode order", () => {
  const packets = [2, 1, 1.5].map((pts, position) => ({ pts, duration: 0.5,
    keyframe: position < 2, ranges: [[1_000 + position * 1_000, 1_004 + position * 1_000]] }));
  const index = copyIndex([packets]);
  const request = copyRequest(1, 2, { endsWithSource: true });
  assert.equal(index.kindFor(request), "terminal");
  const input = index.inputFor(request);
  assert.equal(input.kind, "terminal");
  assert.equal(input.reason, "video-copy-cut-is-not-a-keyframe");
});

for (const { name, times, syncs, from, to, reason } of [
  { name: "no decode start", times: [0, 0.5, 1, 1.25], syncs: [1], from: 0, to: 1,
    reason: "video-interval-has-no-decode-start" },
  { name: "no packets in the interval", times: [0, 1, 1.25], syncs: [0, 1], from: 0.5, to: 0.75,
    reason: "track-has-no-packets-in-interval" }
]) {
  test(`coverage settles a copied video interval with ${name} without waiting for track completion`, () => {
    const index = new PacketIndex();
    index.declareTrack(1, { type: "video", reorderDepth: 1 });
    for (const [position, pts] of times.entries()) index.append(1, {
      pts, duration: 0.25, keyframe: syncs.includes(pts), ranges: [[1_000 + position * 1_000, 1_004 + position * 1_000]]
    });
    const request = copyRequest(from, to);
    assertNeedIndex(index, request);
    index.coverThrough(1, (from + to) / 2);
    assertNeedIndex(index, request);
    index.coverThrough(1, 1);
    const transcode = { ...request, mode: "transcode" };
    assertNeedIndex(index, transcode);
    const answers = Array.from({ length: 2 }, () => [index.kindFor(request), index.inputFor(request).kind,
      index.inputFor(request).reason]);
    assert.deepEqual(answers, Array.from({ length: 2 }, () => ["terminal", "terminal", reason]));
    assert.equal(index.isComplete(), false);
  });
}

// torrent-tv/meta#588, OpenSpec change `joined-input-ranges`: a gap no longer than a separate range costs is read.

/** A soundtrack of one packet for each range, in that order, and the ranges of an input of all of it. */
function soundInput(ranges, codecRanges = []) {
  const index = new PacketIndex();
  index.declareTrack(1, { type: "audio", codecId: "ac3", codecRanges });
  for (const [pts, range] of ranges.entries()) index.append(1, { pts, duration: 1, keyframe: true, ranges: [range] });
  index.complete(1);
  return index.inputFor({ trackId: 1, from: 0, to: ranges.length });
}

/** Ten bytes at `gap` bytes past the range given. */
const after = ([, end], gap) => [end + 1 + gap, end + gap + 10];

test("packets a range's cost apart are one range, and one byte further apart they are two", () => {
  const first = [0, 9], second = after(first, RANGE_COST), third = after(second, RANGE_COST + 1);
  const input = soundInput([first, second, third]);
  assert.deepEqual(input.ranges, [[0, second[1]], third]);
  assert.deepEqual(input.packetRanges, [[0, second[1]], third]);
  assert.deepEqual([...input.packets].map(packet => packet.ranges), [[first], [second], [third]],
    "each packet keeps its own range");
});

test("packets stated against the file's order are joined the same", () => {
  assert.deepEqual(soundInput([[5_000, 5_009], [200, 209], [0, 9], [100, 109]]).ranges, [[0, 209], [5_000, 5_009]]);
});

test("the codec's bytes no further than a range's cost from the packets are one range with them", () => {
  const input = soundInput([[50, 59], [60, 69]], [[0, 4], [3_000, 3_009]]);
  assert.deepEqual(input.ranges, [[0, 69], [3_000, 3_009]]);
});

/**
 * An MP3 soundtrack of runs of frames: ten frames at the start of the file read 501 times over and two one frame further
 * on, 5012 packets that lie in 5004 bytes, and in 5421 where the gap of 417 bytes between the two places is counted.
 */
async function preparedDependencies() {
  const FRAME = 417, records = new SampleRuns({}, { scale: 1, mediaShift: 0, shift: 0, hasDependencies: () => true });
  const chunk = (count, ticks, address) => records.pushRun({ count, ticks, duration: 1, composition: 0, address, size: FRAME,
    keyframe: true, restKeyframe: true });
  for (let time = 0; time < 501; time++) chunk(10, time * 10, 0);
  chunk(2, 5010, 11 * FRAME);
  const index = new PacketIndex();
  index.declareTrack(1, { type: "audio", codecId: "mp3" });
  index.sharePackets(1, records);
  index.complete(1);
  // MPEG-1 Layer III at 128 kbit/s and 44.1 kHz, whose side information is all zero.
  const frame = Buffer.alloc(FRAME);
  frame.set([0xff, 0xfb, 0x90, 0]);
  let reads = 0;
  await index.prepareAudioDependencies(undefined, async (start, end) => {
    reads++;
    return frame.subarray(start % FRAME, start % FRAME + end - start + 1);
  });
  return { reads, input: index.inputFor({ trackId: 1, from: 0, to: 5012, mode: "copy" }) };
}

test("the decoder dependencies of an interval are read where its packets are no more than the bytes of its joined ranges",
  async () => {
    const { input, reads } = await preparedDependencies();
    assert.equal(input.kind, "result", input.reason);
    assert.deepEqual(input.ranges, [[0, 5420]]);
    assert.ok(reads > 0, "no frame header was read");
  });

test("runs that go back in the file are gathered into one union, listed once for all of them", async t => {
  const FRAME = 417, RUNS = 500;
  const records = new SampleRuns({}, { scale: 1, mediaShift: 0, shift: 0, hasDependencies: () => true });
  // Each run lies before the one read last, further from it than a range costs.
  for (let run = 0; run < RUNS; run++) {
    records.pushRun({ count: 2, ticks: 2 * run, duration: 1, composition: 0, address: (RUNS - run) * 4 * FRAME, size: FRAME,
      keyframe: true, restKeyframe: true });
  }
  const index = new PacketIndex();
  index.declareTrack(1, { type: "audio", codecId: "mp3" });
  index.sharePackets(1, records);
  index.complete(1);
  const frame = Buffer.alloc(FRAME);
  frame.set([0xff, 0xfb, 0x90, 0]);
  const listed = t.mock.method(RangeUnion.prototype, "list");
  const sort = Array.prototype.sort;
  let sorted = 0;
  // `t.mock.method` takes no array: the method is replaced and put back here.
  Array.prototype.sort = function (compare) {
    sorted += this.length;
    return sort.call(this, compare);
  };
  t.after(() => { Array.prototype.sort = sort; });
  let reads = 0;
  await index.prepareAudioDependencies(undefined, async (start, end) => {
    reads++;
    return frame.subarray(start % FRAME, start % FRAME + end - start + 1);
  });
  Array.prototype.sort = sort;
  assert.ok(reads > 0, "no frame header was read");
  assert.equal(listed.mock.callCount(), 1);
  // Merged each time it has doubled, fewer than twice the runs are sorted in all, and the list sorts them once more.
  assert.ok(sorted < 3 * RUNS, `${sorted} elements sorted for ${RUNS} runs`);
});

test("as many packets as bytes of the joined ranges are given, and one packet more is refused", () => {
  // Packets of one byte at bytes 0 and 9 in turn: two bytes of packets in a stretch of ten.
  const inputOf = count => soundInput(Array.from({ length: count }, (_, at) => (at % 2 ? [9, 9] : [0, 0])));
  const given = inputOf(10);
  assert.deepEqual([given.kind, given.packetCount, given.ranges], ["result", 10, [[0, 9]]]);
  const refused = inputOf(11);
  assert.deepEqual([refused.kind, refused.reason], ["terminal", "packets-exceed-their-bytes"]);
  assert.match(refused.message, /\b11 packets\b.*\b10 bytes\b/);
});

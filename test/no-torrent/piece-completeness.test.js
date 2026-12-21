/**
 * @file Whether a closed piece holds the whole of its stretch of film.
 *
 * Decided by the encoding from the cut table and the piece's own media; the
 * segment store only keeps what it is given.
 */

import test from "node:test";
import assert from "node:assert/strict";
import { cutOf, cutShiftOf, judgeNeighbors, judgePiece, lacksOnlyItsLeadingPictures, leadingSecondsOf } from "../../services/encode/piece-completeness.js";

import { SEGMENT_CUT_TIME_DELTA_SECONDS } from "../../services/encode/output/index.js";
import { readFileSync } from "node:fs";
import { fmp4Format } from "../../services/encode/segment-formats/fmp4.js";

const evidence = JSON.parse(readFileSync(new URL("./fixtures/refused-audio-20261002.json", import.meta.url)));
const captured = (name) => fmp4Format.readMediaRanges(Buffer.from(evidence.files[name], "base64"));

/** Media ending where stated, in the shape a format's reading has. */
const endingAt = (seconds) => ({ end: seconds });
const format = { producedThroughSeconds: (ranges) => ranges?.end ?? null };

/** Cuts every ten seconds, ten pieces. */
const timeline = { segmentCount: 10, publishedStartOf: (index) => index * 10 };

test("a piece must reach its next cut less the delta the muxer is given", () => {
  assert.equal(cutOf(timeline, 3), 40 - SEGMENT_CUT_TIME_DELTA_SECONDS);
});

test("the final piece has no next cut", () => {
  assert.equal(cutOf(timeline, 9), undefined);
  assert.deepEqual(judgePiece(format, endingAt(95), cutOf(timeline, 9)), { whole: true, throughSeconds: 95 });
});

test("an audio piece ending within the delta of its cut is whole", () => {
  // Field 2026-10-01: AAC frames end 4.7389 s into a piece cut at 4.755 s.
  const cut = 4.755 - SEGMENT_CUT_TIME_DELTA_SECONDS;
  assert.equal(judgePiece(format, endingAt(4.738913832199547), cut).whole, true);
});

test("copied MP4 audio uses published cuts while refusing media lost beyond one AAC frame", () => {
  const cases = [
    { from: 31.28125, to: 41.708333, shift: -0.006583333333331609, start: 1501184n, end: 2002944n },
    { from: 19.602917, to: 30.03, shift: -0.01891700000000185, start: 940032n, end: 1441792n },
    // Aang field run: the separate copied-AAC output ended 14.75 ms past the
    // published cut, within one AAC frame, but its -11.5 ms muxer shift made
    // the validator refuse it by 4.917 ms.
    { from: 20.854167, to: 31.28125, shift: -0.011500333333334112, start: 1000448n, end: 1502208n }
  ];
  for (const { from, to, shift, start, end } of cases) {
    const ranges = { cutShiftSeconds: shift, tracks: [{ kind: "soun", timescale: 48000n, productionFrame: 1024n,
      positionErrorTicks: 0n, ranges: [{ start, end, frame: 1024n }] }] };
    const interval = { from, to, requiredKinds: ["soun"] };
    assert.equal(judgePiece(fmp4Format, ranges, undefined, interval).reason, "segment-end-outside-interval-soun",
      "the raw run shift incorrectly moves a published audio boundary");
    assert.equal(judgePiece(fmp4Format, ranges, undefined, { ...interval, shiftByKind: { soun: 0 } }).whole, true,
      "the copied packet ends within one AAC frame of the published cut");
    ranges.tracks[0].ranges[0].end -= 2048n;
    assert.equal(judgePiece(fmp4Format, ranges, undefined, { ...interval, shiftByKind: { soun: 0 } }).reason,
      "segment-end-outside-interval-soun", "a genuinely incomplete piece still fails");
  }
});

test("a piece closed short of its cut is not whole", () => {
  // A run killed mid-piece: 84 ms of film where ten seconds were cut.
  assert.deepEqual(judgePiece(format, endingAt(456.084), 466), { whole: false, throughSeconds: 456.084 });
});

test("a piece with no playable media is not whole, whatever its cut", () => {
  assert.deepEqual(judgePiece(format, null, undefined), { whole: false, throughSeconds: null });
});

test("captured whole AAC pieces survive movie-time truncation and decimal cut subtraction", () => {
  for (const [name, next] of [["making-0-00013.mp4", 81.415], ["making-0-00090.mp4", 618.076]]) {
    const cut = cutOf({ segmentCount: 2, publishedStartOf: () => next }, 0);
    const ranges = captured(name);
    assert.equal(ranges.tracks[0].positionErrorTicks, 48n);
    assert.equal(judgePiece(fmp4Format, ranges, cut).whole, true, name);
    ranges.tracks[0].ranges.at(-1).end -= 1024n;
    assert.equal(judgePiece(fmp4Format, ranges, cut).whole, false, "one lost AAC frame remains a refusal");
  }
});

test("a restarted AAC cut follows its first packet rather than the requested seek", () => {
  const ranges = captured("repair-13.mp4");
  // Field 2026-10-02: the captured first packet is 71.5506667 s, 21.333 ms
  // before -ss 71.572, and the muxer counts the relative cut (81.415 - 71.572)
  // from that packet, so the piece ends a frame before the published cut.
  // The segment list stated the piece's end as 81.364 s in the muxer's clock.
  const shift = cutShiftOf(ranges, 71.572, "soun", 81_364_000n);
  assert.ok(Math.abs(shift + 0.0213333) < 0.000001, String(shift));
  // Read from the first sample's position instead, it is good to the piece's
  // position error (48 ticks of 48000).
  assert.ok(Math.abs(cutShiftOf(ranges, 71.572, "soun") + 0.0213333) <= 48 / 48_000);
  assert.equal(judgePiece(fmp4Format, ranges, 81.365).whole, false, "on the published clock it falls short");
  ranges.cutShiftSeconds = shift;
  assert.equal(judgePiece(fmp4Format, ranges, 81.365).whole, true);
  ranges.tracks[0].ranges.at(-1).end -= 1024n;
  assert.equal(judgePiece(fmp4Format, ranges, 81.365).whole, false, "one lost AAC frame remains a refusal");
});

test("a muxer's reference clock cannot conceal a shorter multiplexed track", () => {
  const ranges = captured("making-0-00013.mp4");
  const audio = ranges.tracks[0];
  const interval = { from: Number(audio.ranges[0].start) / Number(audio.timescale), to: 81.415, requiredKinds: ["vide", "soun"] };
  ranges.tracks.push({ ...audio, kind: "vide", ranges: audio.ranges.map(range => ({ ...range, end: range.end - 4800n })) });
  assert.equal(judgePiece(fmp4Format, ranges, undefined, interval).whole, false);
});

test("admitted segments require every track's continuous start and end including the final segment", () => {
  const mediaFormat = { producedThroughSeconds: coverage => coverage.tracks.reduce((end, track) =>
    Math.min(end, Number(track.ranges.at(-1).end) / Number(track.timescale)), Infinity) };
  const video = { kind: "vide", timescale: 1000n, ranges: [{ start: 1000n, end: 1950n, frame: 100n }] };
  const sound = { kind: "soun", timescale: 1000n, ranges: [{ start: 1000n, end: 2000n, frame: 20n }] };
  const interval = { from: 1, to: 2, requiredKinds: ["vide", "soun"] };
  assert.equal(judgePiece(mediaFormat, { tracks: [video, sound] }, 1.98, interval).whole, true);
  assert.equal(judgePiece(mediaFormat, { tracks: [video] }, undefined, interval).reason, "segment-missing-soun");
  const late = { ...video, ranges: [{ start: 1200n, end: 2000n, frame: 100n }] };
  assert.equal(judgePiece(mediaFormat, { tracks: [late, sound] }, undefined, interval).reason, "segment-start-outside-interval-vide");
  const gap = { ...video, ranges: [{ start: 1000n, end: 1200n, frame: 100n }, { start: 1500n, end: 2000n, frame: 100n }] };
  assert.equal(judgePiece(mediaFormat, { tracks: [gap, sound] }, undefined, interval).reason, "segment-gap-within-interval-vide");
  const short = { ...sound, ranges: [{ start: 1000n, end: 1500n, frame: 20n }] };
  assert.equal(judgePiece(mediaFormat, { tracks: [video, short] }, undefined, interval).reason, "segment-end-outside-interval-soun");
});

test("neighbors cannot use opposite one-frame tolerances to leave a two-frame gap", () => {
  const left = { tracks: [{ kind: "soun", timescale: 1000n, productionFrame: 20n,
    ranges: [{ start: 0n, end: 980n, frame: 10n }] }] };
  const right = { tracks: [{ kind: "soun", timescale: 48000n, productionFrame: 960n,
    ranges: [{ start: 48000n, end: 96000n, frame: 960n }] }] };
  assert.equal(judgeNeighbors(left, right).whole, true);
  right.tracks[0].ranges[0].start = 48960n;
  assert.equal(judgeNeighbors(left, right).reason, "neighbor-discontinuity-soun");
  right.tracks[0].ranges[0].start = 46080n;
  assert.equal(judgeNeighbors(left, right).whole, true);
  right.tracks[0].ranges[0].start = 44160n;
  assert.equal(judgeNeighbors(left, right).reason, "neighbor-discontinuity-soun");
});

test("final admitted media retains distinct proven track ends without accepting a truncated track", () => {
  const mediaFormat = { producedThroughSeconds: coverage => Math.min(...coverage.tracks.map(track =>
    Number(track.ranges.at(-1).end) / Number(track.timescale))) };
  const video = { kind: "vide", timescale: 1000n, ranges: [{ start: 880000n, end: 888000n, frame: 42n }] };
  const audio = { kind: "soun", timescale: 1000n, ranges: [{ start: 880000n, end: 888064n, frame: 22n }] };
  const interval = { from: 880, to: 888.064, requiredKinds: ["vide", "soun"] };
  assert.equal(judgePiece(mediaFormat, { tracks: [video, audio] }, undefined, interval).whole, false);
  interval.sourceEnds = { vide: 888, soun: 888.064 };
  assert.equal(judgePiece(mediaFormat, { tracks: [video, audio] }, undefined, interval).whole, true);
  const truncated = { ...audio, ranges: [{ start: 880000n, end: 888000n, frame: 22n }] };
  assert.equal(judgePiece(mediaFormat, { tracks: [video, truncated] }, undefined, interval).reason,
    "segment-end-outside-interval-soun");
});

test("the final piece ends where its tracks end in the file, and is still refused if it starts late or runs past", () => {
  // Field 2026-10-09, Drifters episode 1: the final cut is 1419.993 s, the
  // picture's last packet ends at 1419.92 s and the separate soundtrack's at
  // 1419.904 s (68155375 / 48000).
  const mediaFormat = { producedThroughSeconds: coverage => Math.min(...coverage.tracks.map(track =>
    Number(track.ranges.at(-1).end) / Number(track.timescale))) };
  const sound = { kind: "soun", timescale: 48000n, ranges: [{ start: 67644415n, end: 68155375n, frame: 1024n }] };
  const interval = { from: 1409.243, to: 1419.993, requiredKinds: ["soun"] };
  assert.equal(judgePiece(mediaFormat, { tracks: [sound] }, undefined, interval).reason, "segment-end-outside-interval-soun",
    "a piece in the middle of the film must reach its cut");
  assert.equal(judgePiece(mediaFormat, { tracks: [sound] }, undefined, { ...interval, endsWithSource: true }).whole, true,
    "the final piece's input is the rest of the file, so its end is the track's own");
  const late = { ...sound, ranges: [{ start: 67644415n + 48000n, end: 68155375n, frame: 1024n }] };
  assert.equal(judgePiece(mediaFormat, { tracks: [late] }, undefined, { ...interval, endsWithSource: true }).reason,
    "segment-start-outside-interval-soun");
  const past = { ...sound, ranges: [{ start: 67644415n, end: 68155375n + 48000n, frame: 1024n }] };
  assert.equal(judgePiece(mediaFormat, { tracks: [past] }, undefined, { ...interval, endsWithSource: true }).reason,
    "segment-end-outside-interval-soun");
  // A track end the input does state is held to.
  assert.equal(judgePiece(mediaFormat, { tracks: [sound] }, undefined,
    { ...interval, endsWithSource: true, sourceEnds: { soun: 1419.993 } }).reason, "segment-end-outside-interval-soun");
});

test("neighbor validation refuses absent tracks and invalid frame clocks", () => {
  const track = { kind: "vide", timescale: 1000n, productionFrame: 40n,
    ranges: [{ start: 0n, end: 1000n, frame: 40n }] };
  assert.equal(judgeNeighbors({ tracks: [] }, { tracks: [track] }).whole, false);
  assert.equal(judgeNeighbors({ tracks: [track] }, { tracks: [track, { ...track, kind: "soun" }] }).reason,
    "neighbor-missing-soun");
  assert.equal(judgeNeighbors({ tracks: [{ ...track, productionFrame: 0n }] }, { tracks: [track] }).reason,
    "neighbor-frame-is-invalid");

});

test("movie-edit quantization does not reject one-frame encoder priming or conceal a lost frame", () => {
  const coverage = { tracks: [{ kind: "soun", timescale: 48000n, productionFrame: 1024n,
    positionErrorTicks: 48n, ranges: [{ start: 40799744n, end: 41281296n, frame: 1024n }] }] };
  const interval = { from: 850.017, to: 860.027, requiredKinds: ["soun"] };
  assert.equal(judgePiece(fmp4Format, coverage, undefined, interval).whole, true);
  coverage.tracks[0].ranges[0].start -= 1n;
  assert.equal(judgePiece(fmp4Format, coverage, undefined, interval).reason, "segment-start-outside-interval-soun");
  coverage.tracks[0].ranges = [
    { start: 40800816n, end: 40900000n, frame: 1024n },
    { start: 40901025n, end: 41281296n, frame: 1024n }
  ];
  assert.equal(judgePiece(fmp4Format, coverage, undefined, interval).reason, "segment-gap-within-interval-soun");
});

test("an open-GOP picture is judged from its keyframe to the next keyframe's leading pictures", () => {
  // Field 2026-10-11, torrent-tv/meta#178: pieces 316 and 317 of a 1036p HEVC
  // copy (16 000 ticks a second, frames of 672 ticks), as the segment muxer
  // cut them from keyframe to keyframe on HA. Keyframe 317 (2521.686 s) has
  // three leading pictures, shown at 2521.561-2521.644 s and decoded after it.
  const track = (first, keyframe, end) => ({ tracks: [{ kind: "vide", timescale: 16000n, productionFrame: 672n, positionErrorTicks: 1n,
    firstSampleStart: keyframe, ranges: [{ start: first, end, frame: 672n }] }] });
  const piece316 = () => track(40186144n, 40186816n, 40344976n);
  const piece317 = () => ({ ...track(40344976n, 40346976n, 40415696n) });
  const shift = -0.001;
  assert.equal(leadingSecondsOf(piece317()), 0.125);
  assert.equal(leadingSecondsOf(piece316()), 0.042);
  const ending316 = { from: 2511.676, to: 2521.686, requiredKinds: ["vide"] };
  // Without the next keyframe's span the piece reads three frames short.
  assert.equal(judgePiece(fmp4Format, { ...piece316(), cutShiftSeconds: shift }, undefined, ending316).reason, "segment-end-outside-interval-vide");
  assert.equal(judgePiece(fmp4Format, { ...piece316(), cutShiftSeconds: shift, nextLeadingSeconds: leadingSecondsOf(piece317()) },
    undefined, ending316).whole, true);
  // The next piece starts at its keyframe; its leading pictures come before it.
  const ending317 = { from: 2521.686, to: 2525.982, requiredKinds: ["vide"] };
  assert.equal(judgePiece(fmp4Format, { ...piece317(), cutShiftSeconds: shift }, undefined, ending317).whole, true);
  const withoutKeyframe = piece317();
  delete withoutKeyframe.tracks[0].firstSampleStart;
  assert.equal(judgePiece(fmp4Format, withoutKeyframe, undefined, ending317).reason, "segment-start-outside-interval-vide");
  // The two meet without a gap.
  assert.equal(judgeNeighbors(piece316(), piece317()).whole, true);
  // A piece judged against its cut alone ends short by the same span.
  const cut = 2521.686 - SEGMENT_CUT_TIME_DELTA_SECONDS;
  assert.equal(judgePiece(fmp4Format, piece316(), cut).whole, false);
  assert.equal(judgePiece(fmp4Format, { ...piece316(), nextLeadingSeconds: 0.125 }, cut).whole, true);
});

test("the only gap two pieces may have is the right one's leading pictures it could not make", () => {
  const piece = (first, keyframe, end) => ({ tracks: [{ kind: "vide", timescale: 16000n, productionFrame: 672n, positionErrorTicks: 1n,
    firstSampleStart: keyframe, ranges: [{ start: first, end, frame: 672n }] }] });
  const left = { ...piece(40186144n, 40186816n, 40344976n), nextLeadingSeconds: 0.125 };
  // Piece 317 begun at its keyframe 2521.686 s without its three leading pictures.
  const bare = piece(40346976n, 40346976n, 40415696n);
  assert.equal(judgeNeighbors(left, bare).whole, false);
  assert.equal(lacksOnlyItsLeadingPictures(left, bare), true);
  // With them there is no gap to excuse; a piece that has them is not excused a gap.
  assert.equal(lacksOnlyItsLeadingPictures(left, piece(40344976n, 40346976n, 40415696n)), false);
  // A gap wider than the stated span is a fault.
  assert.equal(lacksOnlyItsLeadingPictures(left, piece(40348320n, 40348320n, 40415696n)), false);
  assert.equal(lacksOnlyItsLeadingPictures({ ...left, nextLeadingSeconds: 0 }, bare), false);
});

// The last piece is held to the end its track states, on the clock of the produced samples (torrent-tv/meta#239, design 13).
// Field 2026-12-21, `c0930.com_chijyo0073.wmv`, piece #791 of the AAC output: the interval 3164 to 3164.243 s, the muxer's shift -1024/48000 s, one
// produced range of 151870976 to 151879568 ticks at 48 kHz in frames of 1024; refused for `segment-end-outside-interval-soun`.
const lastPiece = { producedThroughSeconds: coverage => Math.min(...coverage.tracks.map(track =>
  Number(track.ranges.at(-1).end) / Number(track.timescale))) };
const fieldSound = () => ({ cutShiftSeconds: -1024 / 48000, tracks: [{ kind: "soun", timescale: 48000n, productionFrame: 1024n,
  ranges: [{ start: 151870976n, end: 151879568n, frame: 1024n }] }] });
const fieldInterval = { from: 3164, to: 3164.243, requiredKinds: ["soun"], endsWithSource: true };

test("the field's last audio piece with no stated end is complete", () => {
  assert.equal(judgePiece(lastPiece, fieldSound(), undefined, fieldInterval).whole, true);
});

test("the field's last audio piece is complete against the sound's own end, 3164.179 s on the source clock", () => {
  // 151879568 ticks on the muxer clock less the shift: 151880592 / 48000 = 3164.179 s.
  assert.equal(judgePiece(lastPiece, fieldSound(), undefined, { ...fieldInterval, sourceEnds: { soun: 3164.179 } }).whole, true);
});

test("the field's last audio piece held to the container's 3164.243 s is refused", () => {
  assert.equal(judgePiece(lastPiece, fieldSound(), undefined, { ...fieldInterval, sourceEnds: { soun: 3164.243 } }).reason,
    "segment-end-outside-interval-soun");
});

test("a stated end is compared on the muxer's clock: a last piece ending where the end moved by the shift is complete", () => {
  // Two frames of shift. The stated end, 100.5 s on the source clock, is 100.5 s + shift on the muxer's; the produced range ends exactly there,
  // and the cut, 101 s + shift, is later. Compared with the end unmoved, the range would stop two frames short of it.
  const timescale = 48000n, frame = 1024n, shiftTicks = -2n * frame;
  const from = 100, to = 101, statedEnd = 100.5;
  const sound = { cutShiftSeconds: Number(shiftTicks) / Number(timescale), tracks: [{ kind: "soun", timescale, productionFrame: frame,
    ranges: [{ start: BigInt(from) * timescale + shiftTicks, end: BigInt(statedEnd * Number(timescale)) + shiftTicks, frame }] }] };
  const interval = { from, to, requiredKinds: ["soun"], endsWithSource: true, sourceEnds: { soun: statedEnd } };
  assert.equal(judgePiece(lastPiece, sound, undefined, interval).whole, true, "the stated end was not moved by the shift");
});

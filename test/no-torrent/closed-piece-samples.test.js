/**
 * The samples of a closed piece are walked over its bytes (torrent-tv/meta#588): where each walk may be left, and what
 * the readers and the writer of a piece answer. Pieces are made in memory. No file, no process, no network.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { Session } from "node:inspector/promises";

const counter = new Session();
counter.connect();
await counter.post("Profiler.enable");
// Before the readers are compiled, so that each of their blocks is counted.
await counter.post("Profiler.startPreciseCoverage", { callCount: true, detailed: true });
const { closedPiece, decodedPiece, evidenceOf, fragmentedPiece, marked, shownFrom, SOUND, statedOnce, VIDEO } =
  await import("./helpers/closed-piece-bytes.js");
const boxes = await import("../../services/encode/segment-formats/mp4-boxes.js");
const { pictureSampleSteps } = await import("../../services/encode/segment-formats/closed-samples.js");
const { leadingPictureSteps, presentationSegmentSteps } = await import("../../services/encode/segment-formats/presentation-segment.js");
const { SampleTimes, STEP } = await import("../../services/encode/segment-formats/SampleTimes.js");
const { copyBoundaryProofSteps } = await import("../../services/encode/copy-boundary-proof.js");
const { fmp4Format } = await import("../../services/encode/segment-formats/fmp4.js");
const { atOnce } = await import("../../utils/take-turns.js");
test.after(() => counter.disconnect());

const PRODUCT = [new URL("../../services/", import.meta.url).href, new URL("../../utils/", import.meta.url).href];
/** The samples of the counted pieces, and the boxes no reader needs: many times what lies between two stops. */
const MANY = 16 * STEP;
/** Chosen: above the few times one block runs for each of the {@link STEP} samples between two stops, below {@link MANY}. */
const MOST = 8 * STEP;

/**
 * The block of the proxy's code that ran most often between two stops of `steps`, and how often. `orderOf` is left out: it
 * first numbers the samples in one loop that reads none of them; its stops are checked with the order it gives.
 */
async function busiestBetweenStops(steps) {
  let most = 0, where = "", done = false;
  await counter.post("Profiler.takePreciseCoverage");
  while (!done) {
    done = steps.next().done;
    const { result } = await counter.post("Profiler.takePreciseCoverage");
    for (const script of result.filter(({ url }) => PRODUCT.some(root => url.startsWith(root)))) {
      for (const { functionName, ranges } of script.functions) {
        if (functionName === "orderOf") continue;
        for (const { count, startOffset } of ranges) {
          if (count > most) [most, where] = [count, `${script.url.split("/").at(-1)} ${functionName}@${startOffset}`];
        }
      }
    }
  }
  return { most, where };
}

/** The stops of a walk of samples: it gives `null` there. */
function* stopsIn(samples) {
  for (const sample of samples) if (sample === null) yield;
}

const KEY = "address";

test("no part of any reading of a closed piece grows with the piece", { timeout: 120_000 }, async () => {
  const readings = [];
  const proved = (what, piece) => {
    const bytes = piece.bytes;
    const read = () => pictureSampleSteps(bytes, { expectedCount: piece.count, withRanges: true });
    const actual = atOnce(read());
    readings.push([`${what}: samples and ranges`, read()],
      [`${what}: walk of the samples`, stopsIn(actual.samples)],
      [`${what}: ranges`, fmp4Format.mediaRangeSteps(bytes)],
      [`${what}: proof`, copyBoundaryProofSteps(bytes, evidenceOf(piece, "7", KEY), actual)],
      [`${what}: rewriting`, presentationSegmentSteps(bytes, null, { from: 1, to: piece.to }, { proofBearing: true })]);
  };
  const one = closedPiece(MANY);
  proved("one fragment", one);
  proved("a fragment each", closedPiece(MANY, { each: true }));
  const sound = closedPiece(MANY, { sound: MANY }), next = closedPiece(MANY, { sound: MANY, first: sound.end });
  readings.push(["sound of two files", presentationSegmentSteps(sound.bytes, next.bytes, { from: 1, to: next.to })]);
  // Pictures shown before the keyframe they are decoded after, so many that they are all of the file.
  const keyframe = { shown: 1000 + MANY, mark: 0 };
  const leading = decodedPiece([keyframe, ...shownFrom(1000, MANY, 1, 1)], { frame: 1 });
  readings.push(["leading pictures", leadingPictureSteps(leading, { proofBearing: true })]);
  const own = decodedPiece([keyframe, ...shownFrom(keyframe.shown + 1, 8, 1, 1)], { frame: 1, at: keyframe.shown });
  readings.push(["splicing", presentationSegmentSteps(own, null, { from: 1, to: (keyframe.shown + 9) / 1000 },
    { firstOfRun: true, leading })]);
  const sample = i => ({ bytes: marked(i), duration: 1, sync: i === 0 });
  const skipped = fragmentedPiece([{ runs: [{ track: 1, at: 1000, samples: [sample(0), sample(1)] }] }],
    { others: { top: MANY, movie: MANY, track: MANY } });
  readings.push(["boxes no reader needs: samples and ranges", pictureSampleSteps(skipped, { expectedCount: 2, withRanges: true })],
    ["boxes no reader needs: walk of the samples", stopsIn(atOnce(pictureSampleSteps(skipped)).samples)],
    ["boxes no reader needs: ranges", fmp4Format.mediaRangeSteps(skipped)]);

  for (const [what, steps] of readings) {
    const { most, where } = await busiestBetweenStops(steps);
    assert.ok(most > 0, `${what}: the count saw nothing`);
    assert.ok(most <= MOST, `${what}: ${most} times between two stops in ${where}`);
  }
});

test("the samples are counted on from run to run, where each run holds fewer than lie between two stops",
  { timeout: 120_000 }, async () => {
    const runs = 32, each = STEP - 1, to = (1000 + runs * each) / 1000;
    const listed = fragmentedPiece(Array.from({ length: runs }, (_, at) => ({ runs: [{ track: 1, at: 1000 + at * each,
      samples: Array.from({ length: each }, (_, i) => ({ bytes: marked(i), duration: 1, sync: at === 0 && i === 0 })) }] })));
    for (const [how, bytes] of [["listed for each sample", listed], ["stated once for a run", statedOnce(runs, each)],
      ["with durations alone listed", statedOnce(runs, each, "duration")], ["with sizes alone listed", statedOnce(runs, each, "size")]]) {
      const read = () => pictureSampleSteps(bytes, { expectedCount: runs * each, withRanges: true });
      for (const [what, steps] of [
        ["samples and ranges", read()],
        ["walk of the samples", stopsIn(atOnce(read()).samples)],
        ["ranges", fmp4Format.mediaRangeSteps(bytes)],
        ["rewriting", presentationSegmentSteps(bytes, null, { from: 1, to }, { proofBearing: true })]
      ]) {
        const { most, where } = await busiestBetweenStops(steps);
        assert.ok(most > 0, `${what}, ${how}: the count saw nothing`);
        // Chosen: twice {@link MOST}, as the rewriting ends one walk of the samples and begins the next between two stops;
        // still far below the samples of the piece.
        assert.ok(most <= 2 * MOST, `${what}, ${how}: ${most} times between two stops in ${where}`);
      }
    }
  });

test("no part of the reading of a proved piece grows with the number of its sample descriptions",
  { timeout: 120_000 }, async () => {
    const piece = fragmentedPiece([{ runs: [{ track: 1, at: 1000,
      samples: [{ bytes: marked(0), duration: 1 }, { bytes: marked(1), duration: 1, sync: false }] }] }], { entries: MANY });
    for (const [what, steps] of [
      ["samples and ranges", pictureSampleSteps(piece, { expectedCount: 2, withRanges: true })],
      ["rewriting", presentationSegmentSteps(piece, null, { from: 1, to: 1.002 }, { proofBearing: true })]
    ]) {
      const { most, where } = await busiestBetweenStops(steps);
      assert.ok(most > 0, `${what}: the count saw nothing`);
      assert.ok(most <= MOST, `${what}: ${most} times between two stops in ${where}`);
    }
  });

/** A sample of `duration` ticks that carries `mark`. */
const lasting = (mark, duration, sync = false) => ({ bytes: marked(mark), duration, sync });

test("the frame of a range is the longest since the last keyframe, as it stands where the sample's fragment ends",
  { timeout: 60_000 }, () => {
    const piece = fragmentedPiece([
      { runs: [{ track: 1, at: 1000, samples: [lasting(1, 1, true), lasting(2, 1)] }] },
      { runs: [{ track: 1, at: 2000, samples: [lasting(3, 3)] }] },
      { runs: [{ track: 1, at: 3000, samples: [lasting(4, 2, true), lasting(5, 2)] }] }
    ]);
    // At the piece's end the longest since the last keyframe is 2, which no frame exceeds.
    const expected = { ranges: [{ start: 1000n, end: 1002n, frame: 1n }, { start: 2000n, end: 2003n, frame: 2n },
      { start: 3000n, end: 3004n, frame: 2n }], productionFrame: 3n, firstSampleStart: 1000n };
    for (const read of [atOnce(fmp4Format.mediaRangeSteps(piece)),
      atOnce(pictureSampleSteps(piece, { withRanges: true })).ranges]) {
      const [{ ranges, productionFrame, firstSampleStart }] = read.tracks;
      assert.deepEqual({ ranges, productionFrame, firstSampleStart }, expected);
    }
  });

test("a sample that states no duration ends what is read of its run", { timeout: 60_000 }, () => {
  const piece = fragmentedPiece([{ runs: [{ track: 1, at: 1000,
    samples: [lasting(1, 40, true), lasting(2, 40), lasting(3, 0), lasting(4, 40)] }] }]);
  assert.deepEqual(atOnce(fmp4Format.mediaRangeSteps(piece)).tracks[0].ranges, [{ start: 1000n, end: 1080n, frame: 40n }]);
});

test("a proved piece whose payload holds the runs in another order than the fragment lists them is read",
  { timeout: 60_000 }, () => {
    const piece = fragmentedPiece([{ reversed: true, runs: [
      { track: 1, at: 1000, samples: [lasting(1, 40, true), lasting(2, 40)] },
      { track: 2, at: 1000, samples: [lasting(3, 40, true)] }] }], { tracks: [VIDEO, SOUND] });
    const read = atOnce(pictureSampleSteps(piece));
    assert.deepEqual([...read.samples].filter(sample => sample !== null).map(sample => sample.bytes), [marked(1), marked(2)]);
  });

test("a piece with two pictures tracks has no one picture track to prove", { timeout: 60_000 }, () => {
  const tracks = [VIDEO, { id: 2, kind: "video" }];
  const piece = fragmentedPiece([{ runs: [{ track: 1, at: 1000, samples: [lasting(1, 40, true)] },
    { track: 2, at: 1000, samples: [lasting(2, 40, true)] }] }], { tracks });
  assert.equal(atOnce(pictureSampleSteps(piece)), null);
});

test("the longest duration a sample can state is held, and a start far into the clock exactly", { timeout: 60_000 }, () => {
  const times = new SampleTimes();
  times.add(2n ** 62n + 1n, 0xffffffff, 1);
  assert.deepEqual([times.startOf(0), times.durations[0], times.longest], [2n ** 62n + 1n, 0xffffffff, 0xffffffff]);
});

test("a box whose long size does not fit where it stands ends the walk, and refuses a strict one", { timeout: 60_000 }, () => {
  const truncated = Buffer.concat([Buffer.from([0, 0, 0, 1]), Buffer.from("free"), Buffer.alloc(4)]);
  const seen = [];
  boxes.walkBoxes(truncated, type => seen.push(type));
  assert.deepEqual(seen, []);
  assert.throws(() => boxes.walkBoxes(truncated, () => {}, 0, truncated.length, undefined, true), /Malformed/);
});

test("a file that does not begin with a keyframe has no leading pictures", { timeout: 60_000 }, () => {
  const piece = decodedPiece([{ shown: 2000, mark: 1, sync: false }, ...shownFrom(1880, 3, 2)]);
  assert.equal(atOnce(leadingPictureSteps(piece, { proofBearing: true })), null);
});

/** What each track of a piece holds, and the ticks of each of its pictures. */
const rangesOf = piece => atOnce(fmp4Format.mediaRangeSteps(piece)).tracks
  .map(track => [track.kind, track.ranges.map(({ start, end }) => [start, end])]);
const picturesOf = piece => [...atOnce(pictureSampleSteps(piece)).samples].filter(sample => sample !== null);

test("a soundtrack is served from the first sample that reaches past the piece's start to the last that begins before its end",
  { timeout: 60_000 }, () => {
    const file = (at, sounds) => fragmentedPiece([{ runs: [{ track: 1, at, samples: [lasting(1, 80, true)] },
      { track: 2, at: sounds[0], samples: sounds.map(() => lasting(2, 40, true)) }] }], { tracks: [VIDEO, SOUND] });
    // One sound ends where the piece begins and one begins where it ends.
    const served = atOnce(presentationSegmentSteps(file(1000, [960, 1000, 1040]), file(1080, [1080, 1120]), { from: 1, to: 1.08 }));
    assert.deepEqual(rangesOf(served), [["vide", [[1000n, 1080n]]], ["soun", [[1000n, 1080n]]]]);
  });

test("a soundtrack with nothing within the piece's stretch refuses the piece", { timeout: 60_000 }, () => {
  const piece = fragmentedPiece([{ runs: [{ track: 1, at: 1000, samples: [lasting(1, 40, true)] },
    { track: 2, at: 5000, samples: [lasting(2, 40, true)] }] }], { tracks: [VIDEO, SOUND] });
  assert.throws(() => atOnce(presentationSegmentSteps(piece, null, { from: 1, to: 1.04 })), /lacks required media/);
});

/** The leading pictures the run before made of the keyframe at 2 s, decoded from 1.84 s to 1.96 s. */
const madeBefore = () => atOnce(leadingPictureSteps(
  decodedPiece([{ shown: 2000, mark: 100 }, ...shownFrom(1880, 3, 101)]), { proofBearing: false }));
/** A run's first piece: its keyframe at 2 s, decoded at `at`, and two pictures after it. */
const ownPiece = (at, mark = 100) => decodedPiece([{ shown: 2000, mark }, ...shownFrom(2040, 2, 200)], { at });
const spliced = own => atOnce(presentationSegmentSteps(own, null, { from: 2, to: 2.12 }, { firstOfRun: true, leading: madeBefore() }));
const marksOf = piece => picturesOf(piece).map(picture => picture.bytes.readUInt32LE());

test("the run before's pictures are not taken where its keyframe is another one, or its decode clock reaches past what follows",
  { timeout: 60_000 }, () => {
    assert.deepEqual(marksOf(spliced(ownPiece(2000))), [100, 101, 102, 103, 200, 201]);
    assert.deepEqual(marksOf(spliced(ownPiece(2000, 999))), [999, 200, 201]);
    assert.deepEqual(marksOf(spliced(ownPiece(1800))), [100, 200, 201]);
  });

test("a picture taken from another run's decode clock lasts until the next one is decoded", { timeout: 60_000 }, () => {
  // The run's own pictures are decoded from 2.08 s, 0.12 s after the last of the run before.
  assert.deepEqual(picturesOf(spliced(ownPiece(2040))).map(picture => picture.duration), [40n, 40n, 40n, 120n, 40n, 40n]);
});

test("pictures of two sample descriptions are not rewritten into one fragment of a proved piece", { timeout: 60_000 }, () => {
  const piece = fragmentedPiece([
    { runs: [{ track: 1, at: 1000, description: 1, samples: [lasting(1, 40, true)] }] },
    { runs: [{ track: 1, at: 1040, description: 2, samples: [lasting(2, 40)] }] }
  ], { entries: 2 });
  assert.throws(() => atOnce(presentationSegmentSteps(piece, null, { from: 1, to: 1.08 }, { proofBearing: true })),
    /different sample descriptions/);
});

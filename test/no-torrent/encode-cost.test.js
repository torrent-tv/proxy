/**
 * @file What encoding costs this machine, asked of the object that owns it.
 *
 * The arithmetic itself is exercised end to end by `auto-quality-step` and
 * `quality-variants`, which go through the session manager. What is pinned here
 * is the seam the move created: this object is given the host's readings as a
 * QUESTION rather than a copy, and it holds what an encoder taught it.
 */

import test from "node:test";
import assert from "node:assert/strict";
import { EncodeCost } from "../../services/encode/quality/EncodeCost.js";
import { measureSpeed, startRunOn } from "./helpers/encode-run.js";
import { outputSpec } from "./helpers/output-spec.js";
import { runStateOf } from "../../services/encode/encode-run-state.js";
import { qualityStateOf } from "../../services/encode/quality/OutputQualityState.js";

/**
 * @param {object} [readings]
 * @returns {{ cost: EncodeCost, asked: () => number, host: { share: number } }}
 */
function costOn(readings = {}) {
  let asked = 0;
  const host = { share: 1 };
  const cost = new EncodeCost({
    outputs: {
      familyOf: (session) => readings.familyOf?.(session) ?? [],
      outputsOn: (address) => readings.outputsOn?.(address) ?? [],
      variantHeightOf: () => 0
    },
    host: () => {
      asked += 1;
      return {
        benchmark: readings.benchmark ?? null,
        decodeModel: null,
        contentionPenalties: readings.contentionPenalties ?? null,
        availability: { known: true, share: host.share }
      };
    },
    runningEncoders: () => readings.runningEncoders?.() ?? 0,
    encodersRunningNow: () => 0,
    torrentCostSecFor: () => 0,
    runsFor: (session) => [...(session.runs ?? [])],
    stateFor: (session) => runStateOf(session.runs)
  });
  return { cost, asked: () => asked, host };
}

/**
 * A session with one run going, of the kind this file measures.
 *
 * @param {{ audioOnly?: boolean, transcodeVideo?: boolean, audioSourceTrackIndex?: number, key?: string }} [what]
 * @returns {object}
 */
function sessionProducing(what = {}) {
  const session = {
    id: "1111111122223333",
    state: "ready",
    spec: outputSpec({
      audioOnly: what.audioOnly === true,
      transcodeVideo: what.transcodeVideo === true,
      audioSourceTrackIndex: what.audioSourceTrackIndex ?? 0
    }),
    file: { key: what.key ?? "torrent:abc:0", name: "film.mkv" },
    output: { encodeWidth: 0, encodeHeight: 0, outputFps: 25, softwarePreset: null },
    clock: { at: 1000 },
    runs: new Set()
  };
  startRunOn(session, { from: 0, clock: session.clock });
  return session;
}

/**
 * The session's run measures its speed, and is learned from as the product
 * learns: once the run has a reading.
 *
 * @param {EncodeCost} cost
 * @param {object} session
 * @param {number} speedX - Seconds of film produced per second of the run's own work.
 * @param {number} [waitedMs] - How long the run's input waits for the swarm
 *   between two closed pieces.
 * @returns {Promise<void>}
 */
async function watchItRun(cost, session, speedX, waitedMs = 0) {
  const run = [...session.runs][0];
  measureSpeed(run, speedX, session.clock, waitedMs);
  await cost.learnFrom(session, run);
}

test("the host is asked at the moment of the question, not when this was built", () => {
  // The share of the machine that is free is re-read every few seconds. Copied
  // into this object when it was made, every later rung would be priced against
  // a machine that has gone.
  const { cost, asked, host } = costOn();
  assert.equal(asked(), 0, "nothing is read until something is asked");

  cost.sustainableHeights({ heights: [1080], sourceWidth: 1920, sourceHeight: 1080, fps: 24, source: null, transcodeVideo: true, ownHeight: 0 });
  const first = asked();
  assert.ok(first > 0);

  host.share = 0.1;
  cost.sustainableHeights({ heights: [1080], sourceWidth: 1920, sourceHeight: 1080, fps: 24, source: null, transcodeVideo: true, ownHeight: 0 });
  assert.ok(asked() > first, "and read again on the next question");
});

test("with no benchmark to judge by, every height offered is kept", () => {
  // Nothing measured is not the same as nothing possible. Refusing here would
  // hide the whole ladder on a host whose startup measurement failed.
  const { cost } = costOn({ benchmark: null });
  const kept = cost.sustainableHeights({
    heights: [1080, 720, 480],
    sourceWidth: 1920,
    sourceHeight: 1080,
    fps: 24,
    source: null,
    transcodeVideo: true,
    ownHeight: 0
  });
  assert.deepEqual(kept, [1080, 720, 480]);
});

test("a rung measured below realtime is withdrawn, and a copied source height is not", () => {
  const { cost } = costOn({ benchmark: null });
  const kept = cost.sustainableHeights({
    heights: [1080, 480],
    sourceWidth: 1920,
    sourceHeight: 1080,
    fps: 24,
    source: null,
    // The base copies its picture, so the source height costs no encoder.
    transcodeVideo: false,
    ownHeight: 1080,
    measuredHeights: new Map([[480, 0.4]])
  });
  assert.deepEqual(kept, [1080], "the copy stays; the rung seen failing does not");
});

test("what an encoder taught this host is learned here, and held here", () => {
  // The three that learn were methods of the session manager, writing into maps
  // this object owned — one keeper, a different author, and the maps public for
  // it. Nothing outside can write a price now, and nothing outside needs to.
  const { cost } = costOn();

  assert.equal(typeof cost.learnFrom, "function");
  assert.equal(cost.copyCost, undefined, "the store is not the surface");
  assert.equal(cost.decodeCostFor("torrent:abc:0"), null, "and nothing is known until an encoder says so");
});

test("a copy is priced from what it was seen doing", async () => {
  const { cost } = costOn();
  const session = sessionProducing({ transcodeVideo: false });

  await watchItRun(cost, session, 8);

  assert.equal(cost.copyVersionFor("torrent:abc:0"), 1, "the price is published, so every offer recomputes");
  assert.equal(
    qualityStateOf(session).lastAloneSpeed.toFixed(2),
    "8.00",
    "and what it did with the machine to itself is on the session, which withdraws a step seen failing"
  );
});

test("the time a run's input waited for the swarm is not in the price of this host", async () => {
  // Field 2026-10-01: a copy waited 32.93 s and 43.91 s for two pieces and read
  // 0.21x over the clock. Over its own working time it is the machine's speed.
  const { cost } = costOn();
  const session = sessionProducing({ transcodeVideo: false });

  await watchItRun(cost, session, 8, 9_000);

  assert.equal(qualityStateOf(session).lastAloneSpeed, 8, "the speed is the run's own, not the swarm's");
  assert.equal(cost.copyVersionFor("torrent:abc:0"), 1, "and it is filed as what copying costs here");
});

test("a reading is filed as if alone on a quiet machine, so what the machine left it is taken off once", async () => {
  // A speed read while the proxy and everything else took part of the machine
  // already contains that. Every prediction multiplies by what is left, so a
  // reading filed as it stands lost the proxy's draw twice (torrent-tv/meta#178).
  const { cost, host } = costOn();
  const session = sessionProducing({ transcodeVideo: false });
  host.share = 0.6;

  await watchItRun(cost, session, 1.2);

  assert.ok(Math.abs(qualityStateOf(session).lastAloneSpeed - 2) < 1e-9, "filed as 1.2 / 0.6");
  assert.ok(Math.abs(cost.projectedSpeedOf(session) - 1.2) < 1e-9, "predicted at the same load, it is the reading");
  host.share = 0.9;
  assert.ok(Math.abs(cost.projectedSpeedOf(session) - 1.8) < 1e-9, "and with more of the machine left, more");
});

test("a picture's reading taken beside another encoder is not filed", async () => {
  // It contains that other encoder's work, and the budget ADDS the same work
  // again when it predicts — so the price is counted twice and grows with every
  // reading. Measured in the field 2026-08-15: copying, whose truth is 7.9x, was
  // learned as 2.03x, and the quality menu collapsed to one height.
  const { cost } = costOn({ runningEncoders: () => 2 });
  const session = sessionProducing({ transcodeVideo: false });

  await watchItRun(cost, session, 8);

  assert.equal(cost.copyVersionFor("torrent:abc:0"), 0);
});

test("a run that has measured nothing teaches nothing", async () => {
  const { cost } = costOn();
  const session = sessionProducing({ transcodeVideo: false });
  const run = [...session.runs][0];

  await cost.learnFrom(session, run);

  assert.equal(run.speedReading, null, "a speed needs two closed pieces of one run");
  assert.equal(cost.copyVersionFor("torrent:abc:0"), 0);
});

test("a restarted run starts its own reckoning, so a seek is never read as speed", async () => {
  // Twenty minutes of film against five seconds of work is a seek, and filed as
  // a price it admits every step there is. The reading belongs to the run that
  // made it, so a new run at another place has none until its own pieces close.
  const { cost } = costOn();
  const session = sessionProducing({ transcodeVideo: false });
  session.runs = new Set();
  const moved = startRunOn(session, { from: 300, clock: session.clock });

  await cost.learnFrom(session, moved);

  assert.equal(cost.copyVersionFor("torrent:abc:0"), 0);
});

test("two soundtracks of one file are priced apart", async () => {
  // The key names the TRACK, not the file. A dub and the original run at
  // different speeds — different codecs, different channel counts — and one key
  // for both files each over the other's readings.
  const { cost } = costOn();
  const first = sessionProducing({ audioOnly: true });
  const second = sessionProducing({ audioOnly: true, audioSourceTrackIndex: 1 });

  await watchItRun(cost, first, 40);

  assert.equal(cost.audioVersionFor(first), 1);
  assert.equal(cost.audioVersionFor(second), 0, "the other track has been told nothing about itself");
});

test("a soundtrack's own share is what is left after everything else running is paid for", async () => {
  // A rendition runs for exactly as long as the picture it accompanies, so
  // "alone" is a state it is never in and the price stayed unmeasured for ever.
  // Its share is recovered by subtracting what the machine is already known to
  // be spending — which is only possible once that other work HAS a price.
  const picture = sessionProducing({ transcodeVideo: false });
  const sound = sessionProducing({ audioOnly: true });
  let running = 1;
  const { cost } = costOn({
    runningEncoders: () => running,
    familyOf: () => [picture, sound]
  });

  // The picture alone first, so copying has a price: 8x, i.e. 0.125 s/s.
  await watchItRun(cost, picture, 8);
  assert.equal(cost.copyVersionFor("torrent:abc:0"), 1);

  // Now the pair. The reading off the soundtrack contains both, at 4x — 0.25 s/s
  // together — so the sound's own share is 0.25 − 0.125 = 0.125 s/s.
  running = 2;
  await watchItRun(cost, sound, 4);

  assert.equal(cost.audioVersionFor(sound), 1, "the soundtrack has a price at last");
  // What was filed, read back the way the product reads it: the sum of what
  // everything OTHER than the picture is costing. Charged the whole reading
  // instead of its own share, a soundtrack is priced at twice the truth and
  // refuses quality steps the host could hold.
  running = 1;
  assert.equal(
    cost.pricedConcurrentCost(picture).toFixed(3),
    "0.125",
    "0.25 s/s together, less the 0.125 s/s the copy was already known to cost"
  );
});

test("nothing is attributed to a soundtrack while something running has no price", async () => {
  const picture = sessionProducing({ transcodeVideo: true });
  const sound = sessionProducing({ audioOnly: true });
  const { cost } = costOn({
    runningEncoders: () => 2,
    // A re-encoded picture with no benchmark to price it by and no speed of its
    // own: unpriced work, which would otherwise land in the soundtrack's account
    // and refuse quality steps on it.
    familyOf: () => [picture, sound]
  });

  await watchItRun(cost, sound, 4);

  assert.equal(cost.audioVersionFor(sound), 0);
});

/**
 * The picture priced 0.5 s/s (read alone at 2x), then a soundtrack read beside it by two running encoders.
 *
 * @param {{ penalties?: Map<number, number> | null }} [what]
 */
async function pictureThenSoundtrackBeside({ penalties = null } = {}) {
  const picture = sessionProducing({ transcodeVideo: false });
  const sound = sessionProducing({ audioOnly: true });
  let running = 1;
  const { cost } = costOn({
    runningEncoders: () => running,
    familyOf: () => [picture, sound],
    contentionPenalties: penalties,
    outputsOn: address => address === "video" ? [picture] : address === "audio" ? [sound] : []
  });
  await watchItRun(cost, picture, 2);
  running = 2;
  return { cost, picture, sound, beside: speedX => watchItRun(cost, sound, speedX) };
}

test("a soundtrack read beside the picture is priced with the penalty taken off: 1 / (1.28 x 1.25) less the picture's 0.5 is 0.125", async () => {
  // The reading already contains what one other encoder costs it; the picture's cost is added again by
  // the budget, and the penalty it adds is the one the reading was taken under (torrent-tv/meta#257).
  const { cost, beside } = await pictureThenSoundtrackBeside({ penalties: new Map([[1, 1.25]]) });
  assert.equal(cost.loadOfOutput("video").costSec, 0.5);
  await beside(1.28);
  assert.ok(Math.abs(cost.loadOfOutput("audio").costSec - 0.125) < 1e-9, `${cost.loadOfOutput("audio").costSec} against 0.125`);
});

test("a soundtrack read beside the picture where no penalty was measured is priced with penalty 1: 1 / 1.28 less 0.5", async () => {
  const { cost, beside } = await pictureThenSoundtrackBeside();
  await beside(1.28);
  assert.ok(Math.abs(cost.loadOfOutput("audio").costSec - (1 / 1.28 - 0.5)) < 1e-9,
    `${cost.loadOfOutput("audio").costSec} against ${1 / 1.28 - 0.5}`);
});

test("a soundtrack's reading beside the picture is not kept as its speed alone", async () => {
  const { sound, beside } = await pictureThenSoundtrackBeside({ penalties: new Map([[1, 1.25]]) });
  await beside(1.28);
  assert.equal(qualityStateOf(sound).lastAloneSpeed > 0, false, "a speed read beside another encoder is not an alone speed");
});

test("a soundtrack read alone keeps that speed as its speed alone", async () => {
  const { cost } = costOn();
  const sound = sessionProducing({ audioOnly: true });
  await watchItRun(cost, sound, 40);
  assert.equal(qualityStateOf(sound).lastAloneSpeed, 40);
});

test("an output priced by no reading is priced for the forecast at the most its readings beside others allow", async () => {
  // Two views of one output, read beside another encoder at 8x and 4x: the dearer of the two, with nothing taken off.
  const sessions = [];
  let running = 2;
  const { cost } = costOn({ runningEncoders: () => running, outputsOn: () => sessions });
  assert.equal(cost.costAtMostOf("output"), null, "nothing was read");
  for (const speed of [8, 4]) {
    const session = sessionProducing({ transcodeVideo: false });
    sessions.push(session);
    await watchItRun(cost, session, speed);
  }
  assert.equal(cost.loadOfOutput("output")?.costSec ?? null, null, "no offer or admission is judged by it");
  assert.equal(cost.costAtMostOf("output"), 0.25);
  running = 1;
  const alone = sessionProducing({ transcodeVideo: false });
  sessions.push(alone);
  await watchItRun(cost, alone, 10);
  assert.equal(cost.costAtMostOf("output"), cost.loadOfOutput("output").costSec, "its own price once it has one");
});

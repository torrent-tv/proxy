/**
 * @file The subtitle plan is kept only once it has been read; a plan whose read finishes later serves the same pass; and
 * lines the container takes back are held no more (torrent-tv/meta#574, AC 4.1).
 *
 * Fakes only: a stand-in container and a held file of plain functions.
 */

import test from "node:test";
import assert from "node:assert/strict";

import { forgetSubtitles, warmSubtitleCues } from "../../services/media/SubtitleCues.js";
import { BytesUnavailable } from "../../services/media/container/unavailable.js";
import { assertLinear } from "./helpers/matroska-growth.js";

const PLAN = {
  tracks: [{ trackNumber: 2, declaredIndex: 0, codecId: "S_TEXT/UTF8", language: "eng", languageSource: "default", clusterPositions: [] }],
  declared: [],
  secondsPerTick: 0.001,
  segmentDataOffset: 0
};

function heldFile(sourceKey, container) {
  return {
    sourceKey,
    fileIndex: 0,
    name: "film.mkv",
    length: 1000,
    container: async () => container(),
    heldRanges: async () => [[0, 999]],
    readHeld: async () => Buffer.alloc(0)
  };
}

/** The texts a pass returned, per track, in order of time. */
const textsOf = (pass) => pass.map(({ rawCues }) => [...rawCues].sort((one, other) => one.startSeconds - other.startSeconds).map(({ text }) => text));
const LINE = { startSeconds: 1, endSeconds: 2, text: "line", source: 77 };

test("a plan whose bytes have not arrived is not kept; the next pass reads it (AC 4.1)", async () => {
  const sourceKey = "p".repeat(40);
  forgetSubtitles(sourceKey);
  let here = false;
  const container = () => {
    if (!here) {
      throw new BytesUnavailable(900, 999, 0);
    }
    return { readSubtitlePlan: async () => PLAN, readHeldCues: async () => ({ found: new Map([[2, [LINE]]]), covered: 1, indexed: 1, withdrawn: [] }) };
  };
  try {
    assert.deepEqual(await warmSubtitleCues(heldFile(sourceKey, container)), []);
    here = true;
    const [{ track, rawCues }] = await warmSubtitleCues(heldFile(sourceKey, container));
    assert.deepEqual([track.trackNumber, track.language, track.languageSource, rawCues.length], [2, "eng", "default", 1]);
  } finally {
    forgetSubtitles(sourceKey);
  }
});

test("a plan read that finishes later serves the pass that asked, with no further arrival (AC 4.1)", async () => {
  const sourceKey = "q".repeat(40);
  forgetSubtitles(sourceKey);
  let release;
  const arrived = new Promise((resolve) => { release = resolve; });
  const container = {
    readSubtitlePlan: async () => { await arrived; return PLAN; },
    readHeldCues: async () => ({ found: new Map([[2, [LINE]]]), covered: 1, indexed: 1, withdrawn: [] })
  };
  try {
    const pass = warmSubtitleCues(heldFile(sourceKey, () => container));
    release();
    assert.deepEqual(textsOf(await pass), [["line"]]);
  } finally {
    forgetSubtitles(sourceKey);
  }
});

/**
 * A stand-in container whose first walk finds `cues` and whose next ones withdraw what `withdrawals` lists, one list a
 * walk.
 */
function withdrawing(cues, ...withdrawals) {
  let walks = 0;
  return {
    readSubtitlePlan: async () => PLAN,
    readHeldCues: async () => {
      walks += 1;
      return walks === 1
        ? { found: new Map([[2, cues]]), covered: 1, indexed: 1, withdrawn: [] }
        : { found: new Map(), covered: 1, indexed: 1, withdrawn: withdrawals[walks - 2] ?? [] };
    }
  };
}

test("the lines read from the positions the container takes back are held no more, and the others are (AC 4.1)", async () => {
  const sourceKey = "s".repeat(40);
  forgetSubtitles(sourceKey);
  const cue = (startSeconds, source, text) => ({ startSeconds, endSeconds: startSeconds + 1, text, source });
  const container = withdrawing([cue(5, 10, "a"), cue(1, 50, "b"), cue(3, 30, "c"), cue(2, 10, "d"), cue(4, 50, "e")], [70], [50, 70], [10]);
  try {
    const passes = [];
    for (let pass = 0; pass < 4; pass += 1) passes.push(textsOf(await warmSubtitleCues(heldFile(sourceKey, () => container))));
    assert.deepEqual(passes, [[["b", "d", "c", "e", "a"]], [], [["d", "c", "a"]], [["c"]]], "a position without lines changes nothing");
  } finally {
    forgetSubtitles(sourceKey);
  }
});

test("sixteen times as many positions withdrawn of sixteen times as many cues take less than 64 times as long (AC 4.1)", async () => {
  let run = 0;
  await assertLinear(1500, async (count) => {
    const cues = Array.from({ length: count }, (_, place) => ({ startSeconds: place, endSeconds: place + 1, text: "line", source: place + 1 }));
    const positions = cues.map((one) => one.source);
    return async () => {
      run += 1;
      const sourceKey = `take-back-${run}`;
      const container = withdrawing(cues, positions);
      const source = heldFile(sourceKey, () => container);
      await warmSubtitleCues(source);
      return async () => {
        assert.deepEqual(textsOf(await warmSubtitleCues(source)), [[]]);
        forgetSubtitles(sourceKey);
      };
    };
  });
});

test("a file forgotten while a pass reads its plan still gives that pass its lines, and the next pass reads the file anew (AC 4.1)", async () => {
  const sourceKey = "u".repeat(40);
  forgetSubtitles(sourceKey);
  let plans = 0;
  const source = heldFile(sourceKey, () => ({
    readSubtitlePlan: async () => {
      plans += 1;
      if (plans === 1) forgetSubtitles(sourceKey);
      return PLAN;
    },
    readHeldCues: async () => ({ found: new Map([[2, [LINE]]]), covered: 1, indexed: 1, withdrawn: [] })
  }));
  try {
    assert.deepEqual(textsOf(await warmSubtitleCues(source)), [["line"]], "whether they are kept is for who gets them");
    assert.equal(plans, 1);
    assert.deepEqual(textsOf(await warmSubtitleCues(source)), [["line"]]);
    assert.equal(plans, 2);
  } finally {
    forgetSubtitles(sourceKey);
  }
});

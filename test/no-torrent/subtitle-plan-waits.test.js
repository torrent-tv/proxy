/**
 * @file The subtitle plan is kept only once it has been read; a plan whose
 * read finishes later serves the same pass; and cues the container takes back
 * leave by the numbers they were sent under.
 *
 * Fakes only: a stand-in container and a held file of plain functions.
 */

import test from "node:test";
import assert from "node:assert/strict";

import { cuesHeldFor, forgetSubtitles, subtitleTracksOf, warmSubtitleCues } from "../../services/media/SubtitleCues.js";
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

test("a plan whose bytes have not arrived is not kept; the next ask reads it", async () => {
  const sourceKey = "p".repeat(40);
  forgetSubtitles(sourceKey);
  let here = false;
  const container = () => {
    if (!here) {
      throw new BytesUnavailable(900, 999, 0);
    }
    return { readSubtitlePlan: async () => PLAN, readHeldCues: async () => ({ found: new Map(), covered: 0, indexed: 0, withdrawn: [] }) };
  };
  try {
    assert.deepEqual(await subtitleTracksOf(heldFile(sourceKey, container)), []);
    here = true;
    const tracks = await subtitleTracksOf(heldFile(sourceKey, container));
    assert.deepEqual(tracks.map((track) => [track.trackNumber, track.language, track.languageSource]), [[2, "eng", "default"]]);
  } finally {
    forgetSubtitles(sourceKey);
  }
});

test("a plan read that finishes later serves the pass that asked, with no further arrival", async () => {
  const sourceKey = "q".repeat(40);
  forgetSubtitles(sourceKey);
  let release;
  let walks = 0;
  const arrived = new Promise((resolve) => {
    release = resolve;
  });
  const container = {
    readSubtitlePlan: async () => {
      await arrived;
      return PLAN;
    },
    // A cluster is read once: the first pass finds the line, later ones nothing.
    readHeldCues: async () => {
      walks += 1;
      return {
        found: walks === 1 ? new Map([[2, [{ startSeconds: 1, endSeconds: 2, text: "line", source: 77 }]]]) : new Map(),
        covered: 1,
        indexed: 1,
        withdrawn: []
      };
    }
  };
  try {
    // The file is one somebody asked about: a browser's seed is under way.
    const seed = cuesHeldFor(heldFile(sourceKey, () => container), 2);
    const warm = warmSubtitleCues(heldFile(sourceKey, () => container));
    release();
    await seed;
    const entries = await warm;
    assert.equal(entries.length, 1, "the one pass pushed what the plan led to");
    assert.deepEqual(entries[0].cues.map((cue) => [cue.text, cue.seq]), [["line", 1]]);
  } finally {
    forgetSubtitles(sourceKey);
  }
});

test("cues read from a position the container withdraws are taken back by their numbers", async () => {
  const sourceKey = "r".repeat(40);
  forgetSubtitles(sourceKey);
  let passNumber = 0;
  const container = {
    readSubtitlePlan: async () => PLAN,
    readHeldCues: async () => {
      passNumber += 1;
      return passNumber === 1
        ? {
            found: new Map([[2, [
              { startSeconds: 1, endSeconds: 2, text: "real", source: 10 },
              { startSeconds: 3, endSeconds: 4, text: "false", source: 50 }
            ]]]),
            covered: 2,
            indexed: 2,
            withdrawn: []
          }
        : { found: new Map(), covered: 1, indexed: 1, withdrawn: [50] };
    }
  };
  try {
    await subtitleTracksOf(heldFile(sourceKey, () => container));
    const first = await warmSubtitleCues(heldFile(sourceKey, () => container));
    assert.deepEqual(first[0].cues.map((cue) => [cue.text, cue.seq]), [["real", 1], ["false", 2]]);
    const second = await warmSubtitleCues(heldFile(sourceKey, () => container));
    assert.deepEqual(second[0].withdrawn, [2], "the false cue is named by the number it was sent under");
    assert.deepEqual(second[0].cues, []);
    const held = await cuesHeldFor(heldFile(sourceKey, () => container), 2);
    assert.deepEqual(held.cues.map((cue) => cue.text), ["real"], "and it is gone from what is held");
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
        : { found: new Map(), covered: 0, indexed: 0, withdrawn: withdrawals[walks - 2] ?? [] };
    }
  };
}

test("the numbers taken back are listed position by position, and for each in the order the cues are shown", async () => {
  const sourceKey = "s".repeat(40);
  forgetSubtitles(sourceKey);
  const cue = (startSeconds, source, text) => ({ startSeconds, endSeconds: startSeconds + 1, text, source });
  // Numbered 1 to 5 as found; shown in the order b, d, c, e, a.
  const container = withdrawing(
    [cue(5, 10, "a"), cue(1, 50, "b"), cue(3, 30, "c"), cue(2, 10, "d"), cue(4, 50, "e")],
    [50, 10, 70]
  );
  try {
    await subtitleTracksOf(heldFile(sourceKey, () => container));
    await warmSubtitleCues(heldFile(sourceKey, () => container));
    const entries = await warmSubtitleCues(heldFile(sourceKey, () => container));
    assert.deepEqual(entries[0].withdrawn, [2, 5, 4, 1]);
    const held = await cuesHeldFor(heldFile(sourceKey, () => container), 2);
    assert.deepEqual(held.cues.map((one) => [one.text, one.seq]), [["c", 3]]);
  } finally {
    forgetSubtitles(sourceKey);
  }
});

test("sixteen times as many positions withdrawn of sixteen times as many cues take less than 64 times as long", async () => {
  let run = 0;
  await assertLinear(1500, async (count) => {
    const cues = Array.from({ length: count }, (_, place) => ({ startSeconds: place, endSeconds: place + 1, text: "line", source: place + 1 }));
    const positions = cues.map((one) => one.source);
    return async () => {
      run += 1;
      const sourceKey = `take-back-${run}`;
      const container = withdrawing(cues, positions);
      const source = heldFile(sourceKey, () => container);
      await subtitleTracksOf(source);
      await cuesHeldFor(source, 2);
      return async () => {
        const held = await cuesHeldFor(source, 2);
        assert.equal(held.cues.length, 0);
        forgetSubtitles(sourceKey);
      };
    };
  });
});

test("numbers taken back by walks no push has read yet are all listed by the next push", async () => {
  const sourceKey = "t".repeat(40);
  forgetSubtitles(sourceKey);
  const cue = (startSeconds, source, text) => ({ startSeconds, endSeconds: startSeconds + 1, text, source });
  const container = withdrawing([cue(5, 10, "a"), cue(1, 50, "b"), cue(3, 30, "c")], [50], [10]);
  const source = heldFile(sourceKey, () => container);
  try {
    await subtitleTracksOf(source);
    await warmSubtitleCues(source);
    await cuesHeldFor(source, 2);
    await cuesHeldFor(source, 2);
    const entries = await warmSubtitleCues(source);
    assert.deepEqual(entries[0].withdrawn, [2, 1]);
  } finally {
    forgetSubtitles(sourceKey);
  }
});

/**
 * A source whose file is forgotten while its plan is read, after a first ask that found the plan's bytes not there; and
 * how often the plan was read since.
 */
async function forgottenDuringPlan(sourceKey) {
  let asked = false;
  let reads = 0;
  const container = () => {
    if (!asked) {
      asked = true;
      throw new BytesUnavailable(900, 999, 0);
    }
    return {
      readSubtitlePlan: async () => {
        reads += 1;
        forgetSubtitles(sourceKey);
        return PLAN;
      },
      readHeldCues: async () => ({
        found: new Map([[2, [{ startSeconds: 1, endSeconds: 2, text: "line", source: 77 }]]]), covered: 1, indexed: 1, withdrawn: []
      })
    };
  };
  const source = heldFile(sourceKey, container);
  await subtitleTracksOf(source);
  return { source, planReads: () => reads };
}

test("a file forgotten while the warm pass reads its plan still gives that pass its cues, and none to a later one", async () => {
  const { source, planReads } = await forgottenDuringPlan("u".repeat(40));
  const entries = await warmSubtitleCues(source);
  assert.deepEqual(entries.map(({ cues }) => cues.map(({ text, seq }) => [text, seq])), [[["line", 1]]]);
  assert.equal(planReads(), 1);
  assert.deepEqual(await warmSubtitleCues(source), [], "nobody has asked about the file since it was forgotten");
});

test("a file forgotten while a viewer's ask reads its plan still answers that ask with its cues", async () => {
  const { source, planReads } = await forgottenDuringPlan("v".repeat(40));
  const held = await cuesHeldFor(source, 2);
  assert.deepEqual([held.cues.map(({ text }) => text), held.coveredClusters, held.indexedClusters, held.track], [["line"], 1, 1, PLAN.tracks[0]]);
  assert.equal(planReads(), 1);
  assert.deepEqual(await warmSubtitleCues(source), [], "nobody has asked about the file since it was forgotten");
});

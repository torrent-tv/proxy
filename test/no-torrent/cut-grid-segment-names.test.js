/**
 * @file A film has no more pieces than there are segment names, and a film the
 * names are enough for is cut as before (torrent-tv/meta#588, OpenSpec change
 * `stated-duration`, section 3).
 *
 * The grids are arithmetic on plain numbers. The longest film is cut in a
 * process of its own with a small heap, so that a list that follows the stated
 * length ends that process and not the test run. The two outputs are opened as
 * production wires them, with no encoder run and no torrent.
 */

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import test from "node:test";

import { computeCutGrid } from "../../services/encode/output/cut-grid.js";
import { SEGMENT_FORMAT_IDS, resolveSegmentFormat } from "../../services/encode/segment-formats/index.js";
import { demandOfPath } from "../../services/viewer/request-demand.js";
import { logger } from "../../utils/logger.js";
import { managerWithOwnStore } from "./helpers/manager.js";

/** A segment name holds five digits. */
const NAMES = 100_000;
const SEGMENT_SECONDS = 4;
const piecesOf = (grid) => grid.boundaries.length - 1;

/**
 * The grid by the previous rule, with no limit on the number of pieces: the cuts are multiples of the step, or the
 * keyframes at least a step, less 0.05 s, after the cut before them and more than a step before the end.
 */
function previousGrid({ useKeyframeGrid, durationSeconds, segDur, keyframeTimes = [], startTime = 0 }) {
  if (!useKeyframeGrid || keyframeTimes.length === 0) {
    const boundaries = [];
    for (let at = 0; at < durationSeconds - 0.001; at += segDur) boundaries.push(Number(at.toFixed(6)));
    boundaries.push(durationSeconds);
    return { boundaries, sourceTimes: [...boundaries] };
  }
  const boundaries = [0];
  const sourceTimes = [startTime];
  for (const source of [...keyframeTimes].sort((left, right) => left - right)) {
    const published = source - startTime;
    if (published < -0.001 || published >= durationSeconds - segDur || published < boundaries.at(-1) + segDur - 0.05) continue;
    boundaries.push(Number(published.toFixed(6)));
    sourceTimes.push(source);
  }
  return { boundaries: [...boundaries, durationSeconds], sourceTimes: [...sourceTimes, durationSeconds + startTime] };
}

/** Compares two grids cut by cut, so that a difference in a long one is named by its place and not printed whole. */
function assertSameGrid(actual, expected, film = "the film") {
  for (const clock of ["boundaries", "sourceTimes"]) {
    assert.equal(actual[clock].length, expected[clock].length, `${film}: how many ${clock}`);
    const at = actual[clock].findIndex((time, index) => time !== expected[clock][index]);
    assert.equal(actual[clock][at], expected[clock][at], `${film}: ${clock}[${at}]`);
  }
}

const uniform = (durationSeconds) => computeCutGrid({ useKeyframeGrid: false, durationSeconds, segDur: SEGMENT_SECONDS, maxSegments: NAMES });

test("a film of 400 000 s has 100 000 pieces of 4 s", () => {
  const grid = uniform(400_000);
  assert.equal(piecesOf(grid), NAMES);
  assert.equal(grid.boundaries[1], 4);
});

test("a grid asked for with no number of names has no limit", () => {
  assert.equal(piecesOf(computeCutGrid({ useKeyframeGrid: false, durationSeconds: 400_001, segDur: SEGMENT_SECONDS })), NAMES + 1);
});

test("a segment length that is not above 0 is read as 4 s", () => {
  assertSameGrid(computeCutGrid({ useKeyframeGrid: false, durationSeconds: 42, segDur: 0, maxSegments: NAMES }),
    previousGrid({ useKeyframeGrid: false, durationSeconds: 42, segDur: 4 }));
});

for (const { name, durationSeconds, pieces, step } of [
  { name: "one second longer than 400 000 s", durationSeconds: 400_001, pieces: 50_001, step: 8 },
  { name: "of seven days", durationSeconds: 604_800, pieces: 75_600, step: 8 },
  { name: "of the largest 32-bit number of milliseconds", durationSeconds: 4_294_967.295, pieces: 97_613, step: 44 }
]) {
  test(`a film ${name} has ${pieces} pieces of ${step} s`, () => {
    const grid = uniform(durationSeconds);
    assert.equal(piecesOf(grid), pieces);
    assertSameGrid(grid, previousGrid({ useKeyframeGrid: false, durationSeconds, segDur: step }));
  });
}

test("a film of 2^53 microseconds has 100 000 pieces", () => {
  const module = new URL("../../services/encode/output/cut-grid.js", import.meta.url).href;
  const script = `import { computeCutGrid } from ${JSON.stringify(module)};
    const { boundaries } = computeCutGrid({ useKeyframeGrid: false, durationSeconds: 2 ** 53 / 1e6, segDur: 4, maxSegments: ${NAMES} });
    process.stdout.write(JSON.stringify([boundaries.length - 1, boundaries[1], boundaries.at(-1)]));`;
  const run = spawnSync(process.execPath, ["--max-old-space-size=64", "--input-type=module", "--eval", script],
    { encoding: "utf8", timeout: 30_000, killSignal: "SIGKILL" });
  assert.equal(run.status, 0, `the grid did not fit in 64 MB: ${run.signal ?? run.status}`);
  assert.deepEqual(JSON.parse(run.stdout), [NAMES, 90_072, 2 ** 53 / 1e6]);
});

/** Keyframes `apart` seconds from each other, from 0 to the end of the film. */
const keyframesEvery = (apart, durationSeconds) =>
  Array.from({ length: Math.ceil(durationSeconds / apart) }, (_, at) => Number((at * apart).toFixed(3)));

const keyframed = ({ apart, durationSeconds, maxSegments }) => ({ useKeyframeGrid: true, durationSeconds, segDur: SEGMENT_SECONDS,
  keyframeTimes: keyframesEvery(apart, durationSeconds), startTime: 0, maxSegments });

test("keyframes 3.96 s apart that make 100 000 pieces are all cuts", () => {
  const film = keyframed({ apart: 3.96, durationSeconds: 396_002, maxSegments: NAMES });
  const grid = computeCutGrid(film);
  assert.equal(piecesOf(grid), NAMES);
  assertSameGrid(grid, previousGrid(film));
});

test("keyframes 3.96 s apart that would make 100 001 pieces are cut at 8 s", () => {
  const film = keyframed({ apart: 3.96, durationSeconds: 396_006, maxSegments: NAMES });
  assert.equal(piecesOf(previousGrid(film)), NAMES + 1);
  const grid = computeCutGrid(film);
  assert.ok(piecesOf(grid) <= NAMES, `${piecesOf(grid)} pieces`);
  assertSameGrid(grid, previousGrid({ ...film, segDur: 8 }));
});

test("keyframes 7.96 s apart that make too many pieces of 8 s are cut at 12 s", () => {
  const film = keyframed({ apart: 7.96, durationSeconds: 7990, maxSegments: 1000 });
  assert.equal(piecesOf(previousGrid({ ...film, segDur: 8 })), 1003);
  assertSameGrid(computeCutGrid(film), previousGrid({ ...film, segDur: 12 }));
});

/** A generator of the same numbers on every run. */
function numbers(seed) {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 2 ** 32;
  };
}

/** A film of up to `longest` seconds: its keyframes near a step apart, further apart or absent, and its start. */
function generatedFilm(random, longest) {
  const durationSeconds = Number((2 ** (random() * Math.log2(longest))).toFixed(3));
  const startTime = random() < 0.5 ? 0 : Number((random() * 10 - 2).toFixed(3));
  const segDur = [2, 4, 6][Math.floor(random() * 3)];
  const apart = random() < 0.5 ? segDur * 0.98 : segDur * (0.2 + random() * 3);
  const keyframeTimes = [];
  if (random() < 0.8) {
    for (let at = 0; at < durationSeconds; at += random() < 0.5 ? apart : apart * (0.99 + random() * 0.1)) keyframeTimes.push(Number((startTime + at).toFixed(6)));
  }
  return { useKeyframeGrid: random() < 0.7, durationSeconds, segDur, keyframeTimes, startTime };
}

/** A film just within the names at `steps` steps a piece, whose keyframes stand 0.04 s closer than that. */
function filmOfCloseKeyframes(random, maxSegments) {
  const segDur = [2, 4, 6][Math.floor(random() * 3)];
  const step = segDur * (1 + Math.floor(random() * 3));
  const durationSeconds = step * maxSegments - Math.floor(random() * 10);
  return { useKeyframeGrid: true, durationSeconds, segDur, keyframeTimes: keyframesEvery(step - 0.04, durationSeconds), startTime: 0 };
}

test("generated films of up to 390 000 s are cut as by the previous rule", () => {
  const random = numbers(588);
  const reached = { keyframe: 0, uniform: 0, started: 0, long: 0 };
  for (let at = 0; at < 2000; at += 1) {
    const film = { ...generatedFilm(random, 390_000), segDur: SEGMENT_SECONDS };
    assertSameGrid(computeCutGrid({ ...film, maxSegments: NAMES }), previousGrid(film), `film ${at}`);
    reached[film.useKeyframeGrid && film.keyframeTimes.length > 0 ? "keyframe" : "uniform"] += 1;
    if (film.startTime !== 0) reached.started += 1;
    if (film.durationSeconds > 100_000) reached.long += 1;
  }
  for (const [shape, count] of Object.entries(reached)) assert.ok(count > 0, `no generated film was ${shape}`);
});

test("generated films are cut at the whole number of steps their length needs for the names, or at the next one", () => {
  const random = numbers(589);
  const reached = { one: 0, more: 0, next: 0 };
  for (let at = 0; at < 3000; at += 1) {
    const maxSegments = 20 + Math.floor(random() * 300);
    const film = at % 4 === 0 ? filmOfCloseKeyframes(random, maxSegments) : generatedFilm(random, 20_000);
    const steps = Math.max(1, Math.ceil(film.durationSeconds / (film.segDur * maxSegments)));
    let expected = previousGrid({ ...film, segDur: film.segDur * steps });
    if (piecesOf(expected) > maxSegments) {
      expected = previousGrid({ ...film, segDur: film.segDur * (steps + 1) });
      reached.next += 1;
    } else reached[steps === 1 ? "one" : "more"] += 1;
    const grid = computeCutGrid({ ...film, maxSegments });
    assert.ok(piecesOf(grid) <= maxSegments, `film ${at}: ${piecesOf(grid)} pieces, ${maxSegments} names`);
    assertSameGrid(grid, expected, `film ${at}`);
  }
  for (const [shape, count] of Object.entries(reached)) assert.ok(count > 0, `no generated film took ${shape}`);
});

for (const id of SEGMENT_FORMAT_IDS) {
  const format = resolveSegmentFormat(id);

  test(`the ${id} format states 100 000 segment names`, () => {
    assert.equal(format.maxSegments, NAMES);
  });

  test(`the last ${id} segment name is read as its number, by the format and in a page's report`, () => {
    const name = format.segmentFileName(NAMES - 1);
    assert.equal(format.isSegmentFileName(name), true);
    assert.equal(format.segmentIndexFromName(name), NAMES - 1);
    assert.deepEqual(demandOfPath(`/transcode/one/${name}`), { kind: "media", trackIndex: null, index: NAMES - 1, generation: null });
  });

  test(`a number past the last ${id} segment name has no name`, () => {
    const name = format.segmentFileName(NAMES);
    assert.equal(format.isSegmentFileName(name), false);
    assert.equal(demandOfPath(`/transcode/one/${name}`).kind, "other");
  });

  test(`FFmpeg writes the ${id} segments and the pieces in work with the digits the names are read with`, () => {
    const written = (template, index) => template.replace("%05d", String(index).padStart(5, "0"));
    assert.ok(format.muxerArgs().includes(format.segmentFileNameTemplate()), format.muxerArgs().join(" "));
    for (const index of [0, NAMES - 1]) {
      assert.equal(written(format.segmentFileNameTemplate(), index), format.segmentFileName(index));
      assert.equal(format.servedNameOf(written(format.makingFileNameTemplate("run1"), index)), format.segmentFileName(index));
    }
  });
}

const SOURCE = "torrent:11f0929918e2b5aa2e5b71ecdbe5c0f1a4bbf7d1";

/** A manager over a film of `durationSeconds` with two soundtracks, `open` for an output of it, and the lines the logger was given. */
function filmScene(t, durationSeconds) {
  const media = { durationSeconds, width: 1920, height: 1080, fps: 24 };
  const tracks = [0, 1].map((index) => ({ index, fileIndex: 0, sourceTrackIndex: index, bitrateKbps: 128 }));
  const { manager, cleanup } = managerWithOwnStore({ planless: true, getCachedMediaInfo: () => media,
    getCachedAudioTracks: () => tracks, readSourceMedia: async () => media });
  t.after(async () => {
    await manager.lifecycle.disposeAll();
    cleanup();
  });
  const lines = [];
  for (const level of ["info", "warn", "error"]) t.mock.method(logger, level, (line) => { lines.push(String(line)); });
  const open = async (fields) => {
    const { id } = await manager.viewerRequests.createOrGetSession({ sourceKey: SOURCE, fileIndex: 0, fileName: "film.mkv", consumerId: "",
      transcodeVideo: false, transcodeAudio: false, ...fields });
    return manager.outputs.get(id);
  };
  return { manager, open, lines };
}

/** Both soundtracks of one film of `durationSeconds`, opened one after the other, and the lines the logger was given. */
async function openedSoundtracks(t, durationSeconds) {
  const { open, lines } = filmScene(t, durationSeconds);
  const outputs = [];
  for (const audioTrackIndex of [0, 1]) outputs.push(await open({ audioOnly: true, audioTrackIndex }));
  return { outputs, lines };
}

/** The lines that name every one of these numbers. */
const linesNaming = (lines, ...wanted) => lines.filter((line) => {
  const named = (line.match(/\d+(?:\.\d+)?/g) ?? []).map(Number);
  return wanted.every((value) => named.includes(value));
});

test("every piece of an opened recording of seven days has a name", async (t) => {
  const { outputs } = await openedSoundtracks(t, 604_800);
  assert.equal(outputs.length, 2);
  for (const output of outputs) {
    const last = output.segmentFormat.segmentFileName(output.timeline.segmentCount - 1);
    assert.equal(output.segmentFormat.isSegmentFileName(last), true, last);
    assert.equal(output.timeline.segmentCount, 75_600);
  }
});

test("the log says once a film that its pieces are longer: the stated length, the pieces at 4 s, the pieces made and their length",
  async (t) => {
    const { lines } = await openedSoundtracks(t, 604_800);
    assert.equal(linesNaming(lines, 604_800, 151_200, 75_600, 8).length, 1, lines.join("\n"));
  });

test("the log names the pieces made of a film cut at its keyframes, 10 s apart", async (t) => {
  const { manager, open, lines } = filmScene(t, 604_800);
  manager.keyframeTables.learn({ sourceKey: SOURCE, fileIndex: 0 }, { times: keyframesEvery(10, 604_800), format: "test" });
  const output = await open({ audioRenditions: true });
  assert.equal(output.timeline.segmentCount, 60_480);
  assert.equal(linesNaming(lines, 604_800, 151_200, 60_480, 8).length, 1, lines.join("\n"));
});

test("the log says nothing of longer pieces for an output cut at the times it was handed", async (t) => {
  const { open, lines } = filmScene(t, 604_800);
  const boundaries = [0, 300_000, 604_800];
  const output = await open({ audioOnly: true, inheritedGrid: { boundaries } });
  assert.deepEqual(output.timeline.boundaries, boundaries);
  assert.deepEqual(linesNaming(lines, 604_800, 151_200), []);
});

test("the log says nothing of longer pieces for a film the names are enough for", async (t) => {
  const { outputs, lines } = await openedSoundtracks(t, 7200);
  assert.equal(outputs[0].timeline.segmentCount, 1800);
  assert.deepEqual(linesNaming(lines, 7200, 1800), []);
});

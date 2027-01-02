/**
 * @file The last piece of a re-encoded film holds the rest of the film, so the run that makes it has both its picture
 * and its sound (torrent-tv/meta#634, OpenSpec change `last-piece-holds-the-tail`).
 *
 * A film is generated whose one track ends a little after the other, just past a multiple of the piece length. Its
 * length is read as the plan reads it, cut by the product's grid, and made by the product's run, judge and store, over
 * the product's input preparation and its input route on loopback. Generated media only: no torrent.
 */

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import ffmpegStatic from "ffmpeg-static";

import { softwareDescriptor } from "../../services/encode/hwaccel.js";
import { computeCutGrid } from "../../services/encode/output/cut-grid.js";
import { Output } from "../../services/encode/output/Output.js";
import { Timeline } from "../../services/encode/output/Timeline.js";
import { ContainerOrchestrator } from "../../services/media/ContainerOrchestrator.js";
import { readPlaybackDeclarations } from "../../services/media/read-playback-declarations.js";
import { SourceFile } from "../../services/media/SourceFile.js";
import { FILM, inputServer, inputsOf } from "./helpers/avi-encode-inputs.js";
import { fmp4Format } from "./helpers/closed-piece.js";
import { managerWithOwnStore } from "./helpers/manager.js";
import { outputOn } from "./helpers/output.js";
import { outputSpec } from "./helpers/output-spec.js";

const FFMPEG = process.env.FFMPEG_BIN || ffmpegStatic;
const SEGMENT_SECONDS = 4;
/** A backstop only: the run ends on the encoder's own close. */
const BOUND = 60_000;

/** A Matroska film of 25 pictures a second with a picture and a sound of these lengths. */
async function madeFilm(t, { pictureSeconds, soundSeconds }) {
  const directory = await mkdtemp(path.join(os.tmpdir(), "ttv634-tail-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const file = path.join(directory, "film.mkv");
  const made = spawnSync(FFMPEG, ["-v", "error",
    "-f", "lavfi", "-t", String(pictureSeconds), "-i", "testsrc2=size=64x64:rate=25",
    "-f", "lavfi", "-t", String(soundSeconds), "-i", "sine=frequency=440:sample_rate=48000",
    "-c:v", "libx264", "-preset", "ultrafast", "-g", "25", "-c:a", "aac", file],
  { windowsHide: true, timeout: BOUND });
  assert.equal(made.status, 0, String(made.stderr));
  const bytes = await readFile(file);
  const declared = await readPlaybackDeclarations(new ContainerOrchestrator(), { sourceKey: FILM, fileIndex: 0,
    fileSize: bytes.length, label: "film.mkv", packetInterval: { from: 0, to: 1 },
    readRange: async (start, end) => bytes.subarray(start, end + 1) });
  assert.equal(declared.kind, "result", JSON.stringify(declared));
  return { bytes, durationSeconds: declared.value.media.durationSeconds };
}

/** Makes every piece of one output of the film, run after run, and answers how many it has and which were published. */
async function madeToItsLastPiece(t, film, spec) {
  const grid = computeCutGrid({ useKeyframeGrid: false, durationSeconds: film.durationSeconds, segDur: SEGMENT_SECONDS });
  const pieces = grid.boundaries.length - 1;
  const changes = [];
  let change = () => {};
  const chain = inputsOf({ bytes: film.bytes }, { readRange: async (start, end) => film.bytes.subarray(start, end + 1),
    isHeld: () => true, hold() {} }, { changed: () => { changes.push(1); change(); } });
  let manager = null;
  const server = await inputServer(t, (token) => manager.encodeRuns.originalInputOf(token));
  const made = managerWithOwnStore({ planless: true, encodeInputs: chain.inputs, ffmpegBin: FFMPEG,
    videoEncoder: softwareDescriptor(), segmentDurationSec: SEGMENT_SECONDS, localPort: Number(new URL(server.baseUrl).port) });
  manager = made.manager;
  t.after(async () => {
    await manager.lifecycle.disposeAll();
    made.cleanup();
  });
  const key = spec.toKey();
  outputOn(manager, { id: "6340000000000001", key, spec, audioOnly: spec.video === null,
    file: new SourceFile({ sourceKey: FILM, fileIndex: 0, name: "film.mkv" }).learn({ durationSeconds: film.durationSeconds }),
    timeline: new Timeline({ boundaries: grid.boundaries, sourceTimes: grid.sourceTimes, cutGrid: "uniform" }),
    segmentCount: pieces, segmentFormat: fmp4Format,
    output: new Output({ encodeWidth: 64, encodeHeight: 64, outputFps: 25, softwarePreset: "ultrafast", applyTonemap: false }) });
  manager.encodeOrchestrator.setSegmentCount(key, pieces);
  manager.encodeOrchestrator.notePriorityMap(key, [{ from: 0, to: pieces - 1, priority: 1, withinSeconds: 0 }]);
  for (let from = 0; from < pieces;) {
    const before = changes.length;
    const run = manager.encodeRuns.makeRunOrRefusal(key, from, pieces - 1, "the rest of the film");
    if (run.refused === undefined) {
      manager.encodeOrchestrator.adopt(key, run);
      await once(run.process, "close");
      from = run.to + 1;
      continue;
    }
    // No input will ever be given for a piece its track has no packet in.
    if (chain.answers.some((answer) => answer.kind === "terminal")) break;
    // The input is prepared behind the refusal; its owner says when it changed.
    if (changes.length === before) await new Promise((resolve) => { change = resolve; });
  }
  return { pieces, published: made.store.provenNumbers(key) };
}

for (const { longer, pictureSeconds, soundSeconds, spec } of [
  { longer: "sound", pictureSeconds: 8, soundSeconds: 8.029,
    spec: outputSpec({ sourceKey: FILM, transcodeVideo: true, audioSeparate: true, width: 64, height: 64, fps: 25, preset: "ultrafast" }) },
  { longer: "picture", pictureSeconds: 8.04, soundSeconds: 8,
    spec: outputSpec({ sourceKey: FILM, audioOnly: true, transcodeAudio: true }) }
]) {
  const made = longer === "sound" ? "picture" : "soundtrack";
  test(`a re-encoded film whose ${longer} is longer has its ${made} made to its last piece, which is published`,
    { timeout: BOUND }, async (t) => {
      const film = await madeFilm(t, { pictureSeconds, soundSeconds });
      assert.ok(film.durationSeconds > SEGMENT_SECONDS * 2 && film.durationSeconds < SEGMENT_SECONDS * 2 + 0.1,
        `the film is ${film.durationSeconds} s, just past a multiple of the piece length`);
      const { pieces, published } = await madeToItsLastPiece(t, film, spec);
      assert.deepEqual(published, Array.from({ length: pieces }, (_, index) => index), `the film has ${pieces} pieces`);
    });
}

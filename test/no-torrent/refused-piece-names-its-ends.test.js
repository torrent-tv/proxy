/**
 * @file A refused piece's warning names the track ends it was held to
 * (torrent-tv/meta#239, design 13 and 14).
 *
 * Field 2026-12-21, `c0930.com_chijyo0073.wmv`: the last piece of the AAC
 * output, #791, was refused for `segment-end-outside-interval-soun`, and the
 * line did not say that the end it was held to was the container's declared
 * 3164.243 s.
 *
 * The real manager builds a packet-fed run of an audio-only output; the
 * run's encoder path names no program, so the run cannot start one. The piece
 * the run closes is stated: its media ranges are the field's, read by the
 * output's format. Nothing here reaches a torrent or an encoder.
 */

import test, { mock } from "node:test";
import assert from "node:assert/strict";
import { setImmediate } from "node:timers/promises";
import { Timeline } from "../../services/encode/output/Timeline.js";
import { fmp4Format } from "../../services/encode/segment-formats/fmp4.js";
import { logger } from "../../utils/logger.js";
import { managerWithOwnStore } from "./helpers/manager.js";
import { outputOn } from "./helpers/output.js";
import { fakeEncodeInputs } from "./helpers/admitted-input.js";

const SESSION_ID = "2390000000000791";
const OUTPUT_KEY = "last-piece-ends:fmt=fmp4:grid=uniform@0:audio-only:a=0/0/aac";

/** The film's last piece is #1, 3164 to 3164.243 s, as the field's #791. */
const BOUNDARIES = [0, 3164, 3164.243];

/** The field's produced sound of the last piece: one range at 48 kHz in frames of 1024, the muxer's clock 1024 ticks behind. */
const fieldSound = () => ({ tracks: [{ kind: "soun", timescale: 48000n, productionFrame: 1024n,
  ranges: [{ start: 151870976n, end: 151879568n, frame: 1024n }] }] });

const turns = async (count = 8) => { for (let turn = 0; turn < count; turn++) await setImmediate(); };

/**
 * The run of `piece` closes it; its input states `sourceEnds` for the sound when given. The warnings said are returned.
 *
 * @param {object} t
 * @param {{ piece: number, sourceEndSeconds?: number }} closing
 * @returns {Promise<string[]>}
 */
async function closePiece(t, { piece, sourceEndSeconds }) {
  const warnings = [];
  mock.method(logger, "warn", line => warnings.push(line));
  mock.method(logger, "info", () => {});
  t.after(() => mock.restoreAll());
  const inputs = fakeEncodeInputs();
  inputs.take = (_output, index) => ({ kind: "result", fingerprint: String(index).padStart(64, "0"), originSeconds: BOUNDARIES[index],
    bytes: 1, tracks: sourceEndSeconds === undefined ? [] : [{ track: { type: "audio" }, sourceEndSeconds, packets: [] }],
    release() {}, stream: async function* () { yield Buffer.alloc(1); } });
  const { manager, store, cleanup } = managerWithOwnStore({ planless: true, encodeInputs: inputs,
    // No program is there: a run that is built cannot start an encoder.
    ffmpegBin: "/nonexistent/ttv-239/no-encoder" });
  t.after(async () => { await manager.lifecycle.disposeAll(); cleanup(); });
  outputOn(manager, { id: SESSION_ID, key: OUTPUT_KEY, audioOnly: true, segmentCount: BOUNDARIES.length - 1,
    timeline: new Timeline({ boundaries: BOUNDARIES, cutGrid: "uniform" }),
    segmentFormat: { ...fmp4Format, needsSegmentRewrite: false, mediaRangeSteps: function* () { return fieldSound(); }, segmentIndexFromName: () => piece } });
  store.closedBytesOf = () => Buffer.alloc(1);
  const run = manager.encodeRuns.makeRunOrRefusal(OUTPUT_KEY, piece, piece, "a check asked for it");
  assert.equal(run.refused, undefined, `the run was refused: ${run.refused}`);
  await turns();
  // Where the muxer counts this run's cuts from, as the field's run read it from its first piece.
  run.cutShiftSeconds = -1024 / 48000;
  assert.throws(() => run.onClosed(`making-${piece}.mp4`, null, null), /incomplete media/);
  return warnings.filter(line => line.startsWith("encode: not publishing piece "));
}

test("the warning of a last piece refused against a stated end of 3164.243 s ends with that end", { timeout: 10_000 }, async t => {
  const said = await closePiece(t, { piece: 1, sourceEndSeconds: 3164.243 });
  assert.equal(said.length, 1, said.join("\n"));
  assert.ok(said[0].includes("segment-end-outside-interval-soun"), said[0]);
  assert.ok(said[0].endsWith(' sourceEnds={"soun":3164.243}'), said[0]);
});

test("the warning of a refused piece that is not the last ends with no ends", { timeout: 10_000 }, async t => {
  const said = await closePiece(t, { piece: 0 });
  assert.equal(said.length, 1, said.join("\n"));
  assert.ok(said[0].endsWith(" sourceEnds={}"), said[0]);
});

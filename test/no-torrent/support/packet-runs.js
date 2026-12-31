/**
 * @file Runs fed packet by packet, made by the real `EncodeRuns`, which the manager helper wires. Their input is a fake and the encoder path
 * names no program, so nothing can be started. Nothing here reaches a torrent.
 */

import { rm } from "node:fs/promises";
import { mock } from "node:test";
import { setImmediate } from "node:timers/promises";
import { Timeline } from "../../../services/encode/output/Timeline.js";
import { EncodeRun } from "../../../services/encode/EncodeRun.js";
import { logger } from "../../../utils/logger.js";
import { fakeEncodeInputs } from "../helpers/admitted-input.js";
import { fakeProcess, silentLogger } from "../helpers/encode-run.js";
import { managerWithOwnStore } from "../helpers/manager.js";
import { outputOn } from "../helpers/output.js";
import { outputSpec } from "../helpers/output-spec.js";

const OUTPUT_KEY = "ordered-end:fmt=fmp4:grid=uniform:video-only:v=0/copy";
export const PIECES = 60;

/**
 * `EncodeRuns` over an output of 60 pieces of 4 s.
 *
 * @param {import("node:test").TestContext} t
 * @returns {{ asked: number[], start: (from: number, to: number) => object, beside: (from: number, to?: number) => { end: () => void } }} The pieces whose
 *   input was asked for; a start as the plan makes it; and another run at work on the output, a fake process, with what ends it.
 */
export function packetRunsOver(t) {
  mock.method(logger, "info", () => {});
  mock.method(logger, "warn", () => {});
  t.after(() => mock.restoreAll());
  const asked = [];
  const inputs = fakeEncodeInputs();
  const take = inputs.take.bind(inputs);
  inputs.take = (output, index) => {
    asked.push(index);
    return take(output, index);
  };
  const { manager, root } = managerWithOwnStore({ planless: true, encodeInputs: inputs, ffmpegBin: "/nonexistent/ttv-574/no-encoder" });
  outputOn(manager, { id: "5740000000000010", key: OUTPUT_KEY, spec: outputSpec({ transcodeVideo: false, cutGrid: "uniform" }),
    timeline: new Timeline({ boundaries: Array.from({ length: PIECES + 1 }, (_, index) => index * 4), cutGrid: "uniform" }), segmentCount: PIECES });
  t.after(async () => {
    // A start that found no program says so within these turns; before it has, the cleanup waits 2 s for it to end.
    for (let turn = 0; turn < 8; turn += 1) await setImmediate();
    await manager.lifecycle.disposeAll();
    await rm(root, { recursive: true, force: true });
  });
  manager.encodeOrchestrator.setSegmentCount(OUTPUT_KEY, PIECES);
  manager.encodeOrchestrator.notePriorityMap(OUTPUT_KEY, [{ from: 0, to: PIECES - 1, priority: 1, withinSeconds: 0 }]);
  const start = (from, to) => {
    const run = manager.encodeRuns.makeRunOrRefusal(OUTPUT_KEY, from, to, "a check asked for it");
    manager.encodeOrchestrator.adopt(OUTPUT_KEY, run);
    return run;
  };
  const beside = (from, to = from) => {
    const child = fakeProcess();
    const run = new EncodeRun({ address: OUTPUT_KEY, encoder: { name: "libx264", kind: "software" }, from, to, buildArgs: () => [],
      spawn: () => child, logger: silentLogger, lastSegmentIndex: () => PIECES - 1, because: "a check asked for it" });
    manager.encodeOrchestrator.adopt(OUTPUT_KEY, run);
    return { end: () => child.exit(0) };
  };
  return { asked, start, beside };
}

/** Whether a run on a packet input states the piece before another live run on its road as its end. @param {import("node:test").TestContext} t */
export function endsBeforeNext(t) {
  const { start, beside } = packetRunsOver(t);
  const run = start(10, 20);
  beside(15);
  return run.orderedTo === 14;
}

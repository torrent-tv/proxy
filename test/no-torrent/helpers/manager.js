/**
 * @file A session manager for a test, with a store of its own.
 *
 * ONE MANAGER, ONE ROOT. In production that is true by construction: one
 * process holds one manager, and the store's root is a fixed path so that a
 * restart can find what the process before it finished (`SegmentStore.sweep`).
 * Under `node --test` it is false — the runner starts one PROCESS PER FILE and
 * runs them in parallel, so every manager built without a store of its own
 * shared the one default root with every other file running at that moment.
 *
 * What that cost, measured 2026-09-14: `disposeAll` removes the store's whole
 * root, and four files call it between them 40 times. Running the twenty-one
 * files that build a manager gave 2, 3 and 4 failures on consecutive runs and
 * zero with `--test-concurrency=1`; the victim was always
 * `segment-serve-wiring.test.js`, reporting a segment missing that it had
 * written itself a moment earlier, because another process had deleted the
 * directory under it. `npm test` is `node --test`, so this was the project's
 * own test command, and it is why a red result had become something to read
 * past rather than to act on.
 *
 * A test that fails by luck is worse than one that does not exist: it costs a
 * run every time, and it trains everyone to ignore red.
 */

import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { wireOutputs } from "../../../services/server/wire-outputs.js";
import { SegmentStore } from "../../../services/storage/segment-store/SegmentStore.js";
import { fakeEncodeInputs } from "./admitted-input.js";

/** A host whose load is known and leaves the whole machine to the encoders. */
export const WHOLE_MACHINE = Object.freeze({ share: 1, forEncoders: 1, known: true });

/**
 * A manager whose produced segments live where nothing else can reach them.
 *
 * @param {object} [options] - Passed to the manager, over the defaults below.
 *   A `segmentStore` given here wins, for a test that wants to watch the store
 *   itself.
 * @param {{ share: number, forEncoders?: number, known: boolean }} [options.availability] - What the host's load reading says of the machine,
 *   for a forecast that prices an encoder by its cost: the start forecast names a share that is not known (torrent-tv/meta#257 round 3), and
 *   this manager has no host load to read. Not passed on to the manager; the reading stays the host's own when absent.
 * @param {boolean} [options.planless] - A manager that plans no encoders: its
 *   `planEncodersNow` and `planEncodersSoon` do nothing, on the instance, so
 *   the production plan never starts a run under a test that built its output
 *   by hand. Not passed on to the manager.
 * @param {boolean} [options.wiredStore] - The manager builds its segment store
 *   itself, under the `storeDir` given (the system temporary directory when
 *   none is), for a check of where the wiring puts it. Not passed on to the
 *   manager.
 * @returns {{ manager: object, store: SegmentStore, root: string,
 *   cleanup: () => void }} `cleanup` removes the root; call it from `t.after`.
 */
export function managerWithOwnStore({ planless = false, availability = null, wiredStore = false, ...options } = {}) {
  const root = mkdtempSync(path.join(os.tmpdir(), "ttv-store-"));
  const store = wiredStore ? null : options.segmentStore ?? new SegmentStore({ root });
  const manager = wireOutputs({
    enabled: true,
    ffmpegBin: "ffmpeg",
    localBindHost: "127.0.0.1",
    localPort: 9090,
    encodeInputs: fakeEncodeInputs(),
    // What this host has measured about itself is kept beside the store, not
    // beside the installed proxy: read from there, one run's figures became
    // the next run's premises, and a check passed only on a machine that had
    // run the suite before.
    stateDir: root,
    ...options,
    segmentStore: store
  });
  if (availability !== null) manager.processor.availability = () => availability;
  if (planless) {
    manager.encodeRuns.planEncodersNow = () => {};
    manager.encodeRuns.planEncodersSoon = () => {};
  }
  return {
    manager,
    store: store ?? manager.segmentStore,
    root,
    cleanup: () => rmSync(root, { recursive: true, force: true })
  };
}

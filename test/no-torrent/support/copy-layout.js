/**
 * @file The copy split and the claim of a real `EncodeInputs` whose output was
 * resolved to a copied original with stated common ranges, and of one that
 * resolved nothing, for forecast fixtures (torrent-tv/meta#503).
 *
 * Only the resolution is stated: what the container's reading would answer. The
 * memory budget is left at 0, so the request ends at `needs-memory` and no byte
 * is read. Nothing here reaches a torrent.
 */

import { setImmediate } from "node:timers/promises";
import { EncodeInputs } from "../../../services/encode/EncodeInputs.js";

const OUTPUT = Object.freeze({ outputKey: "copy-layout" });

function inputsOver(resolve) {
  return new EncodeInputs({ resolve, readRanges: async () => [], reviseBudget: async () => {},
    changed: () => {}, failed: (_output, error) => { throw error; } });
}

/** What an input that resolved nothing states: no split and no claim. */
export function unresolvedAdmission() {
  return inputsOver(async () => ({ kind: "terminal" })).admissionOf(OUTPUT);
}

/**
 * The split and the claim of a copied original whose one file states `common`.
 * A fixture names its sources itself; they are all that one file here.
 *
 * @param {Array<[number, number]>} [common] - Inclusive common ranges.
 * @returns {Promise<{ copySplitAt: Function, claimOf: Function }>}
 */
export async function copiedAdmissionOver(common = []) {
  const fileLength = 1_000_000_000_000;
  const inputs = inputsOver(async (_output, from) => ({ kind: "result", sources: [{ sourceKey: "film", fileIndex: 0,
    timeShiftSeconds: 0, input: { original: true, from, fileLength, ranges: [[0, 0]],
      selections: [{ track: { type: "video" }, index: 0 }], commonRanges: common } }] }));
  inputs.take(OUTPUT, 0, 0);
  // The resolution is answered on a later turn.
  for (let turn = 0; turn < 12; turn += 1) await setImmediate();
  const { path, copySplitAt, claimOf } = inputs.admissionOf(OUTPUT);
  if (path !== "original-copy") throw new Error(`the layout was not resolved: ${path}`);
  const here = stretch => stretch.map(({ first, last }) => ({ sourceId: "film:0", first, last }));
  return { copySplitAt: stretch => copySplitAt(here(stretch)),
    claimOf: (stretch, sourceBytes) => claimOf(here(stretch), sourceBytes) };
}

/** The split alone of {@link copiedAdmissionOver}. */
export async function copySplitOver(common = []) {
  return (await copiedAdmissionOver(common)).copySplitAt;
}

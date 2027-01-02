/**
 * @file A kept output cut on the even grid by the earlier rule is not taken for one of the new rule
 * (torrent-tv/meta#634, OpenSpec change `last-piece-holds-the-tail`). Its key is its only record, so the new rule has
 * another name in the key. The directories are made by hand; the store and the reading of the key are the product's.
 */

import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { segmentFormatOfKey } from "../../services/encode/output-key-format.js";
import { CutGrid } from "../../services/encode/output/OutputSpec.js";
import { fmp4Format } from "../../services/encode/segment-formats/fmp4.js";
import { directoryNameFor, SegmentStore } from "../../services/storage/segment-store/SegmentStore.js";

const PICTURE = "v=0/enc/libx264/854x480@24/veryfast/none/vbv=-";
const keyOn = (grid) => `torrent:abc:fmt=fmp4:grid=${grid}@0:video-only:${PICTURE}`;

test("a kept output named grid=even is removed at the start, and those named grid=steps and grid=kf are adopted", (t) => {
    const root = mkdtempSync(path.join(os.tmpdir(), "kept-grid-"));
    const lines = [];
    const store = new SegmentStore({ root, logger: { info: (line) => lines.push(line), warn: (line) => lines.push(line) } });
    t.after(() => {
      store.dropAll("the check is over");
      rmSync(root, { recursive: true, force: true });
    });
    const directories = {};
    for (const grid of ["even", "steps", "kf"]) {
      const directory = path.join(root, directoryNameFor(keyOn(grid)));
      directories[grid] = directory;
      mkdirSync(directory, { recursive: true });
      writeFileSync(path.join(directory, "key.txt"), `${keyOn(grid)}\n`);
      writeFileSync(path.join(directory, fmp4Format.segmentFileName(0)), Buffer.alloc(16));
    }

    const taken = store.adoptWhatSurvived(segmentFormatOfKey);

    assert.deepEqual([taken.adopted, taken.dropped], [2, 1]);
    assert.equal(existsSync(directories.even), false);
    for (const grid of ["steps", "kf"]) assert.deepEqual(store.provenNumbers(keyOn(grid)), [0], `grid=${grid}`);
    const removal = lines.filter((line) => line.includes(path.basename(directories.even)));
    assert.equal(removal.length, 1, lines.join("\n"));
    assert.match(removal[0], /discarded .*: this proxy cannot serve that output/);
  });

test("the grid of an output cut on the even grid is written into its key as grid=steps", () => {
  assert.equal(new CutGrid({ kind: "uniform", fileIndex: 3 }).toKey(), "grid=steps@3");
});

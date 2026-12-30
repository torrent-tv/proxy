/**
 * @file One budget: one owner, one policy, a share per resource.
 *
 * What it replaced was two owners applying one rule to two readings — memory
 * divided inside the torrent thread, disk divided on the main one, neither able
 * to see the other. The claimants TRADE ACROSS RESOURCES: pieces that do not
 * fit in memory are spilled to disk, so how much memory the piece store is
 * given decides how much disk it needs. Field 2026-08-31: 14 400 MB spilled in
 * fifty minutes while the memory store held 312-424 MB.
 *
 * And "disk" is not one resource. Measured on the addon host 2026-09-05,
 * `/tmp` is the overlay filesystem and `/data` is ext4 on the nvme — two
 * devices, so one figure divided between claimants on both gives each a share
 * of a disk it does not write to.
 */

import { asView } from "./helpers/packet-views.js";
import test from "node:test";
import assert from "node:assert/strict";
import os from "node:os";
import { MachineBudget } from "../../services/storage/MachineBudget.js";
import { PlaybackStorageDemand } from "../../services/storage/PlaybackStorageDemand.js";
import { wireMachineBudget } from "../../services/storage/wire.js";
import { logger } from "../../utils/logger.js";
import { managerWithOwnStore } from "./helpers/manager.js";

const MEGABYTE = 1024 * 1024;

test("a demand change during a budget reading queues a fresh reading without parallel division", async () => {
  let release, entered;
  const started = new Promise(resolve => { entered = resolve; });
  const reading = new Promise(resolve => { release = resolve; });
  let reads = 0, wanted = 10, allowed;
  const budget = new MachineBudget({ policy: { kind: "fixed", bytes: 100 } });
  budget.defineResource({ name: "memory", readFree: async () => {
    if (++reads === 1) { entered(); await reading; }
    return 100;
  } });
  budget.register({ name: "index", resource: "memory", held: () => 0, wanted: () => wanted,
    required: () => wanted, allow: value => { allowed = value; } });
  const first = budget.revise();
  await started;
  wanted = 50;
  const second = budget.revise();
  assert.equal(first, second);
  assert.equal(reads, 1);
  release();
  await first;
  assert.equal(reads, 2);
  assert.equal(allowed, 50);
});

test("a claimant short of memory has memory read alone, and the disks keep their division", async () => {
  // Reading the disks first made the memory's answer wait for them: 2.05 s on a
  // cold AVI, with every encoder input allowed nothing (torrent-tv/meta#178).
  const reads = [];
  const budget = new MachineBudget({ policy: { kind: "fixed", bytes: 100 * MEGABYTE } });
  budget.defineResource({ name: "memory", readFree: async () => { reads.push("memory"); return 100 * MEGABYTE; } });
  budget.defineResource({ name: "disk", readFree: async () => { reads.push("disk"); return 100 * MEGABYTE; } });
  const inputs = claimantOf({ name: "inputs", resource: "memory", wanted: 10 * MEGABYTE });
  const segments = claimantOf({ name: "segments", resource: "disk", wanted: 30 * MEGABYTE });
  budget.register(inputs.claimant);
  budget.register(segments.claimant);
  await budget.revise();
  assert.deepEqual(reads, ["memory", "disk"]);
  inputs.claimant.wanted = () => 20 * MEGABYTE;
  await budget.revise("memory", "inputs");
  assert.deepEqual(reads, ["memory", "disk", "memory"], "the disk is not read for memory");
  assert.equal(inputs.allowed(), 20 * MEGABYTE);
  assert.equal(segments.allowed(), 30 * MEGABYTE, "and the disk keeps the share it was given");
});

test("a full revision asked during a memory pass reads every resource in the pass after it", async () => {
  const reads = [];
  let release;
  const held = new Promise(resolve => { release = resolve; });
  const budget = new MachineBudget({ policy: { kind: "fixed", bytes: 100 } });
  budget.defineResource({ name: "memory", readFree: async () => {
    reads.push("memory");
    if (reads.length === 1) await held;
    return 100;
  } });
  budget.defineResource({ name: "disk", readFree: async () => { reads.push("disk"); return 100; } });
  budget.register(claimantOf({ name: "inputs", resource: "memory", wanted: 10 }).claimant);
  budget.register(claimantOf({ name: "segments", resource: "disk", wanted: 10 }).claimant);
  const memory = budget.revise("memory");
  const full = budget.revise();
  assert.equal(memory, full, "one revision, joined");
  release();
  await full;
  assert.deepEqual(reads, ["memory", "memory", "disk"]);
});

/**
 * @param {{ name: string, resource: string, held?: number, wanted: number, minimum?: number }} shape
 * @returns {{ claimant: object, allowed: () => number }}
 */
function claimantOf({ name, resource, held = 0, wanted, minimum }) {
  let allowed = 0;
  return {
    claimant: {
      name,
      resource,
      minimum,
      held: () => held,
      wanted: () => wanted,
      allow: (bytes) => {
        allowed = bytes;
      }
    },
    allowed: () => allowed
  };
}

test("what FFmpeg caches of a run's input is counted on its disk in full, before the segments", async () => {
  // The cache keeps what a run read of an original file and nobody else gives
  // it back, so the segments are divided what is left (torrent-tv/meta#178).
  let caches = 0;
  const wired = wireMachineBudget({ segmentStore: { root: os.tmpdir(), stats: () => ({ bytes: 0 }) },
    inputCaches: { held: () => caches, root: null }, readFree: async () => 100 * MEGABYTE,
    policy: { kind: "fixed", bytes: 100 * MEGABYTE }, logger: { info: () => {}, warn: () => {} } });
  assert.equal(wired.segmentBytes(), null, "the share is unknown before the first measurement");
  await wired.revise();
  assert.equal(wired.segmentBytes(), 100 * MEGABYTE);
  caches = 30 * MEGABYTE;
  await wired.revise(wired.inputCachesOn, "encoder input caches");
  assert.equal(wired.segmentBytes(), 70 * MEGABYTE, "the segments give way to what the caches hold");
});

test("each resource is divided on its own — a share of memory is not a share of disk", async () => {
  const budget = new MachineBudget({ logger: { info: () => {}, warn: () => {} } });
  budget.defineResource({ name: "memory", readFree: () => 100 * MEGABYTE });
  budget.defineResource({ name: "disk:tmp", readFree: () => 10 * MEGABYTE });

  const pieces = claimantOf({ name: "pieces in memory", resource: "memory", wanted: Number.MAX_SAFE_INTEGER });
  const segments = claimantOf({ name: "segments", resource: "disk:tmp", wanted: Number.MAX_SAFE_INTEGER });
  budget.register(pieces.claimant);
  budget.register(segments.claimant);

  await budget.revise();

  assert.equal(pieces.allowed(), 100 * MEGABYTE, "memory is divided from what memory has");
  assert.equal(segments.allowed(), 10 * MEGABYTE, "and disk from what that disk has");
});

test("two devices are two resources — one is not cut to pay for the other", async () => {
  const budget = new MachineBudget({ logger: { info: () => {}, warn: () => {} } });
  budget.defineResource({ name: "disk:66305", readFree: () => 8 * MEGABYTE });
  budget.defineResource({ name: "disk:68", readFree: () => 80 * MEGABYTE });

  // The shape on the addon host: segments and spill on the overlay, the
  // evidence on the nvme.
  const segments = claimantOf({ name: "segments", resource: "disk:68", wanted: Number.MAX_SAFE_INTEGER });
  const spill = claimantOf({ name: "spilled pieces", resource: "disk:68", wanted: Number.MAX_SAFE_INTEGER });
  const evidence = claimantOf({ name: "diagnostics", resource: "disk:66305", wanted: Number.MAX_SAFE_INTEGER });
  for (const one of [segments, spill, evidence]) {
    budget.register(one.claimant);
  }

  await budget.revise();

  assert.equal(evidence.allowed(), 8 * MEGABYTE, "the evidence gets the disk it actually writes to, whole");
  assert.equal(segments.allowed() + spill.allowed(), 80 * MEGABYTE, "and the other device is divided among its own");
});

test("a fixed ceiling is the operator's, and it binds", async () => {
  const budget = new MachineBudget({
    policy: { kind: "fixed", bytes: 5 * MEGABYTE },
    logger: { info: () => {}, warn: () => {} }
  });
  budget.defineResource({ name: "disk", readFree: () => 1000 * MEGABYTE });
  const segments = claimantOf({ name: "segments", resource: "disk", wanted: Number.MAX_SAFE_INTEGER });
  budget.register(segments.claimant);

  await budget.revise();

  assert.equal(segments.allowed(), 5 * MEGABYTE, "a disk with a gigabyte free is still capped at what was asked for");
});

test("a share of free is the operator's too", async () => {
  const budget = new MachineBudget({
    policy: { kind: "share", share: 0.25 },
    logger: { info: () => {}, warn: () => {} }
  });
  budget.defineResource({ name: "disk", readFree: () => 40 * MEGABYTE });
  const segments = claimantOf({ name: "segments", resource: "disk", held: 0, wanted: Number.MAX_SAFE_INTEGER });
  budget.register(segments.claimant);

  await budget.revise();

  assert.equal(segments.allowed(), 10 * MEGABYTE);
});

test("a floor lifts a policy that would allow less, and cannot invent room", async () => {
  const budget = new MachineBudget({
    policy: { kind: "fixed", bytes: MEGABYTE, floors: { disk: 6 * MEGABYTE } },
    logger: { info: () => {}, warn: () => {} }
  });
  budget.defineResource({ name: "disk", readFree: () => 4 * MEGABYTE });
  const segments = claimantOf({ name: "segments", resource: "disk", wanted: Number.MAX_SAFE_INTEGER });
  budget.register(segments.claimant);

  await budget.revise();

  assert.equal(
    segments.allowed(),
    4 * MEGABYTE,
    "the floor lifts the ceiling above the fixed one, but never past what the machine has"
  );
});

test("a resource that cannot be read allows nothing to grow", async () => {
  const budget = new MachineBudget({ logger: { info: () => {}, warn: () => {} } });
  budget.defineResource({ name: "disk", readFree: () => null });
  const segments = claimantOf({ name: "segments", resource: "disk", held: 0, wanted: Number.MAX_SAFE_INTEGER });
  budget.register(segments.claimant);

  await budget.revise();

  assert.equal(segments.allowed(), 0, "unreadable is not the same as unbounded");
});

test("a claimant below its own minimum says so", async () => {
  const said = [];
  const budget = new MachineBudget({ logger: { info: () => {}, warn: (line) => said.push(line) } });
  budget.defineResource({ name: "memory", readFree: () => MEGABYTE });
  budget.register(claimantOf({
    name: "pieces in memory", resource: "memory", wanted: Number.MAX_SAFE_INTEGER, minimum: 64 * MEGABYTE
  }).claimant);

  await budget.revise();

  assert.equal(said.length, 1, "working below what it needs is a fault of the machine, and invisible otherwise");
  assert.match(said[0], /below the 64MiB it needs/);
});

test("the wired budget says what the spilled pieces may keep, which the start forecast compares its stock with", async () => {
  // Missing from the wired surface on 2.107.39-2.107.41, the share read as
  // null and a start holding 41 GB against a 28 GB share was not refused.
  const wired = wireMachineBudget({ segmentStore: { root: os.tmpdir(), stats: () => ({ bytes: 0 }) },
    spill: { allow: () => {}, held: () => 0 }, readFree: async () => 90 * MEGABYTE,
    policy: { kind: "fixed", bytes: 90 * MEGABYTE }, logger: { info: () => {}, warn: () => {} } });
  assert.equal(wired.allowedFor("spilled pieces"), null, "unknown before the first measurement");
  await wired.revise();
  assert.equal(wired.allowedFor("spilled pieces"), 45 * MEGABYTE);
});

test("playback stock is required before empty storage categories divide the remaining room", async () => {
  const demand = new PlaybackStorageDemand();
  demand.note("shared-output", "viewer-a", 40 * MEGABYTE);
  demand.note("shared-output", "viewer-b", 30 * MEGABYTE);
  demand.note("other-output", "viewer-c", 10 * MEGABYTE);
  assert.equal(demand.bytes(), 50 * MEGABYTE, "one output's stored bytes count once at its largest live need");
  assert.equal(demand.bytesExcept("shared-output"), 10 * MEGABYTE,
    "a forecast compares against capacity after stock reserved for other outputs");

  const wired = wireMachineBudget({ segmentStore: { root: os.tmpdir(), stats: () => ({ bytes: 0 }) },
    spill: { allow: () => {}, held: () => 0 }, wholeFiles: { allow: () => {}, held: () => 0 },
    playbackStorage: demand, readFree: async () => 100 * MEGABYTE,
    policy: { kind: "fixed", bytes: 100 * MEGABYTE }, logger: { info: () => {}, warn: () => {} } });
  await wired.revise();
  assert.equal(wired.allowedFor("playback stock"), 50 * MEGABYTE);
  const remainder = wired.allowedFor("spilled pieces") + wired.allowedFor("whole files") + wired.allowedFor("segments");
  assert.ok(remainder <= 50 * MEGABYTE && remainder >= 50 * MEGABYTE - 3,
    "the other claimants divide only what remains after required playback stock");

  demand.release("shared-output", "viewer-a");
  assert.equal(demand.bytes(), 40 * MEGABYTE, "leaving viewers release only their own demand");
  demand.release("shared-output", "viewer-b");
  assert.equal(demand.bytes(), 10 * MEGABYTE, "the output demand ends when its last viewer leaves");
});

// What a claimant is given at its next ask, whatever it asks (torrent-tv/meta#239, field 2026-12-22): between two
// encoder inputs `admitted encode inputs` held and wanted 0, so it was allowed 0, while the budget would have given the
// next ask all the allowance the other claimants did not want.
const GIBIBYTE = 1024 * MEGABYTE;
const INPUTS = "admitted encode inputs";

/** A memory budget of a 1 GiB allowance; `others` is what `pieces in memory` wants. */
async function budgetBetweenInputs({ others = 3 * MEGABYTE, free = 4 * GIBIBYTE } = {}) {
  const budget = new MachineBudget({ policy: { kind: "fixed", bytes: GIBIBYTE }, logger: { info: () => {}, warn: () => {} } });
  budget.defineResource({ name: "memory", readFree: async () => free });
  const inputs = claimantOf({ name: INPUTS, resource: "memory", wanted: 0 });
  const pieces = claimantOf({ name: "pieces in memory", resource: "memory", wanted: others });
  budget.register(inputs.claimant);
  budget.register(pieces.claimant);
  await budget.revise();
  const ask = async (wanted) => {
    inputs.claimant.wanted = () => wanted;
    await budget.revise();
    return inputs.allowed();
  };
  return { budget, inputs, pieces, ask };
}

test("between two inputs the claimant is granted what the others leave of the allowance, while it is allowed 0", async () => {
  const { budget } = await budgetBetweenInputs();
  assert.equal(budget.allowedFor(INPUTS), 0);
  assert.equal(budget.grantableFor(INPUTS), GIBIBYTE - 3 * MEGABYTE);
});

test("what grantableFor answers is what an ask for exactly that is given", async () => {
  const { budget, ask } = await budgetBetweenInputs();
  const grantable = budget.grantableFor(INPUTS);
  assert.equal(await ask(grantable), grantable);
});

test("an ask of twice the allowance is given at least what grantableFor answered", async () => {
  const { budget, ask } = await budgetBetweenInputs();
  const grantable = budget.grantableFor(INPUTS);
  const given = await ask(2 * GIBIBYTE);
  assert.ok(given >= grantable, `${given} < ${grantable}`);
});

test("an ask of one byte more than grantableFor is given at least what grantableFor answered", async () => {
  const { budget, ask } = await budgetBetweenInputs();
  const grantable = budget.grantableFor(INPUTS);
  const given = await ask(grantable + 1);
  assert.ok(given >= grantable, `${given} < ${grantable}`);
});

test("when the others want more than the allowance grantableFor is the claimant's own allowed bytes, never less", async () => {
  const { budget, ask } = await budgetBetweenInputs({ others: 2 * GIBIBYTE });
  const allowed = await ask(5 * MEGABYTE);
  assert.ok(allowed > 0 && allowed < 5 * MEGABYTE, `the proportional share of 5 MiB: ${allowed}`);
  assert.equal(budget.grantableFor(INPUTS), allowed);
  assert.equal(budget.grantableFor(INPUTS), budget.allowedFor(INPUTS));
});

test("when the others want exactly the allowance the claimant that asks for nothing is granted nothing", async () => {
  const { budget } = await budgetBetweenInputs({ others: GIBIBYTE });
  assert.equal(budget.grantableFor(INPUTS), 0);
});

test("only the claimants of the same resource are the others", async () => {
  const { budget } = await budgetBetweenInputs();
  budget.defineResource({ name: "disk:tmp", readFree: async () => 4 * GIBIBYTE });
  budget.register(claimantOf({ name: "segments", resource: "disk:tmp", wanted: 600 * MEGABYTE }).claimant);
  await budget.revise();
  assert.equal(budget.grantableFor(INPUTS), GIBIBYTE - 3 * MEGABYTE, "a claimant of the disk does not take from memory");
  assert.equal(budget.grantableFor("segments"), GIBIBYTE, "the disk's own allowance, with no other claimant of it");
});

test("grantableFor is null before the first measured division, even for a registered claimant", () => {
  const budget = new MachineBudget({ policy: { kind: "fixed", bytes: GIBIBYTE } });
  budget.defineResource({ name: "memory", readFree: async () => 4 * GIBIBYTE });
  budget.register(claimantOf({ name: INPUTS, resource: "memory", wanted: 0 }).claimant);
  assert.equal(budget.grantableFor(INPUTS), null);
});

test("grantableFor is null when the free memory could not be read", async () => {
  const budget = new MachineBudget({ policy: { kind: "fixed", bytes: GIBIBYTE }, logger: { info: () => {}, warn: () => {} } });
  budget.defineResource({ name: "memory", readFree: async () => null });
  budget.register(claimantOf({ name: INPUTS, resource: "memory", wanted: 0 }).claimant);
  budget.register(claimantOf({ name: "pieces in memory", resource: "memory", wanted: 3 * MEGABYTE }).claimant);
  await budget.revise();
  assert.equal(budget.grantableFor(INPUTS), null);
});

test("grantableFor is null for a name no claimant has", async () => {
  const { budget } = await budgetBetweenInputs();
  assert.equal(budget.grantableFor("nobody"), null);
});

test("the wired budget states the grantable room of the encoder inputs between two inputs", async () => {
  const wired = wireMachineBudget({ segmentStore: { root: os.tmpdir(), stats: () => ({ bytes: 0 }) },
    encodeInputs: { held: () => 0, wanted: () => 0, required: () => 0, allow: () => {} },
    memory: { held: () => 0, wanted: () => 3 * MEGABYTE, allow: () => {} },
    readFree: async () => 4 * GIBIBYTE, policy: { kind: "fixed", bytes: GIBIBYTE }, logger: { info: () => {}, warn: () => {} } });
  assert.equal(wired.grantableFor(INPUTS), null, "unknown before the first measurement");
  await wired.revise("memory", "test");
  assert.equal(wired.allowedFor(INPUTS), 0);
  assert.equal(wired.grantableFor(INPUTS), GIBIBYTE - 3 * MEGABYTE);
});

test("the assembled encoder inputs are given the room the budget would grant them, and name themselves when they ask for a revision", async t => {
  const lines = [];
  t.mock.method(logger, "info", line => lines.push(String(line)));
  const packetSource = { sourceKey: "source", fileIndex: 0, input: { ranges: [[0, 1]], tracks: [{
    track: { type: "video", codecId: "vp8", width: 64, height: 64 },
    packets: asView([{ pts: 0, duration: 1, keyframe: true, ranges: [[0, 1]] }])
  }] } };
  const { manager, cleanup } = managerWithOwnStore({ encodeInputs: null, budgetPolicy: { kind: "fixed", bytes: 64 * MEGABYTE },
    encodeInputResolution: { resolve: async () => ({ kind: "result", sources: [packetSource] }), stretchCopied: () => {} },
    readEncodeRanges: async () => [Buffer.from("ab")] });
  t.after(cleanup);
  const output = { outputKey: "picture" };
  manager.encodeInputs.take(output, 3, 3);
  for (let turn = 0; turn < 12; turn++) await new Promise(resolve => setImmediate(resolve));
  manager.encodeInputs.forget(output);
  assert.ok(lines.some(line => line.includes("first by admitted encode inputs")), "the revision the inputs asked for names its asker");
  const capacity = manager.machineBudget.capacityOf("memory");
  assert.ok(capacity > 2, `${capacity}`);
  assert.equal(manager.machineBudget.grantableFor("admitted encode inputs"), capacity, "no other claimant of memory wants any");
  assert.equal(manager.encodeInputs.memoryOf().ledger.allowedBytes, capacity);
});

/**
 * @file The rule that answers, over the plain ledger of encoder-input memory,
 * what a claim is charged and what a hold frees when it ends (torrent-tv/meta#257,
 * design 4.2.3): `admitClaim` and `releaseHold` of `services/encode/memory-ledger.js`.
 * Pure: a ledger and a claim in, a new ledger and the answer out; no clock, no
 * storage, nothing that reaches a torrent.
 *
 * The rules the figures follow (design 4.2.3, item 1; `OriginalInputStore`):
 * 1. A `whole` claim first discards parts that no hold pins and that are not
 *    loading, in the order of `parts`, until the parts fit
 *    `allowedBytes - Σ wholes - bytes`; it is admitted when
 *    `allowedBytes - (Σ wholes + Σ parts) >= bytes`; a refusal keeps the trim.
 * 2. A `shared` claim is charged the bytes of its ranges that no part of its
 *    file covers; it is admitted when that is at most
 *    `min(capacityBytes ?? Infinity, allowedBytes - held)`; it trims nothing.
 *    New parts are cut at the claim's common ranges and each part overlapping
 *    the claim's ranges gains the pin; the file becomes owned.
 * 3. A release removes the hold from `wholes` and every part's pins; a part
 *    left with no pin and not loading is discarded unless it is common and its
 *    file is owned; what leaves is what is freed.
 *
 * Byte figures are inclusive ranges, as in the spec.
 */

import test from "node:test";
import assert from "node:assert/strict";
import { heldOf, ledgerOf, partOf } from "./support/memory-facts.js";

/** The module under test, loaded when a test runs so that one missing file fails each test on its own. */
const rule = () => import("../../services/encode/memory-ledger.js");

/** A ledger nobody may change: a rule that writes into its argument throws. */
function frozen(fields) {
  const ledger = ledgerOf(fields);
  const freeze = value => { if (value && typeof value === "object") { Object.values(value).forEach(freeze); Object.freeze(value); } };
  freeze(ledger);
  return ledger;
}

const shared = (file, ranges, commonRanges = []) => ({ kind: "shared", files: [{ file, ranges, commonRanges }] });
const pinsOf = (ledger, file, first) => ledger.parts.find(part => part.file === file && part.first === first)?.pins;
/** The bytes, kind and pins of each part, in order: what a claim states of the parts it adds. */
const shapeOf = ledger => ledger.parts.map(({ file, first, last, common, pins }) => ({ file, first, last, common, pins: [...pins].sort() }));

// Rule 3: a release frees only what no one else keeps.
test("a release frees only what no other hold pins: with the file owned, L1 frees 0, then L2 frees 40 and the common range stays", { todo: "AC-2" }, async () => {
  const { releaseHold } = await rule();
  // Parts [0, 19] (common, 20 bytes) and [100, 139] (40 bytes), each pinned by L1 and L2; f owned.
  const ledger = frozen({ allowedBytes: 100, ownedFiles: ["f"], parts: [
    partOf("f", 0, 19, { common: true, pins: ["L1", "L2"] }), partOf("f", 100, 139, { pins: ["L1", "L2"] })] });
  const first = releaseHold(ledger, "L1");
  assert.equal(first.freedBytes, 0, "both parts are still pinned by L2");
  const second = releaseHold(first.ledger, "L2");
  assert.equal(second.freedBytes, 40, "[100, 139] is discarded; the common range of an owned file stays");
  assert.deepEqual(second.ledger.parts, [partOf("f", 0, 19, { common: true, pins: [] })]);
  assert.deepEqual(second.ledger.ownedFiles, ["f"]);
});

test("a release frees the common range too when its file has no owner: L1 frees 0, L2 frees 60", { todo: "AC-2" }, async () => {
  const { releaseHold } = await rule();
  const ledger = frozen({ allowedBytes: 100, ownedFiles: [], parts: [
    partOf("f", 0, 19, { common: true, pins: ["L1", "L2"] }), partOf("f", 100, 139, { pins: ["L1", "L2"] })] });
  const first = releaseHold(ledger, "L1");
  assert.equal(first.freedBytes, 0);
  const second = releaseHold(first.ledger, "L2");
  assert.equal(second.freedBytes, 60, "20 + 40 bytes");
  assert.deepEqual(second.ledger.parts, []);
});

test("a release gives back a whole reservation in full and names no part", { todo: "AC-2" }, async () => {
  const { releaseHold } = await rule();
  const ledger = frozen({ allowedBytes: 100, wholes: [{ hold: "h1", bytes: 30 }, { hold: "h2", bytes: 50 }] });
  const answer = releaseHold(ledger, "h1");
  assert.equal(answer.freedBytes, 30);
  assert.deepEqual(answer.ledger.wholes, [{ hold: "h2", bytes: 50 }]);
});

test("a hold the ledger does not name frees 0 and changes nothing", { todo: "AC-2" }, async () => {
  const { releaseHold } = await rule();
  const ledger = frozen({ allowedBytes: 100, wholes: [{ hold: "h1", bytes: 30 }], parts: [partOf("f", 0, 19, { pins: ["L1"] })] });
  const answer = releaseHold(ledger, "never-made");
  assert.equal(answer.freedBytes, 0);
  assert.deepEqual(answer.ledger, ledger);
});

test("a part still loading is kept when its last pin ends", { todo: "AC-2" }, async () => {
  const { releaseHold } = await rule();
  const ledger = frozen({ allowedBytes: 100, parts: [partOf("f", 100, 139, { loading: true, pins: ["L1"] })] });
  const answer = releaseHold(ledger, "L1");
  assert.equal(answer.freedBytes, 0, "its read is not finished");
  assert.deepEqual(answer.ledger.parts, [partOf("f", 100, 139, { loading: true, pins: [] })]);
});

test("a release writes nothing into the ledger it was given", { todo: "AC-2" }, async () => {
  const { releaseHold } = await rule();
  const ledger = frozen({ allowedBytes: 100, wholes: [{ hold: "h1", bytes: 30 }], parts: [partOf("f", 0, 19, { pins: ["L1"] })] });
  assert.doesNotThrow(() => releaseHold(ledger, "L1"));
  assert.doesNotThrow(() => releaseHold(ledger, "h1"));
});

// Rule 2: a shared claim is charged only the ranges not held.
test("a shared claim is charged only the ranges no part holds: [0, 19] held, [140, 209] new, 70 bytes with header 0 and deferred 70", { todo: "AC-2" }, async () => {
  const { admitClaim } = await rule();
  const ledger = frozen({ allowedBytes: 100, ownedFiles: ["f"], parts: [partOf("f", 0, 19, { common: true })] });
  const answer = admitClaim(ledger, "N", shared("f", [[0, 19], [140, 209]], [[0, 19]]));
  assert.equal(answer.refused, undefined);
  assert.equal(answer.chargedBytes, 70, "[140, 209] is 209 - 140 + 1");
  assert.deepEqual(answer.copy, { headerBytes: 0, deferredBytes: 70 }, "the missing range is the claim's largest: all of it is copied after the answer");
  assert.deepEqual(pinsOf(answer.ledger, "f", 0), ["N"]);
  assert.deepEqual(pinsOf(answer.ledger, "f", 140), ["N"]);
  assert.equal(heldOf(answer.ledger), 90, "20 held before, 70 charged");
});

test("a shared claim of ranges nobody holds is charged all of them and splits at the largest: [0, 19], [100, 109], [140, 209] are 100 bytes, 30 before the answer and 70 after", { todo: "AC-2" }, async () => {
  const { admitClaim } = await rule();
  const answer = admitClaim(frozen({ allowedBytes: 1000 }), "N", shared("f", [[0, 19], [100, 109], [140, 209]], [[0, 19]]));
  assert.equal(answer.chargedBytes, 100, "20 + 10 + 70");
  assert.deepEqual(answer.copy, { headerBytes: 30, deferredBytes: 70 }, "the largest range, [140, 209], is deferred; the other 20 + 10 are copied before");
});

test("the split is made file by file: the largest range of each file is deferred", { todo: "AC-2" }, async () => {
  const { admitClaim } = await rule();
  const claim = { kind: "shared", files: [
    { file: "a", ranges: [[0, 9], [100, 199]], commonRanges: [[0, 9]] },
    { file: "b", ranges: [[0, 49], [60, 69]], commonRanges: [] }] };
  const answer = admitClaim(frozen({ allowedBytes: 1000 }), "N", claim);
  assert.equal(answer.chargedBytes, 10 + 100 + 50 + 10);
  assert.deepEqual(answer.copy, { headerBytes: 10 + 10, deferredBytes: 100 + 50 }, "a: 10 before, 100 after; b: 10 before, 50 after");
});

test("a claim of one range is read before the answer: [0, 59] is charged 60 bytes, header 60 and deferred 0", { todo: "AC-2" }, async () => {
  const { admitClaim } = await rule();
  // Rule: `copySplitOf` over the file's claim ranges defers nothing when the claim has one range (design 4.2.3, item 1.2).
  const answer = admitClaim(frozen({ allowedBytes: 100 }), "M", shared("g", [[0, 59]]));
  assert.equal(answer.chargedBytes, 60);
  assert.deepEqual(answer.copy, { headerBytes: 60, deferredBytes: 0 });
});

test("parts a claim adds are cut at its common ranges, the common ones marked, each pinned by the hold, and its file becomes owned", { todo: "AC-2" }, async () => {
  const { admitClaim } = await rule();
  const answer = admitClaim(frozen({ allowedBytes: 1000 }), "N", shared("g", [[0, 99]], [[0, 19]]));
  assert.deepEqual(shapeOf(answer.ledger), [{ file: "g", first: 0, last: 19, common: true, pins: ["N"] },
    { file: "g", first: 20, last: 99, common: false, pins: ["N"] }]);
  assert.deepEqual(answer.ledger.ownedFiles, ["g"]);
  assert.equal(answer.chargedBytes, 100);
});

test("a shared claim is admitted when what it needs is exactly the room, and refused one byte over", { todo: "AC-2" }, async () => {
  const { admitClaim } = await rule();
  // Allowance 100, 30 held by a whole reservation: 70 of room.
  const base = { allowedBytes: 100, wholes: [{ hold: "h", bytes: 30 }] };
  assert.equal(admitClaim(frozen(base), "N", shared("g", [[0, 69]])).chargedBytes, 70);
  const refused = admitClaim(frozen(base), "N", shared("g", [[0, 70]]));
  assert.equal(refused.refused, true, "71 bytes against 70");
  assert.deepEqual(refused.ledger, ledgerOf(base), "a shared refusal leaves the ledger unchanged");
});

test("a shared claim is bounded by the policy's capacity: 40 admitted, 41 refused, where the allowance has room for both", { todo: "AC-2" }, async () => {
  const { admitClaim } = await rule();
  const base = { allowedBytes: 100, capacityBytes: 40 };
  assert.equal(admitClaim(frozen(base), "N", shared("g", [[0, 39]])).chargedBytes, 40);
  assert.equal(admitClaim(frozen(base), "N", shared("g", [[0, 40]])).refused, true);
});

test("a shared claim of ranges all held is charged 0 and admitted with no room left, and pins the parts", { todo: "AC-2" }, async () => {
  const { admitClaim } = await rule();
  const ledger = frozen({ allowedBytes: 20, ownedFiles: ["f"], parts: [partOf("f", 0, 19, { common: true })] });
  const answer = admitClaim(ledger, "N", shared("f", [[0, 19]], [[0, 19]]));
  assert.equal(answer.chargedBytes, 0);
  assert.deepEqual(pinsOf(answer.ledger, "f", 0), ["N"]);
  assert.equal(heldOf(answer.ledger), 20);
});

test("a shared claim of no file is charged 0: a file read from disk is not charged", { todo: "AC-2" }, async () => {
  const { admitClaim } = await rule();
  const answer = admitClaim(frozen({ allowedBytes: 0 }), "N", { kind: "shared", files: [] });
  assert.equal(answer.chargedBytes, 0);
  assert.deepEqual(answer.copy, { headerBytes: 0, deferredBytes: 0 });
});

test("a part another file holds does not cover the claim's file: equal offsets of different files are both charged", { todo: "AC-2" }, async () => {
  const { admitClaim } = await rule();
  const ledger = frozen({ allowedBytes: 100, parts: [partOf("f", 0, 19, { common: true })] });
  assert.equal(admitClaim(ledger, "N", shared("g", [[0, 19]])).chargedBytes, 20);
});

// Rule 2, no trim: unused shared parts make room only for a whole reservation.
test("unused shared parts make room only for a whole reservation: a shared claim of 90 against 100 - 20 is refused, a whole claim of 90 discards the part and is admitted", { todo: "AC-2" }, async () => {
  const { admitClaim } = await rule();
  const ledger = frozen({ allowedBytes: 100, ownedFiles: ["f"], parts: [partOf("f", 0, 19, { common: true })] });
  const refused = admitClaim(ledger, "N", shared("g", [[0, 89]]));
  assert.equal(refused.refused, true, "90 bytes against 80 of room: a shared claim trims nothing");
  const whole = admitClaim(ledger, "N", { kind: "whole", bytes: 90 });
  assert.equal(whole.refused, undefined);
  assert.equal(whole.chargedBytes, 90);
  assert.deepEqual(whole.copy, { headerBytes: 0, deferredBytes: 0 });
  assert.deepEqual(whole.ledger.parts, [], "[0, 19] was discarded first");
  assert.deepEqual(whole.ledger.wholes, [{ hold: "N", bytes: 90 }]);
  assert.equal(heldOf(whole.ledger), 90);
});

// Rule 1: the trim of a whole claim.
test("a whole claim discards unused parts in order only until the rest fit: of two 20-byte parts, 70 bytes discard the first", { todo: "AC-2" }, async () => {
  const { admitClaim } = await rule();
  const ledger = frozen({ allowedBytes: 100, ownedFiles: ["f"], parts: [
    partOf("f", 0, 19, { common: true }), partOf("f", 100, 119, { common: true })] });
  // Parts must fit 100 - 0 - 70 = 30: 40 bytes do not, 20 do.
  const answer = admitClaim(ledger, "N", { kind: "whole", bytes: 70 });
  assert.deepEqual(answer.ledger.parts, [partOf("f", 100, 119, { common: true })]);
  assert.deepEqual(answer.ledger.wholes, [{ hold: "N", bytes: 70 }]);
});

test("a whole claim never discards a pinned or a loading part", { todo: "AC-2" }, async () => {
  const { admitClaim } = await rule();
  const ledger = frozen({ allowedBytes: 100, parts: [partOf("f", 0, 19, { pins: ["L1"] }), partOf("f", 100, 119, { loading: true })] });
  // Both parts stay: 40 held, 60 of room: 60 is admitted, 61 is not.
  assert.equal(admitClaim(ledger, "N", { kind: "whole", bytes: 60 }).chargedBytes, 60);
  const refused = admitClaim(ledger, "N", { kind: "whole", bytes: 61 });
  assert.equal(refused.refused, true);
  assert.deepEqual(refused.ledger.parts, ledger.parts, "nothing was free to discard");
});

test("a whole claim is admitted when the room is exactly its bytes and refused one byte over", { todo: "AC-2" }, async () => {
  const { admitClaim } = await rule();
  const base = { allowedBytes: 100, wholes: [{ hold: "h", bytes: 30 }] };
  assert.equal(admitClaim(frozen(base), "N", { kind: "whole", bytes: 70 }).chargedBytes, 70);
  assert.equal(admitClaim(frozen(base), "N", { kind: "whole", bytes: 71 }).refused, true);
});

test("a refused whole claim keeps the trim: the unused part is gone from the ledger the refusal returns", { todo: "AC-2" }, async () => {
  const { admitClaim } = await rule();
  // 50 held whole and a 20-byte unused part; 60 more do not fit even with the part gone (100 - 50 = 50).
  const ledger = frozen({ allowedBytes: 100, wholes: [{ hold: "h", bytes: 50 }], ownedFiles: ["f"], parts: [partOf("f", 0, 19, { common: true })] });
  const answer = admitClaim(ledger, "N", { kind: "whole", bytes: 60 });
  assert.equal(answer.refused, true);
  assert.deepEqual(answer.ledger.parts, [], "the store trims before it refuses (`#hold`)");
  assert.deepEqual(answer.ledger.wholes, [{ hold: "h", bytes: 50 }]);
});

test("an admission writes nothing into the ledger it was given", { todo: "AC-2" }, async () => {
  const { admitClaim } = await rule();
  const ledger = frozen({ allowedBytes: 100, ownedFiles: ["f"], parts: [partOf("f", 0, 19, { common: true })] });
  assert.doesNotThrow(() => admitClaim(ledger, "N", shared("f", [[0, 19], [140, 209]], [[0, 19]])));
  assert.doesNotThrow(() => admitClaim(ledger, "N", { kind: "whole", bytes: 90 }));
  assert.doesNotThrow(() => admitClaim(ledger, "N", { kind: "whole", bytes: 1000 }));
});

test("two admissions in turn see each other: a second claim of the same ranges is charged 0 and shares the pin", { todo: "AC-2" }, async () => {
  const { admitClaim } = await rule();
  const first = admitClaim(frozen({ allowedBytes: 100 }), "N", shared("f", [[0, 49]]));
  const second = admitClaim(first.ledger, "M", shared("f", [[0, 49]]));
  assert.equal(second.chargedBytes, 0);
  assert.deepEqual([...pinsOf(second.ledger, "f", 0)].sort(), ["M", "N"]);
});

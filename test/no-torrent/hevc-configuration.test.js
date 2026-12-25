import assert from "node:assert/strict";
import test from "node:test";
import { hevcConfiguration, hevcConfigurationFromUnits, hevcSequence } from "../../services/media/container/hevc-configuration.js";
import { firstFailingLength } from "./helpers/argument-limit.js";
import { hevcConfigurationRecord } from "./helpers/nal-streams.js";

// Captured from a synthetic 64x64 lavfi source, encoded at ten frames per second.
const vps = Buffer.from("40010c01ffff01600000030090000003000003001e959809", "hex");
const sps = Buffer.from("42010101600000030090000003000003001ea020810596566924caf0168080000003008000000504", "hex");
const pps = Buffer.from("4401c172b42240", "hex");

test("HEVC in-band declarations preserve dimensions, reorder depth, chroma and timing in hvcC", () => {
  const facts = hevcConfigurationFromUnits(vps, sps, pps);
  assert.equal(facts.width, 64);
  assert.equal(facts.height, 64);
  assert.equal(facts.bitDepth, 8);
  assert.equal(facts.chromaFormat, 1);
  assert.equal(facts.fps, 10);
  assert.equal(facts.timingTickSeconds, 0.1);
  assert.ok(facts.reorderDepth > 0);
  const bytes = Buffer.from(facts.codecPrivateB64, "base64");
  assert.equal(bytes[16] & 3, facts.chromaFormat);
  const decoded = hevcConfiguration(bytes);
  assert.equal(decoded.fps, 10);
  assert.equal(decoded.reorderDepth, facts.reorderDepth);
  assert.equal(decoded.nalLengthBytes, 4);
});

test("truncated, mismatched and multilayer HEVC declarations cannot become decoder facts", () => {
  assert.throws(() => hevcSequence(sps.subarray(0, 18)), /HEVC.*truncated/);
  const layered = Buffer.from(sps); layered[1] |= 8;
  assert.throws(() => hevcSequence(layered), /multilayer/);
  const bytes = Buffer.from(hevcConfigurationFromUnits(vps, sps, pps).codecPrivateB64, "base64");
  assert.throws(() => hevcConfiguration(bytes.subarray(0, bytes.length - 1)), /exceeds/);
  bytes[23] = 34;
  assert.throws(() => hevcConfiguration(bytes), /does not match/);
});

// torrent-tv/meta#582: the reorder depth is the largest any sequence parameter set declares, however many there are.

/** The one sequence parameter set of a record that holds back `reorder` pictures. */
const sequenceSet = reorder => hevcConfigurationRecord({ reorder }).subarray(28);

/** An `hvcC` of these sequence parameter sets, in arrays of at most 65535 units each. */
function recordOf(sets) {
  const arrays = [];
  for (let from = 0; from < sets.length; from += 65535) {
    const units = sets.slice(from, from + 65535);
    const header = Buffer.from([0xa1, units.length >> 8, units.length & 255]);
    arrays.push(Buffer.concat([header, ...units.map(unit => Buffer.concat([Buffer.from([unit.length >> 8, unit.length & 255]), unit]))]));
  }
  const fixed = Buffer.alloc(23);
  fixed[0] = 1;
  fixed[21] = 3;
  fixed[22] = arrays.length;
  return Buffer.concat([fixed, ...arrays]);
}

test("the reorder depth of several sequence parameter sets is the largest, wherever it stands", () => {
  for (const depths of [[3, 1, 2], [1, 3, 2], [1, 2, 3], [2, 2]]) {
    assert.equal(hevcConfiguration(recordOf(depths.map(sequenceSet))).reorderDepth, Math.max(...depths), `${depths}`);
  }
});

test("a configuration of more sequence parameter sets than a call takes arguments is read", { timeout: 60_000 }, () => {
  const count = firstFailingLength();
  const sets = Array.from({ length: count }, () => sequenceSet(1));
  sets[count >> 1] = sequenceSet(3);
  const facts = hevcConfiguration(recordOf(sets));
  assert.equal(facts.reorderDepth, 3);
  assert.equal(facts.width, 64);
});

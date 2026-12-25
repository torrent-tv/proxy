/**
 * @file Whether an MPEG-4 packet declares a packed stream (DivX user data ending in `p`), read in time in proportion
 * to the packet (torrent-tv/meta#581). The packets are built from ISO/IEC 14496-2: a VOL, a VOP header and user data.
 */

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { Mpeg4PictureTiming } from "../../services/media/container/mpeg4-picture-timing.js";
import { bitsToBytes, mpeg4Configuration } from "./helpers/codec-headers.js";
import { assertLinear, forGeneratedTexts } from "./helpers/linear-text.js";

const VOL = mpeg4Configuration({ resolution: 30000 });
/** An I picture: type 0, no seconds, marker, increment 0 in 15 bits, marker, coded. */
const VOP = Buffer.concat([Buffer.from([0, 0, 1, 0xb6]), bitsToBytes([[0, 2], [0, 1], [1, 1], [0, 15], [1, 1], [1, 1]])]);
const userData = (text) => Buffer.concat([Buffer.from([0, 0, 1, 0xb2]), Buffer.from(text, "latin1")]);

/** A packet with this user data before the picture, where the next start code ends it, and one where the packet does. */
const packetsOf = (text) => [Buffer.concat([userData(text), VOL, VOP]), Buffer.concat([VOL, VOP, userData(text)])];

const packedOf = (packet) => new Mpeg4PictureTiming().prepare(packet, 0).packed;

/** Chosen: the NUL bytes of the large packet. A list with an 8-byte entry for each of them is 128 MiB. */
const NULS = 16 * 1024 * 1024;

/**
 * Run in its own process, so that the peak of its memory is that of one packet. The packet is written out before the
 * first reading, and the peak only rises, so the second reading less the first is what reading the packet added.
 */
const READ_AFTER_NULS = `
  const [moduleUrl, nuls, rest] = process.argv.slice(1);
  const { Mpeg4PictureTiming } = await import(moduleUrl);
  const tail = Buffer.from(rest, "base64");
  const packet = Buffer.alloc(Number(nuls) + tail.length);
  packet.fill(0);
  tail.copy(packet, Number(nuls));
  const before = process.resourceUsage().maxRSS;
  const { packed } = new Mpeg4PictureTiming().prepare(packet, 0);
  process.stdout.write(JSON.stringify({ packed, addedKib: process.resourceUsage().maxRSS - before }));
`;

test("user data is packed where a NUL-delimited run holds `DivX` and ends with a `p` after it", () => {
  const afterManyNuls = `${"\0".repeat(1000)}DivX503b1393p`;
  const twiceInOneRun = "DivX5DivX503p";
  for (const text of ["DivX503b1393p", "DivXp", "xDivX5p", "DivX\np", "DivXp\0a", "a\0DivX5p", "DivX5\0DivX5p",
    afterManyNuls, twiceInOneRun, "DivXpDivXp"]) {
    for (const packet of packetsOf(text)) assert.equal(packedOf(packet), true, JSON.stringify(text));
  }
  for (const text of ["DivX503b1393", "DivXpa", "DivXp\n", "pDivX", "DivXpDivX", "DivX5DivX5", "DivX\0p", "DivX\0ap", "DivXP", "divxp", "Divp", "p", ""]) {
    for (const packet of packetsOf(text)) assert.equal(packedOf(packet), false, JSON.stringify(text));
  }
  assert.equal(packedOf(Buffer.concat([Buffer.from("DivXp\0", "latin1"), VOL, VOP])), true, "at the first byte of a packet");
});

test("a stream declared packed stays packed for the packets after the declaration", () => {
  const timing = new Mpeg4PictureTiming();
  const [declaring] = packetsOf("DivX503b1393p");
  timing.prepare(declaring, 0).commit();
  assert.equal(timing.prepare(Buffer.concat([VOL, VOP]), 0).packed, true);
});

test("a packet is taken as packed as the expression before the scan took it", () => {
  forGeneratedTexts(5825, ["DivX", "DivX", "D", "i", "v", "X", "Div", "p", "p", "P", "x", "\0", "\n", "\r", " ", "a", "é"], (text) => {
    for (const packet of packetsOf(text)) {
      assert.equal(packedOf(packet), /DivX[^\0]*p(?=\0|$)/.test(packet.toString("latin1")), JSON.stringify(text));
    }
  });
});

test("a packet that repeats `DivX` with no packed mark is read in linear time", () => {
  assertLinear(2000, (size) => {
    const [packet] = packetsOf("DivX".repeat(size));
    return () => packedOf(packet);
  });
});

test("a packet of many NUL bytes is read without a list that grows with their number", () => {
  const [, endingWithMark] = packetsOf("DivX503b1393p");
  const child = spawnSync(process.execPath, [
    "--require", fileURLToPath(new URL("./support/refuse-torrent.cjs", import.meta.url)),
    "--input-type=module", "--eval", READ_AFTER_NULS,
    new URL("../../services/media/container/mpeg4-picture-timing.js", import.meta.url).href,
    String(NULS), endingWithMark.toString("base64")
  ], { encoding: "utf8", timeout: 60_000 });
  assert.equal(child.status, 0, `${child.signal ?? child.status}: ${child.stderr?.slice(-2000)}`);
  const { packed, addedKib } = JSON.parse(child.stdout);
  assert.equal(packed, true);
  // Half of the list: 4 bytes for each NUL.
  assert.ok(addedKib * 1024 < 4 * NULS, `reading ${NULS} NUL bytes added ${Math.round(addedKib / 1024)} MiB`);
});

/**
 * @file A `.torrent` file is read when its lengths give as many pieces as it holds hashes, and refused otherwise
 * (torrent-tv/meta#588). The files are built here and only parsed; no torrent is made.
 */

import assert from "node:assert/strict";
import test from "node:test";

import { deriveSourceKey } from "../../utils/torrent-source-key.js";
import { fileEntry, hashes, torrentFile } from "./helpers/torrent-file.js";

const LONGEST_PIECE = 2 ** 32;

/** The fields a hybrid of versions 1 and 2 (BEP 52) adds to `info`. */
const VERSION_2 = {
  "meta version": 2,
  "file tree": { "a.mkv": { "": { length: 100, "pieces root": Buffer.alloc(32, 1) } } }
};

const ACCEPTED = {
  "a last piece shorter than the rest": { length: 100, pieceLength: 64, pieces: hashes(2) },
  "a last piece as long as the rest": { length: 128, pieceLength: 64, pieces: hashes(2) },
  "one byte in the last piece": { length: 129, pieceLength: 64, pieces: hashes(3) },
  "one piece exactly filled": { length: 64, pieceLength: 64, pieces: hashes(1) },
  "one piece longer than the content": { length: 100, pieceLength: LONGEST_PIECE, pieces: hashes(1) },
  "one filled piece of the longest length": { length: LONGEST_PIECE, pieceLength: LONGEST_PIECE, pieces: hashes(1) },
  "two pieces of the longest length": { length: LONGEST_PIECE + 1, pieceLength: LONGEST_PIECE, pieces: hashes(2) },
  "pieces of one byte": { length: 3, pieceLength: 1, pieces: hashes(3) },
  "pieces that cross files": {
    files: [fileEntry("a.mkv", 100), fileEntry("b.mkv", 100)], pieceLength: 64, pieces: hashes(4)
  },
  "padding files": {
    files: [fileEntry("a.mkv", 10), fileEntry("54", 54, { padding: true }), fileEntry("b.mkv", 10),
      fileEntry("54", 54, { padding: true }), fileEntry("c.mkv", 10)],
    pieceLength: 64,
    pieces: hashes(3)
  },
  "a file of zero bytes among others": {
    files: [fileEntry("a.mkv", 100), fileEntry("empty.txt", 0), fileEntry("b.mkv", 28)], pieceLength: 64, pieces: hashes(2)
  },
  "one file of zero bytes": { length: 0, pieceLength: 64, pieces: hashes(0) },
  "two files of zero bytes": { files: [fileEntry("a", 0), fileEntry("b", 0)], pieceLength: 64, pieces: hashes(0) },
  "the fields of both versions of the format": { length: 100, pieceLength: 64, pieces: hashes(2), info: VERSION_2 }
};

for (const [name, facts] of Object.entries(ACCEPTED)) {
  test(`a torrent is named by its infohash with ${name}`, async () => {
    const file = torrentFile(facts);
    assert.equal(await deriveSourceKey("torrent", file.source), `torrent:${file.infoHash}`);
  });
}

/** Torrents that hold another number of hashes than their lengths give, and what the refusal says of each. */
const OTHER_COUNT = {
  "one hash fewer than pieces": [{ length: 129, pieceLength: 64, pieces: hashes(2) },
    "states 129 bytes in pieces of 64, which is 3 pieces, and holds 2 piece hashes"],
  "one hash more than pieces": [{ length: 128, pieceLength: 64, pieces: hashes(3) },
    "states 128 bytes in pieces of 64, which is 2 pieces, and holds 3 piece hashes"],
  "no hash": [{ length: 100, pieceLength: 64, pieces: hashes(0) },
    "states 100 bytes in pieces of 64, which is 2 pieces, and holds 0 piece hashes"],
  "a hash and no content": [{ length: 0, pieceLength: 64, pieces: hashes(1) },
    "states 0 bytes in pieces of 64, which is 0 pieces, and holds 1 piece hashes"],
  "hashes for its first file only": [
    { files: [fileEntry("a.mkv", 100), fileEntry("b.mkv", 100)], pieceLength: 64, pieces: hashes(2) },
    "states 200 bytes in pieces of 64, which is 4 pieces, and holds 2 piece hashes"],
  "the longest content and one hash": [{ length: Number.MAX_SAFE_INTEGER, pieceLength: 1, pieces: hashes(1) },
    "states 9007199254740991 bytes in pieces of 1, which is 9007199254740991 pieces, and holds 1 piece hashes"]
};

for (const [name, [facts, said]] of Object.entries(OTHER_COUNT)) {
  test(`a torrent is refused with ${name}, and both numbers are said`, async () => {
    await assert.rejects(deriveSourceKey("torrent", torrentFile(facts).source), (error) => {
      assert.ok(error.message.includes(said), error.message);
      return true;
    });
  });
}

/** Torrents whose lengths or hashes are not what the format allows, and the stated number the refusal names. */
const NOT_ALLOWED = {
  "hashes that are not whole": [{ length: 100, pieceLength: 64, pieces: hashes(2).subarray(0, 30) },
    "states 100 bytes in pieces of 64, which is 2 pieces, and holds 30 bytes of piece hashes"],
  "a byte after its hashes": [{ length: 100, pieceLength: 64, pieces: Buffer.concat([hashes(2), Buffer.alloc(1)]) },
    "states 100 bytes in pieces of 64, which is 2 pieces, and holds 41 bytes of piece hashes"],
  "a number in the place of its hashes": [{ length: 100, pieceLength: 64, pieces: 40 },
    "states 100 bytes in pieces of 64, which is 2 pieces, and holds no piece hashes"],
  // No content and no hash: the count agrees, so only the piece length is wrong.
  "a negative piece length": [{ length: 0, pieceLength: -1, pieces: hashes(0) }, "pieces of -1"],
  "a piece length one past the longest": [{ length: 100, pieceLength: LONGEST_PIECE + 1, pieces: hashes(1) },
    "pieces of 4294967297"],
  "a text in the place of its piece length": [{ length: 100, pieceLength: "64", pieces: hashes(2) },
    "states 100 bytes in pieces of a length that is not a number, which is not a whole number from 1 to 4294967296"],
  // The sum is 100 bytes, two pieces, so only the file's own length is wrong.
  "a file of negative length": [
    { files: [fileEntry("a.mkv", 200), fileEntry("b.mkv", -100)], pieceLength: 64, pieces: hashes(2) },
    "states a file of -100 bytes, which is not a whole number from 0"],
  "a file longer than a whole number holds exactly": [
    { length: Number.MAX_SAFE_INTEGER + 1, pieceLength: LONGEST_PIECE, pieces: hashes(1) },
    "states a file of 9007199254740992 bytes, which is not a whole number from 0 to 9007199254740991"],
  "files whose sum is longer than a whole number holds exactly": [
    { files: [fileEntry("a.mkv", Number.MAX_SAFE_INTEGER), fileEntry("b.mkv", 1)], pieceLength: LONGEST_PIECE, pieces: hashes(1) },
    "states 9007199254740992 bytes, which is more than 9007199254740991"]
};

for (const [name, [facts, said]] of Object.entries(NOT_ALLOWED)) {
  test(`a torrent is refused with ${name}`, async () => {
    await assert.rejects(deriveSourceKey("torrent", torrentFile(facts).source), (error) => {
      assert.ok(error.message.includes(said), error.message);
      return true;
    });
  });
}

test("a torrent is refused with a piece length of zero", async () => {
  await assert.rejects(deriveSourceKey("torrent", torrentFile({ length: 0, pieceLength: 0, pieces: hashes(0) }).source));
});

test("a torrent is refused with a list in the place of its hashes", async () => {
  await assert.rejects(deriveSourceKey("torrent", torrentFile({ length: 100, pieceLength: 64, pieces: [1, 2] }).source));
});

test("a torrent of version 2 only is refused", async () => {
  await assert.rejects(deriveSourceKey("torrent", torrentFile({ length: 100, pieceLength: 64, info: VERSION_2 }).source));
});

test("a magnet, which states no pieces, is named by its infohash", async () => {
  const { infoHash } = torrentFile({ length: 100, pieceLength: 64, pieces: hashes(2) });
  assert.equal(await deriveSourceKey("magnet", `magnet:?xt=urn:btih:${infoHash}&dn=Film`), `torrent:${infoHash}`);
});

test("the 20 bytes of an infohash, which state no pieces, are named by it", async () => {
  const { infoHash } = torrentFile({ length: 100, pieceLength: 64, pieces: hashes(2) });
  const source = Buffer.from(infoHash, "hex").toString("base64");
  assert.equal(await deriveSourceKey("torrent", source), `torrent:${infoHash}`);
});

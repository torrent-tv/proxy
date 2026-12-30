/**
 * @file A dictionary whose keys are numbers is read with memory in proportion to its text and with the values it had
 * before, by every copy of `bencode` that a torrent library reads outside bytes with (torrent-tv/meta#588, OpenSpec
 * change `stated-number-keys`).
 *
 * Every read is in a child process of its own with a heap of 100 MB (`helpers/limited-child.js`). The readers are the
 * cases of `helpers/stated-strings-child.js`: each library's own reader over a stand-in wire, response or socket. No
 * torrent client, tracker, DHT node or torrent is created, and nothing is connected.
 */

import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { answered } from "./helpers/limited-child.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
/** The installed copies: stated-strings.test.js checks that the readers have no other. */
const COPIES = [["4.0.1", "node_modules/bencode"], ["2.0.3", "node_modules/k-rpc-socket/node_modules/bencode"]]
  .map(([version, folder]) => ({ version, folder: path.join(ROOT, folder) }));

/** The dictionaries of one text. */
const COUNT = 3_000;
/**
 * Chosen: how many times the heap of a dictionary with word keys one with number keys may take. Measured 1.3 to 1.9
 * times (2026-12-30, Node 24.23.0: design.md of the change, "The way").
 */
const TIMES = 4;
/** The keys of a dictionary, in the order of its text. */
const NUMBERS = [["1000"], ["499"], ["1023"], ["0", "1000"], ["1000", "1001"], ["1000", "2019", "3000"], ["name", "1000"]];
const WORDS = ["word", "wore", "worn"];
const dictionary = (keys) => `d${keys.map((key) => `${key.length}:${key}0:`).join("")}e`;

for (const { version, folder } of COPIES) {
  test(`bencode ${version} takes memory in proportion to a text of dictionaries with number keys`,
    () => {
      const wordsOf = (keys) => keys.map((_, index) => WORDS[index]);
      const { heap } = answered("number-keys-child.js", "heap", folder, String(COUNT),
        ...NUMBERS.flatMap((keys) => [dictionary(keys), dictionary(wordsOf(keys))]));
      const larger = NUMBERS.map((keys, index) => ({ keys: keys.join(), numbers: heap[2 * index], words: heap[2 * index + 1] }))
        .filter(({ numbers, words }) => !(numbers <= TIMES * words));
      assert.deepEqual(larger, []);
    });

  test(`bencode ${version} gives the keys, order, values and encoding of a dictionary as before`, () => {
    const { replaced, withNumbers, differences } = answered("number-keys-child.js", "kept", folder);
    assert.deepEqual({ replaced, differences }, { replaced: true, differences: [] });
    assert.ok(withNumbers > 4_000, `${withNumbers} of the texts have a number key`);
  });
}

for (const [reader, name] of [
  ["extension", "an extended handshake"],
  ["message", "a ut_metadata message"],
  ["description", "a description"],
  ["pex", "a ut_pex message"],
  ["tracker", "a tracker's answer"],
  ["dht", "a DHT packet"],
  ["file", "a .torrent file"]
]) {
  test(`${name} with many dictionaries of number keys is read like one with word keys`, () => {
    const { read } = answered("stated-strings-child.js", reader, "word");
    assert.ok(read, "the reader answers");
    assert.deepEqual(answered("stated-strings-child.js", reader, "1000").read, read);
  });
}

const other = { 3: 1 };
for (const [what, decode] of [
  // It names the key it is asked about as a known copy does.
  ["without the function that reads a dictionary", Object.assign(() => ({ ff: 0 }), { buffer() {} })],
  ["that names its keys in an unknown way", Object.assign(() => other, { buffer() {}, dictionary: () => other })]
]) {
  test(`a copy ${what} is refused by its folder`, async () => {
    const { holdNumberKeys } = await import("../../utils/bencoded-number-keys.js");
    assert.throws(() => holdNumberKeys(decode, "/a/copy"), /bencode.*\/a\/copy/);
  });
}

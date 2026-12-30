/**
 * @file A torrent whose path or name has `..` as a component, whose name is longer than 765 bytes, or a description
 * that cannot be read, is refused where it is read (torrent-tv/meta#588, OpenSpec change `stated-paths`).
 *
 * Every torrent is built bytes, read as data. A magnet's description is given to `getTorrent` over the stand-in client of
 * helpers/torrent-client.js: no torrent client, tracker or torrent is created. That the parser is not reached is counted
 * at `bencode.decode`, which `parse-torrent` calls for every bytes it parses.
 */

import assert from "node:assert/strict";
import test from "node:test";
import bencode from "bencode";

import { readStated } from "../../utils/bencoded-values.js";
import { deriveSourceKey } from "../../utils/torrent-source-key.js";
import { ClientStandIn, TorrentStandIn, poolOver } from "./helpers/torrent-client.js";
import { hashes, torrentFile } from "./helpers/torrent-file.js";

/** A backstop: every check waits for an event, never for this time. */
const BOUND = { timeout: 10_000 };

/** A text of a refused path or name, which must not be said. */
const MARKER = "kept-out-of-the-answer";
const BOM = Buffer.from([0xef, 0xbb, 0xbf]);
const BYTE_FF = Buffer.from([0xff]);
const join = (...parts) => Buffer.concat(parts.map((part) => Buffer.from(part)));

/** A torrent of one file under `name`. */
const named = (name, info = {}) => torrentFile({ length: 100, pieceLength: 64, pieces: hashes(2), info: { name, ...info } });
/** A torrent of one entry in a list of files, with these fields besides its length. */
const entry = (fields, info = {}) =>
  torrentFile({ files: [{ length: 100, ...fields }], pieceLength: 64, pieces: hashes(2), info });

const REFUSED = {
  "a path element that is ..": entry({ path: ["..", "a.mkv"] }),
  "a later path element that is ..": entry({ path: ["a", "b", ".."] }),
  "a path element that begins with ../": entry({ path: ["../a.mkv"] }),
  "a path element that ends with /..": entry({ path: ["a/.."] }),
  "a path element with .. between separators": entry({ path: ["a/../b.mkv"] }),
  "a path element of a separator and ..": entry({ path: ["/.."] }),
  "a path that is one string": entry({ path: "a/../b.mkv" }),
  "a path.utf-8 element": entry({ path: ["a.mkv"], "path.utf-8": ["..", "a.mkv"] }),
  "a path.utf-8 that is one string": entry({ path: ["a.mkv"], "path.utf-8": "a/.." }),
  "a path beside a path.utf-8 that has none": entry({ path: [".."], "path.utf-8": ["a.mkv"] }),
  "a name that is ..": named(".."),
  "a name with .. as a component": named("a/../b"),
  "a name.utf-8": named("Film", { "name.utf-8": "../Film" }),
  "a name beside a name.utf-8 that has none": named("..", { "name.utf-8": "Film" }),
  "the path of a torrent of one file": named("Film", { path: [".."] }),
  "a path element of .. after a byte order mark": entry({ path: [join(BOM, ".."), "a.mkv"] }),
  "a name of .. after a byte order mark": named(join(BOM, "../a")),
  "a long path element of .. after a byte order mark": entry({ path: [join(BOM, "../", "a".repeat(2_000))] }),
  "a .. after a separator that follows a byte that is no UTF-8": entry({ path: [join(BYTE_FF, "/..")] }),
  "a .. beside a marked text": entry({ path: [`${MARKER}/../${MARKER}`] })
};

/** `\\` ends a component as `/` does: the parser's `path` splits at both on Windows. */
const BY_BACKSLASH = {
  "a path element that begins with .. and a backslash": entry({ path: ["..\\a.mkv"] }),
  "a path element that ends with a backslash and ..": entry({ path: ["a\\.."] }),
  "a path element with .. between backslashes": entry({ path: ["a\\..\\b.mkv"] }),
  "a path element with .. between a separator of each kind": entry({ path: ["a/..\\b.mkv"] }),
  "a path that is one string with backslashes": entry({ path: "a\\..\\b.mkv" }),
  "a path.utf-8 element with a backslash": entry({ path: ["a.mkv"], "path.utf-8": ["..\\a.mkv"] }),
  "a name with .. and a backslash": named("..\\a"),
  "a name.utf-8 with a backslash and ..": named("Film", { "name.utf-8": `${MARKER}\\..` })
};

/** The longest name a file system takes, in bytes of UTF-8. */
const LONGEST_NAME = 765;
/** A name of `bytes` bytes of one-byte letters, which begins with the marked text. */
const nameOf = (bytes) => `${MARKER}${"n".repeat(bytes - MARKER.length)}`;

const TOO_LONG = {
  "a name of 766 bytes": named(nameOf(LONGEST_NAME + 1)),
  "a name of 766 bytes over its files": entry({ path: ["a.mkv"] }, { name: nameOf(LONGEST_NAME + 1) }),
  "a name.utf-8 of 766 bytes": named("Film", { "name.utf-8": nameOf(LONGEST_NAME + 1) }),
  "a name of 766 bytes beside a short name.utf-8": named(nameOf(LONGEST_NAME + 1), { "name.utf-8": "Film" }),
  "a name of 383 letters of two bytes": named("é".repeat(383)),
  "a name of 766 bytes with its byte order mark": named(join(BOM, nameOf(LONGEST_NAME - 2)))
};

const TAKEN = {
  "two dots inside a component": entry({ path: ["a..b", "..a", "a..", "a..b/c"] }),
  "three dots": entry({ path: ["...", "a/.../b"] }),
  "one dot": entry({ path: [".", "a/./b", "./a.mkv"] }),
  "one dot beside another character": entry({ path: [".a", "a.", "a./.a"] }),
  "separators in a path": entry({ path: ["/", "a//b/", "\\", "a\\\\b\\"] }),
  "separators in a name": named("a/b\\c/"),
  "dots beside a backslash that are no parent component": entry({ path: ["a..\\b", "...\\.", ".\\..a"] }),
  "a name of 765 bytes": named(nameOf(LONGEST_NAME)),
  "a name.utf-8 of 765 bytes": named("Film", { "name.utf-8": nameOf(LONGEST_NAME) }),
  "a name of 255 letters of three bytes": named("€".repeat(255)),
  "a path element longer than a name": entry({ path: ["a".repeat(10_000)] }),
  "a path.utf-8 that is one string longer than a name": entry({ path: ["a"], "path.utf-8": "a".repeat(10_000) }),
  "a long string under another key": named("Film", { source: "a".repeat(10_000) }),
  "a byte order mark that does not start the text": entry({ path: [join("a/", BOM, "..")] }),
  "a second byte order mark": entry({ path: [join(BOM, BOM, "..")] }),
  "a byte that is no UTF-8 beside two dots": entry({ path: [join("..", BYTE_FF), join(BYTE_FF, "..")] }),
  "two dots under other keys": torrentFile({
    length: 100, pieceLength: 64, pieces: hashes(2), info: { source: "..", paths: ["../a"], names: "a/.." }
  }),
  "a long path without ..": entry({ path: Array.from({ length: 20_000 }, () => "a..b/c.") })
};

/** Refused from a file, with a reason that holds `said` and no text of the torrent. */
function refusedFromFile(cases, said, marks = {}) {
  for (const [what, file] of Object.entries(cases)) {
    test(`the reading of a torrent with ${what} throws and says ${said}`, marks, () => {
      assert.throws(() => readStated(file.bytes), (error) => {
        assert.match(error.message, said);
        assert.ok(!error.message.includes(MARKER), error.message);
        return true;
      });
    });

    for (const [how, options] of [["", {}], [" and what it states is asked for", { admitValues: () => assert.fail("asked") }]]) {
      test(`a torrent file with ${what}${how} is refused as unreadable before it is parsed`, marks, async (t) => {
        const parses = t.mock.method(bencode, "decode");
        await assert.rejects(deriveSourceKey("torrent", file.source, options), (error) => {
          assert.match(error.message, /^Could not read an infohash from this torrent: /);
          assert.match(error.message, said);
          assert.ok(!error.message.includes(MARKER), error.message);
          return true;
        });
        assert.equal(parses.mock.callCount(), 0);
      });
    }
  }
}

refusedFromFile(REFUSED, /\bpath\b/i);
refusedFromFile(BY_BACKSLASH, /\bpath\b/i);
refusedFromFile(TOO_LONG, /\bname\b/i);

for (const [what, file] of Object.entries(TAKEN)) {
  test(`a torrent file with ${what} is taken`, async (t) => {
    const parses = t.mock.method(bencode, "decode");
    readStated(file.bytes);
    assert.equal(await deriveSourceKey("torrent", file.source), `torrent:${file.infoHash}`);
    assert.equal(parses.mock.callCount(), 1, "the parser is counted here");
  });
}

test("20 bytes of an infohash whose values are asked for are refused as unreadable", async () => {
  const source = Buffer.from(named("Film").infoHash, "hex").toString("base64");
  await assert.rejects(deriveSourceKey("torrent", source, { admitValues: () => assert.fail("asked") }),
    /^Error: Could not read an infohash from this torrent: Not bencoded text/);
});

/** Ask for `file` by magnet and give the added torrent `metadata`. */
async function openWith(t, file, metadata) {
  const client = new ClientStandIn();
  const { pool } = poolOver(t, client);
  const adding = new Promise((resolve) => { client.once("added", resolve); });
  const answering = pool.getTorrent("magnet", `magnet:?xt=urn:btih:${file.infoHash}`).catch((error) => error);
  const torrent = await adding;
  assert.ok(torrent instanceof TorrentStandIn);
  const parses = t.mock.method(bencode, "decode");
  await torrent._onMetadata(metadata);
  return { torrent, parses, answering };
}

/** A description comes as bytes: a `Buffer`, or the plain `Uint8Array` that `ut_metadata` gives. */
const FORMS = { "a Buffer": (bytes) => bytes, "a Uint8Array": (bytes) => new Uint8Array(bytes) };

/** Refused from a peer's description: the torrent ends unparsed, and the request is answered with the reason. */
function refusedFromPeer(cases, said, marks = {}) {
  for (const [form, bytesOf] of Object.entries(FORMS)) {
    for (const [what, file] of Object.entries(cases)) {
      test(`a peer's description in ${form} with ${what} ends the torrent unparsed, and the request says why`,
        { ...BOUND, ...marks }, async (t) => {
          const { torrent, parses, answering } = await openWith(t, file, bytesOf(file.bytes));
          assert.deepEqual(torrent.builtFrom, []);
          assert.equal(torrent.destroyed, true);
          assert.equal(parses.mock.callCount(), 0);
          const answer = await answering;
          assert.match(answer.message, said);
          assert.ok(!answer.message.includes(MARKER), answer.message);
        });
    }
  }
}

/** The cases of these names. */
const only = (cases, ...names) => Object.fromEntries(names.map((name) => [name, cases[name]]));

refusedFromPeer(only(REFUSED, "a path element with .. between separators", "a path.utf-8 element",
  "a name with .. as a component", "a name of .. after a byte order mark", "a .. beside a marked text"), /\bpath\b/i);
refusedFromPeer(only(BY_BACKSLASH, "a path element with .. between backslashes", "a name with .. and a backslash"),
  /\bpath\b/i);
refusedFromPeer(only(TOO_LONG, "a name of 766 bytes", "a name.utf-8 of 766 bytes"), /\bname\b/i);

for (const [form, bytesOf] of Object.entries(FORMS)) {
  for (const what of ["a long path without ..", "a name of 765 bytes"]) {
    test(`a peer's description in ${form} with ${what} builds the torrent`, BOUND, async (t) => {
      const file = TAKEN[what];
      const { torrent, answering } = await openWith(t, file, bytesOf(file.bytes));
      assert.deepEqual(torrent.builtFrom.map(({ infoHash }) => infoHash), [file.infoHash]);
      assert.equal(await answering, torrent);
    });
  }
}

test("a description that is a part of a larger memory is read at its place", BOUND, async (t) => {
  const file = REFUSED["a name with .. as a component"];
  const memory = new Uint8Array(file.bytes.length + 14);
  memory.set(file.bytes, 7);
  const { torrent, parses, answering } = await openWith(t, file, memory.subarray(7, 7 + file.bytes.length));
  assert.deepEqual(torrent.builtFrom, []);
  assert.equal(parses.mock.callCount(), 0);
  assert.match((await answering).message, /\bpath\b/i);
});

/** Descriptions `readStated` cannot read; the parser takes the second. */
const UNREADABLE = {
  "that is no bencode": Buffer.from("not a torrent"),
  "with a length written with a plus before a name of ..": Buffer.from(
    `d4:infod6:lengthi1e4:name+2:..12:piece lengthi64e6:pieces20:${"h".repeat(20)}ee`)
};

for (const [what, bytes] of Object.entries(UNREADABLE)) {
  test(`a description ${what} ends the torrent unparsed with the error of its reading`,
    BOUND, async (t) => {
      const { torrent, parses, answering } = await openWith(t, named("Film"), bytes);
      assert.deepEqual(torrent.builtFrom, []);
      assert.equal(torrent.destroyed, true);
      assert.equal(parses.mock.callCount(), 0);
      assert.match((await answering).message, /^Not bencoded text at byte \d+$/);
    });
}

test("a description cut short in a larger memory is read to its own end only", BOUND, async (t) => {
  const file = named("Film");
  const { torrent, parses, answering } = await openWith(t, file, new Uint8Array(file.bytes).subarray(0, -1));
  assert.deepEqual(torrent.builtFrom, []);
  assert.equal(parses.mock.callCount(), 0);
  assert.match((await answering).message, /^Not bencoded text at byte \d+$/);
});

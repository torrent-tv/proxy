/**
 * @file The values a `.torrent` states (strings, keys, integers, lists and dictionaries), its keys that are numbers and
 * the bytes of the names copied into its files are read before it is parsed, and room is asked for them; without room it is refused and nothing is registered (torrent-tv/meta#588,
 * OpenSpec change `torrent-room-by-values`, spec `request-body-room`, "What a torrent states is asked for before it
 * is parsed").
 *
 * Every torrent is built bytes, read as data. The room is a stand-in, except where a check says that it is the real
 * rule; the page's channel is a fake. No torrent is made.
 */

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import bencode from "bencode";
import Fastify from "fastify";

import { handleApiSourcesPost } from "../../routes/api/sources/post.js";
import { createDataChannelHandler } from "../../services/transport/data-channel-handler.js";
import { createSourceRegistry } from "../../store/source-registry.js";
import { logger } from "../../utils/logger.js";
import { deriveSourceKey } from "../../utils/torrent-source-key.js";
import { JUDGED_BYTES, MESSAGE_BYTES, roomFor } from "./helpers/body-room.js";
import { eventOf, frameOf } from "./helpers/contract-events.js";
import { recordingLogger } from "./helpers/logger.js";
import { fileEntry, hashes, torrentFile } from "./helpers/torrent-file.js";
import { until as untilWithin } from "./helpers/wait.js";

/** Loaded per check: the module under test. */
const countModule = () => import("../../utils/bencoded-values.js");

/** A backstop only. */
const BOUND = 20_000;
const until = (check, what) => untilWithin(check, what, { limitMs: 3_000 });
const MiB = 1024 * 1024;

/** A torrent of `count` files of one byte. */
const torrentOf = (count, info = {}) => torrentFile({
  files: Array.from({ length: count }, (_, index) => fileEntry(`${index}.jpg`, 1)),
  pieceLength: 16_384, pieces: hashes(Math.ceil(count / 16_384)), info
});

// Bencoded text written piece by piece, for what an encoder never writes.

/** A bencoded string. */
const text = (value) => Buffer.concat([Buffer.from(`${Buffer.byteLength(value)}:`), Buffer.from(value)]);
/** Parts joined; a text among them is written as it is. */
const join = (...parts) => Buffer.concat(parts.map((part) => (Buffer.isBuffer(part) ? part : Buffer.from(part))));
const dictionary = (...parts) => join("d", ...parts, "e");
const list = (...parts) => join("l", ...parts, "e");
const ENTRY = dictionary(text("length"), "i1e", text("path"), list(text("a.jpg")));
/** `count` entries of a list `files`. */
const entries = (count) => list(...Array.from({ length: count }, () => ENTRY));
/** What `info` has besides its files. */
const REST = join(text("name"), text("Film"), text("piece length"), "i64e", text("pieces"), text("h".repeat(20)));

// The count.

/** The values of what the parser made of a text, keys included. */
function valuesOf(parsed) {
  if (typeof parsed === "number" || ArrayBuffer.isView(parsed)) return 1;
  if (Array.isArray(parsed)) return parsed.reduce((sum, item) => sum + valuesOf(item), 1);
  return Object.values(parsed).reduce((sum, item) => sum + 1 + valuesOf(item), 1);
}

const film = (info) => torrentFile({ length: 100, pieceLength: 64, pieces: hashes(2), info }).bytes;

/** What a torrent is, and its bytes; the parser reads each of them. */
const COUNTED = [
  ["one film", film()],
  ["two files", torrentOf(2).bytes],
  ["a list of strings under another key", film({ extra: ["a", "b", "", "c"] })],
  ["a path of many parts", torrentFile({
    files: [{ length: 1, path: Array.from({ length: 100 }, () => "a") }], pieceLength: 64, pieces: hashes(1)
  }).bytes],
  ["integers", film({ extra: [0, 1, -1, 9_007_199_254_740_991] })],
  ["nested and empty lists and dictionaries", film({ extra: [[], {}, [[[]]], { a: {}, b: [{}] }] })],
  ["a file tree", film({ "file tree": { "a.jpg": { "": { length: 1 } }, folder: { "b.jpg": { "": { length: 2 } } } } })],
  ["a name that holds the bytes of further values", torrentFile({
    files: [fileEntry(join(text("files"), entries(3)).toString("latin1"), 1)], pieceLength: 64, pieces: hashes(1)
  }).bytes],
  ["piece hashes that hold the bytes of further values", dictionary(text("info"), dictionary(text("files"), entries(2),
    text("name"), text("Film"), text("piece length"), "i64e", text("pieces"), text(ENTRY.toString().repeat(20))))],
  ["bytes after its end", join(torrentOf(2).bytes, text("files"), entries(3))],
  ["a length written with a zero before it", dictionary(text("info"), dictionary("05:files", entries(2), REST))]
];

for (const [what, bytes] of COUNTED) {
  test(`the count of a torrent with ${what} is the number of values the parser makes of it`,
    async () => {
      const { readStated } = await countModule();
      assert.equal(readStated(bytes).values, valuesOf(bencode.decode(bytes)));
    });
}

test("a file of the usual form is six values, and a text that is one value is one", async () => {
  const { readStated } = await countModule();
  const texts = [ENTRY, Buffer.from("i1e"), Buffer.from("4:abcd"), Buffer.from("0:"), Buffer.from("le"), Buffer.from("de")];
  assert.deepEqual(texts.map((bytes) => readStated(bytes).values), [6, 1, 1, 1, 1, 1]);
});

test("the values under a key stated twice are both counted", async () => {
  const { readStated } = await countModule();
  // The top dictionary, `info`, its dictionary; `files` and a list of 19 or 13 values, twice; six for the rest.
  const files = dictionary(text("info"), dictionary(text("files"), entries(3), text("files"), entries(2), REST));
  const info = dictionary(text("info"), dictionary(text("length"), "i1e", REST),
    text("info"), dictionary(text("files"), entries(3), REST));
  assert.deepEqual([readStated(files).values, readStated(info).values], [43, 39]);
});

const PROTO = text("__proto__");
const LISTED = dictionary(text("files"), entries(3));
for (const [what, bytes] of [
  ["at its top", dictionary(PROTO, dictionary(text("info"), LISTED), text("info"), LISTED)],
  ["in its info", dictionary(text("info"), dictionary(PROTO, LISTED, REST))],
  ["in a file", dictionary(text("info"), dictionary(text("files"), list(dictionary(text("length"), "i1e", PROTO, "le")), REST))],
  ["in a list", dictionary(text("info"), dictionary(REST), text("more"), list(list(), dictionary(PROTO, "i1e")))],
  ["after a list", dictionary(text("a"), list(dictionary()), PROTO, "i1e")]
]) {
  test(`a torrent with the key __proto__ ${what} is answered as one that cannot be parsed, and asks no room`,
    async () => {
      const { readStated } = await countModule();
      // A room that takes nothing: the parser is not given this text whatever is counted.
      const bodyRoom = roomFor({ values: 0 });
      await assert.rejects(registryOver(bodyRoom).upsert("torrent", bytes.toString("base64")), UNREAD);
      assert.deepEqual(bodyRoom.values, []);
      assert.equal(typeof readStated, "function");
      assert.throws(() => readStated(bytes), Error);
    });
}

test("__proto__ as a value, and a longer or a shorter key, are counted", async () => {
  const { readStated } = await countModule();
  const texts = [
    list(PROTO, PROTO),
    dictionary(text("name"), PROTO),
    dictionary(text("__proto__x"), "i1e"),
    dictionary(text("__proto_"), "i1e"),
    dictionary(text("a"), list(PROTO), text("b"), PROTO)
  ];
  assert.deepEqual(texts.map((bytes) => readStated(bytes).values), [3, 3, 3, 3, 6]);
});

for (const [what, bytes] of [
  ["a key without its value", dictionary(text("info"))],
  ["a key without its value in a list", list(dictionary(text("a"), "i1e", text("b")))],
  ["a number in the place of a key", dictionary("i1e", "i2e")],
  ["a list in the place of a key", dictionary(list(), "i2e")],
  ["a dictionary in the place of a key", dictionary(text("a"), list(), dictionary(), "i2e")]
]) {
  test(`the reading of ${what} throws`, async () => {
    const { readStated } = await countModule();
    assert.equal(typeof readStated, "function");
    assert.throws(() => readStated(bytes), Error);
  });
}

const WHOLE = torrentOf(2).bytes;
for (const [what, bytes] of [
  ["no bytes", Buffer.alloc(0)],
  ["a torrent without its last byte", WHOLE.subarray(0, -1)],
  ["a torrent cut in the middle", WHOLE.subarray(0, WHOLE.length >> 1)],
  ["a list without its end", Buffer.from("li1e")],
  ["a length with a minus", dictionary(text("info"), dictionary("-5:files", entries(2), REST))],
  ["a length with a plus", dictionary(text("info"), dictionary("+5:files", entries(2), REST))],
  ["a length with a point", dictionary(text("info"), dictionary("5.0:files", entries(2), REST))],
  ["a length without digits", dictionary(text("info"), dictionary(":", "i1e", text("files"), entries(2), REST))],
  ["a length without its colon", dictionary(text("info"), dictionary("5;files", entries(2), REST))],
  ["a length past the end", dictionary(text("info"), "99999:files")],
  ["a text alone that is cut", Buffer.from("9:files")],
  ["an end that ends nothing", Buffer.from("e")],
  ["a number alone without its end", Buffer.from("i1")],
  ["a number without its end", Buffer.from("d4:infoi1")],
  ["text that is no bencode", Buffer.from("not a torrent")]
]) {
  test(`the count of ${what} throws`, async () => {
    const { readStated } = await countModule();
    assert.equal(typeof readStated, "function");
    assert.throws(() => readStated(bytes), Error);
  });
}

test("a million lists one in another are counted, and without their ends are an error of the text, not of the stack",
  { timeout: BOUND }, async () => {
    const { readStated } = await countModule();
    assert.equal(typeof readStated, "function");
    const open = Buffer.alloc(1_000_000, "l");
    assert.equal(readStated(Buffer.concat([open, Buffer.alloc(1_000_000, "e")])).values, 1_000_000);
    assert.throws(() => readStated(open), (error) => !(error instanceof RangeError));
  });

// Names and keys that are numbers.

/** The keys and the dictionaries of what the parser made of a text. */
function keysOf(parsed) {
  if (typeof parsed === "number" || ArrayBuffer.isView(parsed)) return [];
  if (Array.isArray(parsed)) return parsed.flatMap(keysOf);
  return Object.entries(parsed).flatMap(([key, value]) => [{ key, value }, ...keysOf(value)]);
}

/** The keys `path` of what the parser made, times the longest string under a key `name`. */
function nameBytesOf(parsed) {
  const keys = keysOf(parsed);
  const paths = keys.filter(({ key }) => key === "path" || key === "path.utf-8").length;
  const names = keys.filter(({ key, value }) => (key === "name" || key === "name.utf-8") && ArrayBuffer.isView(value));
  return paths * Math.max(0, ...names.map(({ value }) => value.length));
}

/** A file whose path is under the keys named. */
const fileUnder = (...keys) => dictionary(text("length"), "i1e", ...keys.flatMap((key) => [text(key), list(text("a"))]));
const PATHS = list(fileUnder("path"), fileUnder("path"));
const named = (...parts) => dictionary(text("info"), dictionary(...parts));

for (const [what, bytes, expected] of [
  ["a name after its files", named(text("files"), PATHS, text("name"), text("abcde")), 10],
  ["a name before its files", named(text("name"), text("abcde"), text("files"), PATHS), 10],
  ["a name.utf-8 alone", named(text("files"), PATHS, text("name.utf-8"), text("abc")), 6],
  ["a longer name.utf-8", named(text("files"), PATHS, text("name"), text("abc"), text("name.utf-8"), text("abcdefg")), 14],
  ["a longer name", named(text("files"), PATHS, text("name"), text("abcdefg"), text("name.utf-8"), text("abc")), 14],
  ["letters of two bytes in its name", named(text("files"), PATHS, text("name"), text("Фильм")), 20],
  ["paths under path.utf-8", named(text("files"), list(fileUnder("path.utf-8")), text("name"), text("abc")), 3],
  ["paths under both keys", named(text("files"), list(fileUnder("path", "path.utf-8")), text("name"), text("abc")), 6],
  ["a longer name outside info", dictionary(text("info"), dictionary(text("files"), PATHS, text("name"), text("ab")),
    text("more"), list(dictionary(text("name"), text("abcdef")))), 12],
  ["a path outside its files", named(text("name"), text("abc"), text("path"), "i1e"), 3],
  ["no list of files", named(text("length"), "i1e", text("name"), text("abcde")), 0],
  ["files without a name", named(text("files"), PATHS), 0],
  ["name and path as values", named(text("a"), text("name"), text("b"), text("abcdefgh"), text("c"), text("path"),
    text("files"), PATHS, text("name"), text("ab"), text("x"), list(text("path"), text("name"), text("abcdefgh"))), 4],
  ["a name that is no string", named(text("files"), PATHS, text("name"), "i123456e", text("name.utf-8"), text("ab")), 4],
  ["a name that is a list of strings", named(text("files"), PATHS, text("name"), list(text("abcdefgh"))), 0],
  ["keys close to these", named(text("Name"), text("abcdefgh"), text("names"), text("abcdefgh"), text("files"), PATHS,
    text("name"), text("ab"), text("paths"), "i1e", text("pat"), "i1e", text("path.utf8"), "i1e"), 4],
  ["keys after nested containers", named(text("a"), list(list(), dictionary()), text("files"),
    list(dictionary(text("x"), dictionary(text("y"), list()), text("path"), list())), text("name"), text("abc")), 3]
]) {
  test(`the bytes of names of a torrent with ${what} are its paths times its longest name`,
    async () => {
      const { readStated } = await countModule();
      assert.equal(nameBytesOf(bencode.decode(bytes)), expected);
      assert.equal(readStated(bytes).nameBytes, expected);
    });
}

/** A key of the bytes stated, one character for each. */
const rawKey = (bytes) => join(`${bytes.length}:`, Buffer.from(bytes, "latin1"));
/** A dictionary with one key, inside `info` in a list. */
const keyed = (key) => named(text("a"), list(dictionary(rawKey(key), "i1e")));
const NUMBER = /^(0|[1-9][0-9]{0,9})$/;

for (const [counted, keys] of [
  [1, [["0", "0"], ["1023", "1023"], ["4294967295", "4294967295"], ["ten digits", "9999999999"],
    ["of the byte 0x80", "\x80"], ["of the bytes 0x10 0x80", "\x10\x80"], ["of a digit and the byte 0x80", "0\x80"],
    ["of five bytes that read as ten digits", "\x12\x34\x56\x78\x90"]]],
  [0, [["01", "01"], ["00", "00"], ["-1", "-1"], ["+1", "+1"], ["1.5", "1.5"], ["1e3", "1e3"], ["a1", "a1"],
    ["1a", "1a"], ["1 and a space", "1 "], ["of no bytes", ""], ["eleven digits", "10000000000"],
    ["of the byte 0xff", "\xff"], ["of the bytes 0x00 0x80", "\x00\x80"], ["U+FFFD itself", "\xef\xbf\xbd"],
    ["of a byte order mark and digits", "\xef\xbb\xbf1023"],
    ["of six bytes that read as twelve digits", "\x12\x34\x56\x78\x90\x80"]]]
]) {
  for (const [what, key] of keys) {
    test(`a key ${what} is counted as a number ${counted} times`, async () => {
      const { readStated } = await countModule();
      const bytes = keyed(key);
      assert.equal(keysOf(bencode.decode(bytes)).filter(({ key: read }) => NUMBER.test(read)).length, counted);
      // `info`, `a` and the key itself: the first two are words.
      assert.equal(readStated(bytes).numberKeys, counted);
    });
  }
}

test("a number as a value or in a path is no key that is a number", async () => {
  const { readStated } = await countModule();
  const bytes = named(text("a"), text("1023"), text("b"), "i1023e", text("files"),
    list(dictionary(text("length"), "i1e", text("path"), list(text("1"), text("2")))), text("name"), text("7"));
  assert.equal(readStated(bytes).numberKeys, 0);
});

test("a number key stated twice is counted twice, in and outside info", async () => {
  const { readStated } = await countModule();
  const twice = dictionary(text("7"), "i1e", text("7"), "i1e");
  assert.equal(readStated(dictionary(text("9"), twice, text("info"), twice)).numberKeys, 5);
});

test("keys are told from values through 100 containers one in another", async () => {
  const { readStated } = await countModule();
  let bytes = text("x");
  for (let level = 0; level < 100; level += 1) {
    // A third of the levels are lists, so that the two kinds do not alternate with the bits of a byte.
    bytes = level % 3 === 0 ? list(bytes, text("7")) : dictionary(text("a"), bytes, text("7"), text("8"));
  }
  const parsed = bencode.decode(bytes);
  const { values, numberKeys } = readStated(bytes);
  assert.deepEqual([values, numberKeys], [valuesOf(parsed), 66]);
});

// Separators: each `/` or `\` in a string of a path, and in the name, is one more value.

/** An entry of `files` with its strings under the keys named. */
const fileWith = (fields) => dictionary(text("length"), "i1e",
  ...Object.entries(fields).flatMap(([key, value]) => [text(key), value]));
const parts = (...names) => list(...names.map(text));
const PLAIN = list(fileWith({ path: parts("a.jpg") }));

/** What the text holds, the text, and the values counted beside those the parser makes of it. */
for (const [what, bytes, more] of [
  ["a part of a path with both separators", named(text("files"), list(fileWith({ path: parts("a/b\\c.jpg") })),
    text("name"), text("Film")), 2],
  ["separators in two parts of each of two paths", named(text("files"),
    list(fileWith({ path: parts("a/b", "c\\d") }), fileWith({ path: parts("/", "e\\") })), text("name"), text("Film")), 4],
  ["a part of a path under path.utf-8", named(text("files"), list(fileWith({ "path.utf-8": parts("a/b") })),
    text("name"), text("Film")), 1],
  ["separators under both keys of a path", named(text("files"),
    list(fileWith({ path: parts("a/b"), "path.utf-8": parts("a\\b\\c") })), text("name"), text("Film")), 3],
  ["a path that is one string", named(text("files"), list(fileWith({ path: text("a/b\\c.jpg") })),
    text("name"), text("Film")), 2],
  ["a path.utf-8 that is one string", named(text("files"), list(fileWith({ "path.utf-8": text("a/b") })),
    text("name"), text("Film")), 1],
  ["a name and two files", named(text("files"),
    list(fileWith({ path: parts("a") }), fileWith({ path: parts("b") })), text("name"), text("a/b\\c")), 4],
  ["a name before a file with both keys of a path", named(text("name"), text("a/b"), text("files"),
    list(fileWith({ path: parts("a"), "path.utf-8": parts("a") }))), 2],
  ["a name and no files", named(text("length"), "i1e", text("name"), text("a/b\\c")), 2],
  ["a name.utf-8 and no files", named(text("length"), "i1e", text("name.utf-8"), text("a/b")), 1],
  ["a second name with more separators than the first, which is longer", named(text("files"),
    list(fileWith({ path: parts("a") }), fileWith({ path: parts("b") })),
    text("name"), text("abcdefgh/i"), text("name.utf-8"), text("////")), 8],
  ["a second name with fewer separators than the first", named(text("files"),
    list(fileWith({ path: parts("a") }), fileWith({ path: parts("b") })),
    text("name"), text("////"), text("name.utf-8"), text("abcdefgh/i")), 8],
  ["separators in its name and in a path", named(text("files"),
    list(fileWith({ path: parts("a/b") }), fileWith({ path: parts("c") })), text("name"), text("d\\e")), 3],
  ["a string after a path whose value is a number, in a list of its own", named(text("files"), PLAIN, text("name"),
    text("Film"), text("extra"), list(dictionary(text("path"), "i1e"), text("a/b"))), 0],
  ["separators in an address, a comment and the piece hashes", dictionary(text("announce"), text("http://a/b\\c"),
    text("comment"), text("a/b"), text("info"), dictionary(text("files"), PLAIN, text("name"), text("Film"),
      text("pieces"), text("/\\".repeat(10)))), 0],
  ["separators under keys close to name and path, and in a key", named(text("files"), PLAIN, text("name"), text("Film"),
    text("Name"), text("a/b"), text("names"), text("a/b"), text("paths"), parts("a/b"), text("path.utf8"), text("a/b"),
    text("a/b"), "i1e"), 0],
  ["separators after a path has ended", named(text("files"), list(
    fileWith({ path: parts("a"), sha: text("a/b"), tags: parts("c\\d") }),
    fileWith({ path: text("a"), sha: text("a/b") })), text("name"), text("Film"), text("source"), text("a/b")), 0],
  ["the words path and name as values before strings with separators", named(text("a"), text("path"),
    text("b"), text("a/b"), text("c"), parts("name", "a/b", "path", "c\\d"), text("files"), PLAIN,
    text("name"), text("Film")), 0],
  ["separators in a name that is a list", named(text("files"), PLAIN, text("name"), parts("a/b")), 0]
]) {
  test(`a torrent with ${what} counts ${more} values beside those the parser makes of it`,
    async () => {
      const { readStated } = await countModule();
      assert.equal(readStated(bytes).values, valuesOf(bencode.decode(bytes)) + more);
    });
}

// A dictionary in the place of a string.

/** The fields of a film of one piece, as raw values. */
const FILM = { length: "i50e", name: text("Film"), "piece length": "i64e", pieces: text("h".repeat(20)) };
/** A dictionary of fields, each key a text; a value is bytes or a bencoded piece. */
const withKeys = (fields) => dictionary(...Object.entries(fields).flatMap(([key, value]) => [text(key), value]));
const SHAPED = dictionary(text("length"), "i7e");
const TORRENT = (fields, info = FILM) => withKeys({ ...fields, info: withKeys(info) });

for (const [what, bytes] of [
  ["name", TORRENT({}, { ...FILM, name: SHAPED })],
  ["created by", TORRENT({ "created by": SHAPED })],
  ["announce", TORRENT({ announce: SHAPED })],
  ["an entry of announce-list", TORRENT({ "announce-list": list(list(SHAPED)) })],
  ["an entry of url-list", TORRENT({ "url-list": list(SHAPED) })]
]) {
  test(`deriveSourceKey refuses a torrent with a dictionary in the place of the string of ${what}`,
    async () => {
      await assert.rejects(deriveSourceKey("torrent", bytes.toString("base64")));
    });
}

// The registry.

/** A registry over a room, and what it was asked for the values of torrents. */
function registryOver(bodyRoom) {
  return createSourceRegistry(200, { bodyRoom });
}

for (const count of [2, 5_686]) {
  test(`registering a torrent of ${count} files asks room for its values once, and gives it back at the end`,
    { timeout: BOUND }, async () => {
      const { bytes, source, infoHash } = torrentOf(count);
      const bodyRoom = roomFor({ values: 1 });
      const registry = registryOver(bodyRoom);
      const registered = registry.upsert("torrent", source);
      // Handled here too: a check that fails before the end leaves no unhandled rejection behind.
      registered.catch(() => {});
      for (let turn = 0; turn < 1_000 && bodyRoom.values.length === 0; turn += 1) await null;
      assert.deepEqual(bodyRoom.values, [{
        stated: { values: valuesOf(bencode.decode(bytes)), numberKeys: 0, nameBytes: count * "Film".length },
        sourceBytes: source.length
      }]);
      assert.equal(bodyRoom.held(), 1, "while the torrent is parsed");
      assert.equal(await registered, `torrent:${infoHash}`);
      assert.deepEqual([bodyRoom.held(), bodyRoom.givenBack(), bodyRoom.values.length], [0, 1, 1]);
    });
}

test("by the real rule a film that states 10000 further values under another key is refused with nothing free", async () => {
    const { BodyRoom } = await import("../../services/transport/body-room.js");
    const { source, infoHash } = torrentFile({
      length: 100, pieceLength: 64, pieces: hashes(2), info: { extra: Array.from({ length: 10_000 }, () => "") }
    });
    const bodyRoom = new BodyRoom({ freeBytes: () => 0, heapBytes: () => 0, logger: recordingLogger() });
    const registry = registryOver(bodyRoom);
    await assert.rejects(registry.upsert("torrent", source), { code: "NO_MEMORY" });
    assert.equal(registry.get(`torrent:${infoHash}`), null);
  });

test("a film without a list of files is registered by the real rule with nothing free, or all of it promised", async () => {
    const { BodyRoom } = await import("../../services/transport/body-room.js");
    const film = torrentFile({ length: 100, pieceLength: 64, pieces: hashes(2), info: { comment: "x".repeat(200_000) } });
    assert.ok(film.source.length > MESSAGE_BYTES);
    // The need of the shortest judged body.
    for (const free of [0, 39_550_403]) {
      let readings = 0;
      const lines = [];
      const bodyRoom = new BodyRoom({
        freeBytes: () => { readings += 1; return free; },
        heapBytes: () => 0,
        logger: recordingLogger((line) => { lines.push(line); })
      });
      assert.equal(bodyRoom.take(JUDGED_BYTES, "a body") !== null, free > 0);
      const before = [readings, lines.length];
      assert.equal(await registryOver(bodyRoom).upsert("torrent", film.source), `torrent:${film.infoHash}`);
      assert.deepEqual([readings, lines.length], before);
    }
  });

test("a torrent without room for its values is refused before it is parsed, and is not registered", async () => {
    const { source, infoHash } = torrentOf(2);
    const bodyRoom = roomFor({ values: 0 });
    const registry = registryOver(bodyRoom);
    const refusal = { code: "NO_MEMORY", message: "No memory for what this torrent states." };
    await assert.rejects(registry.upsert("torrent", source), refusal);
    assert.equal(registry.get(`torrent:${infoHash}`), null);
    const unparsable = dictionary(text("info"), dictionary(text("files"), entries(2))).toString("base64");
    await assert.rejects(registry.upsert("torrent", unparsable), refusal);
    assert.equal(bodyRoom.givenBack(), 0);
  });

const UNREAD = /^Error: Could not read an infohash from this torrent: /;

test("a torrent that is counted and cannot be parsed gives its room back", async () => {
  const bodyRoom = roomFor({ values: 1 });
  const registry = registryOver(bodyRoom);
  const unparsable = dictionary(text("info"), dictionary(text("files"), entries(2))).toString("base64");
  const disagrees = torrentFile({ files: [fileEntry("a", 1), fileEntry("b", 1)], pieceLength: 64, pieces: hashes(3) });
  await assert.rejects(registry.upsert("torrent", unparsable), UNREAD);
  await assert.rejects(registry.upsert("torrent", disagrees.source), /^Error: The torrent states /);
  assert.deepEqual([bodyRoom.values.length, bodyRoom.held(), bodyRoom.givenBack()], [2, 0, 2]);
});

for (const [what, bytes] of [
  ["a key without its value", dictionary(text("info"))],
  ["a number in the place of a key", dictionary(text("info"), dictionary(text("extra"), dictionary("i1e", "i2e"),
    text("files"), entries(2), REST))]
]) {
  test(`a torrent with ${what} is answered as one that cannot be parsed, and asks no room`,
    async () => {
      const bodyRoom = roomFor({ values: 1 });
      await assert.rejects(registryOver(bodyRoom).upsert("torrent", bytes.toString("base64")), UNREAD);
      assert.deepEqual(bodyRoom.values, []);
    });
}

test("a torrent that cannot be counted is answered as one that cannot be parsed, and asks no room",
  async () => {
    const { readStated } = await countModule();
    assert.equal(typeof readStated, "function");
    const bodyRoom = roomFor({ values: 0 });
    const bytes = WHOLE.subarray(0, -1);
    let reason;
    try { readStated(bytes); } catch ({ message }) { reason = message; }
    await assert.rejects(registryOver(bodyRoom).upsert("torrent", bytes.toString("base64")),
      { message: `Could not read an infohash from this torrent: ${reason}` });
    assert.deepEqual(bodyRoom.values, []);
  });

test("a magnet, and a source that is registered already, ask no room", async () => {
  const { source, infoHash } = torrentOf(2);
  const bodyRoom = roomFor({ values: 0 });
  assert.equal(await registryOver(bodyRoom).upsert("magnet", `magnet:?xt=urn:btih:${infoHash}`), `torrent:${infoHash}`);
  assert.equal(await deriveSourceKey("torrent", source), `torrent:${infoHash}`);
  assert.deepEqual(bodyRoom.values, []);
});

/** A film with `count` dictionaries of two keys under another key. */
const dictionaries = (count, fields) => torrentFile({
  length: 100, pieceLength: 64, pieces: hashes(2), info: { extra: Array.from({ length: count }, () => fields) }
});

/** A registry over the real rule with `free` bytes of memory. */
async function registryWith(free) {
  const { BodyRoom } = await import("../../services/transport/body-room.js");
  return registryOver(new BodyRoom({
    freeBytes: () => free, heapBytes: () => 2_240 * MiB, logger: recordingLogger()
  }));
}

// Each text is small, and is read before the registry is asked: without the reading the parser is not given it.
for (const [what, made, stated, alike, free] of [
  // The values of 5000 files need 180 MiB by the measured points, and the copies of a name of 765 bytes 59 MiB more.
  ["5000 files whose name has 765 letters", () => torrentOf(5_000, { name: "n".repeat(765) }),
    { nameBytes: 3_825_000, numberKeys: 0 }, () => torrentOf(5_000), 220 * MiB],
  // The same number of dictionaries whose keys are words is taken with the same free memory: only the number keys
  // refuse this one.
  ["2000 dictionaries of two keys that are numbers", () => dictionaries(2_000, { 1023: 1, 2570: 1 }),
    { nameBytes: 0, numberKeys: 4_000 }, () => dictionaries(2_000, { abcd: 1, efgh: 1 }), 256 * MiB]
]) {
  test(`by the real rule a torrent of ${what} is refused with ${free / MiB} MiB free`, async () => {
    const { readStated } = await countModule();
    const { bytes, source, infoHash } = made();
    const { nameBytes, numberKeys } = readStated(bytes);
    assert.deepEqual({ nameBytes, numberKeys }, stated);
    const registry = await registryWith(free);
    await assert.rejects(registry.upsert("torrent", source), { code: "NO_MEMORY" });
    assert.equal(registry.get(`torrent:${infoHash}`), null);
    if (alike) {
      const taken = alike();
      assert.equal(readStated(taken.bytes).values, readStated(bytes).values);
      assert.equal(await (await registryWith(free)).upsert("torrent", taken.source), `torrent:${taken.infoHash}`);
    }
  });
}

// The route.

/** The route over a registry of its own; `lines` is what is logged. */
function startRoute(t, bodyRoom) {
  const lines = [];
  for (const level of ["info", "warn", "error"]) t.mock.method(logger, level, (line) => { lines.push(line); });
  const registry = registryOver(bodyRoom);
  const app = Fastify({ forceCloseConnections: true });
  t.after(() => app.close());
  app.post("/api/sources", (req, reply) => handleApiSourcesPost(req, reply, { sourceRegistry: registry }));
  return { app, registry, lines };
}

const REFUSED = ["no-capacity", "memory", null];

test("a torrent without room for its values is answered 409 with the outcome and the reason, and no line of the route", async (t) => {
    const { source, infoHash } = torrentOf(2);
    const { app, registry, lines } = startRoute(t, roomFor({ values: 0 }));
    const answer = await app.inject({ method: "POST", url: "/api/sources", payload: { sourceType: "torrent", source } });
    const { outcome, reason, figures } = answer.json();
    assert.deepEqual([answer.statusCode, outcome, reason, figures], [409, ...REFUSED]);
    assert.equal(registry.get(`torrent:${infoHash}`), null);
    assert.deepEqual(lines, []);
  });

test("the same answer reaches the page over a data channel", { timeout: BOUND }, async (t) => {
  const bodyRoom = roomFor({ values: 0 });
  const { app } = startRoute(t, bodyRoom);
  await app.listen({ port: 0, host: "127.0.0.1" });
  const texts = [], frames = [];
  const channel = {
    getLabel: () => "proxy", onMessage(callback) { this.message = callback; }, onClosed(callback) { this.closed = callback; },
    onError() {}, bufferedAmount: () => 0,
    sendMessage: (message) => { texts.push(JSON.parse(message)); },
    sendMessageBinary: (frame) => { frames.push(Buffer.from(frame)); }
  };
  createDataChannelHandler({
    proxyPort: app.server.address().port, proxyId: "p1", logger: recordingLogger(), bodyRoom,
    getTransportSnapshot: () => ({ bytesSent: 0, bytesReceived: 0 })
  }).handleChannel("abcdefgh-session", channel);
  t.after(() => channel.closed());
  const body = Buffer.from(JSON.stringify({ sourceType: "torrent", source: torrentOf(2).source }));
  const request = eventOf("http.request", `/viewers/${randomUUID()}`, {
    method: "POST", path: "/api/sources", query: "", headers: { "content-type": "application/json" }, bodyBytes: body.length
  });
  channel.message(JSON.stringify(request));
  channel.message(frameOf(request.id, body, 1));
  await until(() => frames.some((frame) => (frame[0] & 1) === 1), "the last frame of the answer");
  const answer = JSON.parse(Buffer.concat(frames.map((frame) => frame.subarray(2 + frame[1]))).toString("utf8"));
  assert.deepEqual(texts.filter(({ causationid }) => causationid === request.id).map(({ data }) => data.status), [409]);
  assert.deepEqual([answer.outcome, answer.reason, answer.figures], REFUSED);
});

test("by the real rule 10786 files in a body of 713856 bytes are refused with 465 MiB free and taken with 466",
  { timeout: BOUND }, async (t) => {
    const BODY_BYTES = 713_856;
    const { BodyRoom } = await import("../../services/transport/body-room.js");
    const { installDirectBodyRoom } = await import("../../services/server/direct-body-room.js");
    // A field of `info` fills the torrent up to the size, and spaces after the JSON the last bytes.
    const bodyOf = (comment) => {
      // A name of one letter: the copies of a longer one add to the need.
      const made = torrentOf(10_786, { name: "F", comment });
      return { infoHash: made.infoHash, json: JSON.stringify({ sourceType: "torrent", source: made.source }) };
    };
    const filled = Math.floor((BODY_BYTES - bodyOf("").json.length - 16) / 4) * 3;
    const { infoHash, json } = bodyOf("x".repeat(filled));
    let free = 465 * MiB;
    const bodyRoom = new BodyRoom({ freeBytes: () => free, heapBytes: () => 2_240 * MiB, logger: recordingLogger() });
    const { app, registry } = startRoute(t, bodyRoom);
    installDirectBodyRoom(app, { bodyRoom });
    await app.listen({ port: 0, host: "127.0.0.1" });
    const post = () => fetch(`http://127.0.0.1:${app.server.address().port}/api/sources`, {
      method: "POST", headers: { "content-type": "application/json", connection: "close" }, body: json.padEnd(BODY_BYTES)
    });
    const refused = await post();
    const { outcome, reason, figures } = await refused.json();
    assert.deepEqual([refused.status, outcome, reason, figures], [409, ...REFUSED]);
    assert.equal(registry.get(`torrent:${infoHash}`), null);
    free = 466 * MiB;
    const taken = await post();
    assert.deepEqual([taken.status, (await taken.json()).sourceKey], [200, `torrent:${infoHash}`]);
  });

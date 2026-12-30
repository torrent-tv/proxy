/**
 * @file What a `.torrent` states, read off its bencoded text (BEP 3) in one pass that builds nothing of it: the number
 * of its values (strings, keys, integers, lists and dictionaries, and the separators inside its name and paths), of its
 * keys that are numbers, and the bytes of the names copied into its files. A path or name with `..` as a component,
 * and a name longer than a file system takes, are refused (torrent-tv/meta#588).
 */

import { isUtf8 } from "node:buffer";

const DICTIONARY = 0x64; // d
const LIST = 0x6c; // l
const INTEGER = 0x69; // i
const END = 0x65; // e
const COLON = 0x3a;
const ZERO = 0x30;
const NINE = 0x39;
const SLASH = 0x2f;
const BACKSLASH = 0x5c;
const DOT = 0x2e;
/** The byte order mark in UTF-8. The parser drops one at the start of the text of a name or path. */
const BYTE_ORDER_MARK = Buffer.from([0xef, 0xbb, 0xbf]);

/**
 * The longest name a file system takes: 255 UTF-16 units (NTFS, APFS), each at most 3 bytes in UTF-8; ext4 takes 255
 * bytes. The parser copies the name into the path of every file.
 */
const LONGEST_NAME = 765;

/** A key that V8 may keep in an array as long as the number it states. */
const NUMBER = /^(0|[1-9][0-9]{0,9})$/;
/** The bytes of the longest key looked at: ten digits, `name.utf-8` or `path.utf-8`. `__proto__` has nine. */
const LONGEST_KEY = 10;
/** The most bytes whose hexadecimal digits can be a number of ten digits. */
const LONGEST_HEX_KEY = LONGEST_KEY / 2;

/** @param {number} at */
const unreadable = (at) => new Error(`Not bencoded text at byte ${at}`);

/**
 * Where the text of a string starts: after one leading byte order mark.
 *
 * @param {Buffer} bytes
 * @param {number} start
 * @param {number} end
 */
function textStart(bytes, start, end) {
  const after = start + BYTE_ORDER_MARK.length;
  return after <= end && BYTE_ORDER_MARK.compare(bytes, start, after) === 0 ? after : start;
}

/**
 * Where the string that starts at `at` starts its bytes and ends. It is stepped over by its stated length, so bytes
 * inside a name or a hash are never read as a token.
 *
 * @param {Buffer} bytes
 * @param {number} at
 * @returns {{ start: number, end: number }}
 * @throws {Error} When no string starts here: an unknown byte, or a length without its colon or past the end.
 */
function stringAt(bytes, at) {
  let length = 0;
  let after = at;
  while (bytes[after] >= ZERO && bytes[after] <= NINE) {
    length = length * 10 + (bytes[after] - ZERO);
    after += 1;
  }
  const start = after + 1;
  const end = start + length;
  if (after === at || bytes[after] !== COLON || end > bytes.length) throw unreadable(at);
  return { start, end };
}

/**
 * Whether the parser reads a key as a number. It takes the text of the key, or its hexadecimal digits when the key is
 * not UTF-8.
 *
 * @param {Buffer} bytes
 * @param {number} start
 * @param {number} end - At most `LONGEST_KEY` past `start`.
 * @param {string} key - The bytes, one character for each.
 */
function isNumberKey(bytes, start, end, key) {
  if (NUMBER.test(key)) return true;
  if (end - start > LONGEST_HEX_KEY || isUtf8(bytes.subarray(start, end))) return false;
  return NUMBER.test(bytes.toString("hex", start, end));
}

/**
 * How many `/` and `\` stand in the bytes of a path or name, each of which ends a component. In UTF-8 neither byte is
 * part of a longer character. Decoding drops one leading byte order mark, puts U+FFFD for bytes that are no UTF-8 and
 * never consumes a `.`, `/` or `\`, so the components of the text are those of the bytes.
 *
 * @param {Buffer} bytes
 * @param {number} start
 * @param {number} end
 * @throws {Error} When a component is `..`. The text is not said.
 */
function separatorsIn(bytes, start, end) {
  let count = 0;
  let from = textStart(bytes, start, end);
  for (let at = from; at <= end; at += 1) {
    if (at < end && bytes[at] !== SLASH && bytes[at] !== BACKSLASH) continue;
    if (at - from === 2 && bytes[from] === DOT && bytes[from + 1] === DOT) {
      throw new Error("A path or name has a .. component");
    }
    if (at < end) count += 1;
    from = at + 1;
  }
  return count;
}

/**
 * The reading ends with the top value, as the parser does. Each open container has one bit, set for a dictionary.
 *
 * A `/` or `\` divides a path once more where it is joined and read, so each is one value more: those in a string under
 * a key `path` or `path.utf-8`, itself or an item of its list, and those of the name with the most of them, once for
 * every such key and at least once.
 *
 * The key `__proto__` is refused wherever it stands: the parser assigns it as any other key, which changes the
 * prototype of the dictionary it builds. BEP 3 has no such key.
 *
 * @param {Buffer} bytes
 * @returns {{ values: number, numberKeys: number, nameBytes: number }} `nameBytes`: the keys `path` and `path.utf-8`
 *   times the length of the longest string under a key `name` or `name.utf-8`.
 * @throws {Error} On an unknown byte, a length without digits or past the end, a missing end, a value in the place of
 *   a key, a key without its value and the key `__proto__`.
 * @throws {Error} On a string under a key of a path or name, or in the list under a key of a path, that has `..` as a
 *   component, and on a string under a key of a name that is longer than `LONGEST_NAME`.
 */
export function readStated(bytes) {
  const dictionaries = Buffer.alloc(Math.ceil(bytes.length / 8));
  const inDictionary = () => depth > 0 && (dictionaries[(depth - 1) >> 3] & (1 << ((depth - 1) & 7))) !== 0;
  let depth = 0;
  let values = 0;
  let numberKeys = 0;
  let paths = 0;
  let longestName = 0;
  let nameSeparators = 0;
  // The depth inside the list under a key of a path, 0 when no such list is open.
  let pathList = 0;
  let keyNext = false;
  let nameNext = false;
  let pathNext = false;
  let at = 0;
  do {
    const byte = bytes[at];
    if (byte === END && depth > 0) {
      if (inDictionary() && !keyNext) throw unreadable(at);
      depth -= 1;
      if (depth < pathList) pathList = 0;
      at += 1;
      keyNext = inDictionary();
      continue;
    }
    values += 1;
    if (keyNext) {
      const { start, end } = stringAt(bytes, at);
      if (end - start <= LONGEST_KEY) {
        const key = bytes.toString("latin1", start, end);
        if (key === "__proto__") throw unreadable(at);
        pathNext = key === "path" || key === "path.utf-8";
        if (pathNext) paths += 1;
        nameNext = key === "name" || key === "name.utf-8";
        if (isNumberKey(bytes, start, end, key)) numberKeys += 1;
      }
      keyNext = false;
      at = end;
      continue;
    }
    const isName = nameNext;
    const isPath = pathNext;
    nameNext = false;
    pathNext = false;
    if (byte === DICTIONARY || byte === LIST) {
      const bit = 1 << (depth & 7);
      if (byte === DICTIONARY) dictionaries[depth >> 3] |= bit;
      else dictionaries[depth >> 3] &= ~bit;
      depth += 1;
      if (isPath && byte === LIST) pathList = depth;
      keyNext = byte === DICTIONARY;
      at += 1;
      continue;
    }
    if (byte === INTEGER) {
      const end = bytes.indexOf(END, at + 1);
      if (end === -1) throw unreadable(at);
      at = end + 1;
    } else {
      const { start, end } = stringAt(bytes, at);
      const inPath = isPath || (pathList > 0 && depth === pathList);
      if (isName) {
        if (end - start > LONGEST_NAME) throw new Error(`A name is longer than ${LONGEST_NAME} bytes`);
        longestName = Math.max(longestName, end - start);
        nameSeparators = Math.max(nameSeparators, separatorsIn(bytes, start, end));
      }
      if (inPath) values += separatorsIn(bytes, start, end);
      at = end;
    }
    keyNext = inDictionary();
  } while (depth > 0);
  values += nameSeparators * Math.max(paths, 1);
  return { values, numberKeys, nameBytes: paths * longestName };
}

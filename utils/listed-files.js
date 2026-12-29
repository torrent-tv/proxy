/**
 * @file How many files a `.torrent` lists, read off its bencoded text (BEP 3) in one pass that builds nothing of what
 * the text states (torrent-tv/meta#588). Counted are the dictionaries and lists directly in the list `files` of the
 * top dictionary's `info`.
 */

const DICTIONARY = 0x64; // d
const LIST = 0x6c; // l
const INTEGER = 0x69; // i
const END = 0x65; // e
const COLON = 0x3a;
const ZERO = 0x30;
const NINE = 0x39;

/** What an open container is: the count follows the path top dictionary, `info`, `files`. */
const TOP = 0;
const INFO = 1;
const OTHER_DICTIONARY = 2;
const FILES = 3;
const OTHER_LIST = 4;

/** @param {number} at */
const unreadable = (at) => new Error(`Not bencoded text at byte ${at}`);

/**
 * Where the string that starts at `at` has its bytes. It is stepped over by its stated length, so bytes inside a name
 * or a hash are never read as a token.
 *
 * @param {Buffer} bytes
 * @param {number} at
 * @returns {{ start: number, end: number }}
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
 * The count ends with the top container, as the parser does. What it lets through the parser still judges.
 *
 * @param {Buffer} bytes
 * @returns {number}
 * @throws {Error} On an unknown byte, a length without digits or past the end, a missing end, and on the key
 *   `__proto__`: the parser would find entries under it that this count does not see.
 */
export function countListedFiles(bytes) {
  /** @type {number[]} */
  const open = [];
  /** The key whose value comes next, in the dictionary open now; null when a key comes next. */
  let key = null;
  let count = 0;
  let at = 0;
  do {
    const byte = bytes[at];
    const inside = open.at(-1);
    if (byte === END) {
      if (inside === undefined || key !== null) throw unreadable(at);
      open.pop();
      at += 1;
    } else if (key === null && (inside === TOP || inside === INFO || inside === OTHER_DICTIONARY)) {
      const { start, end } = stringAt(bytes, at);
      // No key looked for is longer than `__proto__`.
      key = end - start <= "__proto__".length ? bytes.toString("latin1", start, end) : "";
      if (key === "__proto__") throw unreadable(at);
      at = end;
    } else {
      if (inside === FILES && (byte === DICTIONARY || byte === LIST)) count += 1;
      if (byte === DICTIONARY) {
        if (inside === undefined) open.push(TOP);
        else open.push(inside === TOP && key === "info" ? INFO : OTHER_DICTIONARY);
        at += 1;
      } else if (byte === LIST) {
        open.push(inside === INFO && key === "files" ? FILES : OTHER_LIST);
        at += 1;
      } else if (byte === INTEGER) {
        const end = bytes.indexOf(END, at + 1);
        if (end === -1) throw unreadable(at);
        at = end + 1;
      } else {
        at = stringAt(bytes, at).end;
      }
      key = null;
    }
  } while (open.length > 0);
  return count;
}

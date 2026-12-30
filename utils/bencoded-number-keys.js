/**
 * @file A dictionary whose keys are numbers takes memory in proportion to its text (OpenSpec change
 * `stated-number-keys`). V8 may hold such keys in an array as long as the numbers say. An object that once had a number
 * property which is not writable holds them one entry for each key, also after the property is made writable. The keys,
 * their order and the values are those the library gives.
 */

import { arr2hex, arr2text } from "uint8-util";

/** A key that V8 may keep in an array as long as the number it states: every index of an array is one. */
const NUMBER = /^(0|[1-9][0-9]{0,9})$/;
/** The byte of the end of a dictionary. */
const END = 0x65;
/** A dictionary with a key of one byte that is not UTF-8, by which a copy shows how it names such a key. */
const PROBE = Buffer.from("d1:\xffi0ee", "latin1");

/** How each version of the decoder names a key, by the name it gives the key of `PROBE`. */
const NAMES = new Map([
  // 4.0.1: the text, or its hexadecimal digits when the key is not UTF-8.
  ["ff", (bytes) => {
    if (typeof bytes === "string") return bytes;
    const text = arr2text(bytes);
    return text.includes("\uFFFD") ? arr2hex(bytes) : text;
  }],
  // 2.0.3: the text, with U+FFFD.
  ["\uFFFD", String]
]);

/**
 * @param {Function} decode - The `decode` of one copy of `bencode`.
 * @param {string} folder - The folder of the copy, for the error.
 * @throws {Error} When the copy has no function `decode.dictionary`, or names a key in another way.
 */
export function holdNumberKeys(decode, folder) {
  if (typeof decode.dictionary !== "function") {
    throw new Error(`No function decode.dictionary in the copy of bencode at ${folder}`);
  }
  const nameOf = NAMES.get(Object.keys(decode(PROBE)).join());
  if (!nameOf) throw new Error(`Unknown names of keys in the copy of bencode at ${folder}`);
  decode.dictionary = () => {
    decode.position += 1;
    const dictionary = {};
    while (decode.data[decode.position] !== END) {
      const key = nameOf(decode.buffer());
      const value = decode.next();
      if (NUMBER.test(key) && !Object.hasOwn(dictionary, key)) {
        Object.defineProperty(dictionary, key, { value, writable: false, enumerable: true, configurable: true });
        Object.defineProperty(dictionary, key, { writable: true });
      } else {
        dictionary[key] = value;
      }
    }
    decode.position += 1;
    return dictionary;
  };
}

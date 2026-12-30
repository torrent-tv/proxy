/**
 * @file One case of number-keys.test.js, run in a process of its own: `node <this> <case> [arguments]`. The decoders are
 * the installed copies of `bencode`, covered as the proxy covers them; bytes are only read. Nothing is connected.
 */

import { isUtf8 } from "node:buffer";
import { writeSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";

import { forGeneratedTexts } from "./linear-text.js";

const require = createRequire(import.meta.url);
const partOf = (folder, name) => {
  const loaded = require(path.join(folder, "lib", `${name}.js`));
  return loaded.default ?? loaded;
};
const loadProxy = () => import("../../../utils/torrent-source-key.js");
const say = (answer) => writeSync(1, `${JSON.stringify(answer)}\n`);
const bytesOf = (text) => Buffer.from(text, "latin1");

/** The tokens the texts are joined from: number keys of every kind, other keys, and values. */
const TOKENS = [
  "d", "l", "e", "e", "1:0", "1:7", "3:499", "4:1000", "4:2019", "2:01", "2:-1", "3:1.5", "0:", "1:a", "4:name",
  "9:__proto__de", "9:__proto__i1e", "9:__proto__d4:1000i1ee",
  // 2^32 - 2 is the largest index of an array; 2^32 - 1 is a name.
  "10:4294967294", "10:4294967295", "10:9999999999", "20:18446744073709551616",
  // Not UTF-8: read as the hexadecimal digits 9123 by one copy.
  "2:\x91\x23", "2:\xff\xfe", "3:\xe2\x98\x83", "i7e", "i-5e", "de", "le"
];
/** Texts in which number keys repeat, stand in any order and are read inside one another. */
const TEXTS = [
  "d4:1000i1e4:1000i2ee", "d1:ai0e4:1000i1e1:5i2e1:bi3e1:0i4ee", "d4:1000d4:1000d1:0d4:1000leeee1:0le1:a0:e",
  "d9:__proto__d4:1000i1ee4:1000i2ee", "d4:1000d9:__proto__i1eee", "d4:1000", "d4:1000i1e", "d4:1000x", "d4:1000ee",
  `d${Array.from({ length: 300 }, (_, index) => `${String(index * 37).length}:${index * 37}i${index}e`).join("")}e`,
  `d${Array.from({ length: 300 }, (_, index) => `${String(299 - index).length}:${299 - index}i${index}e`).join("")}e`
];

/** A value in words: every key in its order, what each property allows, and a prototype that is not the usual one. */
function wordsOf(value) {
  if (Array.isArray(value)) return `[${value.map(wordsOf).join()}]`;
  if (ArrayBuffer.isView(value)) return `${value.constructor.name} ${Buffer.from(value).toString("hex")}`;
  if (value === null || typeof value !== "object") return `${typeof value} ${Object.is(value, -0) ? "-0" : value}`;
  const prototype = Object.getPrototypeOf(value);
  const fields = Object.entries(Object.getOwnPropertyDescriptors(value)).map(([key, { value: held, ...allows }]) =>
    `${JSON.stringify(key)}${Object.entries(allows).filter(([, is]) => !is)}:${wordsOf(held)}`);
  return `{${fields.join()}}${prototype === Object.prototype ? "" : ` of ${wordsOf(prototype)}`}`;
}

function readBy(decoder, encoder, bytes, encoding) {
  try {
    const value = decoder(bytes, encoding);
    return { value: wordsOf(value), position: decoder.position, encoded: Buffer.from(encoder.encode?.(value) ?? encoder(value)).toString("hex") };
  } catch {
    return { threw: true, position: decoder.position };
  }
}

const CASES = {
  /** What each copy reads, beside what the function of the library reads. */
  async kept(folder) {
    const decoder = partOf(folder, "decode");
    const encoder = partOf(folder, "encode");
    const library = decoder.dictionary;
    await loadProxy();
    const replacement = decoder.dictionary;
    const texts = TEXTS.map(bytesOf);
    forGeneratedTexts(5882, TOKENS, (text) => texts.push(bytesOf(`d${text}eee`)));
    const differences = [];
    let withNumbers = 0;
    for (const bytes of texts) {
      // No reader asks for text; with it one copy names a key that is not UTF-8 after no byte of it.
      for (const encoding of isUtf8(bytes) ? [undefined, "utf8"] : [undefined]) {
        const now = readBy(decoder, encoder, bytes, encoding);
        decoder.dictionary = library;
        const before = readBy(decoder, encoder, bytes, encoding);
        decoder.dictionary = replacement;
        if (now.value && /"\d+":/.test(now.value)) withNumbers += 1;
        if (now.value !== before.value || now.position !== before.position || now.threw !== before.threw ||
            now.encoded !== before.encoded) differences.push(bytes.toString("latin1").slice(0, 80));
      }
    }
    say({ replaced: replacement !== library, withNumbers, differences: differences.slice(0, 5) });
  },

  /** The heap one dictionary takes once `count` of it are read in a list, in bytes, for each of `dictionaries`. */
  async heap(folder, count, ...dictionaries) {
    const decoder = partOf(folder, "decode");
    await loadProxy();
    let read;
    const heapUsed = () => {
      globalThis.gc();
      return process.memoryUsage().heapUsed;
    };
    const heap = dictionaries.map((text) => {
      const bytes = bytesOf(`l${text.repeat(Number(count))}e`);
      read = decoder(bytes);
      read = null;
      const before = heapUsed();
      read = decoder(bytes);
      const taken = heapUsed() - before;
      const { length } = read;
      read = null;
      return Math.round(taken / length);
    });
    say({ heap });
  }
};

const [name, ...args] = process.argv.slice(2);
await CASES[name](...args);
process.exit(0);

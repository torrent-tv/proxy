/**
 * @file One case of stated-strings.test.js, run in a process of its own: `node <this> <case> [arguments]`. It writes one
 * JSON object to a line for each answer as it has it. A case of a reader, given a word or number, instead gives the
 * reader a message with many dictionaries, each with that key (number-keys.test.js).
 *
 * The libraries are loaded after `utils/torrent-source-key.js`, as the main thread loads them. Each reader is called
 * directly over a stand-in wire, response or socket: no torrent client, tracker, DHT node or torrent is created, and
 * nothing is connected.
 */

import { EventEmitter } from "node:events";
import { writeSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { isDeepStrictEqual } from "node:util";
import bencode from "bencode";

import { forGeneratedTexts } from "./linear-text.js";
import { hashes, torrentFile } from "./torrent-file.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const require = createRequire(import.meta.url);

// Set before any library is loaded: a module that keeps `fetch` keeps this one, which connects nowhere.
let trackerBody = Buffer.alloc(0);
let fetched = 0;
globalThis.fetch = async () => {
  fetched += 1;
  return { status: 200, body: {}, arrayBuffer: async () => trackerBody };
};

const loadProxy = () => import("../../../utils/torrent-source-key.js");
const loadModule = () => import("../../../utils/bencoded-strings.js");
/** The decoder a `lib/decode.js` exports, from an ES module or a CommonJS one. */
const decoderAt = (folder) => {
  const loaded = require(path.join(folder, "lib", "decode.js"));
  return loaded.default ?? loaded;
};
const say = (answer) => writeSync(1, `${JSON.stringify(answer)}\n`);

/** `head` is a dictionary without its end: the whole of a message the reader takes. */
const whole = (head) => Buffer.concat([Buffer.from(head), Buffer.from("e")]);
/** The same message with one more key, whose list or dictionary holds a negative length. */
const withNegative = (head) => [
  Buffer.concat([Buffer.from(head), Buffer.from("1:zl-3:ee")]),
  Buffer.concat([Buffer.from(head), Buffer.from("1:zd-3:ee")])
];

/** The key given to a case of a reader. */
const dictionaryKey = process.argv[3]?.includes(path.sep) ? undefined : process.argv[3];
/** Without `e`: `ut_metadata` ends the dictionary of a message at the first `ee`. */
const LETTERS = "abcdfghijklmnopqrstuvwxyz";
/** The keys `kaaa`, `kaab` and so on, each with a dictionary of one key. */
function dictionariesOf(count, key) {
  const letters = (index) => [625, 25, 1].map((unit) => LETTERS[Math.floor(index / unit) % 25]).join("");
  return Buffer.from(Array.from({ length: count }, (_, index) => `4:k${letters(index)}d${key.length}:${key}0:e`).join(""));
}
/** Chosen: a message of 285 KB with keys of four digits. */
const DICTIONARIES = 15_000;

/** Answers for a message the reader takes, bytes it cannot read and the same message with a negative length. */
async function answers(head, read) {
  if (dictionaryKey) {
    const start = Buffer.from(head);
    const message = [start.subarray(0, 1), dictionariesOf(DICTIONARIES, dictionaryKey), start.subarray(1)];
    say({ read: await read(whole(Buffer.concat(message))) });
    return;
  }
  say({ taken: await read(whole(head)) });
  say({ unreadable: await read(Buffer.from("x")) });
  const refused = [];
  for (const bytes of withNegative(head)) refused.push(await read(bytes));
  say({ refused });
}

const LENGTHS = ["-1", "-2", "-3", "-4", "-10", "-03", "-3.5", `-${"9".repeat(400)}`];
/** A text that states a length in each place a string can stand, and where the length starts. */
const PLACES = [
  [(length) => `${length}:`, 0],
  [(length) => `li0e${length}:e`, 4],
  [(length) => `d${length}:e`, 1],
  [(length) => `d1:a${length}:e`, 4]
];

/** Other forms of a length, and texts that cannot be read without stating a negative one. */
const OTHER_FORMS = [
  "0:", ":", "-0:", "-0.5:abc", "+3:abc", "03:abc", "3.9:abc", "9:ab", `${"9".repeat(400)}:`, "li0e-0:e", "d-0:i1ee", "i-5e",
  "d1:ai-5ee", "3:-5:", "l3:-5:e", "l9:abe", "d9:abe", "1x:a", "-x:", "x:", "3", "l", "d1:ae", "li5", "-", "l".repeat(100_000)
];

/** A value built from a text of the tokens: lists, dictionaries, numbers of both signs, strings and bytes. */
function valueOf(text) {
  const top = [];
  const open = [top];
  let next = 0;
  for (const token of text) {
    if (token === "]") {
      if (open.length > 1) open.pop();
      continue;
    }
    next += 1;
    let value;
    if (token === "[") value = [];
    else if (token === "{") value = {};
    else if (token === "n") value = next;
    else if (token === "m") value = -next;
    else if (token === "s") value = "-3:".repeat(next);
    else if (token === "u") value = "é☃";
    else if (token === "b") value = Buffer.from([0xff, 0x2d, 0x33, 0x3a, next]);
    else value = "";
    const into = open.at(-1);
    if (Array.isArray(into)) into.push(value);
    else into[`-${next}:`] = value;
    if (token === "[" || token === "{") open.push(value);
  }
  return top;
}

function readBy(decoder, bytes, encoding) {
  try {
    return { value: decoder(bytes, encoding), position: decoder.position };
  } catch {
    return { threw: true };
  }
}

const CASES = {
  async refusal(folders) {
    await loadProxy();
    for (const folder of folders) {
      const decoder = decoderAt(folder);
      const failures = [];
      let reads = 0;
      for (const length of LENGTHS) {
        for (const [textOf, at] of PLACES) {
          for (const encoding of [undefined, "utf8"]) {
            const text = textOf(length);
            reads += 1;
            try {
              decoder(Buffer.from(text), encoding);
              failures.push(`taken: ${text.slice(0, 20)}`);
            } catch {
              if (decoder.position !== at) failures.push(`at ${decoder.position}: ${text.slice(0, 20)}`);
            }
          }
        }
      }
      say({ folder, reads, failures });
    }
  },

  async kept(folders) {
    const decoders = folders.map(decoderAt);
    const originals = decoders.map((decoder) => decoder.buffer);
    await loadProxy();
    const texts = OTHER_FORMS.map((text) => Buffer.from(text));
    forGeneratedTexts(5881, ["[", "{", "]", "n", "m", "s", "u", "b", "e"], (text) => texts.push(bencode.encode(valueOf(text))));
    decoders.forEach((decoder, index) => {
      const replacement = decoder.buffer;
      const differences = [];
      for (const bytes of texts) {
        for (const encoding of [undefined, "utf8"]) {
          const now = readBy(decoder, bytes, encoding);
          decoder.buffer = originals[index];
          const before = readBy(decoder, bytes, encoding);
          decoder.buffer = replacement;
          if (!isDeepStrictEqual(now, before)) differences.push(Buffer.from(bytes).toString("latin1").slice(0, 60));
        }
      }
      say({
        folder: folders[index], replaced: replacement !== originals[index], compared: texts.length,
        differences: differences.slice(0, 5)
      });
    });
  },

  async extension() {
    await loadProxy();
    const { default: Wire } = await import("bittorrent-protocol");
    await answers("d1:md6:ut_pexi1ee", (bytes) => {
      const wire = new Wire();
      const events = [];
      wire.on("extended", (name) => events.push(name));
      wire._onExtended(0, bytes);
      const answer = { events, handshake: Object.keys(wire.peerExtendedHandshake) };
      wire.destroy();
      return answer;
    });
  },

  async message() {
    await loadProxy();
    const { default: utMetadata } = await import("ut_metadata");
    const Exchange = utMetadata();
    await answers("d8:msg_typei0e5:piecei0e", (bytes) => {
      const sent = [];
      const exchange = new Exchange({ extended: (name, buf) => sent.push(Buffer.from(buf).toString()), extendedHandshake: {} });
      exchange.onMessage(bytes);
      return sent;
    });
  },

  async description() {
    await loadProxy();
    const { default: utMetadata } = await import("ut_metadata");
    const Exchange = utMetadata();
    const give = async (bytes, infoHash) => {
      const events = [];
      const exchange = new Exchange({ extended() {}, extendedHandshake: {} });
      exchange.onHandshake(infoHash);
      exchange.on("metadata", () => events.push("metadata"));
      try {
        return { answer: await exchange.setMetadata(bytes), events };
      } catch (error) {
        return { rejected: error instanceof Error, events };
      }
    };
    const head = "d4:infod6:lengthi1ee";
    await answers(head, (bytes) => give(bytes, undefined));
    const otherHash = [];
    for (const bytes of withNegative(head)) otherHash.push(await give(bytes, "0".repeat(40)));
    say({ otherHash });
  },

  async pex() {
    await loadProxy();
    const { default: utPex } = await import("ut_pex");
    const Exchange = utPex();
    // One added peer, 192.0.2.1:6881 (RFC 5737), with its flags.
    const head = Buffer.concat([
      Buffer.from("d5:added6:"), Buffer.from([192, 0, 2, 1, 0x1a, 0xe1]), Buffer.from("7:added.f1:"), Buffer.from([0])
    ]);
    await answers(head, (bytes) => {
      const events = [];
      const exchange = new Exchange({ destroy: () => events.push("destroy") });
      exchange.on("peer", (peer) => events.push(`peer ${peer}`));
      exchange.on("dropped", (peer) => events.push(`dropped ${peer}`));
      exchange.on("warning", () => events.push("warning"));
      exchange.onMessage(bytes);
      return events;
    });
  },

  async tracker() {
    await loadProxy();
    // The one file that reads the answer, by its path: the client of the package is not loaded.
    const file = path.join(ROOT, "node_modules/bittorrent-tracker/lib/client/http-tracker.js");
    const { default: HTTPTracker } = await import(pathToFileURL(file).href);
    await answers("d8:intervali1800e5:peers0:", (bytes) => {
      trackerBody = bytes;
      // `.invalid` (RFC 2606) names no host.
      const tracker = new HTTPTracker({ _proxyOpts: null, emit() {} }, "http://tracker.invalid/announce");
      return new Promise((resolve) => {
        tracker._request(tracker.announceUrl, {}, (error, data) =>
          resolve(error ? { error: error.message } : { interval: data.interval }));
      });
    });
    say({ fetched });
  },

  async dht() {
    await loadProxy();
    const RPC = require("k-rpc-socket");
    await answers(bencode.encode({ a: { id: Buffer.alloc(20) }, q: "ping", t: "aa", y: "q" }).subarray(0, -1), (bytes) => {
      const socket = new EventEmitter();
      socket.close = () => {};
      const rpc = new RPC({ socket });
      const events = [];
      for (const name of ["query", "response", "warning"]) rpc.on(name, () => events.push(name));
      socket.emit("message", bytes, { address: "192.0.2.1", port: 6881 });
      rpc.destroy();
      return events;
    });
  },

  async file() {
    await loadProxy();
    const { default: parseTorrent } = await import("parse-torrent");
    const bytes = torrentFile({ length: 100, pieceLength: 64, pieces: hashes(2), info: { name: "Film" } }).bytes;
    await answers(bytes.subarray(0, -1), async (given) => {
      try {
        return { name: (await parseTorrent(given)).name };
      } catch (error) {
        return { rejected: error instanceof Error };
      }
    });
  },

  async copies(folders) {
    const originals = folders.map((folder) => decoderAt(folder).buffer);
    const { refuseNegativeStrings } = await loadModule();
    const first = folders.map((folder) => decoderAt(folder).buffer);
    const found = await refuseNegativeStrings();
    const again = await refuseNegativeStrings();
    say({
      found, again,
      replaced: first.map((buffer, index) => buffer !== originals[index]),
      unchanged: folders.map((folder, index) => decoderAt(folder).buffer === first[index])
    });
  },

  async install([root]) {
    const { refuseNegativeStrings } = await loadModule();
    try {
      const found = await refuseNegativeStrings(pathToFileURL(path.join(root, "server.js")).href);
      const refused = found.filter((folder) => {
        try {
          decoderAt(folder)(Buffer.from("-1:"));
          return false;
        } catch {
          return true;
        }
      });
      say({ found, refused });
    } catch (error) {
      say({ error: error.message });
    }
  }
};

const [name, ...args] = process.argv.slice(2);
await CASES[name](args);
process.exit(0);

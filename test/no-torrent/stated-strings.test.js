/**
 * @file A bencoded string with a negative stated length is refused by every copy of `bencode` that a torrent library
 * reads outside bytes with (torrent-tv/meta#588, OpenSpec change `stated-strings`).
 *
 * Every such read is in a child process of its own (helpers/stated-strings-child.js), with a heap of 100 MB and a time
 * limit. Each library's own reader is called over a stand-in wire, response or socket: no torrent client, tracker, DHT
 * node or torrent is created, and nothing is connected. The torrent thread is not started: its import is read from its
 * source.
 */

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "../..");
const CHILD = path.join(HERE, "helpers", "stated-strings-child.js");
const GUARD = path.join(HERE, "support", "refuse-torrent.cjs");
/** Chosen: the time a child process is given. The longest test of this file took 0.3 s on a Mac (2026-12-30). */
const CHILD_TIMEOUT_MS = 10_000;

/** The packages that read bencoded bytes from outside, each as the chain of packages that leads to it. */
const CHAINS = [
  ["parse-torrent"],
  ["webtorrent", "parse-torrent"],
  ["webtorrent", "bittorrent-protocol"],
  ["webtorrent", "ut_metadata"],
  ["webtorrent", "ut_pex"],
  ["webtorrent", "torrent-discovery", "bittorrent-tracker"],
  ["webtorrent", "bittorrent-dht", "k-rpc", "k-rpc-socket"],
  ["webtorrent", "torrent-discovery", "bittorrent-dht", "k-rpc", "k-rpc-socket"]
];

/** The folder of the package `name` that a package in the folder `from` gets. */
function packageFrom(from, name) {
  for (let folder = from; ; folder = path.dirname(folder)) {
    const candidate = path.join(folder, "node_modules", name);
    if (existsSync(path.join(candidate, "package.json"))) return realpathSync(candidate);
    assert.notEqual(path.dirname(folder), folder, `no package ${name} from ${from}`);
  }
}

/** The copies of `bencode` the chains end in, in the install at `root`. */
const copiesFrom = (root) =>
  [...new Set(CHAINS.map((chain) => [...chain, "bencode"].reduce((from, name) => packageFrom(from, name), root)))];

const DHT = ["bittorrent-dht", "k-rpc", "k-rpc-socket"];

/** The folder of the installed package at the end of this chain. */
const installed = (...names) => names.reduce((from, name) => packageFrom(from, name), ROOT);

/** A package that reads, as a check builds it: the installed manifest with an empty entry. */
function writeReader(folder, from) {
  mkdirSync(folder, { recursive: true });
  copyFileSync(path.join(from, "package.json"), path.join(folder, "package.json"));
  writeFileSync(path.join(folder, "index.js"), "");
}

/** Runs one case in a child process; its answers, one object. */
function run(name, ...args) {
  const child = spawnSync(process.execPath, ["--max-old-space-size=100", "--require", GUARD, CHILD, name, ...args],
    { encoding: "utf8", timeout: CHILD_TIMEOUT_MS, killSignal: "SIGKILL" });
  const said = () => `${/^.*(?:heap out of memory|Error\b).*$/m.exec(child.stderr)?.[0] ?? child.stderr.slice(-500)}\n` +
    `answered: ${child.stdout.slice(0, 500)}`;
  assert.equal(child.error?.code, undefined, `${name} did not end within ${CHILD_TIMEOUT_MS} ms: ${said()}`);
  assert.equal(child.status, 0, `${name} ended with status ${child.status}, signal ${child.signal}: ${said()}`);
  return child.stdout.trim().split("\n").map((line) => JSON.parse(line));
}

const answered = (name, ...args) => Object.assign({}, ...run(name, ...args));

/** One answer for bytes that cannot be read, and the same for each message with a negative length. */
function assertAnswers(name, taken, unreadable) {
  const answers = answered(name);
  assert.deepEqual(answers.taken, taken, "the reader takes the message without the negative length");
  assert.deepEqual(answers.unreadable, unreadable);
  assert.deepEqual(answers.refused, [unreadable, unreadable]);
  return answers;
}

test("every copy refuses a negative length before the position moves", () => {
  const folders = copiesFrom(ROOT);
  assert.deepEqual(run("refusal", ...folders), folders.map((folder) => ({ folder, reads: 64, failures: [] })));
});

test("every copy reads other text as the library's own function does", () => {
  const folders = copiesFrom(ROOT);
  const answers = run("kept", ...folders);
  assert.deepEqual(answers.map(({ folder, replaced, differences }) => ({ folder, replaced, differences })),
    folders.map((folder) => ({ folder, replaced: true, differences: [] })));
  for (const { compared } of answers) assert.ok(compared > 20_000, `${compared} texts compared`);
});

test("an extended handshake with a negative length is ignored", () => {
  assertAnswers("extension", { events: ["handshake"], handshake: ["m"] }, { events: [], handshake: [] });
});

test("a ut_metadata message with a negative length is dropped", () => {
  assertAnswers("message", ["d8:msg_typei2e5:piecei0ee"], []);
});

test("a description with a negative length is not taken", () => {
  const unreadable = { rejected: true, events: [] };
  const answers = assertAnswers("description", { answer: true, events: ["metadata"] }, unreadable);
  const differs = { answer: false, events: [] };
  assert.deepEqual(answers.otherHash, [differs, differs]);
});

test("a ut_pex message with a negative length is dropped", () => {
  assertAnswers("pex", ["peer 192.0.2.1:6881"], []);
});

test("a tracker's answer with a negative length is an answer that cannot be decoded", () => {
  const answers = answered("tracker");
  assert.deepEqual(answers.taken, { interval: 1800 });
  const undecoded = /^Error decoding tracker response: /;
  assert.match(answers.unreadable.error, undecoded);
  assert.equal(answers.refused.length, 2);
  for (const { error } of answers.refused) assert.match(error, undecoded);
  assert.equal(answers.fetched, 4, "every answer came from the stand-in response");
});

test("a DHT packet with a negative length is answered with a warning", () => {
  assertAnswers("dht", ["query"], ["warning"]);
});

test("parse-torrent rejects bytes with a negative length", () => {
  assertAnswers("file", { name: "Film" }, { rejected: true });
});

test("the copies covered are those the readers get, each replaced once", () => {
  const folders = copiesFrom(ROOT);
  const { found, again, replaced, unchanged } = answered("copies", ...folders);
  const sorted = (list) => list.map((folder) => realpathSync(folder)).sort();
  assert.deepEqual(sorted(found), [...folders].sort());
  assert.deepEqual(sorted(again), [...folders].sort());
  assert.deepEqual(replaced, folders.map(() => true));
  assert.deepEqual(unchanged, folders.map(() => true));
});

/**
 * An install in a temporary folder with another nesting: each reader of a chain has a copy of its own, and one copy is
 * at the top. The readers are their manifests with an empty entry; the copies of `bencode` are the installed ones.
 */
function installWithOtherNesting(check) {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), "stated-strings-")));
  try {
    const at = (...names) => path.join(root, ...names.flatMap((name) => ["node_modules", name]));
    writeReader(at("parse-torrent"), installed("parse-torrent"));
    writeReader(at("webtorrent"), installed("webtorrent"));
    writeReader(at("torrent-discovery"), installed("webtorrent", "torrent-discovery"));
    for (const name of ["parse-torrent", "bittorrent-protocol", "ut_metadata", "ut_pex"]) {
      writeReader(at("webtorrent", name), installed("webtorrent", name));
    }
    writeReader(at("torrent-discovery", "bittorrent-tracker"), installed("webtorrent", "torrent-discovery", "bittorrent-tracker"));
    for (const parent of ["webtorrent", "torrent-discovery"]) {
      DHT.forEach((_, index) => {
        const chain = DHT.slice(0, index + 1);
        writeReader(at(parent, ...chain), installed("webtorrent", ...chain));
      });
    }
    const newer = installed("parse-torrent", "bencode");
    const older = installed("webtorrent", ...DHT, "bencode");
    for (const name of ["uint8-util", "base64-arraybuffer"]) cpSync(installed(name), at(name), { recursive: true });
    const copies = [
      [at("bencode"), newer],
      [at("webtorrent", "parse-torrent", "bencode"), newer],
      [at("webtorrent", "bittorrent-protocol", "bencode"), newer],
      [at("webtorrent", "ut_metadata", "bencode"), newer],
      [at("webtorrent", "ut_pex", "bencode"), newer],
      [at("torrent-discovery", "bittorrent-tracker", "bencode"), newer],
      [at("webtorrent", ...DHT, "bencode"), older],
      [at("torrent-discovery", ...DHT, "bencode"), older]
    ];
    for (const [into, from] of copies) cpSync(from, into, { recursive: true });
    check({ root, at, folders: copies.map(([into]) => into) });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

test("an install with another nesting has every copy covered", () => {
  installWithOtherNesting(({ root, folders }) => {
    assert.deepEqual([...copiesFrom(root)].sort(), [...folders].sort(), "the install nests as the check states");
    const { found, refused, error } = answered("install", root);
    assert.equal(error, undefined);
    assert.deepEqual(found.map((folder) => realpathSync(folder)).sort(), [...folders].sort());
    assert.deepEqual(refused, found);
  });
});

test("a copy without the function that reads a string is refused by name", () => {
  installWithOtherNesting(({ root, at }) => {
    const copy = at("torrent-discovery", ...DHT, "bencode");
    const file = path.join(copy, "lib", "decode.js");
    const source = readFileSync(file, "utf8");
    for (const without of ["decode.string = function", "decode.buffer = true\ndecode.string = function"]) {
      const changed = source.replace("decode.buffer = function", without);
      assert.notEqual(changed, source);
      writeFileSync(file, changed);
      const { error } = answered("install", root);
      assert.ok(error?.includes("bencode") && error.includes(copy), `the error names the copy: ${error}`);
    }
  });
});

test("a package missing from the chain to a copy is refused by name", () => {
  installWithOtherNesting(({ root, at }) => {
    rmSync(at("webtorrent", "ut_pex"), { recursive: true });
    const { error } = answered("install", root);
    assert.ok(error?.includes("ut_pex"), `the error names the package: ${error}`);
  });
});

/** What each package of the linked install depends on, of the packages the chains and their copies need. */
const DEPENDENCIES = {
  proxy: ["parse-torrent", "webtorrent"],
  webtorrent: ["parse-torrent", "bittorrent-protocol", "ut_metadata", "ut_pex", "torrent-discovery", "bittorrent-dht"],
  "torrent-discovery": ["bittorrent-tracker", "bittorrent-dht"],
  "parse-torrent": ["bencode"],
  "bittorrent-protocol": ["bencode"],
  ut_metadata: ["bencode"],
  ut_pex: ["bencode"],
  "bittorrent-tracker": ["bencode"],
  "bittorrent-dht": ["k-rpc"],
  "k-rpc": ["k-rpc-socket"],
  "k-rpc-socket": ["bencode-older"],
  bencode: ["uint8-util"],
  "bencode-older": [],
  "uint8-util": ["base64-arraybuffer"],
  "base64-arraybuffer": []
};

/**
 * An install of links, as pnpm and npm's linked strategy lay one out: each package is in a folder of a store, beside links
 * to the packages it depends on. `withHoisted` adds the folder of the store that pnpm hoists links into, which is reached
 * from the folder a link stands in, with a further copy of `bencode` there.
 */
function linkedInstall({ withHoisted }, check) {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), "stated-strings-")));
  try {
    const store = path.join(root, "node_modules", ".store");
    const packageName = (name) => (name === "bencode-older" ? "bencode" : name);
    const folderOf = (name) => path.join(store, name, "node_modules", packageName(name));
    const link = (to, from) => {
      mkdirSync(path.dirname(from), { recursive: true });
      symlinkSync(to, from, "junction");
    };
    const whole = {
      bencode: installed("parse-torrent", "bencode"),
      "bencode-older": installed("webtorrent", ...DHT, "bencode"),
      "uint8-util": installed("uint8-util"),
      "base64-arraybuffer": installed("base64-arraybuffer")
    };
    const readers = {
      "parse-torrent": ["parse-torrent"],
      webtorrent: ["webtorrent"],
      "bittorrent-protocol": ["webtorrent", "bittorrent-protocol"],
      ut_metadata: ["webtorrent", "ut_metadata"],
      ut_pex: ["webtorrent", "ut_pex"],
      "torrent-discovery": ["webtorrent", "torrent-discovery"],
      "bittorrent-tracker": ["webtorrent", "torrent-discovery", "bittorrent-tracker"],
      "bittorrent-dht": ["webtorrent", "bittorrent-dht"],
      "k-rpc": ["webtorrent", "bittorrent-dht", "k-rpc"],
      "k-rpc-socket": ["webtorrent", ...DHT]
    };
    mkdirSync(folderOf("proxy"), { recursive: true });
    for (const [name, chain] of Object.entries(readers)) writeReader(folderOf(name), installed(...chain));
    for (const [name, from] of Object.entries(whole)) cpSync(from, folderOf(name), { recursive: true });
    for (const [name, dependencies] of Object.entries(DEPENDENCIES)) {
      for (const dependency of dependencies) {
        link(folderOf(dependency), path.join(store, name, "node_modules", packageName(dependency)));
      }
    }
    if (withHoisted) {
      const further = path.join(store, "bencode-further", "node_modules", "bencode");
      cpSync(whole.bencode, further, { recursive: true });
      const hoisted = path.join(store, "node_modules");
      for (const name of [...Object.keys(readers), "uint8-util", "base64-arraybuffer"]) {
        link(folderOf(name), path.join(hoisted, name));
      }
      link(further, path.join(hoisted, "bencode"));
    }
    check({ proxy: folderOf("proxy"), folders: [folderOf("bencode"), folderOf("bencode-older")] });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

/** The copies the libraries of a linked install load are covered, each returned by its real folder, and no other. */
function assertLinkedCovered({ proxy, folders }) {
  assert.deepEqual([...copiesFrom(proxy)].sort(), [...folders].sort(), "the libraries load the copies the check states");
  const { found, refused, error } = answered("install", proxy);
  assert.equal(error, undefined);
  assert.deepEqual([...found].sort(), [...folders].sort());
  assert.deepEqual(refused, found);
}

test("a linked install has the copies its libraries load covered, not one beside a link", () => {
  linkedInstall({ withHoisted: true }, assertLinkedCovered);
});

test("a linked install with no copy beside a link has every copy covered", () => {
  linkedInstall({ withHoisted: false }, assertLinkedCovered);
});

test("the torrent thread imports the module", () => {
  const source = readFileSync(path.join(ROOT, ["services", "torrent", "worker", "worker.js"].join("/")), "utf8");
  assert.match(source, /^import (?:[^;\n]* from )?["']\.\.\/\.\.\/\.\.\/utils\/bencoded-strings\.js["'];/m);
});

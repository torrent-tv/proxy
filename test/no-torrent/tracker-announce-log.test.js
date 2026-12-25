/**
 * @file A tracker's address is logged without its query, which in a private tracker holds the account's passkey
 * (torrent-tv/meta#581).
 *
 * The method that listens to a tracker is private to `TorrentPool`, which cannot be built here: its constructor
 * creates a WebTorrent client. This process therefore loads the pool's source with its private names made ordinary
 * ones, so that the method can be called on a fake. No torrent client, tracker or torrent is created.
 */

import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { registerHooks } from "node:module";
import test from "node:test";

import { logger } from "../../utils/logger.js";
import { assertLinear, forGeneratedTexts } from "./helpers/linear-text.js";

registerHooks({
  load(url, context, nextLoad) {
    const loaded = nextLoad(url, context);
    if (!url.endsWith("/services/torrent/torrent-pool.js")) return loaded;
    return { ...loaded, source: String(loaded.source).replace(/#(?=[A-Za-z_])/g, "private_") };
  }
});
const { TorrentPool } = await import("../../services/torrent/torrent-pool.js");

/** A listener for one torrent's tracker: what it logs for an announce answer from `address`. */
function trackerListener() {
  const tracker = new EventEmitter();
  const pool = { private_lastAnnounceByTorrent: new WeakMap() };
  TorrentPool.prototype.private_attachTrackerDiagnostics.call(pool, { discovery: { tracker } }, () => "film");
  return (address) => tracker.emit("update", { announce: address, complete: 1, incomplete: 2 });
}

/** The addresses logged, one for each answer announced while the check runs. */
function loggedAddresses(run) {
  const lines = [];
  const info = logger.info;
  logger.info = (line) => { lines.push(line); };
  try {
    run(trackerListener());
  } finally {
    logger.info = info;
  }
  return lines.map((line) => /^torrent-pool: \[film\] announce ([\s\S]*): seeders=1 leechers=2$/.exec(line)[1]);
}

const LINE_BREAKS = ["\n", "\r", "\r\n", "\u2028", "\u2029"];
const PARTS = ["?", "?", "/", "a", ".", "&", "=", "passkey", " ", "\t"];

test("the query of a tracker address is not logged, and an address without one is logged whole", () => {
  assert.deepEqual(loggedAddresses((announce) => {
    announce("http://t.example/announce?passkey=SECRET");
    announce("http://t.example/announce??a?b");
    announce("udp://t.example:80/announce");
    announce("?passkey=SECRET");
    announce("");
    announce(undefined);
    announce(["http://t.example/?passkey=SECRET"]);
  }), ["http://t.example/announce", "http://t.example/announce", "udp://t.example:80/announce", "", "", "?", "?"]);
});

test("an address whose query holds no line break is logged as the expression before the cut gave it", () => {
  const texts = [];
  forGeneratedTexts(5826, [...PARTS, ...LINE_BREAKS], (text) => {
    const at = text.indexOf("?");
    if (at < 0 || !/[\n\r\u2028\u2029]/.test(text.slice(at))) texts.push(text);
  });
  const logged = loggedAddresses((announce) => texts.forEach(announce));
  texts.forEach((text, index) => assert.equal(logged[index], text.replace(/\?.*$/, ""), JSON.stringify(text)));
});

test("a line break in the query does not put the query into the log", () => {
  for (const line of LINE_BREAKS) {
    const [address] = loggedAddresses((announce) => announce(`http://t.example/announce?passkey=SECRET${line}&x=1`));
    assert.equal(address, "http://t.example/announce", JSON.stringify(line));
  }
  const texts = [];
  forGeneratedTexts(5827, [...PARTS, ...LINE_BREAKS], (text) => texts.push(text));
  const logged = loggedAddresses((announce) => texts.forEach(announce));
  texts.forEach((text, index) => assert.equal(logged[index], text.split("?")[0], JSON.stringify(text)));
});

test("an address of many `?` and a line break is cut in linear time", () => {
  const info = logger.info;
  logger.info = () => {};
  try {
    const announce = trackerListener();
    assertLinear(1000, (size) => {
      const address = `${"?".repeat(size)}\n`;
      return () => announce(address);
    });
  } finally {
    logger.info = info;
  }
});

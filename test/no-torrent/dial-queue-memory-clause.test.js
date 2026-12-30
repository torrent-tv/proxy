/**
 * @file The `queue dials:` clause of the worker memory line, and where the
 * pool and the worker call the dial queue measurement (torrent-tv/meta#498,
 * AC-1; OpenSpec change `dial-queue-age-measure`, specs `worker-memory-line`
 * and `torrent-dial-queue`).
 *
 * WHY SOURCE-LEVEL for the wiring: `TorrentPool` cannot be built here without
 * `new WebTorrent`, which the refuse-torrent guard makes throw, and the worker
 * thread is not started by a check. As in removed-peers-leave-queue.test.js,
 * the call sites are read from the source text. The clause itself is a pure
 * function of fake torrents.
 */

import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { describeQueueDials, describeQueueReAdds, fakeTorrent, fireReAdds, limited, measured, reportDialQueue, windowLines } from "./helpers/dial-queue-fakes.js";

const CHECK = { timeout: 10_000 };

const zero = "queue dials: taken 0 (connected 0, connect timeout 0, error 0, dropped 0, unsettled 0), repeat 0, address records 0";

/** One dial of `addr` that ends as `outcome` (c, o, e, d) or, with null, is left unsettled. */
function dialOnce(torrent, addr, outcome) {
  torrent._addPeer(addr, "utp", "tracker");
  const peer = torrent._peers.get(addr);
  if (outcome === "c") {
    peer.onConnect();
    peer.destroy(); // the connection closes later: the address can be queued again
  } else if (outcome === "o") peer.destroy(new Error("connect timeout"));
  else if (outcome === "e") peer.destroy(Object.assign(new Error("refused"), { code: "ECONNREFUSED" }));
  else if (outcome === "d") peer.destroy();
}

test("the clause sums the counters of two torrents", CHECK, () => {
  const first = measured().torrent;
  // 6 first dials, 4 repeats of dialled addresses, and a seventh address that is queued and never dialled
  for (const [addr, outcome] of [["1.1.1.1:1", "c"], ["1.1.1.2:1", "o"], ["1.1.1.3:1", "o"], ["1.1.1.4:1", "o"], ["1.1.1.5:1", "e"], ["1.1.1.6:1", null]]) {
    dialOnce(first, addr, outcome);
  }
  for (const [addr, outcome] of [["1.1.1.1:1", "c"], ["1.1.1.2:1", "o"], ["1.1.1.3:1", "o"], ["1.1.1.4:1", "c"]]) dialOnce(first, addr, outcome);
  first.holdDrain = true;
  first.addPeer("1.1.1.7:1", "tracker");
  const second = measured().torrent;
  dialOnce(second, "2.2.2.1:1", "o");
  dialOnce(second, "2.2.2.2:1", "o");
  assert.equal(
    describeQueueDials([first, second]),
    "queue dials: taken 12 (connected 3, connect timeout 7, error 1, dropped 0, unsettled 1), repeat 4, address records 9"
  );
});

test("the clause counts dropped dials apart", CHECK, () => {
  const { torrent } = measured();
  dialOnce(torrent, "1.1.1.1:1", "c");
  dialOnce(torrent, "1.1.1.2:1", "d");
  assert.equal(describeQueueDials([torrent]), "queue dials: taken 2 (connected 1, connect timeout 0, error 0, dropped 1, unsettled 0), repeat 0, address records 2");
});

test("with no torrent every figure is 0, and a torrent never measured adds nothing", CHECK, () => {
  assert.equal(describeQueueDials([]), zero);
  assert.equal(describeQueueDials([fakeTorrent()]), zero);
  const { torrent } = measured();
  dialOnce(torrent, "1.1.1.1:1", "c");
  assert.notEqual(describeQueueDials([torrent]), zero, "a measured torrent with a dial is counted");
});

test("the clause reads counters only: it writes nothing, measures no heap and leaves the window and the totals as they were", CHECK, () => {
  let collections = 0;
  const { torrent, lines } = measured({ measureOptions: { collect: () => (collections += 1), heapUsed: () => 0 } });
  dialOnce(torrent, "1.1.1.1:1", "c");
  const clause = describeQueueDials([torrent]);
  assert.match(clause, /taken 1 \(connected 1,/);
  assert.equal(describeQueueDials([torrent]), clause, "reading it twice gives the same figures");
  assert.deepEqual(lines, []);
  assert.equal(collections, 0);
  reportDialQueue(torrent);
  assert.equal(windowLines(lines).length, 1, "the dial is still in the window");
  assert.equal(describeQueueDials([torrent]), clause, "a window line does not reset the totals");
});

// ---------------------------------------------------------------- the `queue re-adds:` clause (meta#498, AC-3)

/**
 * A limited torrent after `admitted` re-adds that WebTorrent's original made and `refused` that were refused.
 * A re-add of an address no source reported (`_addPeer` outside `addPeer`, `retries` 0) that times out is a failed
 * TCP fallback: the re-add the close handler makes after it is refused. Each such address adds one admitted
 * re-add (its own call) and one refusal.
 */
function torrentWithReAdds({ admitted, refused }) {
  const { torrent } = limited();
  for (let index = 0; index < refused; index += 1) {
    const addr = `10.9.0.${index + 1}:6881`;
    torrent._addPeer(addr, "tcp", "pex");
    torrent._peers.get(addr).destroy(new Error("connect timeout"));
    fireReAdds(torrent);
  }
  for (let index = 0; index < admitted - refused; index += 1) torrent._addPeer(`10.8.0.${index + 1}:6881`, "tcp", "pex");
  return torrent;
}

test("the re-add clause sums admitted and refused over two torrents", CHECK, () => {
  const first = torrentWithReAdds({ admitted: 5, refused: 2 });
  const second = torrentWithReAdds({ admitted: 1, refused: 0 });
  assert.equal(describeQueueReAdds([first]), "queue re-adds: admitted 5, refused 2");
  assert.equal(describeQueueReAdds([second]), "queue re-adds: admitted 1, refused 0");
  assert.equal(describeQueueReAdds([first, second]), "queue re-adds: admitted 6, refused 2");
});

test("the re-add clause is 0 and 0 with no torrent, with a torrent never measured and with a measured torrent that re-added nothing", CHECK, () => {
  const zeroReAdds = "queue re-adds: admitted 0, refused 0";
  assert.equal(describeQueueReAdds([]), zeroReAdds);
  assert.equal(describeQueueReAdds([fakeTorrent()]), zeroReAdds);
  assert.equal(describeQueueReAdds([measured().torrent]), zeroReAdds);
  assert.equal(describeQueueReAdds([limited().torrent]), zeroReAdds);
  const { torrent } = limited();
  torrent._addPeer("10.7.0.1:6881", "utp", "dht");
  assert.notEqual(describeQueueReAdds([torrent]), zeroReAdds, "a limited torrent with a re-add is counted");
});

test("the re-add clause counts a refusal in refused only and a report in neither", CHECK, () => {
  const { torrent } = limited();
  torrent.addPeer("10.7.0.2:6881", "tracker");
  assert.equal(describeQueueReAdds([torrent]), "queue re-adds: admitted 0, refused 0");
  torrent._addPeer("10.7.0.3:6881", "tcp", "pex");
  torrent._peers.get("10.7.0.3:6881").destroy(new Error("connect timeout"));
  fireReAdds(torrent);
  assert.equal(describeQueueReAdds([torrent]), "queue re-adds: admitted 1, refused 1");
});

test("the re-add clause reads counters only: it writes nothing and does not change the dials clause", CHECK, () => {
  const { torrent, lines } = limited();
  torrent._addPeer("10.7.0.4:6881", "utp", "dht");
  const dials = describeQueueDials([torrent]);
  const clause = describeQueueReAdds([torrent]);
  assert.equal(clause, "queue re-adds: admitted 1, refused 0");
  assert.equal(describeQueueReAdds([torrent]), clause);
  assert.equal(describeQueueDials([torrent]), dials);
  assert.deepEqual(lines, []);
});

// ---------------------------------------------------------------- wiring, read from the source text

const read = (...path) => readFileSync(new URL(`../../${path.join("/")}`, import.meta.url), "utf8");
const WORKER = ["services", "torrent", "worker", ["worker", "js"].join(".")];

test("torrent-pool.js installs the measurement with its logger after dropRemovedPeersFromQueue at the one client.add site", CHECK, () => {
  const source = read("services", "torrent", "torrent-pool.js");
  assert.match(source, /import \{[^}]*\bmeasureDialQueue\b[^}]*\} from "\.\/dial-queue\.js"/);
  const adds = [...source.matchAll(/(?:const|let)\s+(\w+)\s*=\s*this\.client\.add\(/g)].map((m) => m[1]);
  assert.equal(adds.length, 1, "one site adds a torrent, first or in the place of a link");
  for (const name of adds) {
    const dropped = source.indexOf(`dropRemovedPeersFromQueue(${name})`);
    const measured = source.indexOf(`measureDialQueue(${name},`);
    assert.ok(dropped !== -1, `${name} drops removed peers`);
    assert.ok(measured !== -1, `${name} is measured`);
    assert.ok(measured > dropped, `${name} is measured after dropRemovedPeersFromQueue, so the measurement is the outermost wrapper`);
    const call = callAt(source, measured);
    assert.match(call, /[{,]\s*logger(?:\s*:\s*logger)?\s*[,}]/, `${name} is measured with the pool's logger`);
    assert.doesNotMatch(call, /[{,]\s*log\s*:/, `${name} receives only the logger port`);
  }
});

/** The text of the call that opens at `from` (the index of `name(`), up to its matching closing parenthesis. */
function callAt(source, from) {
  let depth = 0;
  for (let at = source.indexOf("(", from); at < source.length; at += 1) {
    if (source[at] === "(") depth += 1;
    if (source[at] === ")" && (depth -= 1) === 0) return source.slice(from, at + 1);
  }
  return source.slice(from);
}

test("torrent-pool.js limits the re-add rounds of the torrent right after it measures it, at the one client.add site", CHECK, () => {
  const source = read("services", "torrent", "torrent-pool.js");
  assert.match(source, /import \{[^}]*\blimitReAddRounds\b[^}]*\} from "\.\/dial-queue\.js"/);
  const adds = [...source.matchAll(/(?:const|let)\s+(\w+)\s*=\s*this\.client\.add\(/g)].map((m) => m[1]);
  assert.equal(adds.length, 1, "one site adds a torrent, first or in the place of a link");
  for (const name of adds) {
    const start = source.indexOf(`measureDialQueue(${name},`);
    assert.notEqual(start, -1, `${name} is measured`);
    const afterMeasure = source.slice(start + callAt(source, start).length);
    assert.match(afterMeasure, new RegExp(`^;\\s*(?:\\/\\/[^\\n]*\\n\\s*)*limitReAddRounds\\(${name}\\)`), `${name} is limited straight after it is measured`);
  }
  assert.equal(source.split("limitReAddRounds(").length - 1, 1, "no other call");
});

test("torrent-pool.js hands each measurement the signal of whether a viewer of any torrent waits for bytes", CHECK, () => {
  const source = read("services", "torrent", "torrent-pool.js");
  assert.match(source, /import \{[^}]*\banyUnmetDemand\b[^}]*\} from "\.\/download\/registry\.js"/);
  const adds = [...source.matchAll(/(?:const|let)\s+(\w+)\s*=\s*this\.client\.add\(/g)].map((m) => m[1]);
  assert.equal(adds.length, 1, "one site adds a torrent, first or in the place of a link");
  for (const name of adds) {
    const start = source.indexOf(`measureDialQueue(${name},`);
    assert.notEqual(start, -1, `${name} is measured`);
    assert.match(callAt(source, start), /\bviewerWaits:\s*\(\)\s*=>\s*anyUnmetDemand\(\)/, `${name} is measured with the signal of any torrent's demand`);
  }
});

test("dial-queue.js keeps its records in a WeakMap of states and holds no other module-level Map or Set", CHECK, () => {
  const code = readFileSync(new URL("../../services/torrent/dial-queue.js", import.meta.url), "utf8")
    .split("\n")
    .filter((line) => !/^\s*(\/\/|\/\*|\*)/.test(line))
    .join("\n");
  assert.match(code, /^const states = new WeakMap\(\)/m);
  assert.doesNotMatch(code, /^(?:export\s+)?(?:const|let|var)\s[^;]*\bnew\s+(?:Map|Set)\s*\(/m, "a module-level Map or Set would keep addresses after their torrent is gone");
});

test("torrent-pool.js tells the measurement about every verified piece, with when the first block was asked", CHECK, () => {
  const source = read("services", "torrent", "torrent-pool.js");
  const start = source.indexOf('torrent.on("verified"');
  assert.notEqual(start, -1);
  const end = source.indexOf("\n    });", start);
  const handler = source.slice(start, end);
  assert.match(handler, /noteVerifiedForDialQueue\(torrent,\s*\{\s*askedAgoMs:\s*pieceTiming\?\.askedAgoMs\s*\?\?\s*0\s*\}\s*\)/);
  assert.match(source, /import \{[^}]*\bnoteVerifiedForDialQueue\b[^}]*\} from "\.\/dial-queue\.js"/);
});

test("the worker's memory line reports the dial queue of every torrent and appends the clause after the dials clause", CHECK, () => {
  const source = read(...WORKER);
  const start = source.indexOf("readExtra:");
  assert.notEqual(start, -1);
  const body = source.slice(start, source.indexOf("scope:", start));
  assert.match(body, /for \(const torrent of pool\.client\?\.torrents \?\? \[\]\)\s*\{?\s*reportDialQueue\(torrent\)/);
  const dials = body.indexOf("describeDials(pool.client?.torrents ?? [])");
  const queue = body.indexOf("describeQueueDials(pool.client?.torrents ?? [])");
  assert.ok(dials !== -1, "the dials clause is still there");
  assert.ok(queue > dials, "the queue dials clause follows the dials clause");
});

test("the worker's memory line appends the re-adds clause straight after the queue dials clause", CHECK, () => {
  const source = read(...WORKER);
  assert.match(source, /import \{[^}]*\bdescribeQueueReAdds\b[^}]*\} from "\.\.\/dial-queue\.js"/);
  const start = source.indexOf("readExtra:");
  assert.notEqual(start, -1);
  const body = source.slice(start, source.indexOf("scope:", start));
  assert.match(
    body,
    /describeQueueDials\(pool\.client\?\.torrents \?\? \[\]\),\s*describeQueueReAdds\(pool\.client\?\.torrents \?\? \[\]\)\s*\]\.filter\(Boolean\)/
  );
});

test("the dial queue module imports nothing from WebTorrent", CHECK, () => {
  const file = new URL("../../services/torrent/dial-queue.js", import.meta.url);
  assert.ok(existsSync(file), "services/torrent/dial-queue.js exists");
  const code = readFileSync(file, "utf8")
    .split("\n")
    .filter((line) => !/^\s*(\/\/|\/\*|\*)/.test(line))
    .join("\n");
  const library = ["web", "torrent"].join("");
  assert.doesNotMatch(code, new RegExp(`(?:from|import\\(|require\\()\\s*["']${library}`));
});

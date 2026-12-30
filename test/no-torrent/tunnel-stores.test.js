/**
 * @file The stores of a server process over the tunnel: when the proxy's store
 * leaves, what ends the connection, how a server that leaves is followed, and
 * how `bin/cli.js` wires them (torrent-tv/meta#574, AC 5.1 to 5.5, OpenSpec
 * change `server-stores-own-facts`).
 *
 * The real tunnel client and the proxy's stores against the registry of
 * `helpers/tunnel-bench.js` on 127.0.0.1, whose server processes have stores of
 * their own. No torrent.
 */

import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";

import { inLine, typeOf } from "./helpers/contract-events.js";
import { rawWriter } from "./helpers/contract-stores.js";
import { codeOf, jsFilesUnder, sourceOf } from "./helpers/source-text.js";
import { startBench } from "./helpers/tunnel-bench.js";

/** A backstop only. */
const BOUND = 20_000;
/** `RECONNECT_DELAY_MS` and the connection lifetime the bench gives the client. */
const RECONNECT_DELAY_MS = 5_000;
const BENCH_LIFETIME_MS = 60_000;

const STATE = { metrics: { cpuLoad: 0.5, memFree: 1 }, holds: [{ infoHash: "a".repeat(40), progress: 1, bytes: 10 }] };
const ENDPOINT = { externalIp: "203.0.113.5", externalPort: 4000, protocol: "TCP" };
const isStoreEvent = (message) => /\.sync$/.test(typeOf(message) ?? "");
/** The connections the client has started: one line each, written as the socket is made. */
const connects = (bench) => bench.lines.filter((line) => line.startsWith("Connecting tunnel")).length;
const storeEventsOn = (connection) => connection.received.filter(isStoreEvent);
const factsOf = (server) => ({ state: server.fact("state"), endpoint: server.fact("endpoint") });
/** The server of this connection has the proxy's state with this load. */
const hasLoad = (connection, cpuLoad) => connection.server.fact("state")?.metrics.cpuLoad === cpuLoad;

/** A bench with stores whose client is told the proxy's state and endpoint and has connected once. */
async function connected(t, options = {}) {
  const bench = await startBench(t, { stores: true, ...options });
  bench.stores.setState(STATE);
  bench.stores.setEndpoint(ENDPOINT);
  bench.client.connect();
  await bench.connected(1);
  return { bench, first: bench.accepted[0] };
}

test("a proxy with a key sends nothing of its stores before the server's first server.sync, and after it the server has them", { timeout: BOUND }, async (t) => {
  const { bench, first } = await connected(t, { keyed: true, autoChallenge: false });
  await bench.barrier(first);
  assert.deepEqual(storeEventsOn(first), []);
  bench.challenge(first);
  await bench.waitFor(() => first.server.fact("state") !== undefined, "the proxy's state in the server's replica");
  await bench.waitFor(() => first.server.fact("endpoint") !== undefined, "the endpoint in the server's replica");
  assert.deepEqual(factsOf(first.server), { state: STATE, endpoint: ENDPOINT });
  const types = first.received.map(typeOf).filter(Boolean);
  assert.ok(types.indexOf("identity.proof") < types.findIndex((type) => type.endsWith(".sync")), types.join());
});

test("every event of a store that the proxy sends is one the contract reads from a proxy", { timeout: BOUND }, async (t) => {
  const { bench, first } = await connected(t);
  await bench.waitFor(() => first.server.fact("state") !== undefined, "the proxy's state in the server's replica");
  assert.deepEqual([...new Set(storeEventsOn(first).map((event) => event.source))], ["/proxies/p-541"]);
  assert.deepEqual([...new Set(storeEventsOn(first).map(typeOf))].sort(), ["proxy.sync", "server.sync"]);
  assert.deepEqual(first.store.rejected, []);
});

test("a bad fact of the server closes the connection with 1008 and the client connects again after 5 s", { timeout: BOUND }, async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const writer = await rawWriter({ type: "server.sync" });
  writer.store.setValue("leaving", "yes");
  const { bench, first } = await connected(t, { stores: { writer } });
  await bench.waitFor(() => first.closed, "the connection to be closed");
  assert.deepEqual([first.closeCode, first.closeReason], [1008, "bad store"]);
  await bench.waitFor(() => bench.lines.some((line) => line.startsWith("Tunnel disconnected (code=1008")), "the client to see the close");
  t.mock.timers.tick(RECONNECT_DELAY_MS - 1);
  assert.equal(connects(bench), 1);
  t.mock.timers.tick(1);
  await bench.connected(2);
});

test("the client tells the stores the close of each connection whose events it gave them", { timeout: BOUND }, async (t) => {
  const { bench, first } = await connected(t);
  await bench.waitFor(() => first.server.fact("state") !== undefined, "the proxy's state in the server's replica");
  assert.equal(bench.told.given.size, 1);
  assert.deepEqual(bench.told.closed, []);
  first.socket.close(1001, "going away");
  await bench.waitFor(() => bench.told.closed.length === 1, "the stores to be told the close");
  assert.deepEqual(bench.told.closed, [...bench.told.given]);
});

test("a renewal: the server closes the older tunnel and the next change reaches it over the newer one", { timeout: BOUND }, async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { bench, first } = await connected(t, { supersede: true });
  await bench.waitFor(() => hasLoad(first, 0.5), "the proxy's state in the server's replica");
  const store = first.server.reader.subject;
  t.mock.timers.tick(BENCH_LIFETIME_MS);
  await bench.connected(2);
  await bench.waitFor(() => first.closed, "the older connection to be closed");
  const second = bench.accepted[1];
  bench.stores.setState({ ...STATE, metrics: { cpuLoad: 0.75 } });
  await bench.waitFor(() => hasLoad(second, 0.75), "the change over the newer connection");
  assert.equal(second.server.reader.subject, store);
  assert.ok(storeEventsOn(second).length > 0);
});

test("a server that says it is leaving gets another connection, and both processes have the proxy's facts", { timeout: BOUND }, async (t) => {
  const { bench, first } = await connected(t);
  await bench.waitFor(() => hasLoad(first, 0.5), "the proxy's state in the server's replica");
  bench.moving(first);
  await bench.connected(2);
  const second = bench.accepted[1];
  await bench.waitFor(() => second.server.fact("state") !== undefined && second.server.fact("endpoint") !== undefined,
    "the facts in the successor's replica");
  assert.deepEqual(factsOf(second.server), { state: STATE, endpoint: ENDPOINT });
  assert.notEqual(second.server, first.server);
  assert.equal(first.closed, false, "the old tunnel stays until its server closes it");
  assert.equal(bench.linesMatching(/^Tunnel: the server is being replaced; /).length, 1);
});

test("leaving of a process whose connection is not the live one opens no connection", { timeout: BOUND }, async (t) => {
  const { bench, first } = await connected(t);
  await bench.waitFor(() => hasLoad(first, 0.5), "the proxy's state in the server's replica");
  bench.moving(first);
  await bench.connected(2);
  const second = bench.accepted[1];
  await bench.waitFor(() => second.server.fact("state") !== undefined, "the successor's replica");
  first.server.leaving(false);
  await bench.barrier(first);
  first.server.leaving(true);
  // The change is read before the answer to what is asked after it.
  await bench.barrier(first);
  await bench.barrier(first);
  assert.equal(connects(bench), 2);
});

test("a hand-over that fails leaves the old tunnel, and the next leaving moves the proxy again", { timeout: BOUND }, async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { bench, first } = await connected(t);
  await bench.waitFor(() => hasLoad(first, 0.5), "the proxy's state in the server's replica");
  bench.moving(first);
  await bench.connected(2);
  bench.accepted[1].socket.terminate();
  await bench.waitFor(() => bench.linesMatching(/while the previous one is still open/).length === 1, "the old tunnel to carry on");
  first.server.leaving(false);
  await bench.barrier(first);
  first.server.leaving(true);
  await bench.connected(3);
});

test("a renewal opened before the hand-over and proven after it is followed at once by another connection", { timeout: BOUND }, async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { bench, first } = await connected(t, { keyed: true, stores: { processOf: (index, processes) => (index < 2 ? processes[0] : undefined) } });
  await bench.listed(first);
  await bench.waitFor(() => hasLoad(first, 0.5), "the proxy's state in the server's replica");
  bench.registry.holdProofs = true;
  t.mock.timers.tick(BENCH_LIFETIME_MS);
  await bench.connected(2);
  const renewal = bench.accepted[1];
  await bench.proved(renewal);
  bench.successor();
  first.server.leaving(true);
  await bench.barrier(first);
  assert.equal(connects(bench), 2, "the older tunnel is not the live one");
  bench.registry.holdProofs = false;
  bench.release(renewal);
  await bench.connected(3);
  assert.notEqual(bench.accepted[2].server, first.server);
});

test("a first tunnel proven during the hand-over is followed at once by one more connection, and only one", { timeout: BOUND }, async (t) => {
  const { bench, first } = await connected(t, { keyed: true, autoChallenge: false });
  bench.successor();
  first.server.leaving(true);
  bench.challenge(first);
  await bench.connected(2);
  await bench.barrier(bench.accepted[1]);
  await bench.barrier(first);
  assert.equal(connects(bench), 2);
});

test("a tunnel that the client has closed for good is not replaced when its server is leaving", { timeout: BOUND }, async (t) => {
  const { bench, first } = await connected(t);
  await bench.waitFor(() => first.server.fact("state") !== undefined, "the proxy's state in the server's replica");
  const [connection] = bench.told.given;
  assert.ok(connection, "the client gave the stores no connection");
  await bench.client.disconnect();
  bench.client.moveFrom([connection]);
  assert.equal(connects(bench), 1);
});

test("the line of a server that closes the tunnel holds its reason, on one line", { timeout: BOUND }, async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { bench, first } = await connected(t);
  const reason = "too many\nproxies";
  first.socket.close(1013, reason);
  await bench.waitFor(() => bench.linesMatching(/^Tunnel disconnected \(code=1013/).length === 1, "the client to see the close");
  const [line] = bench.linesMatching(/^Tunnel disconnected \(code=1013/);
  assert.ok(line.includes(inLine(reason)), line);
  assert.equal(line.includes("\n"), false);
});

// How `bin/cli.js` wires the stores. It cannot be started in a check.

const CLI = path.join("bin", "cli.js");

const WIRING = [
  ["gives the stores the events of the tunnel", /onStoreEvent\b[\s\S]{0,120}?serverStores\??\.receive\b/],
  ["gives the stores the close of a connection of the tunnel", /onStoreClosed\b[\s\S]{0,120}?serverStores\??\.disconnected\b/],
  ["hands a server that leaves to the tunnel client", /onLeaving\b[\s\S]{0,120}?\.moveFrom\b/],
  ["gives the reporter's state to the stores", /new ProxyStateReporter\(\{[\s\S]{0,200}?serverStores\??\.setState\b/],
  ["gives the mapped endpoint to the stores", /serverStores\??\.setEndpoint\b/]
];

for (const [what, pattern] of WIRING) {
  test(`${CLI} ${what}`, () => {
    assert.ok(pattern.test(codeOf(sourceOf(CLI))), `nothing in ${CLI} matches ${pattern}`);
  });
}

test(`${CLI} says the full state as soon as it can be described, before the tunnel connects and not at the first interval`, () => {
  const code = codeOf(sourceOf(CLI));
  // Between the two, at the top of `startProxy`: a call inside a callback would wait for its event.
  const start = code.slice(code.indexOf("describeSelf = async () => {"), code.indexOf("tunnelClient.connect()"));
  assert.ok(start.includes("LOAD_REFRESH_MS"), "the state's interval is not between describeSelf and the tunnel's connect");
  assert.match(start, /^ {2}(void |await )?stateReporter\.changed\(\);/m);
});

/** The lines of the proxy's code that match, as `git grep -n` names them. */
function linesMatching(pattern, files) {
  return files.flatMap((file) => sourceOf(file).split("\n")
    .flatMap((line, index) => (pattern.test(line) ? [`${file}:${index + 1}`] : [])));
}

test("no code sends or reads proxy-state, proxy-endpoint or server-moving, or runs connect actions", () => {
  const files = ["bin", "services", "contract"].flatMap((directory) => jsFilesUnder(directory));
  const gone = /proxy-state"|proxy-endpoint|server-moving|sendState|sendEndpoint|stateText|\.resend\(|onConnect\b/;
  assert.deepEqual(linesMatching(gone, [...files, "server.js"]), []);
});

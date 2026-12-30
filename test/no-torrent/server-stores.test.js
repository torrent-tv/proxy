/**
 * @file What the proxy says of itself is in its store for each server process,
 * and a server that leaves is followed (torrent-tv/meta#574, AC 5.1 to 5.4,
 * OpenSpec change `server-stores-own-facts`, `services/transport/ServerStores.js`).
 *
 * The proxy's stores against server processes connected in memory
 * (`helpers/server-process.js`). No socket, no torrent.
 */

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";

import { createReader, createWriter } from "../../contract/replica.js";
import { rawWriter } from "./helpers/contract-stores.js";
import { proxyStores, quiet, serverProcess, wire } from "./helpers/server-process.js";
import { settle } from "./helpers/wait.js";

/** A backstop only: a check that never gets its event ends here. */
const BOUND = 30_000;
/** The bound of the fact `state`, in bytes of its JSON text (design.md, "The facts of this change"). */
const MAX_STATE_BYTES = 65_536;

const metrics = (over = {}) => ({
  cpuLoad: 0.5, memFree: 1_000_000, encodeSpeedX: null, encodeOccupiedCostSec: 2, takesBodyBytes: 262_144, takesValues: 8_144, ...over
});
const stateOf = (cpuLoad = 0.5) => ({
  metrics: metrics({ cpuLoad }),
  holds: [{ infoHash: "a".repeat(40), progress: 0.5, bytes: 10, wholeFiles: [0] }, { infoHash: "b".repeat(40), progress: null, bytes: 0 }]
});
const ENDPOINT = { externalIp: "203.0.113.5", externalPort: 4000, protocol: "TCP" };
/** Films whose names take more bytes than characters. */
const films = (count) => Array.from({ length: count }, (_, index) => ({ infoHash: `фильм-${index}`, progress: null, bytes: index }));
const bytesOf = (value) => Buffer.byteLength(JSON.stringify(value));
const factsOf = (server) => ({ state: server.fact("state"), endpoint: server.fact("endpoint") });

test("what the proxy said before a server came is in that server's replica once it is connected", { timeout: BOUND }, async (t) => {
  const { stores } = await proxyStores();
  const server = serverProcess(t);
  stores.setState(stateOf());
  stores.setEndpoint(ENDPOINT);
  const line = wire(server, stores);
  await quiet(line);
  assert.deepEqual(factsOf(server), { state: stateOf(), endpoint: ENDPOINT });
  assert.deepEqual([line.rejected, server.refused, line.closedByProxy], [[], [], 0]);
});

test("what the proxy says while a server is connected reaches it", { timeout: BOUND }, async (t) => {
  const { stores } = await proxyStores();
  const server = serverProcess(t);
  const line = wire(server, stores);
  await quiet(line);
  assert.deepEqual(factsOf(server), { state: undefined, endpoint: undefined });
  stores.setState(stateOf());
  stores.setEndpoint(ENDPOINT);
  await quiet(line);
  assert.deepEqual(factsOf(server), { state: stateOf(), endpoint: ENDPOINT });
});

test("a state and an endpoint said again send nothing, and a changed one is sent", { timeout: BOUND }, async (t) => {
  const { stores } = await proxyStores();
  const server = serverProcess(t);
  const line = wire(server, stores);
  stores.setState(stateOf());
  stores.setEndpoint(ENDPOINT);
  await quiet(line);
  const before = line.toServer.length;
  stores.setState(stateOf());
  stores.setEndpoint({ ...ENDPOINT });
  await quiet(line);
  assert.equal(line.toServer.length, before);
  stores.setState(stateOf(0.75));
  await quiet(line);
  assert.equal(server.fact("state")?.metrics.cpuLoad, 0.75);
  assert.ok(line.toServer.length > before);
});

test("a state above 65536 bytes leaves out films from the end until it fits, says so once and keeps the connection", { timeout: BOUND }, async (t) => {
  const { stores, lines } = await proxyStores();
  const server = serverProcess(t);
  const line = wire(server, stores);
  await quiet(line);
  const state = { metrics: metrics(), holds: films(2_000) };
  stores.setState(state);
  await quiet(line);
  const written = server.fact("state");
  assert.ok(written, "no state reached the server");
  assert.ok(bytesOf(written) <= MAX_STATE_BYTES, `${bytesOf(written)} bytes`);
  assert.deepEqual(written.metrics, state.metrics);
  assert.deepEqual(written.holds, state.holds.slice(0, written.holds.length));
  assert.ok(bytesOf({ ...written, holds: state.holds.slice(0, written.holds.length + 1) }) > MAX_STATE_BYTES, "a film that fitted was left out");
  assert.deepEqual(lines.filter((one) => one.startsWith("[tunnel] state left out")), [
    `[tunnel] state left out films=${state.holds.length - written.holds.length} bytes=${bytesOf(state)}`
  ]);
  assert.equal(line.closedByProxy + line.closedByServer, 0);
});

/** A state whose JSON text has exactly `bytes` bytes, the last film's name making up the rest. */
function stateOfBytes(bytes) {
  const state = { metrics: metrics(), holds: [] };
  for (let index = 0; bytesOf(state) < bytes - 200; index += 1) {
    state.holds.push({ infoHash: String(index).padStart(40, "0"), progress: null, bytes: 1 });
  }
  state.holds.at(-1).infoHash += "a".repeat(bytes - bytesOf(state));
  assert.equal(bytesOf(state), bytes);
  return state;
}

test("a state of exactly 65536 bytes is written whole and without a line, one of a byte more without its last film", { timeout: BOUND }, async (t) => {
  const { stores, lines } = await proxyStores();
  const server = serverProcess(t);
  const line = wire(server, stores);
  const fits = stateOfBytes(MAX_STATE_BYTES);
  stores.setState(fits);
  await quiet(line);
  assert.deepEqual(server.fact("state"), fits);
  assert.deepEqual(lines.filter((one) => one.startsWith("[tunnel]")), []);
  const over = stateOfBytes(MAX_STATE_BYTES + 1);
  stores.setState(over);
  await quiet(line);
  assert.equal(server.fact("state").holds.length, over.holds.length - 1);
  assert.deepEqual(lines.filter((one) => one.startsWith("[tunnel]")), [`[tunnel] state left out films=1 bytes=${MAX_STATE_BYTES + 1}`]);
});

test("a film is left out only while the state is above 65536 bytes: one of exactly that size after it keeps the others", { timeout: BOUND }, async (t) => {
  const { stores, lines } = await proxyStores();
  const server = serverProcess(t);
  const line = wire(server, stores);
  const fits = stateOfBytes(MAX_STATE_BYTES);
  const over = { ...fits, holds: [...fits.holds, { infoHash: "c".repeat(40), progress: null, bytes: 1 }] };
  stores.setState(over);
  await quiet(line);
  assert.deepEqual(server.fact("state"), fits);
  assert.deepEqual(lines.filter((one) => one.startsWith("[tunnel]")), [`[tunnel] state left out films=1 bytes=${bytesOf(over)}`]);
});

test("films left out of the same description are reported once, and again after a state that fitted", { timeout: BOUND }, async () => {
  const { stores, lines } = await proxyStores();
  const over = stateOfBytes(MAX_STATE_BYTES + 1);
  const reported = `[tunnel] state left out films=1 bytes=${MAX_STATE_BYTES + 1}`;
  stores.setState(over);
  stores.setState(over);
  assert.deepEqual(lines, [reported]);
  stores.setState(stateOf());
  stores.setState(over);
  assert.deepEqual(lines, [reported, reported]);
});

test("a connection whose first event is of the proxy's store is sent nothing before a server.sync", { timeout: BOUND }, async (t) => {
  const { stores } = await proxyStores();
  const server = serverProcess(t);
  stores.setState(stateOf());
  /** @type {object[]} */
  const sent = [];
  const connection = { send: (event) => { sent.push(event); }, close: () => {} };
  stores.receive(connection, { source: server.source, type: "proxy.sync", subject: randomUUID(), data: ["q", 1, ""] });
  await settle(3);
  assert.deepEqual(sent, []);
  stores.disconnected(connection);
});

test("a closed connection is let go by both stores of its process, and the next change is not sent on it", { timeout: BOUND }, async (t) => {
  /** The connections each side of a pair was told to let go. */
  const gone = { reader: [], writer: [] };
  const { stores } = await proxyStores({
    createReader: (options) => {
      const reader = createReader(options);
      const disconnected = (connection) => { gone.reader.push(connection); reader.disconnected(connection); };
      // `replica`, `subject` and `synchronized` are getters: the descriptors keep them.
      return Object.defineProperties({}, { ...Object.getOwnPropertyDescriptors(reader), disconnected: { value: disconnected } });
    },
    createWriter: (options) => {
      const writer = createWriter(options);
      return { ...writer, detach: (connection) => { gone.writer.push(connection); writer.detach(connection); } };
    }
  });
  const server = serverProcess(t);
  const lines = [wire(server, stores), wire(server, stores)];
  stores.setState(stateOf());
  await quiet(...lines);
  let sentAfter = 0;
  const { send } = lines[0].proxyEnd;
  lines[0].end();
  lines[0].proxyEnd.send = (event) => { sentAfter += 1; send(event); };
  stores.setState(stateOf(0.75));
  await quiet(...lines);
  assert.equal(server.fact("state").metrics.cpuLoad, 0.75);
  assert.equal(sentAfter, 0);
  assert.deepEqual([gone.reader, gone.writer], [[lines[0].proxyEnd], [lines[0].proxyEnd]]);
});

for (const [which, closed, kept] of [["older", 0, 1], ["newer", 1, 0]]) {
  test(`the ${which} of two connections to one process closes: the store stays and its next change goes over the other`, { timeout: BOUND }, async (t) => {
    const { stores } = await proxyStores();
    const server = serverProcess(t);
    const lines = [wire(server, stores), wire(server, stores)];
    stores.setState(stateOf());
    await quiet(...lines);
    const store = server.reader.subject;
    assert.ok(store, "the server has no store of the proxy");
    lines[closed].end();
    stores.setState(stateOf(0.75));
    await quiet(...lines);
    assert.equal(server.fact("state").metrics.cpuLoad, 0.75);
    assert.equal(server.reader.subject, store);
    assert.ok(lines[kept].toServer.length > 0);
  });
}

test("the only server is away for a while: the same store goes on and the server gets what changed", { timeout: BOUND }, async (t) => {
  const { stores } = await proxyStores();
  const server = serverProcess(t);
  const first = wire(server, stores);
  stores.setState(stateOf());
  await quiet(first);
  const store = server.reader.subject;
  assert.ok(store, "the server has no store of the proxy");
  first.end();
  stores.setState(stateOf(0.75));
  const second = wire(server, stores);
  await quiet(second);
  assert.equal(server.reader.subject, store);
  assert.equal(server.fact("state").metrics.cpuLoad, 0.75);
});

test("each of two server processes has a store of its own with the same state and endpoint, before and after a change", { timeout: BOUND }, async (t) => {
  const { stores } = await proxyStores();
  const [old, next] = [serverProcess(t), serverProcess(t)];
  stores.setState(stateOf());
  stores.setEndpoint(ENDPOINT);
  const lines = [wire(old, stores), wire(next, stores)];
  await quiet(...lines);
  for (const server of [old, next]) assert.deepEqual(factsOf(server), { state: stateOf(), endpoint: ENDPOINT });
  assert.notEqual(old.reader.subject, next.reader.subject);
  stores.setState(stateOf(0.75));
  stores.setEndpoint({ ...ENDPOINT, externalPort: 4001 });
  await quiet(...lines);
  for (const server of [old, next]) {
    assert.deepEqual(factsOf(server), { state: stateOf(0.75), endpoint: { ...ENDPOINT, externalPort: 4001 } });
  }
});

test("the store of a process whose last connection closed is dropped when another process has one", { timeout: BOUND }, async (t) => {
  const { stores } = await proxyStores();
  const [old, next] = [serverProcess(t), serverProcess(t)];
  stores.setState(stateOf());
  const [first, second] = [wire(old, stores), wire(next, stores)];
  await quiet(first, second);
  const [dropped, stays] = [old.reader.subject, next.reader.subject];
  assert.ok(dropped && stays, "a server has no store of the proxy");
  first.end();
  const again = [wire(old, stores), wire(next, stores)];
  await quiet(second, ...again);
  assert.notEqual(old.reader.subject, dropped);
  assert.equal(next.reader.subject, stays);
});

test("the store of a process with no connection is dropped when another process comes", { timeout: BOUND }, async (t) => {
  const { stores } = await proxyStores();
  const [old, next] = [serverProcess(t), serverProcess(t)];
  stores.setState(stateOf());
  const first = wire(old, stores);
  await quiet(first);
  const dropped = old.reader.subject;
  assert.ok(dropped, "the server has no store of the proxy");
  first.end();
  const second = wire(next, stores);
  await quiet(second);
  const again = wire(old, stores);
  await quiet(second, again);
  assert.notEqual(old.reader.subject, dropped);
});

test("leaving calls for another connection at each change to true, with every connection of that process", { timeout: BOUND }, async (t) => {
  const { stores, leaving } = await proxyStores();
  const [server, other] = [serverProcess(t), serverProcess(t)];
  const lines = [wire(server, stores), wire(server, stores), wire(other, stores)];
  await quiet(...lines);
  assert.deepEqual(leaving, []);
  for (const value of [true, false, true]) {
    server.leaving(value);
    await quiet(...lines);
  }
  assert.equal(leaving.length, 2);
  for (const connections of leaving) {
    assert.deepEqual(new Set(connections), new Set([lines[0].proxyEnd, lines[1].proxyEnd]));
  }
});

test("a connection that joins a process that is leaving is told once its replica has caught up", { timeout: BOUND }, async (t) => {
  const { stores, leaving } = await proxyStores();
  const server = serverProcess(t);
  const first = wire(server, stores);
  await quiet(first);
  server.leaving(true);
  await quiet(first);
  assert.equal(leaving.length, 1);
  leaving.length = 0;
  const second = wire(server, stores);
  await quiet(first, second);
  assert.equal(leaving.length, 1);
  assert.deepEqual(leaving[0], [second.proxyEnd]);
});

test("the first connection to a process that is leaving already is told", { timeout: BOUND }, async (t) => {
  const { stores, leaving } = await proxyStores();
  const server = serverProcess(t);
  server.leaving(true);
  const line = wire(server, stores);
  await quiet(line);
  assert.ok(leaving.length > 0, "nothing was told to leave");
  for (const connections of leaving) assert.deepEqual(connections, [line.proxyEnd]);
});

test("a hand-over that failed while the proxy was away calls for no connection", { timeout: BOUND }, async (t) => {
  const { stores, leaving } = await proxyStores();
  const server = serverProcess(t);
  const first = wire(server, stores);
  await quiet(first);
  server.leaving(true);
  await quiet(first);
  assert.equal(leaving.length, 1);
  first.end();
  server.leaving(false);
  const second = wire(server, stores);
  await quiet(second);
  assert.equal(server.reader.synchronized, true);
  assert.equal(leaving.length, 1);
});

test("a bad fact of a server closes every connection to it and none to another process", { timeout: BOUND }, async (t) => {
  const { stores } = await proxyStores();
  const writer = await rawWriter({ type: "server.sync" });
  const [hostile, honest] = [serverProcess(t, { writer }), serverProcess(t)];
  writer.store.setValue("leaving", false);
  const lines = [wire(hostile, stores), wire(hostile, stores), wire(honest, stores)];
  await quiet(...lines);
  writer.store.setValue("leaving", "yes");
  await quiet(...lines);
  assert.deepEqual(lines.map((line) => line.closedByProxy > 0), [true, true, false]);
});

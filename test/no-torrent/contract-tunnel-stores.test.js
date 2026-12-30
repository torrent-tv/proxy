/**
 * @file The stores of the tunnel in the contract: their messages, the closed
 * forms of their facts and the bound counted in bytes (torrent-tv/meta#574,
 * AC 5.1, OpenSpec change `server-stores-own-facts`, spec `server-stores`).
 *
 * `contract/` alone. What a reader refuses of the same facts is in
 * `contract-replica.test.js`. No socket, no torrent.
 */

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { read } from "../../contract/envelope.js";
import { createWriter } from "../../contract/replica.js";
import { eventOf, PREFIX, SERVER_SYNC_TYPES } from "./helpers/contract-events.js";
import { sourceOf } from "./helpers/source-text.js";

const AC = {};

test("server.sync and proxy.sync are messages of the tunnel", AC, () => {
  const { channels } = JSON.parse(sourceOf("contract/asyncapi.json"));
  for (const type of SERVER_SYNC_TYPES) assert.ok(channels.tunnel.messages[type], `${type} is not on the tunnel`);
});

for (const type of SERVER_SYNC_TYPES) {
  test(`${type}: the library's message and its store are read, without a subject or with a long request id it is refused`, AC, () => {
    const source = `/servers/${randomUUID()}`;
    const reasonOf = (data, over = { subject: randomUUID() }) => {
      const got = read(JSON.stringify(eventOf(type, source, data, over)), { source, types: SERVER_SYNC_TYPES });
      return got.reason ?? `read ${got.event.type.replace(PREFIX, "")}`;
    };
    assert.equal(reasonOf(["q", 1, ""]), `read ${type}`);
    assert.equal(reasonOf(["q", 1, ""], {}), "schema");
    assert.equal(reasonOf(["q".repeat(18), 1, ""]), "id");
  });
}

const film = (over = {}) => ({ infoHash: "a".repeat(40), progress: 0.5, bytes: 10, ...over });
const METRICS = { cpuLoad: 0.5, memFree: 1, encodeSpeedX: 1.5, encodeOccupiedCostSec: 0, takesBodyBytes: 262_144, takesValues: 8_144 };
const stateOf = (over = {}) => ({ metrics: METRICS, holds: [film()], ...over });
const endpoint = (over = {}) => ({ externalIp: "203.0.113.5", externalPort: 4000, protocol: "TCP", ...over });

const GOOD = [
  ["server.sync", "leaving", "true and false", [true, false]],
  ["proxy.sync", "state", "no metric and no film", [{ metrics: {}, holds: [] }]],
  ["proxy.sync", "state", "every metric and a film with whole files", [stateOf({ holds: [film({ wholeFiles: [0, 7] })] })]],
  ["proxy.sync", "state", "no encode speed and a film without a share",
    [stateOf({ metrics: { encodeSpeedX: null }, holds: [film({ progress: null, wholeFiles: [] })] })]],
  ["proxy.sync", "endpoint", "no address, one of 45 characters and both ends of the ports",
    [endpoint({ externalIp: null }), endpoint({ externalIp: "f".repeat(45), externalPort: 1, protocol: "UDP" }), endpoint({ externalPort: 65_535 })]]
];

for (const [type, fact, what, values] of GOOD) {
  test(`${type}: the fact ${fact} with ${what} is written`, AC, () => {
    const lines = [];
    const writer = createWriter({ type, log: (line) => { lines.push(line); } });
    for (const value of values) assert.equal(writer.set(fact, value), true, JSON.stringify(value));
    assert.deepEqual(lines, []);
  });
}

const BAD = [
  ["server.sync", "leaving", "a text", "yes"],
  ["server.sync", "leaving", "a number", 1],
  ["proxy.sync", "state", "no holds", { metrics: {} }],
  ["proxy.sync", "state", "no metrics", { holds: [] }],
  ["proxy.sync", "state", "a further field", stateOf({ uptime: 1 })],
  ["proxy.sync", "state", "another metric", stateOf({ metrics: { ...METRICS, uptime: 1 } })],
  ["proxy.sync", "state", "a metric that is a text", stateOf({ metrics: { cpuLoad: "0.5" } })],
  ["proxy.sync", "state", "a free memory that is null", stateOf({ metrics: { memFree: null } })],
  ["proxy.sync", "state", "a film without infoHash", stateOf({ holds: [{ progress: 1, bytes: 1 }] })],
  ["proxy.sync", "state", "a film with an empty infoHash", stateOf({ holds: [film({ infoHash: "" })] })],
  ["proxy.sync", "state", "a film with a name", stateOf({ holds: [film({ name: "x" })] })],
  ["proxy.sync", "state", "a share that is a text", stateOf({ holds: [film({ progress: "1" })] })],
  ["proxy.sync", "state", "bytes below 0", stateOf({ holds: [film({ bytes: -1 })] })],
  ["proxy.sync", "state", "a whole file before the first", stateOf({ holds: [film({ wholeFiles: [-1] })] })],
  ["proxy.sync", "endpoint", "the port 0", endpoint({ externalPort: 0 })],
  ["proxy.sync", "endpoint", "the port 65536", endpoint({ externalPort: 65_536 })],
  ["proxy.sync", "endpoint", "a port that is no whole number", endpoint({ externalPort: 1.5 })],
  ["proxy.sync", "endpoint", "the protocol tcp", endpoint({ protocol: "tcp" })],
  ["proxy.sync", "endpoint", "an address of 46 characters", endpoint({ externalIp: "f".repeat(46) })],
  ["proxy.sync", "endpoint", "a further field", endpoint({ reachable: true })]
];

for (const [type, fact, what, value] of BAD) {
  test(`${type}: the fact ${fact} with ${what} is left out with one line`, AC, () => {
    const lines = [];
    const writer = createWriter({ type, log: (line) => { lines.push(line); } });
    assert.equal(writer.set(fact, value), false);
    assert.equal(lines.length, 1);
    // `foreign` would say that the store has no such fact at all.
    assert.match(lines[0], new RegExp(`^\\[sync\\] left out type=${type.replace(".", "\\.")} fact=${fact} reason=(schema|size)$`));
  });
}

test("the contract states the bound of the state as 65536 bytes", AC, async () => {
  const file = new URL("../../contract/bounds.js", import.meta.url);
  assert.ok(existsSync(fileURLToPath(file)), "contract/bounds.js is not there");
  const { MAX_STATE_BYTES } = await import(file.href);
  assert.equal(MAX_STATE_BYTES, 65_536);
});

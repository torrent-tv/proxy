import assert from "node:assert/strict";
import { test } from "node:test";
import * as actual from "../../contract/actual-trace.js";
import * as envelope from "../../contract/envelope.js";

const identity = { capture: "6d55e226-f34b-4dd7-b2a7-f6287ffeebff", checkpoint: "50325dd2-fc14-4a63-84e8-66f391b42774", page: "page-a" };
const scope = { action: "frame-a", revision: 0, consumer: "viewer-a", generation: 0, seekId: null, request: 0 };
const worker = { owner: "worker-a", sequence: 17, epoch: "1798811243.5" };
const proxy = { owner: "proxy-a", sequence: 31, epoch: "1798811230.25" };
const request = (phase = "sample") => ({ ...identity, phase, ...(phase === "sample" ? { scope: { ...scope } } : {}) });
const native = (producer, incarnation, sequence, at, fields) => ({ version: 2, producer, incarnation, sequence, at, event: "capture-checkpoint", ...fields });
const literal = (phase = "sample") => [
  native("worker", worker.owner, worker.sequence, 405, { ...request(phase), epoch: worker.epoch, highWater: worker.sequence }),
  native("proxy", proxy.owner, proxy.sequence, 12, { ...request(phase), epoch: proxy.epoch, highWater: proxy.sequence, worker: { ...worker } }),
  native("browser", identity.page, 9, 3, { ...request(phase), worker: { ...worker }, proxy: { ...proxy } })
];
const without = (row, key) => Object.fromEntries(Object.entries(row).filter(([field]) => field !== key));
function rejected(record, why) {
  assert.ok(actual.validateActualTrace(record)?.reason, why);
}

test("checkpoint event accepts all literal owner roles and exact phase scopes, not fabricated high-water or aliases", () => {
  for (const phase of ["start", "sample", "end"]) {
    const rows = literal(phase);
    for (const row of rows) {
      assert.equal(actual.validateActualTrace(row), null, `${phase} ${row.producer}`);
      for (const patch of [
        { capture: "not-a-uuid" }, { checkpoint: identity.checkpoint.toUpperCase() }, { phase: "close" }, { page: "magnet:secret" },
        { observedAt: row.at }, { captureAt: row.at }, { authorization: "secret" }, { outcome: "success" }, { reason: "unavailable" },
        { producer: "relay" }, { incarnation: "unknown" }, { sequence: 0 }, { sequence: Number.MAX_SAFE_INTEGER + 1 }
      ]) rejected({ ...row, ...patch }, `${row.producer} ${JSON.stringify(patch)}`);
      for (const key of ["capture", "checkpoint", "page", "phase"]) rejected(without(row, key), `missing ${key}`);
      if (phase === "sample") {
        rejected(without(row, "scope"), "sample requires scope");
        for (const key of Object.keys(scope)) rejected({ ...row, scope: without(scope, key) }, `missing ${key}`);
        for (const patch of [{ page: identity.page }, { revision: -1 }, { generation: -1 }, { request: -1 }, { seekId: "" }]) rejected({ ...row, scope: { ...scope, ...patch } }, JSON.stringify(patch));
      } else rejected({ ...row, scope }, "start/end reject any scope");
    }
    for (const row of rows.slice(0, 2)) {
      for (const patch of [{ highWater: row.sequence + 1 }, { highWater: 0 }, { highWater: Number.MAX_SAFE_INTEGER + 1 }, { incarnation: identity.page }, { epoch: "012" }, { epoch: "1e3" }, { epoch: "Infinity" }, { epoch: "42.0" }]) rejected({ ...row, ...patch }, JSON.stringify(patch));
      for (const alias of ["worker", "proxy", "browser", "relay", "unknown"]) rejected({ ...row, incarnation: alias }, "native owner cannot be role alias");
      rejected(without(row, "epoch"), "marker epoch required");
      rejected(without(row, "highWater"), "marker highWater required");
    }
    const [w, p, b] = rows;
    rejected({ ...w, worker }, "worker marker cannot name peer");
    rejected({ ...p, proxy }, "proxy marker cannot contain proxy receipt");
    rejected({ ...p, worker: { ...worker, owner: p.incarnation } }, "proxy cannot point to itself");
    rejected(without(p, "worker"), "missing worker marker");
    rejected({ ...b, epoch: worker.epoch }, "browser has no remote clock epoch of its own");
    rejected({ ...b, highWater: b.sequence }, "browser cannot claim remote highWater");
    rejected({ ...b, incarnation: "another-page" }, "browser incarnation is page");
    rejected({ ...b, worker: { ...worker, owner: identity.page } }, "browser cannot point to itself");
    rejected({ ...b, proxy: worker }, "peers must differ");
    rejected(without(b, "proxy"), "missing proxy marker");
    for (const alias of ["worker", "proxy", "browser", "relay", "unknown"]) rejected({ ...b, worker: { ...worker, owner: alias } }, "native reference cannot be role alias");
    for (const patch of [{ sequence: 0 }, { sequence: Number.MAX_SAFE_INTEGER + 1 }, { epoch: "01" }, { owner: "magnet:private" }, { at: 1 }]) rejected({ ...b, worker: { ...worker, ...patch } }, JSON.stringify(patch));
  }
});

test("checkpoint decoder and exact structural receipt join retain native identity without comparing remote clocks", () => {
  for (const fn of ["readCaptureCheckpointRequest", "readCaptureCheckpointRef", "readCaptureCheckpointReceipt", "matchesCaptureCheckpointReceipt"]) {
    assert.equal(typeof actual[fn], "function", fn);
    assert.equal(envelope[fn], actual[fn], `shared export ${fn}`);
  }
  const { readCaptureCheckpointRequest: readRequest, readCaptureCheckpointRef: readRef, readCaptureCheckpointReceipt: readReceipt, matchesCaptureCheckpointReceipt: match } = actual;
  for (const phase of ["start", "sample", "end"]) {
    const input = request(phase);
    const receipt = { ...input, worker: { ...worker }, proxy: { ...proxy } };
    const decoded = readRequest(input);
    assert.deepEqual(decoded, input);
    assert.notEqual(decoded, input);
    if (phase === "sample") assert.notEqual(decoded.scope, input.scope);
    assert.deepEqual(readRef(worker), worker);
    const decodedReceipt = readReceipt(receipt);
    assert.deepEqual(decodedReceipt, receipt);
    assert.notEqual(decodedReceipt.worker, receipt.worker);
    assert.notEqual(decodedReceipt.proxy, receipt.proxy);
    for (const patch of [{ authorization: "private" }, { owner: worker.owner }, { epoch: worker.epoch }, { at: 1 }, { sequence: 2 }, { highWater: 2 }, { worker }]) assert.equal(readRequest({ ...input, ...patch }), null);
    for (const patch of [{ observedAt: 1 }, { captureAt: 1 }, { bearer: "private" }, { proxy: worker }, { worker: { ...worker, owner: identity.page } }]) assert.equal(readReceipt({ ...receipt, ...patch }), null);
    for (const patch of [{ sequence: 0 }, { owner: "relay" }, { epoch: "001" }, { extra: 1 }]) assert.equal(readRef({ ...worker, ...patch }), null);
    const [w, p, b] = literal(phase);
    assert.equal(match(b, p, w), true, "different actual clock origins are not a cross-host timestamp comparison");
    assert.equal(match(b, w, p), false, "role order is exact");
    for (const key of ["capture", "checkpoint"]) {
      const changed = { [key]: "60863270-d48f-4fa2-8430-c213357adf11" };
      for (const [i, record] of [b, p, w].entries()) {
        const tuple = [b, p, w]; tuple[i] = { ...record, ...changed };
        assert.equal(match(...tuple), false, `mismatched ${key} on ${record.producer}`);
      }
    }
    for (const key of ["worker", "proxy"]) for (const patch of [{ sequence: 99 }, { owner: "other-owner" }, { epoch: "123" }]) {
      assert.equal(match({ ...b, [key]: { ...b[key], ...patch } }, p, w), false);
    }
    assert.equal(match(b, { ...p, worker: { ...worker, sequence: 18 } }, w), false, "matching tuple cannot rescue wrong proxy predecessor");
    assert.equal(match(b, p, { ...w, sequence: 18, highWater: 18 }), false);
    assert.equal(match(b, { ...p, page: "page-b" }, w), false);
    assert.equal(match(b, { ...p, ...request(phase === "start" ? "end" : "start") }, w), false);
    if (phase === "sample") for (const patch of [{ action: "other" }, { revision: 1 }, { consumer: "other" }, { generation: "0" }, { request: "0" }, { seekId: "seek-b" }]) {
      assert.equal(match(b, p, { ...w, scope: { ...scope, ...patch } }), false, JSON.stringify(patch));
    }
  }
});

test("maximum bounded checkpoint identities fit the existing 1900 byte limit without truncation", () => {
  const bigId = c => c.repeat(128);
  const s = { action: bigId("a"), revision: Number.MAX_SAFE_INTEGER, consumer: bigId("c"), generation: bigId("g"), seekId: bigId("s"), request: bigId("r") };
  const w = { owner: bigId("w"), sequence: Number.MAX_SAFE_INTEGER, epoch: "123456789.123456" };
  const p = { owner: bigId("p"), sequence: Number.MAX_SAFE_INTEGER, epoch: "1234567890123456" };
  const fields = { ...request(), page: bigId("b"), scope: s };
  for (const row of [native("worker", w.owner, w.sequence, 1000000000.125, { ...fields, epoch: w.epoch, highWater: w.sequence }),
    native("proxy", p.owner, p.sequence, 1000000000.125, { ...fields, epoch: p.epoch, highWater: p.sequence, worker: w }),
    native("browser", fields.page, Number.MAX_SAFE_INTEGER, 1000000000.125, { ...fields, worker: w, proxy: p })]) {
    assert.equal(actual.MAX_ACTUAL_TRACE_BYTES, 1900);
    assert.ok(Buffer.byteLength(JSON.stringify(row), "utf8") <= 1900);
    assert.equal(actual.validateActualTrace(row), null);
    rejected({ ...row, scope: { ...s, action: bigId("a") + "a" } }, "one beyond native ID limit");
    rejected({ ...row, secret: "x".repeat(1900) }, "oversized event is never truncated to success");
  }
});

test("only the native checkpoint writer allocates its own sequence and publication, without forged or failed receipts", () => {
  let now = 100;
  const rows = [];
  const trace = actual.createActualTrace({ producer: "proxy", incarnation: proxy.owner, now: () => now, emit: row => rows.push(row) });
  assert.equal(typeof trace.checkpoint, "function");
  const fields = { ...request(), epoch: proxy.epoch, worker: { ...worker } };
  const first = trace.checkpoint(fields);
  assert.deepEqual(rows[0], { version: 2, producer: "proxy", incarnation: proxy.owner, sequence: 1, at: 100, event: "stream", phase: "begin" });
  assert.deepEqual(first, native("proxy", proxy.owner, 2, 100, { ...fields, highWater: 2 }));
  assert.deepEqual(rows[1], first);
  fields.scope.action = "mutated"; fields.worker.sequence = 999;
  assert.equal(first.scope.action, scope.action);
  assert.equal(first.worker.sequence, worker.sequence);
  assert.deepEqual(first, rows[1], "caller mutation cannot change native evidence");
  now = 101;
  assert.ok(trace.write("capture-checkpoint", { ...request("start"), epoch: proxy.epoch, worker, highWater: 3 }) == null);
  assert.deepEqual(rows[2], { version: 2, producer: "proxy", incarnation: proxy.owner, sequence: 3, at: 101, event: "loss", reason: "invalid-context", count: 1 });
  for (const patch of [{ sequence: 4 }, { highWater: 4 }, { owner: proxy.owner }, { incarnation: proxy.owner }, { at: 1 }, { observedAt: 1 }]) {
    assert.ok(trace.checkpoint({ ...request("start"), epoch: proxy.epoch, worker, ...patch }) == null);
    assert.equal(rows.at(-1).event, "loss");
  }
  now = 102;
  const last = trace.checkpoint({ ...request("end"), epoch: proxy.epoch, worker });
  assert.equal(last.sequence, 10);
  assert.equal(last.highWater, 10);
  assert.equal(last.at, 102);
  assert.deepEqual(last, rows.at(-1));
  trace.close();
  assert.equal(rows.at(-1).highWater, 11);
  assert.equal(rows.at(-1).phase, "end");
  assert.ok(trace.checkpoint(fields) == null);
  assert.equal(rows.length, 11);
  for (const failSequence of [1, 2]) {
    const attempted = [], accepted = [];
    const failing = actual.createActualTrace({ producer: "worker", incarnation: worker.owner, now: () => 400, emit: row => {
      attempted.push(row.sequence);
      if (row.sequence === failSequence) throw new Error("sink unavailable");
      accepted.push(row);
    } });
    assert.ok(failing.checkpoint({ ...request("start"), epoch: worker.epoch }) == null, "failed opening or marker is not a positive acknowledgement");
    assert.ok(attempted.includes(failSequence));
    assert.ok(!accepted.some(row => row.sequence === failSequence));
    failing.write("loss", { reason: "unavailable", count: 1 });
    assert.ok(accepted.at(-1).sequence > failSequence, "failed slot is never reused");
  }
  for (const producer of ["worker", "browser"]) {
    const received = [];
    const owner = producer === "worker" ? worker.owner : identity.page;
    const writer = actual.createActualTrace({ producer, incarnation: owner, now: () => 5, emit: row => received.push(row) });
    const body = producer === "worker" ? { ...request("start"), epoch: worker.epoch } : { ...request("start"), worker, proxy };
    const result = writer.checkpoint(body);
    assert.deepEqual(result, native(producer, owner, 2, 5, { ...body, ...(producer === "worker" ? { highWater: 2 } : {}) }));
    assert.deepEqual(received[1], result);
  }
});

test("ordinary successful delivery and subtitle publication retain existing native return and stream closure", () => {
  const rows = [];
  const trace = actual.createActualTrace({ producer: "proxy", incarnation: proxy.owner, now: () => 12, emit: row => rows.push(row) });
  const delivery = trace.write("delivery-edge", { scope: { page: identity.page, action: scope.action, revision: 0, consumer: scope.consumer, generation: 0, seekId: "seek-a" }, row: "B1", kind: "output-new", phase: "end", op: "operation-a", request: 0, output: "output-a", outcome: "success" });
  assert.equal(delivery.event, "delivery-edge");
  assert.deepEqual(delivery, rows[1]);
  const publication = trace.write("subtitle-publication", { material: identity.capture, track: 2, cueRevision: 1, cueCount: 1, records: [[1, "A0123456789_BCDE"]] });
  assert.equal(publication.event, "subtitle-publication");
  assert.deepEqual(publication, rows[2]);
  trace.close();
  assert.deepEqual(rows[3], { version: 2, producer: "proxy", incarnation: proxy.owner, sequence: 4, at: 12, event: "stream", phase: "end", highWater: 4 });
});

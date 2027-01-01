import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { MAX_ACTUAL_TRACE_BYTES } from "../../contract/actual-trace.js";
import { sameDeliveryScope } from "../../contract/delivery-trace.js";
import * as contract from "../../contract/envelope.js";
import * as deliveryReplay from "../../contract/delivery-trace-replay.js";

const ROWS = ["B1", "B2", "B3", "B4.alloc", "B5", "B6.v", "B6.a.p", "B6.a.i", "B7.v", "B7.a", "B8.v", "B8.a",
  "B9", "B10.v", "B10.a", "B11", "B12.v", "B12.a", "C2", "R6", "P13.v", "P13.a", "P12.v", "P12.a", "AudioList",
  "AudioChange", "Quality", "PlaylistRetry", "Demand", "HTTP", "FileRead", "Rewrite", "Drain", "HlsCancel",
  "MediaList", "MasterList", "AudioClock"];
const common = { page: "page-replay", action: "open", revision: 1, consumer: "viewer-a", seekId: "seek-a", generation: 0 };
const bPath = { association: "browser-association", lane: "browser-media" };
const pPath = { association: "proxy-association", lane: "proxy-media" };
const currentMedia = { player: "hls-a", selection: "selection-a", stream: "alt-audio", track: "audio-track", sn: 0, level: 0, cc: 0, part: 0 };
const ref = row => ({ owner: row.incarnation, sequence: row.sequence });
const point = row => ({ ...ref(row), op: row.op, phase: row.phase });

function tape(scope = common, originAt = 1, inputKind = "open", provisional = false) {
  const records = [];
  const endOf = {};
  const seq = {};
  const bOwner = scope.page;
  const pOwner = "proxy-observer";
  function record(producer, incarnation, at, event, fields = {}) {
    const sequence = (seq[incarnation] ?? 0) + 1;
    seq[incarnation] = sequence;
    endOf[incarnation] = at;
    const row = { version: 2, producer, incarnation, sequence, at, event, ...fields };
    records.push(row);
    return row;
  }
  const b = (at, event, fields) => record("browser", bOwner, at, event, fields);
  const p = (at, event, fields) => record("proxy", pOwner, at, event, fields);
  const edge = (write, at, row, op, kind, phase, fields = {}) =>
    write(at, "delivery-edge", { scope, row, op, kind, phase, ...fields });
  const be = edge.bind(null, b);
  const pe = edge.bind(null, p);
  const locate = (at, cut, kind, witness, fields = {}) =>
    b(at, "delivery-cut", { scope, cut, kind, originAt, op: witness.op, ...fields });
  const close = () => {
    for (const [write, owner] of [[b, bOwner], [p, pOwner]]) {
      if (seq[owner]) write(endOf[owner], "stream", { phase: "end", highWater: seq[owner] + 1 });
    }
  };
  b(originAt, "stream", { phase: "begin" });
  const input = b(originAt, "input", { page: scope.page, input: provisional ? scope.action : "user-gesture",
    kind: inputKind, phase: "begin", originAt });
  function canonical(at, canonicalScope) {
    const { page, action, revision } = canonicalScope;
    const begin = b(at, "action", { page, action, revision, phase: "begin", originAt });
    const link = b(at, "identity", { page, action, revision, input: input.input });
    return { begin, link };
  }
  if (!provisional) canonical(originAt, scope);
  return { b, p, be, pe, locate, close, canonical, input, records, scope, bOwner, pOwner };
}

function replay(records, cut, scope = common) {
  assert.equal(typeof contract.reconstructDeliveryCut, "function", `the shared delivery reducer reconstructs the ${cut} witness and its scoped projection`);
  return contract.reconstructDeliveryCut(records, { page: scope.page, action: scope.action, revision: scope.revision,
    generation: scope.generation, cut });
}
function item(result, id) {
  const found = result.items.find(item => item.item === id);
  assert.ok(found, `cut must reconstruct the logical item ${id}`);
  return found;
}
function envelope(t, begin, end, op, itemName, { request = "request-a", wire = "wire-a",
  row = "B7.a", proxyRow = "P12.a", bLane = bPath, pLane = pPath, bReturn = bLane, pReturn = pLane,
  remoteAt = 90000, size = 17, media = currentMedia, receiveKind = "done-marker", localHttp, independent = false, attempt,
  traffic = "media", load = "fragment" } = {}) {
  const bw = { request, wire, ...bReturn, traffic, direction: "down" };
  const pw = { request, wire, ...pReturn, traffic, direction: "down" };
  const info = { ...media, item: itemName, ...(attempt === undefined ? {} : { attempt }) };
  const dispatch = t.be(begin, "Drain", op, "request-dispatch", "dispatch", { ...bw, ...bLane, ...info, direction: "up" });
  const asked = t.be(begin, row, `load-${op}`, load, "begin", { ...bw, ...info, direction: "down" });
  if (t.records.filter(row => row.producer === "proxy").length === 0) t.p(remoteAt, "stream", { phase: "begin" });
  // Receiver and sender clocks deliberately differ. The repeated request and
  // the exact native boundary, not timestamps or alias equality, join them.
  const intake = t.pe(remoteAt, "Drain", `intake-${op}`, "request-intake", "receive", { ...pw, ...pLane, direction: "up" });
  const output = { ...pw, output: "actual-output", item: itemName };
  const init = traffic === "init";
  if (proxyRow) t.pe(remoteAt + 1, proxyRow, `file-${op}`, init ? "init-lookup" : "fragment-route", "begin", output);
  const ready = proxyRow ? t.pe(remoteAt + 2, proxyRow, `file-${op}`, init ? "init-file" : "fragment-ready", "end",
    { ...output, ...(init ? { initMode: "opening-file" } : {}), sizeBytes: size, outcome: "success" }) : undefined;
  t.p(remoteAt + 2, "delivery-counter", { scope: t.scope, ...pw, direction: "down", op: `intake-${op}`,
    layer: "body-read", counter: `read-${op}`, mark: "first", bytes: 0, totalBytes: size });
  t.p(remoteAt + 3, "delivery-counter", { scope: t.scope, ...pw, direction: "down", op: `intake-${op}`,
    layer: "body-read", counter: `read-${op}`, mark: "last", bytes: size, totalBytes: size });
  localHttp?.(t, pw, remoteAt);
  const done = t.pe(remoteAt + 4, "Drain", `intake-${op}`, "done-marker", "dispatch", pw);
  const header = t.be(end, "Drain", op, "response-receive", "receive",
    { ...bw, ...info, frameKind: "header", status: 200, sizeBytes: 31 });
  const receipt = t.be(end, "Drain", op, receiveKind, "receive", {
    ...bw, ...info, ...(independent ? {} : { predecessor: point(done) }), startedAt: begin, endedAt: end
  });
  const arrived = t.b(end, "delivery-counter", { scope: t.scope, ...bw, direction: "down", op, layer: "body-received",
    counter: `received-${op}`, mark: "last", bytes: size, totalBytes: size });
  const accepted = t.be(end, row, `load-${op}`, "body-validated", "end",
    { ...bw, ...info, sizeBytes: size, outcome: "success" });
  const admission = nativeAcceptance(t, end, op, bw, info, size);
  return { dispatch, asked, intake, ready, done, header, receipt, arrived, accepted, ...admission, bw, pw, info };
}

function nativeAcceptance(t, at, op, wire, media, bytes) {
  const admission = t.be(at, "Drain", op, "transfer-accepted", "end",
    { ...wire, ...media, direction: "down", sizeBytes: bytes, outcome: "success" });
  const acceptedCount = t.b(at, "delivery-counter", { scope: t.scope, ...wire, direction: "down", op,
    layer: "body-accepted", counter: `accepted-${op}`, mark: "terminal", bytes, totalBytes: bytes });
  return { admission, acceptedCount };
}

function mainClock(t, at, op, picture) {
  const media = { ...picture, chunk: picture.chunk ?? `${op}-chunk` };
  const dispatch = t.be(at, "B8.v", `parse-${op}`, "parse-dispatch", "dispatch", media);
  const parsed = t.be(at, "B8.v", dispatch.op, "parse-result", "end",
    { ...media, predecessor: point(dispatch), outcome: "success" });
  return t.be(at, "AudioClock", op, "clock-available", "ready", { ...media, predecessor: point(parsed) });
}

function audioTape({ finish = true, failed = false, sliced = false, legacyClock = false } = {}) {
  const t = tape();
  const audio = envelope(t, 5, 10, "send-audio", "audio-piece");
  const audioItem = { ...audio.info, chunk: "audio-chunk" };
  const clockWait = t.be(11, "AudioClock", "needs-picture-clock", "missing-picture-clock", "block",
    { ...audioItem, reason: "clock-pending", startedAt: 10 });
  const blocked = t.locate(11, "blocked-after-body", "page-blocked", clockWait, { item: audioItem.item });
  const picture = { ...currentMedia, stream: "main", track: "picture-track", item: "video-piece" };
  const clock = (at, op, media) => legacyClock
    ? t.be(at, "AudioClock", op, "clock-available", "ready", { ...media, chunk: `${op}-chunk` })
    : mainClock(t, at, op, media);
  clock(14, "bad-clock", { ...picture, cc: 1 });
  const available = clock(15, "correct-clock", picture);
  t.locate(15, "available-not-consumed", "page-blocked", clockWait, { item: audioItem.item });
  const consumed = t.be(16, "AudioClock", "needs-picture-clock", "clock-consumed", "release",
    { ...audioItem, predecessor: point(available), startedAt: 11, endedAt: 16 });
  t.be(16, "AudioClock", consumed.op, "clock-consumed", "end",
    { ...audioItem, predecessor: point(consumed), outcome: "success" });
  const dispatch = t.be(17, "B8.a", "parse-audio", "parse-dispatch", "dispatch", {
    ...audioItem, request: audio.bw.request, wire: audio.bw.wire, predecessor: point(consumed)
  });
  const parsed = t.be(19, "B8.a", dispatch.op, "parse-result", "end",
    { ...audioItem, predecessor: point(dispatch), outcome: "success", startedAt: 17, endedAt: 19 });
  const buffer = { ...audioItem, buffer: "audio-buffer-current", trackType: "audio" };
  t.be(20, "B9", "audio-buffer", "buffer-created", "end", { ...buffer, outcome: "success" });
  const queued = t.be(20, "B12.a", "append-audio", "append-media", "queue",
    { ...buffer, reason: "preceding-append", predecessor: point(parsed) });
  t.locate(21, "parse-done-append-queued", "append-queued", queued, { item: audioItem.item });
  const execute = t.be(23, "B12.a", queued.op, "append-media", "dispatch", { ...buffer, attempt: 0, predecessor: point(queued) });
  if (failed) t.be(24, "B12.a", queued.op, "append-media", "discard",
    { ...buffer, attempt: 0, outcome: "failed", reason: "append-error", predecessor: point(execute) });
  const ack = t.be(25, "B12.a", queued.op, "append-media", "ack",
    { ...buffer, attempt: 0, outcome: "success", startedAt: 23, endedAt: 25, predecessor: point(execute) });
  const range = t.b(25, "delivery-range", { scope: t.scope, op: ack.op, player: audioItem.player,
    selection: audioItem.selection, item: audioItem.item, chunk: audioItem.chunk, track: audioItem.track,
    trackType: "audio", buffer: buffer.buffer, attempt: 0, snapshot: "audio-ack-range", phase: "ack",
    ...(sliced ? { ranges: [[0, 1.25]], slice: 0, slices: 2 } : { ranges: [[0, 1.25], [2, 4]] }) });
  if (sliced) {
    const fields = Object.fromEntries(Object.entries(range).filter(([key]) =>
      !["version", "producer", "incarnation", "sequence", "at", "event"].includes(key)));
    t.b(25, "delivery-range", { ...fields, ranges: [[2, 4]], slice: 1 });
  }
  t.be(25, "B12.a", queued.op, "append-media", "end", { ...buffer, attempt: 0, outcome: "success" });
  t.locate(26, "buffer-current", "buffer-observed", ack, { item: audioItem.item });
  if (finish) t.close();
  return { ...t, audio, blocked, clockWait, available, consumed, parsed, queued, execute, ack, range };
}

test("the selected audio body may have no network remainder while picture timing is unresolved", () => {
  const t = audioTape();
  for (const cut of ["blocked-after-body", "available-not-consumed"]) {
    const result = replay(t.records, cut);
    const audio = item(result, "audio-piece");
    assert.equal(audio.transfer.state, "completed");
    assert.equal(audio.transfer.acceptedBytes, 17);
    assert.equal(audio.transfer.remainingBytes, 0);
    assert.equal(audio.page.state, "blocked");
    assert.equal(audio.page.reason, "clock-pending");
    assert.equal(audio.page.remainingWork, null);
    assert.ok(audio.page.evidence.some(ref => ref.owner === t.bOwner && ref.sequence === t.clockWait.sequence));
    assert.notEqual(result.rows["B8.a"].state, "completed");
    assert.ok(!audio.buffers.some(buffer => buffer.state === "completed"));
  }
});

test("parse completion followed by a queued append is not execution or a later buffer range", () => {
  const t = audioTape();
  const result = replay(t.records, "parse-done-append-queued");
  const audio = item(result, "audio-piece");
  assert.equal(result.rows["B8.a"].state, "completed");
  assert.ok(["queued", "blocked"].includes(audio.page.state));
  assert.equal(audio.page.remainingWork, null);
  assert.equal(audio.transfer.remainingBytes, 0);
  assert.ok(!audio.buffers.some(buffer => buffer.state === "completed" || buffer.ranges !== null));
  assert.ok(!result.intervals.spans.some(span => span.group === "page-execution" && span.op === t.queued.op && span.endAt !== null));
  assert.ok(audio.page.predecessors.some(ref => ref.owner === t.bOwner && ref.sequence === t.parsed.sequence));
  const current = item(replay(t.records, "buffer-current"), "audio-piece");
  assert.ok(current.buffers.some(value => value.buffer === t.range.buffer && value.state === "completed" &&
    JSON.stringify(value.ranges) === JSON.stringify(t.range.ranges)));
});

test("wrong buffer incarnation, track selection, chunk, and incomplete snapshots cannot fulfill current audio", () => {
  const t = audioTape();
  assert.ok(item(replay(t.records, "buffer-current"), "audio-piece").buffers.some(buffer => buffer.state === "completed"),
    "control uses the actual matched acknowledged snapshot");
  for (const [patch, what] of [
    [{ player: "retired-hls" }, "player"],
    [{ selection: "old-selection" }, "selection"],
    [{ chunk: "adjacent-chunk" }, "chunk"],
    [{ track: "old-audio-track" }, "track"],
    [{ buffer: "retired-buffer" }, "physical buffer"],
    [{ attempt: 1 }, "a different execution retry"],
    [{ slices: 2, slice: 0 }, "missing range slice"]
  ]) {
    const bad = t.records.map(row => row === t.range ? { ...row, ...patch } : row);
    const result = replay(bad, "buffer-current");
    assert.equal(result.coverage, false, what);
    assert.ok(!item(result, "audio-piece").buffers.some(value => value.state === "completed"), what);
    assert.ok(result.gaps.some(gap => gap.kind === "gap" &&
      (gap.item === "audio-piece" || gap.op === t.range.op)), what);
  }
});

test("an unknown required init size stays unknown and a proxy cache hit does not satisfy a page", () => {
  const t = tape();
  const logical = { ...currentMedia, sn: "init", item: "audio-init" };
  const bw = { ...bPath, request: "map-a", wire: "request-native", direction: "up", traffic: "init" };
  const pw = { ...pPath, request: "map-a", wire: "request-native", direction: "down", traffic: "init" };
  t.be(2, "Drain", "dispatch-init", "request-dispatch", "dispatch", { ...bw, ...logical });
  const ask = t.be(2, "B6.a.i", "load-init", "init-map", "begin", { ...logical, ...bw, direction: "down" });
  t.p(8200, "stream", { phase: "begin" });
  t.pe(8201, "Drain", "proxy-init", "request-intake", "receive", { ...pw, direction: "up" });
  t.pe(8202, "P13.a", "look-up-init", "init-retained", "end", { ...pw, output: "sound-output", item: logical.item,
    initMode: "proxy-retained", sizeBytes: 73, outcome: "success" });
  const wait = t.be(3, "B6.a.i", "pending-init", "loader-gate", "block",
    { ...logical, ...bw, direction: "down", reason: "producer-pending", predecessor: point(ask) });
  t.locate(3, "before-response", "page-blocked", wait, { item: logical.item });
  t.close();
  const result = replay(t.records, "before-response");
  const init = item(result, logical.item);
  assert.equal(init.required, true);
  assert.equal(init.transfer.totalBytes, null);
  assert.equal(init.transfer.remainingBytes, null);
  assert.equal(init.transfer.acceptedBytes, null);
  assert.ok(["missing-bound", "size-unknown", "missing-peer", "unobserved", "producer-pending"].includes(init.transfer.reason));
  assert.notEqual(init.page.state, "completed");
  const remote = result.physical.prefixes.find(prefix => prefix.owner === t.pOwner);
  if (remote) assert.deepEqual(remote, { owner: t.pOwner, through: null, evidence: [] },
    "dispatch alone leaves a remote prefix unproved and exposes no remote evidence");
  assert.deepEqual(result.physical.lanePairs, [], "browser dispatch alone is not a causal lane pairing at this cut");
  assert.deepEqual(result.rows["P13.a"].operations, [], "later proxy retention is outside the admitted prefix");
});

test("replay matches actual endpoint aliases at causal cuts, not the collector order or network names", () => {
  const t = audioTape();
  const result = replay(t.records, "blocked-after-body");
  assert.equal(result.cut.sequence, t.blocked.sequence);
  assert.equal(result.cut.originAt, 1);
  assert.deepEqual(Object.keys(result.rows).sort(), ROWS.slice().sort());
  assert.deepEqual(result, replay([...t.records, t.audio.intake, t.blocked].reverse(), "blocked-after-body"));
  const pair = result.physical.lanePairs.find(value => value.browser.lane === bPath.lane && value.proxy.lane === pPath.lane);
  assert.ok(pair, "different endpoint-local aliases pair through the exact native attempt");
  assert.deepEqual(pair.directions, ["up", "down"]);
  assert.deepEqual(result.physical.prefixes.find(prefix => prefix.owner === t.pOwner)?.through, t.audio.done.sequence);
  assert.ok(result.rows["P12.a"].operations.some(op => op.evidence.some(ref => ref.owner === t.pOwner && ref.sequence === t.audio.ready.sequence)));
  const restamped = t.records.map(row => row.producer === "proxy" ? { ...row, at: row.at - 89_999 } : row);
  const shifted = replay(restamped, "blocked-after-body");
  assert.deepEqual(shifted.physical, result.physical, "only causality determines ownership and quantities across independent clocks");
  assert.deepEqual(shifted.items, result.items);
});

test("late remote send, wrong scope, missing sequence and conflict never certify an earlier receiving cut", () => {
  const t = audioTape();
  const original = replay(t.records, "blocked-after-body");
  assert.ok(original.physical.prefixes.some(row => row.owner === t.pOwner && row.through === t.audio.done.sequence),
    "the successful fixture has an admitted remote prefix");
  const ready = t.audio.ready;
  const loss = ({ version, producer, incarnation, at, sequence }) =>
    ({ version, producer, incarnation, at, sequence, event: "loss", reason: "capture-gap" });
  const cases = [
    { reason: "missing-sequence", tape: t.records.filter(row => row !== ready) },
    { reason: "conflicting-duplicate", tape: [...t.records, { ...ready, sizeBytes: 18 }] },
    { reason: "capture-gap", tape: t.records.map(row => row === ready ? loss(row) : row) },
    { reason: "missing-peer", tape: t.records.map(row => row.producer === "proxy" && row.scope ?
      { ...row, scope: { ...row.scope, seekId: "wrong-seek" } } : row) }
  ];
  for (const bad of cases) {
    const result = replay(bad.tape, "blocked-after-body");
    assert.equal(result.coverage, false, bad.reason);
    assert.ok(result.gaps.some(gap => gap.reason === bad.reason || bad.reason === "missing-peer" &&
      ["missing-predecessor", "ambiguous-peer", "wrong-epoch"].includes(gap.reason)), bad.reason);
  }
  const future = { ...t.audio.ready, op: "future-only", sequence: t.audio.done.sequence + 1, at: t.audio.done.at + 1 };
  const later = t.records.map(row => row.producer === "proxy" && row.sequence === future.sequence ?
    { ...row, sequence: row.sequence + 1, highWater: row.highWater + 1, at: future.at } : row);
  assert.deepEqual(replay([...later, future], "blocked-after-body"), original, "later owner suffix does not repair or enlarge that cut");
});

test("proxy owner traces with the same wire on a second authenticated lane are ambiguous, not interchangeable", () => {
  const t = audioTape();
  const original = replay(t.records, "blocked-after-body");
  assert.equal(original.physical.lanePairs.length, 1);
  const other = t.records.filter(row => row.producer === "proxy").map(row => ({
    ...row, incarnation: "reconnected-proxy", ...(row.lane === undefined ? {} : { lane: "other-lane" })
  }));
  const result = replay([...t.records, ...other], "blocked-after-body");
  assert.equal(result.coverage, false);
  assert.ok(result.gaps.some(gap => gap.reason === "ambiguous-peer"));
  assert.ok(!result.physical.lanePairs.some(pair => pair.browser.lane === bPath.lane && pair.directions.includes("up")),
    "a browser dispatch is not proof of both competing lifetimes");
});

test("counter duplicates and regressions stay in their own epoch, never inflating measured service", () => {
  const t = tape();
  const sample = (at, epoch, bytes, mark) => t.b(at, "delivery-counter", {
    ...bPath, layer: "native-aggregate", direction: "down", counter: epoch, mark, bytes
  });
  sample(10, "counter-good", 0, "first");
  const equal = sample(12, "counter-good", 12, "sample");
  sample(13, "counter-good", 12, "sample");
  sample(14, "counter-good", 20, "terminal");
  sample(15, "counter-bad", 0, "first");
  sample(16, "counter-bad", 21, "sample");
  sample(17, "counter-bad", 3, "sample");
  sample(18, "counter-bad", 26, "terminal");
  sample(19, "counter-reset", 0, "first");
  sample(20, "counter-reset", 7, "terminal");
  const timer = t.be(22, "R6", "event-loop", "long-task", "end", { startedAt: 20, endedAt: 21, outcome: "success" });
  const position = t.be(timer.at, "B4.alloc", "counter-known-position", "position", "end", { value: 0, outcome: "success" });
  t.locate(23, "counter-cut", "allocation-ready", position);
  t.close();
  const result = replay([...t.records, { ...equal }].reverse(), "counter-cut");
  const counters = result.physical.counters.filter(counter => counter.layer === "native-aggregate");
  assert.equal(counters.find(counter => counter.counter === "counter-good")?.deltaBytes, 20);
  const bad = counters.find(counter => counter.counter === "counter-bad");
  assert.equal(bad?.reason, "counter-regressed");
  assert.notEqual(bad?.status, "known");
  assert.ok(bad?.deltaBytes === null || bad.deltaBytes <= 21, "do not rebaseline a decreased counter");
  assert.equal(counters.find(counter => counter.counter === "counter-reset")?.deltaBytes, 7);
  assert.ok(counters.every(counter => counter.scope === undefined), "native aggregate stays unassigned");
});

test("same-item retry gets no useful credit from its cancelled and late old payload", () => {
  const t = tape();
  const itemName = "retry-audio";
  const coordinates = { ...currentMedia, item: itemName };
  const old = { ...bPath, request: "old-request", wire: "old-wire", traffic: "media" };
  const current = { ...bPath, request: "new-request", wire: "new-wire", traffic: "media" };
  const counter = (at, wire, op, mark, bytes) =>
    t.b(at, "delivery-counter", { scope: t.scope, ...wire, direction: "down", op, mark, bytes, totalBytes: 17,
      layer: "body-received", counter: `epoch-${op}` });
  t.be(2, "Drain", "old", "request-dispatch", "dispatch", { ...old, ...coordinates, direction: "up", attempt: 0 });
  t.be(2, "B7.a", "old", "fragment", "begin", { ...old, ...coordinates, direction: "down", attempt: 0 });
  t.be(3, "Drain", "old", "response-receive", "receive", { ...old, ...coordinates, direction: "down", sizeBytes: 6, attempt: 0 });
  counter(3, old, "old", "first", 0);
  counter(3, old, "old", "sample", 6);
  t.be(4, "HlsCancel", "old", "loader-cancel", "discard", { ...old, ...coordinates, direction: "down", outcome: "cancelled", reason: "aborted", attempt: 0 });
  t.be(5, "Drain", "new", "request-dispatch", "dispatch", { ...current, ...coordinates, direction: "up", attempt: 1 });
  const retry = t.be(5, "B7.a", "new", "fragment", "begin", { ...current, ...coordinates, direction: "down", attempt: 1 });
  counter(5, current, "new", "first", 0);
  const late = t.be(6, "Drain", "old", "response-receive", "receive",
    { ...old, ...coordinates, direction: "down", sizeBytes: 6, reason: "post-cancel", attempt: 0 });
  counter(6, old, "old", "sample", 12);
  const waiting = t.be(6, "B7.a", "pending-retry", "loader-gate", "block", { ...current, ...coordinates, direction: "down",
    reason: "producer-pending", predecessor: point(retry) });
  t.locate(6, "retry-in-flight", "page-blocked", waiting, { item: itemName });
  t.p(900, "stream", { phase: "begin" });
  const remote = { ...current, ...pPath };
  t.pe(901, "Drain", "native-retry", "request-intake", "receive", { ...remote, direction: "up" });
  const sent = t.pe(902, "Drain", "native-retry", "done-marker", "dispatch", { ...remote, direction: "down" });
  t.be(8, "Drain", "new", "response-receive", "receive",
    { ...current, ...coordinates, direction: "down", attempt: 1, frameKind: "header", status: 200, sizeBytes: 31 });
  t.be(8, "Drain", "new", "done-marker", "receive",
    { ...current, ...coordinates, direction: "down", attempt: 1, predecessor: point(sent) });
  counter(8, current, "new", "last", 17);
  t.be(8, "B7.a", "new", "body-validated", "end",
    { ...current, ...coordinates, direction: "down", sizeBytes: 17, outcome: "success", attempt: 1 });
  const { admission } = nativeAcceptance(t, 8, "new", current, { ...coordinates, attempt: 1 }, 17);
  t.locate(9, "retry-accepted", "body-accepted", admission, { item: itemName });
  t.close();
  const firstResult = replay(t.records, "retry-in-flight");
  const before = item(firstResult, itemName).transfer;
  assert.equal(before.currentAttempt?.op, "new");
  assert.equal(before.receivedBytes, 0, "zero is observed at the new attempt's first marker");
  assert.equal(before.remainingBytes, 17, "the abandoned 12 bytes never shrink the new attempt");
  assert.equal(before.acceptedBytes, null);
  assert.ok(firstResult.physical.counters.some(record => record.wire === old.wire && record.layer === "body-received" &&
    record.deltaBytes === 12 && record.evidence.some(ref => ref.sequence > late.sequence)));
  const after = item(replay(t.records, "retry-accepted"), itemName).transfer;
  assert.equal(after.acceptedBytes, 17);
  assert.equal(after.remainingBytes, 0);
  const abandoned = after.attempts.find(operation => operation.wire === old.wire);
  assert.equal(abandoned?.outcome, "cancelled");
  assert.ok(["historical", "competing"].includes(abandoned?.relation));
  assert.notEqual(abandoned.acceptedBytes, 12);
});

test("independently released #259 transfers occupy only their named shared-path intervals", () => {
  const t = tape(common, 0);
  envelope(t, 1000, 2000, "audio-first", "audio-piece", { request: "audio-r", wire: "audio-w", remoteAt: 5000 });
  const picture = envelope(t, 10_000, 11_000, "video-second", "video-piece", { request: "video-r", wire: "video-w",
    row: "B7.v", proxyRow: "P12.v", remoteAt: 5100, media: { ...currentMedia, stream: "main", track: "picture-track" } });
  t.locate(11_000, "both-delivered", "body-accepted", picture.admission, { item: "video-piece" });
  t.close();
  const result = replay(t.records, "both-delivered");
  const spans = result.intervals.spans.filter(span => span.owner === t.bOwner && span.group === "link-observed" && span.endAt !== null);
  assert.deepEqual(spans.map(span => [span.item, span.startAt, span.endAt]), [
    ["audio-piece", 1000, 2000], ["video-piece", 10_000, 11_000]
  ]);
  assert.equal(Math.max(...spans.map(span => span.endAt)), 11_000);
  const link = result.intervals.totals.find(total => total.owner === t.bOwner && total.group === "link-observed");
  assert.deepEqual([link?.sumMs, link?.unionMs], [2000, 2000], "do not charge idle time between independent releases");
  assert.equal(result.physical.lanePairs.length, 1);
});

test("#260 wall time keeps serial and overlapping transfer and page observations in independent domains", () => {
  for (const parseStart of [2000, 1500]) {
    const t = tape(common, 0);
    const transfer = envelope(t, 0, 2000, "audio-a", "audio-piece");
    const parse = t.be(parseStart + 1000, "B8.a", "parse", "parse-bound", "end", { ...transfer.info, chunk: "chunk-a",
      outcome: "success", startedAt: parseStart, endedAt: parseStart + 1000, reason: "native-internals" });
    const position = t.be(parse.at, "B4.alloc", "known-position", "position", "end", { value: 0, outcome: "success" });
    t.locate(parse.at, "parsed", "allocation-ready", position);
    t.close();
    const result = replay(t.records, "parsed");
    const spans = result.intervals.spans.filter(span => span.owner === t.bOwner && ["link-observed", "page-envelope"].includes(span.group));
    const link = spans.find(span => span.group === "link-observed");
    const page = spans.find(span => span.group === "page-envelope");
    assert.equal(link?.durationMs, 2000);
    assert.equal(page?.durationMs, 1000);
    const overlap = Math.max(0, Math.min(link.endAt, page.endAt) - Math.max(link.startAt, page.startAt));
    assert.equal(link.durationMs + page.durationMs - overlap, parseStart === 2000 ? 3000 : 2500);
    assert.ok(!result.intervals.spans.some(span => span.group === "page-execution" && span.op === "parse"),
      "a parser's enclosure is not measured active time");
  }
});

test("#262 reproduces the historical 72.7 ms sum and 45.6 ms union without claiming processor time", () => {
  const t = tape();
  const geometry = { ...currentMedia, stream: "main", track: "picture-track", item: "video-zero", trackType: "video" };
  const scope = { ...geometry, buffer: "picture-sb", attempt: 0 };
  // ttv262-synthetic-client.log 385/394, 389/409, 392/437 in the evidence
  // attached to #262. Values are the printed decimal millisecond marks, not
  // browser CPU readings. Only the six structural boundaries are carried over.
  t.be(9898.8, "B8.v", "parse-zero", "parse-bound", "begin", { ...geometry, startedAt: 9898.8 });
  t.be(9904.2, "B12.v", "append-a", "append-media", "queue", { ...scope, chunk: "chunk1", startedAt: 9904.2 });
  t.be(9904.6, "B12.v", "append-b", "append-media", "queue", { ...scope, chunk: "chunk2", startedAt: 9904.6 });
  t.be(9905.2, "B8.v", "parse-zero", "parse-bound", "end",
    { ...geometry, startedAt: 9898.8, endedAt: 9905.2, outcome: "success", reason: "native-internals" });
  t.be(9930.7, "B12.v", "append-a", "append-media", "ack",
    { ...scope, chunk: "chunk1", startedAt: 9904.2, endedAt: 9930.7, outcome: "success", reason: "native-internals" });
  t.be(9944.4, "B12.v", "append-b", "append-media", "ack",
    { ...scope, chunk: "chunk2", startedAt: 9904.6, endedAt: 9944.4, outcome: "success", reason: "native-internals" });
  const position = t.be(9944.4, "B4.alloc", "position-for-legacy-intervals", "position", "end", { value: 0, outcome: "success" });
  t.locate(9944.4, "intervals-262", "allocation-ready", position);
  t.close();
  const result = replay(t.records, "intervals-262");
  const total = result.intervals.totals.find(total => total.owner === t.bOwner && total.group === "page-envelope");
  assert.equal(total?.sumMs?.toFixed(1), "72.7");
  assert.equal(total?.unionMs?.toFixed(1), "45.6");
  assert.equal((total.sumMs - total.unionMs).toFixed(1), "27.1");
  assert.ok(!result.intervals.totals.some(total => total.group === "page-execution" && total.sumMs !== null));
  assert.ok(!result.intervals.spans.some(span => !["page-envelope", "page-queue"].includes(span.group) &&
    ["append-a", "append-b", "parse-zero"].includes(span.op) && span.durationMs !== null));
});

test("captured long task time does not insert a later callback into an earlier cut", () => {
  const t = tape();
  const operation = t.be(15, "B4.alloc", "adopt-position-before-task", "position", "end", { value: 0, outcome: "success" });
  t.locate(16, "before-task-callback", "allocation-ready", operation);
  const delayed = t.be(29, "R6", "late-task", "long-task", "end", { startedAt: 2, endedAt: 14, outcome: "success" });
  const after = t.be(delayed.at, "B4.alloc", "adopt-position-after-task", "position", "end", { value: 0, outcome: "success" });
  t.locate(30, "observed-task", "allocation-ready", after);
  t.close();
  assert.ok(!replay(t.records, "before-task-callback").intervals.spans.some(span => span.op === "late-task"));
  const later = replay(t.records, "observed-task");
  const span = later.intervals.spans.find(span => span.op === "late-task");
  assert.deepEqual([span?.group, span?.startAt, span?.endAt, span?.durationMs], ["contention", 2, 14, 12]);
  assert.ok(!later.intervals.totals.some(total => total.group === "page-execution" && total.sumMs === 12));
});

function replace(t, target, patch) {
  return t.records.map(row => row === target ? { ...row, ...patch } : row);
}

function assertGap(result, reason, details = {}) {
  assert.equal(result.coverage, false, `coverage must fail for ${reason}`);
  assert.ok(result.gaps.some(gap => gap.kind === "gap" && gap.reason === reason &&
    Object.entries(details).every(([key, value]) => gap[key] === value)), `expected ${reason} with ${JSON.stringify(details)}`);
}

function closedTransfer(options = {}) {
  const t = tape();
  const pair = envelope(t, 5, 9, "actual-attempt", "fragment", options);
  const cut = t.locate(10, "actual-body", "body-accepted", pair.admission, { item: pair.info.item });
  return { ...t, ...pair, cut };
}

test("the original input proves a provisional cut without a canonical action", () => {
  const earlyScope = { ...common, action: "original-input", revision: 0 };
  const t = tape(earlyScope, 1, "open", true);
  const notice = t.be(2, "B4.alloc", "allocate-early", "position", "end", { value: 0, outcome: "success" });
  const early = t.locate(3, "provisional", "allocation-ready", notice);
  t.canonical(5, common);
  const canonical = t.be(6, "B4.alloc", "allocate-current", "position", "end", { scope: common, value: 0, outcome: "success" });
  const late = t.locate(7, "canonical", "allocation-ready", canonical, { scope: common });
  t.close();
  const initial = replay([...t.records].reverse(), early.cut, earlyScope);
  assert.deepEqual(initial.cut, early);
  assert.equal(initial.coverage, true, "original input already proves its provisional cut");
  assert.deepEqual(initial, replay(t.records.filter(row => row.sequence <= early.sequence), early.cut, earlyScope));
  assertGap(replay(replace(t, early, { originAt: 2 }), early.cut, earlyScope), "unverified-origin");
  assertGap(replay(replace(t, t.input, { input: "different-input" }), early.cut, earlyScope), "unverified-origin");
  const final = replay(t.records, late.cut);
  assert.deepEqual(final.cut, late);
  assert.equal(final.coverage, true, "later action still uses the original input mark, not the action publication time");
  const link = t.records.find(row => row.event === "identity");
  assertGap(replay(replace(t, link, { input: "unrelated-input" }), late.cut), "unverified-origin");
  assertGap(replay(replace(t, link, { action: "other-action" }), late.cut), "unverified-origin");
  const borrowed = t.records.map(row => row === link ? { ...link, sequence: late.sequence, at: late.at } :
    row === late ? { ...late, sequence: link.sequence, at: link.at } : row);
  assertGap(replay(borrowed, late.cut), "unverified-origin");
});

test("a cut selector must distinguish generation even when every other coordinate is reused", () => {
  const t = tape();
  const witness = t.be(3, "B4.alloc", "allocation-position", "position", "end", { value: 2.25, outcome: "success" });
  const first = t.locate(4, "reused-cut", "allocation-ready", witness);
  const secondScope = { ...t.scope, generation: 1 };
  const secondWitness = t.be(5, "B4.alloc", "next-position", "position", "end", { scope: secondScope, value: 3.25, outcome: "success" });
  const second = t.locate(6, first.cut, "allocation-ready", secondWitness, { scope: secondScope });
  t.close();
  for (const [cut, edge] of [[first, witness], [second, secondWitness]]) {
    const result = replay([...t.records].reverse(), cut.cut, cut.scope);
    assert.deepEqual(result.cut, cut);
    assert.equal(result.coverage, true);
    const operation = result.rows["B4.alloc"].operations.find(value => value.relation === "current");
    assert.deepEqual(operation?.scope, cut.scope);
    assert.deepEqual(operation?.evidence, [ref(edge)]);
    assert.equal(operation?.op, edge.op);
  }
  const absent = replay(t.records, first.cut, { ...t.scope, generation: 2 });
  assert.equal(absent.cut, null);
  assertGap(absent, "missing-cut");
  const invalid = replay(t.records, first.cut, { ...t.scope, generation: -1 });
  assert.equal(invalid.cut, null);
  assertGap(invalid, "invalid-cut-selector");
});

test("a prior native final dispatch and its done receipt give an exact causal proof", () => {
  const t = closedTransfer({ receiveKind: "done-marker" });
  const original = replay(t.records, t.cut.cut);
  assert.deepEqual(original.cut, t.cut);
  assert.equal(original.coverage, true, "a done receive may reference the actual opposite-owner final dispatch");
  assert.deepEqual(original.gaps, []);
  const received = original.physical.prefixes.find(prefix => prefix.owner === t.pOwner);
  assert.equal(received?.through, t.done.sequence);
  assert.ok(received.evidence.some(value => value.owner === t.pOwner && value.sequence === t.done.sequence));
  const [pair] = original.physical.lanePairs;
  assert.deepEqual(pair?.directions, ["up", "down"]);
  for (const record of [t.dispatch, t.intake, t.done, t.receipt]) {
    assert.ok(pair.evidence.some(value => value.owner === record.incarnation && value.sequence === record.sequence));
  }
  assert.equal(item(original, t.info.item).output, t.ready.output, "the admitted selected output survives projection");
  assert.ok(original.rows["P12.a"].operations.some(operation => operation.output === t.ready.output &&
    operation.evidence.some(value => value.owner === t.pOwner && value.sequence === t.ready.sequence)));

  t.pe(t.done.at + 1, "Drain", "future-intake", "request-intake", "receive",
    { ...t.pw, lane: "other-proxy-lane", direction: "up" });
  t.pe(t.done.at + 2, "Drain", t.done.op, "done-marker", "end",
    { ...t.pw, outcome: "success" });
  t.close();
  assert.deepEqual(replay([...t.records].reverse(), t.cut.cut), original,
    "later same-owner intake on a different lane and final return cannot invalidate or enlarge the earlier prefix");
});

test("mismatched accepted scope, locator, wire and predecessor cannot certify a native delivery", () => {
  const t = closedTransfer();
  const original = replay(t.records, t.cut.cut);
  assert.equal(original.coverage, true);
  assert.equal(item(original, t.info.item).transfer.remainingBytes, 0);
  const held = [
    ...Object.entries({ page: "other-page", action: "other-action", revision: 2, consumer: "other-viewer",
      seekId: "other-seek", generation: 1 }).map(([key, value]) =>
      [key, replace(t, t.intake, { scope: { ...t.scope, [key]: value } })]),
    ["request", replace(t, t.intake, { request: "other-request" })],
    ["wire", replace(t, t.intake, { wire: "other-wire" })],
    ["predecessor owner", replace(t, t.receipt, { predecessor: { ...point(t.done), owner: "proxy-other" } })],
    ["predecessor operation", replace(t, t.receipt, { predecessor: { ...point(t.done), op: "other-op" } })],
    ["predecessor phase", replace(t, t.receipt, { predecessor: { ...point(t.done), phase: "end" } })],
    ["predecessor sequence", replace(t, t.receipt, { predecessor: { ...point(t.done), sequence: t.ready.sequence } })],
    ["receipt before dispatch", t.records.map(row => row === t.dispatch ?
      { ...row, sequence: t.receipt.sequence, at: t.receipt.at } :
      row === t.receipt ? { ...row, sequence: t.dispatch.sequence, at: t.dispatch.at,
        startedAt: undefined, endedAt: undefined } : row)]
  ];
  for (const [field, records] of held) {
    const result = replay(records, t.cut.cut);
    assert.equal(result.coverage, false, field);
    assert.ok(result.gaps.some(gap => gap.kind === "gap" && ["missing-predecessor", "missing-peer", "wrong-epoch", "missing-row-evidence"]
      .includes(gap.reason)), field);
    assert.ok(!result.physical.prefixes.some(prefix => prefix.owner === t.pOwner && prefix.through !== null), field);
    assert.ok(!result.physical.lanePairs.some(pair => pair.directions.includes("down")), field);
    assert.equal(item(result, t.info.item).output, undefined, field);
    assert.notEqual(item(result, t.info.item).transfer.state, "completed", field);
  }
});

test("up and down lane pairs each refer to their own actual endpoint aliases", () => {
  const br = { ...bPath, lane: "browser-return" };
  const pr = { ...pPath, lane: "proxy-return" };
  const t = closedTransfer({ bReturn: br, pReturn: pr });
  const result = replay(t.records, t.cut.cut);
  const byDirection = direction => result.physical.lanePairs.find(pair => pair.directions.includes(direction));
  const expected = (browser, proxy, direction, left, right) => ({
    browser: { owner: t.bOwner, ...browser }, proxy: { owner: t.pOwner, ...proxy }, directions: [direction],
    evidence: [ref(left), ref(right)]
  });
  assert.equal(result.coverage, true);
  assert.equal(result.physical.lanePairs.length, 2);
  assert.deepEqual(byDirection("up"), expected(bPath, pPath, "up", t.dispatch, t.intake));
  assert.deepEqual(byDirection("down"), expected(br, pr, "down", t.receipt, t.done));
});

test("an admitted proxy lane cannot map to two browser lanes in one incarnation", () => {
  const t = tape();
  envelope(t, 5, 9, "first", "first-fragment", { request: "first-r", wire: "first-w" });
  const second = envelope(t, 10, 14, "second", "second-fragment", { request: "second-r", wire: "second-w",
    remoteAt: 90100, bLane: { ...bPath, lane: "browser-other" } });
  const cut = t.locate(15, "conflicting-lanes", "body-accepted", second.admission);
  t.close();
  const result = replay(t.records, cut.cut);
  assertGap(result, "ambiguous-peer");
  assert.ok(!result.physical.lanePairs.some(pair => pair.proxy.owner === t.pOwner && pair.proxy.lane === pPath.lane),
    "the same proxy endpoint cannot claim either ambiguous mapping");
});

test("native B7 acceptance without actual receipt does not prove eligible delivery", () => {
  const t = closedTransfer();
  const result = replay(t.records, t.cut.cut);
  const control = item(result, t.info.item);
  assert.deepEqual([control.transfer.state, control.transfer.receivedBytes, control.transfer.acceptedBytes,
    control.transfer.remainingBytes], ["completed", 17, 17, 0]);
  const neutral = row => ({ version: row.version, producer: row.producer, incarnation: row.incarnation, sequence: row.sequence,
    at: row.at, event: "delivery-edge", scope: t.scope, row: "B11", op: `metadata-${row.sequence}`, kind: "metadata",
    phase: "end", player: t.info.player, readyState: 1, outcome: "success" });
  for (const keepBytes of [false, true]) {
    const records = t.records.map(row => row === t.receipt ? neutral(row) : row === t.arrived ?
      keepBytes ? { ...row, mark: "sample", bytes: 6 } : neutral(row) : row);
    const gap = replay(records, t.cut.cut);
    const transfer = item(gap, t.info.item).transfer;
    assert.equal(gap.coverage, false, "native B7 never certifies the wire receipt");
    assert.ok(gap.gaps.some(value => value.kind === "gap" &&
      (value.item === t.info.item || value.request === t.bw.request || value.wire === t.bw.wire)));
    assert.notEqual(transfer.state, "completed");
    assert.equal(transfer.receivedBytes, keepBytes ? 6 : null, "arrival remains a separate physical quantity");
    assert.notEqual(transfer.remainingBytes, 0, "no eligible native completion or valid page-held bypass was proved");
    assert.ok(!gap.physical.lanePairs.some(pair => pair.directions.includes("down")));
  }
});

test("actual body acceptance without player/selection remains physical and not selected work", () => {
  const t = closedTransfer();
  const witness = replay(t.records, t.cut.cut);
  assert.equal(item(witness, t.info.item).transfer.state, "completed");
  const unowned = replace(t, t.accepted, { player: undefined, selection: undefined, reason: "missing-identity" });
  const result = replay(unowned, t.cut.cut);
  const physical = result.physical.counters.find(counter => counter.layer === "body-received" && counter.wire === t.bw.wire);
  assert.equal(physical?.lastBytes, 17, "keep the actual received bytes");
  const row = result.rows["B7.a"].operations.find(value => value.op === t.accepted.op);
  assert.ok(row?.evidence.some(value => value.owner === t.bOwner && value.sequence === t.accepted.sequence),
    "actual acceptance is still diagnostic evidence");
  assert.ok(!result.items.some(value => value.item === t.info.item && value.transfer.state === "completed"),
    "missing player/selection cannot satisfy the logical body");
  assert.ok(!result.items.some(value => value.buffers.some(buffer => buffer.state === "completed")));
});

test("only an explicit prior same-player init proof can certify a page-held bypass", () => {
  const t = tape();
  const init = { ...currentMedia, item: "audio-init", sn: "init" };
  const bw = { ...bPath, request: "init-r", wire: "init-wire", traffic: "init" };
  const pw = { ...bw, ...pPath };
  t.be(2, "Drain", "init-wire-attempt", "request-dispatch", "dispatch", { ...bw, ...init, direction: "up" });
  t.be(2, "B6.a.i", "init-load", "init-map", "begin", { ...bw, ...init, direction: "down" });
  t.p(8000, "stream", { phase: "begin" });
  t.pe(8001, "Drain", "remote-init", "request-intake", "receive", { ...pw, direction: "up" });
  const retained = t.pe(8002, "P13.a", "init-out", "init-retained", "end",
    { request: bw.request, output: "output-sound", item: init.item, sizeBytes: 21, outcome: "success", initMode: "proxy-retained" });
  const sent = t.pe(8003, "Drain", "remote-init", "done-marker", "dispatch", { ...pw, direction: "down" });
  t.be(3, "Drain", "init-wire-attempt", "response-receive", "receive",
    { ...bw, ...init, direction: "down", frameKind: "header", status: 200, sizeBytes: 31 });
  t.be(3, "Drain", "init-wire-attempt", "done-marker", "receive",
    { ...bw, ...init, direction: "down", predecessor: point(sent) });
  t.b(3, "delivery-counter", { scope: t.scope, ...bw, direction: "down", op: "init-wire-attempt", layer: "body-received",
    counter: "init-arrived", mark: "last", bytes: 21, totalBytes: 21 });
  const previous = t.be(4, "B6.a.i", "init-load", "body-validated", "end",
    { ...bw, ...init, direction: "down", sizeBytes: 21, outcome: "success" });
  nativeAcceptance(t, 4, "init-wire-attempt", bw, init, 21);
  const next = { ...t.scope, generation: 1 };
  const held = t.be(5, "B6.a.i", "reuse-init-current", "page-retained", "end",
    { ...init, scope: next, initMode: "page-retained", sizeBytes: 21, outcome: "success", reason: "retained-page", predecessor: point(previous) });
  const position = t.be(5, "B4.alloc", "position-after-held-init", "position", "end", { scope: next, value: 0, outcome: "success" });
  const cut = t.locate(6, "held-init", "allocation-ready", position, { scope: next });
  t.close();
  const positive = replay(t.records, cut.cut, next);
  const bypass = item(positive, init.item).transfer;
  assert.equal(positive.coverage, true);
  assert.equal(bypass.state, "held");
  assert.equal(bypass.currentAttempt, null, "reuse does not invent a new native request");
  assert.equal(bypass.remainingBytes, 0);
  assert.ok(bypass.evidence.some(value => value.owner === previous.incarnation && value.sequence === previous.sequence),
    "the retained byte proof must point back to the original page observation");

  for (const [name, patch] of [
    ["no prior proof", { predecessor: undefined }],
    ["proxy-only retention", { predecessor: point(retained) }],
    ["claimed proxy rather than page retention", { reason: "retained-proxy" }],
    ["recreated player", { player: "other-player" }],
    ["recreated selection", { selection: "other-selection" }],
    ["another item", { item: "other-init" }]
  ]) {
    const result = replay(replace(t, held, patch), cut.cut, next);
    const transfer = result.items.find(value => value.item === (patch.item ?? init.item))?.transfer;
    assert.equal(result.coverage, false, name);
    assert.ok(result.gaps.some(gap => gap.kind === "gap" && (gap.op === held.op || gap.item === init.item)), name);
    assert.notEqual(transfer?.state, "held", name);
    assert.notEqual(transfer?.remainingBytes, 0, name);
  }
});

test("retryable 503 remains the physical attempt's terminal despite a late success callback", () => {
  const t = tape();
  const info = { ...currentMedia, item: "refused-audio" };
  const native = { ...bPath, request: "refused-r", wire: "refused-w", traffic: "media", direction: "down" };
  t.be(2, "Drain", "attempt", "request-dispatch", "dispatch", { ...native, ...info, direction: "up" });
  t.be(2, "B7.a", "loader", "fragment", "begin", { ...native, ...info, attempt: 0 });
  t.p(1000, "stream", { phase: "begin" });
  const proxy = { ...native, ...pPath };
  t.pe(1001, "Drain", "refusal-wire", "request-intake", "receive", { ...proxy, direction: "up" });
  const sent = t.pe(1002, "Drain", "refusal-wire", "done-marker", "dispatch", proxy);
  t.be(3, "Drain", "attempt", "response-receive", "receive", { ...native, ...info, predecessor: point(sent), sizeBytes: 3 });
  t.b(3, "delivery-counter", { scope: t.scope, ...native, op: "attempt", layer: "body-received", counter: "refusal-arrival",
    mark: "sample", bytes: 3 });
  const failed = t.be(4, "HlsCancel", "loader", "loader-refusal", "discard",
    { ...native, ...info, attempt: 0, status: 503, outcome: "refused", reason: "retryable-response" });
  const cut = t.locate(5, "refused", "terminal", failed, { item: info.item });
  const late = t.be(6, "B7.a", "loader", "body-validated", "end",
    { ...native, ...info, attempt: 0, sizeBytes: 3, outcome: "success" });
  t.b(6, "delivery-counter", { scope: t.scope, ...native, op: "attempt", layer: "body-accepted", counter: "late-accept",
    mark: "terminal", bytes: 3, totalBytes: 3 });
  const after = t.locate(7, "late-after-refusal", "terminal", failed, { item: info.item });
  t.close();
  for (const name of [cut.cut, after.cut]) {
    const result = replay(t.records, name);
    const { transfer } = item(result, info.item);
    const attempt = transfer.attempts.find(value => value.wire === native.wire);
    assert.ok(attempt, "the refused occurrence is not erased");
    assert.deepEqual([attempt.state, attempt.reason, attempt.outcome, attempt.receivedBytes, attempt.acceptedBytes],
      ["failed", "retryable-response", "refused", 3, null]);
    assert.ok(attempt.evidence.some(value => value.owner === t.bOwner && value.sequence === failed.sequence));
    assert.notEqual(transfer.state, "completed");
    assert.notEqual(transfer.remainingBytes, 0);
    const cancellation = result.rows.HlsCancel.operations.find(value => value.op === failed.op);
    assert.equal(cancellation?.outcome, "refused");
  }
  assert.equal(replay(t.records, cut.cut).physical.counters.some(value =>
    value.evidence.some(value => value.owner === t.bOwner && value.sequence > late.sequence)), false);
});

test("available and consumed audio clocks must match the exact discontinuity", () => {
  const t = tape();
  const audio = envelope(t, 2, 4, "audio-native", "audio-clock-piece");
  const waiting = t.be(5, "AudioClock", "audio-clock", "missing-picture-clock", "block", { ...audio.info, reason: "clock-pending" });
  const clock = mainClock(t, 6, "main-clock",
    { ...audio.info, item: "picture-clock-piece", stream: "main", track: "picture" });
  const audible = t.be(7, "AudioClock", waiting.op, "clock-consumed", "release",
    { ...audio.info, predecessor: point(clock) });
  t.be(7, "AudioClock", audible.op, "clock-consumed", "end",
    { ...audio.info, predecessor: point(audible), outcome: "success" });
  const position = t.be(audible.at, "B4.alloc", "position-after-clock-take", "position", "end", { value: 0, outcome: "success" });
  const cut = t.locate(8, "audio-wake", "allocation-ready", position);
  t.close();
  const positive = replay(t.records, cut.cut);
  const after = item(positive, audio.info.item);
  assert.notEqual(after.page.reason, "clock-pending");
  assert.ok(after.page.predecessors.some(value => value.owner === t.bOwner && value.sequence === clock.sequence));
  for (const patch of [{ cc: 1 }, { player: "other-player" }, { selection: "other-selection" }, { stream: "alt-audio" }]) {
    const result = replay(replace(t, clock, patch), cut.cut);
    assert.equal(result.coverage, false);
    const current = item(result, audio.info.item);
    assert.equal(current.transfer.remainingBytes, 0, "bad clock does not undo actual body delivery");
    assert.equal(current.page.state, "blocked");
    assert.equal(current.page.reason, "clock-pending");
    assert.ok(!current.page.predecessors.some(value => value.owner === t.bOwner && value.sequence === clock.sequence));
  }
});

test("successful updateend after an append error is not proof of that attempt", () => {
  const positive = audioTape();
  const current = item(replay(positive.records, "buffer-current"), positive.range.item);
  assert.ok(current.buffers.some(value => value.state === "completed"));
  const errored = audioTape({ failed: true });
  const result = replay(errored.records, "buffer-current");
  const failed = result.rows["B12.a"].operations.find(value => value.op === errored.ack.op && value.attempt === 0);
  assert.equal(failed?.outcome, "failed");
  assert.equal(failed?.reason, "append-error");
  assert.notEqual(item(result, errored.range.item).page.state, "completed");
  assert.ok(!item(result, errored.range.item).buffers.some(value => value.state === "completed"));
});

test("an observed range cannot substitute for an unobserved append request and execution", () => {
  const t = audioTape();
  const control = item(replay(t.records, "buffer-current"), t.range.item);
  assert.ok(control.buffers.some(value => value.state === "completed"));
  const omitted = new Set([t.parsed, t.queued, t.execute]);
  const records = t.records.map(row => {
    if (row === t.ack) return { ...row, predecessor: undefined, startedAt: undefined, endedAt: undefined };
    if (!omitted.has(row)) return row;
    return { version: row.version, producer: row.producer, incarnation: row.incarnation, sequence: row.sequence, at: row.at,
      event: "delivery-edge", scope: t.scope, row: "B11", op: `metadata-${row.sequence}`, kind: "metadata",
      phase: "end", player: t.range.player, readyState: 1, outcome: "success" };
  });
  const result = replay(records, "buffer-current");
  const displaced = item(result, t.range.item);
  assertGap(result, "missing-row-evidence", { item: t.range.item });
  assert.notEqual(displaced.page.state, "completed");
  assert.ok(!displaced.buffers.some(value => value.state === "completed"));
  assert.ok(displaced.buffers.some(value => value.evidence.some(value => value.owner === t.bOwner && value.sequence === t.range.sequence)),
    "the exact snapshot remains an observation, not an execution proof");
});

test("range slices assemble for one execution and removal or retirement supersedes that current proof", () => {
  for (const retire of [false, true]) {
    const t = audioTape({ finish: false, sliced: true });
    const before = item(replay(t.records, "buffer-current"), t.range.item);
    const current = before.buffers.find(value => value.buffer === t.range.buffer);
    assert.equal(current?.state, "completed", "two exact current snapshot parts prove the append");
    assert.deepEqual(current.ranges, [[0, 1.25], [2, 4]]);
    assert.equal(current.snapshot, t.range.snapshot);

    const { player, selection, buffer, trackType, item: itemName, track } = t.range;
    const transition = retire ? t.be(27, "B9", "retire-audio", "buffer-retired", "end",
      { player, selection, buffer, trackType, item: itemName, track, outcome: "success" }) :
      t.b(27, "delivery-range", { scope: t.scope, op: "observed-range-removal", player, selection, buffer, trackType,
        item: itemName, track, snapshot: "after-removal", phase: "removed", ranges: [] });
    const position = t.be(transition.at, "B4.alloc", "position-after-buffer-transition", "position", "end", { value: 0, outcome: "success" });
    t.locate(28, "after-buffer-transition", "allocation-ready", position);
    t.close();
    const result = replay(t.records, "after-buffer-transition");
    const after = item(result, itemName).buffers;
    assert.ok(!after.some(value => value.buffer === buffer && value.state === "completed" && value.snapshot === current.snapshot),
      retire ? "a retired SourceBuffer is not current" : "removed ranges cannot still be current");
    assert.ok(!after.some(value => value.buffer === buffer && value.state === "completed" && value.ranges?.length),
      "no remaining ranges were witnessed on the old current buffer");
  }
});

test("queue, execution and enclosing append spans preserve explicit ACK endpoints and separate unions", () => {
  const t = tape();
  const a = { ...currentMedia, item: "append-audio", chunk: "audio-chunk", buffer: "audio-buffer", trackType: "audio", attempt: 0 };
  const v = { ...a, item: "append-video", chunk: "video-chunk", stream: "main", track: "picture", buffer: "video-buffer", trackType: "video" };
  const qa = t.be(10, "B12.a", "sound-append", "append-media", "queue", a);
  const qv = t.be(12, "B12.v", "picture-append", "append-media", "queue", v);
  const ea = t.be(14, "B12.a", qa.op, "append-media", "dispatch", { ...a, predecessor: point(qa) });
  const ev = t.be(18, "B12.v", qv.op, "append-media", "dispatch", { ...v, predecessor: point(qv) });
  t.be(24, "B12.a", qa.op, "append-media", "ack", { ...a, startedAt: 14, endedAt: 20, outcome: "success", predecessor: point(ea) });
  const ack = t.be(26, "B12.v", qv.op, "append-media", "ack",
    { ...v, startedAt: 18, endedAt: 22, outcome: "success", predecessor: point(ev) });
  const position = t.be(ack.at, "B4.alloc", "position-after-append-spans", "position", "end", { value: 0, outcome: "success" });
  const cut = t.locate(27, "observed-append-spans", "allocation-ready", position);
  t.close();
  const result = replay(t.records, cut.cut);
  for (const [group, bounds, totals] of [
    ["page-envelope", [[10, 20, 10], [12, 22, 10]], [20, 12]],
    ["page-queue", [[10, 14, 4], [12, 18, 6]], [10, 8]],
    ["page-execution", [[14, 20, 6], [18, 22, 4]], [10, 8]]
  ]) {
    const spans = result.intervals.spans.filter(value => value.owner === t.bOwner && value.group === group);
    assert.deepEqual(spans.map(value => [value.startAt, value.endAt, value.durationMs]), bounds, group);
    const total = result.intervals.totals.find(value => value.owner === t.bOwner && value.group === group);
    assert.deepEqual([total?.sumMs, total?.unionMs], totals, group);
  }
});

test("opaque parser internals remain explicit unavailable evidence, not execution or required loss", () => {
  const t = tape();
  const bound = t.be(8, "B8.v", "opaque-parse", "parse-bound", "end", {
    player: "hls-a", selection: "selection-a", stream: "main", reason: "native-internals", startedAt: 4, endedAt: 7
  });
  const reported = t.be(9, "B8.v", "opaque-parse-details", "parse-bound", "observe",
    { player: "hls-a", selection: "selection-a", stream: "main", reason: "native-internals" });
  const position = t.be(9, "B4.alloc", "real-position", "position", "end", { value: 0, outcome: "success" });
  const cut = t.locate(10, "opaque-cut", "allocation-ready", position);
  t.close();
  const result = replay(t.records, cut.cut);
  assert.equal(result.coverage, true, "opaque internals alone do not invalidate an observed enclosing span");
  const unavailable = result.gaps.find(value => value.kind === "unavailable" && value.reason === "native-internals" &&
    value.op === reported.op);
  assert.equal(unavailable?.row, reported.row);
  assert.deepEqual(unavailable.evidence, [ref(reported)]);
  const spans = result.intervals.spans.filter(value => value.op === bound.op);
  assert.deepEqual(spans.map(value => [value.group, value.status, value.startAt, value.endAt, value.durationMs]),
    [["page-envelope", "bounded", 4, 7, 3]]);
});

test("same-name counter epochs stay separate by layer and direction and reject contradictory scope", () => {
  const t = tape();
  const fields = { scope: t.scope, ...bPath, request: "counter-request", wire: "counter-wire", op: "counter-op", traffic: "media" };
  const sample = (at, counter, layer, direction, mark, bytes, scope = t.scope) =>
    t.b(at, "delivery-counter", { ...fields, scope, counter, layer, direction, mark, bytes });
  for (const [layer, direction, bytes] of [
    ["body-received", "down", 17], ["application-received", "down", 31], ["application-received", "up", 5]
  ]) {
    sample(2, "reused-key", layer, direction, "first", 0);
    sample(2, "reused-key", layer, direction, "terminal", bytes);
  }
  const healthy = sample(3, "contradictory", "body-received", "down", "first", 0);
  const conflict = sample(4, "contradictory", "body-received", "down", "terminal", 11, { ...t.scope, consumer: "foreign-consumer" });
  const marker = t.be(5, "B11", "metadata", "metadata", "end", { player: "hls-a", readyState: 1, outcome: "success" });
  t.locate(6, "counter-key-cut", "terminal", marker);
  t.close();
  const result = replay([...t.records].reverse(), "counter-key-cut");
  const counter = (result, key) => result.physical.counters.filter(value => value.counter === key);
  const observed = counter(result, "reused-key");
  assert.deepEqual(observed.map(value => [value.layer, value.direction, value.status, value.firstBytes,
    value.lastBytes, value.deltaBytes, value.terminal]), [
    ["application-received", "down", "known", 0, 31, 31, true],
    ["application-received", "up", "known", 0, 5, 5, true],
    ["body-received", "down", "known", 0, 17, 17, true]
  ]);
  const bad = counter(result, "contradictory").find(value => value.scope?.consumer === t.scope.consumer);
  assert.ok(bad, "keep the uncontroversial owner sample instead of silently dropping its epoch");
  assert.notEqual(bad.status, "known");
  assert.ok(bad.deltaBytes === null || bad.deltaBytes === 0, "the conflicting scope adds no verified service");
  assert.ok(bad.evidence.some(value => value.owner === t.bOwner && value.sequence === healthy.sequence));
  const control = counter(replay(replace(t, conflict, { scope: t.scope }), "counter-key-cut"), "contradictory");
  assert.equal(control[0]?.status, "known");
  assert.equal(control[0]?.deltaBytes, 11);
});

test("explicit capture loss between cumulative samples cannot certify a complete counter", () => {
  const t = tape();
  const sample = (at, bytes, mark) => t.b(at, "delivery-counter", {
    ...bPath, direction: "down", layer: "native-aggregate", counter: "native-loss", bytes, mark
  });
  const first = sample(2, 0, "first");
  sample(3, 7, "sample");
  const middle = sample(4, 11, "sample");
  sample(5, 19, "terminal");
  const marker = t.be(6, "B11", "metadata", "metadata", "end", { player: "hls-a", readyState: 1, outcome: "success" });
  t.locate(7, "counter-loss-cut", "terminal", marker);
  t.close();
  const counter = result => result.physical.counters.find(value => value.counter === first.counter);
  assert.deepEqual([counter(replay(t.records, "counter-loss-cut"))?.status,
    counter(replay(t.records, "counter-loss-cut"))?.deltaBytes], ["known", 19]);
  const { version, producer, incarnation, sequence, at } = middle;
  const records = t.records.map(row => row === middle ?
    { version, producer, incarnation, sequence, at, event: "loss", reason: "capture-gap", count: 1 } : row);
  const result = replay(records, "counter-loss-cut");
  assertGap(result, "capture-gap", { owner: t.bOwner });
  const incomplete = counter(result);
  assert.ok(incomplete, "keep the measurements before the loss");
  assert.notEqual(incomplete.status, "known", "monotonic endpoints cannot bridge explicit loss");
  assert.ok(incomplete.deltaBytes === null || incomplete.deltaBytes <= 7, "only the uncontroversial prefix is bounded");
});

test("foreign-generation and foreign-consumer observations cannot confer current owner evidence", () => {
  const t = closedTransfer();
  for (const [key, value] of [["generation", 1], ["consumer", "foreign-viewer"]]) {
    const foreign = { ...t.scope, [key]: value };
    const records = replace(t, t.ready, { scope: foreign });
    const result = replay(records, t.cut.cut);
    assert.equal(item(result, t.info.item).output, undefined, key);
    assert.ok(!result.rows["P12.a"].operations.some(operation => operation.relation === "current" &&
      operation.evidence.some(value => value.owner === t.pOwner && value.sequence === t.ready.sequence)), key);
    const anachronism = { ...t.accepted, scope: foreign, outcome: "refused", reason: "retryable-response" };
    const replaced = t.records.map(row => row === t.accepted ? anachronism : row);
    const foreignB7 = replay(replaced, t.cut.cut);
    assert.ok(!foreignB7.rows["B7.a"].operations.some(operation => operation.relation === "current" &&
      operation.evidence.some(value => value.owner === t.bOwner && value.sequence === anachronism.sequence)), key);
    assert.notEqual(foreignB7.coverage, true, key);
  }
});

test("the offline reader retains the final NDJSON line, checks file roles and exits on unproved coverage", { timeout: 5000 }, () => {
  const cli = fileURLToPath(new URL("../../scripts/replay-delivery-trace.mjs", import.meta.url));
  assert.ok(existsSync(cli), "the delivery package provides a guarded offline paired-capture replay entry point");
  const guard = fileURLToPath(new URL("./support/refuse-torrent.cjs", import.meta.url));
  const tmp = mkdtempSync(join(tmpdir(), "delivery-replay-"));
  try {
    const t = closedTransfer();
    const bFile = join(tmp, "browser.ndjson");
    const pFile = join(tmp, "proxy.ndjson");
    const bTape = t.records.filter(row => row.producer === "browser");
    const pTape = t.records.filter(row => row.producer === "proxy");
    const plain = rows => rows.map(row => JSON.stringify(row)).join("\n");
    const wrapped = rows => rows.map(row => JSON.stringify({ msg: `[wait-trace] ${JSON.stringify(row)}` })).join("\r\n");
    const run = ({ browser: b = bFile, proxy: p = pFile, generation = "0" } = {}) => {
      const invoked = spawnSync(process.execPath, ["--require", guard, cli, "--browser", b, "--proxy", p, "--page", t.scope.page,
        "--action", t.scope.action, "--revision", String(t.scope.revision), "--generation", generation, "--cut", t.cut.cut],
      { encoding: "utf8", timeout: 750, maxBuffer: 262_144 });
      assert.ifError(invoked.error);
      assert.equal(invoked.signal, null);
      return invoked;
    };
    writeFileSync(bFile, plain(bTape));
    writeFileSync(pFile, wrapped(pTape));
    const positive = run();
    assert.equal(positive.status, 0, positive.stderr);
    const output = JSON.parse(positive.stdout);
    assert.deepEqual(output.cut, t.cut, "the final unterminated browser line is still a validated cut");
    assert.equal(output.coverage, true);
    assert.equal(output.physical.prefixes.find(value => value.owner === t.pOwner)?.through, t.done.sequence,
      "the final unterminated wrapped proxy line is the actual send boundary");
    assert.deepEqual(output, replay(t.records, t.cut.cut));
    assert.equal(run({ browser: pFile, proxy: bFile }).status, 2, "a named role cannot accept records from the other file");
    assert.equal(run({ generation: "-1" }).status, 2, "invalid generation is an input/selection error");
    writeFileSync(pFile, `\n${"x".repeat(2 * MAX_ACTUAL_TRACE_BYTES + 1)}`);
    assert.equal(run().status, 2, "reject a line beyond the bounded wrapper limit");
    writeFileSync(pFile, wrapped(pTape.filter(row => row !== t.done)));
    const gap = run();
    assert.equal(gap.status, 1, "unproved observable coverage must fail the command");
    const parsed = JSON.parse(gap.stdout);
    assert.equal(parsed.coverage, false);
    assert.ok(parsed.gaps.some(value => value.kind === "gap" && ["missing-predecessor", "missing-peer"].includes(value.reason)));
  } finally {
    rmSync(tmp, { force: true, recursive: true });
  }
});

test("a missing stream cannot certify an otherwise identified selected body", () => {
  const t = tape();
  const pair = envelope(t, 5, 9, "actual-attempt", "fragment");
  const cut = t.locate(10, "actual-body", "body-accepted", pair.admission, { item: pair.info.item });
  const records = t.records.map(row => row === pair.accepted ? { ...row, stream: undefined, reason: "missing-identity" } : row);
  for (const row of records) assert.equal(contract.validateActualTrace(row), null);
  assert.equal(item(replay(t.records, cut.cut), "fragment").transfer.state, "completed");
  const result = replay(records, cut.cut);
  const transfer = item(result, "fragment").transfer;
  assert.equal(transfer.receivedBytes, 17);
  assert.notEqual(transfer.state, "completed");
  assert.equal(transfer.remainingBytes, null);
});

test("proxy retention cannot certify same-scope page-held reuse", () => {
  const t = tape();
  const init = { ...currentMedia, item: "same-lifetime-init", sn: "init" };
  const original = t.be(2, "B6.a.i", "prior-init", "body-validated", "end",
    { ...init, request: "init-request", sizeBytes: 21, outcome: "success" });
  const held = t.be(3, "B6.a.i", "would-bypass", "page-retained", "end",
    { ...init, initMode: "page-retained", sizeBytes: 21, outcome: "success", reason: "retained-page", predecessor: point(original) });
  const position = t.be(3, "B4.alloc", "position-after-held-init", "position", "end", { value: 0, outcome: "success" });
  const cut = t.locate(4, "held-init", "allocation-ready", position);
  const records = replace(t, held, { reason: "retained-proxy" });
  for (const row of records) assert.equal(contract.validateActualTrace(row), null);
  assert.equal(item(replay(t.records, cut.cut), init.item).transfer.state, "held");
  const result = replay(records, cut.cut);
  assert.notEqual(item(result, init.item).transfer.state, "held");
  assert.equal(result.coverage, false);
  assertGap(result, "missing-row-evidence");
});

test("an ordinary payload frame cannot certify final native delivery", () => {
  const t = tape();
  const pair = envelope(t, 5, 9, "done-witness", "fragment");
  const cut = t.locate(10, "actual-body", "body-accepted", pair.admission, { item: pair.info.item });
  const positive = replay(t.records, cut.cut);
  assert.equal(item(positive, "fragment").transfer.state, "completed");
  assert.equal(positive.coverage, true);
  const records = t.records.map(row => row === pair.done ? { ...row, kind: "native-send" } :
    row === pair.arrived ? { ...row, mark: "sample" } :
    row === pair.receipt ? { ...row, startedAt: undefined, endedAt: undefined } : row);
  for (const row of records) assert.equal(contract.validateActualTrace(row), null);
  const result = replay(records, cut.cut);
  assert.ok(!result.physical.lanePairs.some(lane => lane.directions.includes("down") &&
    lane.evidence.some(value => value.owner === pair.done.incarnation && value.sequence === pair.done.sequence)),
  "an ordinary send is not the claimed final receive counterpart");
  assert.notEqual(item(result, "fragment").transfer.state, "completed");
  assert.equal(result.coverage, false);
});

function assertTape(records) {
  for (const row of records) {
    assert.equal(contract.validateActualTrace(row), null,
      `${row.producer} ${row.sequence}: ${row.row ?? row.event}/${row.kind ?? ""}/${row.phase ?? ""}`);
  }
}

function withNeutralObservation(row) {
  return {
    version: row.version, producer: row.producer, incarnation: row.incarnation, sequence: row.sequence, at: row.at,
    event: "delivery-edge", scope: row.scope, row: "B11", op: `unrelated-${row.sequence}`, kind: "metadata",
    phase: "end", player: "other-metadata-player", readyState: 1, outcome: "success"
  };
}

function swapBrowserObservation(left, right) {
  return {
    ...left, sequence: right.sequence, at: right.at,
    ...(left.startedAt === undefined ? {} : { startedAt: undefined, endedAt: undefined })
  };
}

test("RC11 an allocation begin cannot serve as a buffer-observed cut", () => {
  const t = tape();
  const allocating = t.be(2, "B1", "pending-allocation", "allocation", "begin", { request: "open-r" });
  const cut = t.locate(3, "unrelated-buffer-cut", "buffer-observed", allocating);
  t.close();
  assertTape(t.records);
  const result = replay(t.records, cut.cut);
  assertGap(result, "missing-cut-witness");
  assert.ok(!result.items.some(value => value.page.state === "completed" ||
    value.buffers.some(buffer => buffer.state === "completed")));
});

test("RC11 unrelated edges cannot acquire the meaning of a cut by changing its label", () => {
  const t = tape();
  const config = t.be(2, "B4.alloc", "adopted-position", "position", "end", { value: 3.5, outcome: "success" });
  const cut = t.locate(3, "position-cut", "allocation-ready", config);
  t.close();
  assertTape(t.records);
  const valid = replay(t.records, cut.cut);
  assert.deepEqual(valid.cut, cut);
  assert.ok(!valid.gaps.some(gap => gap.reason === "missing-cut-witness"), "the observed adopted allocation position anchors this cut");
  for (const kind of ["body-accepted", "page-blocked", "parsed", "append-queued", "buffer-observed", "terminal"]) {
    const records = replace(t, cut, { kind });
    assertTape(records);
    assertGap(replay(records, cut.cut), "missing-cut-witness");
  }
  for (const patch of [{ op: "nonexistent-op" }, { scope: { ...t.scope, consumer: "other-viewer" } }]) {
    const records = replace(t, config, patch);
    assertTape(records);
    assertGap(replay(records, cut.cut), "missing-cut-witness");
  }
  const tooLate = t.records.map(row => row === config ? swapBrowserObservation(row, cut) :
    row === cut ? swapBrowserObservation(row, config) : row);
  assertTape(tooLate);
  assertGap(replay(tooLate, cut.cut), "missing-cut-witness");
});

test("RC11 a real queued append cannot witness a cut for another item, player or selection", () => {
  const t = tape();
  const coordinates = { player: "current-player", selection: "current-selection", item: "queued-fragment" };
  const queued = t.be(2, "B12.a", "actual-queue", "append-media", "queue",
    { ...coordinates, stream: "alt-audio", track: "sound-track", trackType: "audio", chunk: "queued-chunk" });
  const cut = t.locate(3, "actual-queue-cut", "append-queued", queued, coordinates);
  t.close();
  assertTape(t.records);
  const valid = replay(t.records, cut.cut);
  assert.ok(!valid.gaps.some(gap => gap.reason === "missing-cut-witness"));
  for (const patch of [{ item: "stale-item" }, { player: "old-player" }, { selection: "old-selection" }]) {
    const records = replace(t, cut, patch);
    assertTape(records);
    assertGap(replay(records, cut.cut), "missing-cut-witness");
  }
});

test("RC7 a body, an actual append and ranges do not replace the matching parse result", () => {
  const t = audioTape({ finish: false });
  const cut = t.records.find(row => row.cut === "buffer-current");
  const afterCut = t.be(27, "B11", "late-publication-slot", "metadata", "end",
    { player: "other-metadata-player", readyState: 1, outcome: "success" });
  t.close();
  assertTape(t.records);
  const positive = item(replay(t.records, cut.cut), t.range.item);
  assert.equal(positive.transfer.state, "completed");
  assert.equal(positive.page.state, "completed", "the fully witnessed current parse and append path completes Page");
  const tooLate = t.records.map(row => row === t.parsed ? withNeutralObservation(row) :
    row === afterCut ? { ...t.parsed, sequence: afterCut.sequence, at: afterCut.at } : row);
  for (const [name, records] of [
    ["missing parse result", t.records.map(row => row === t.parsed ? withNeutralObservation(row) : row)],
    ["unsupported parser surface", replace(t, t.parsed, { kind: "parse-bound", outcome: undefined, reason: "unsupported" })],
    ["another chunk", replace(t, t.parsed, { chunk: "flush-created-other-chunk" })],
    ["another part", replace(t, t.parsed, { part: t.parsed.part + 1 })],
    ["another player", replace(t, t.parsed, { player: "retired-parser-instance" })],
    ["another selection", replace(t, t.parsed, { selection: "retired-selection" })]
  ]) {
    assertTape(records);
    const result = replay(records, cut.cut);
    const current = item(result, t.range.item);
    assert.equal(current.transfer.state, "completed", name);
    assert.notEqual(current.page.state, "completed", name);
    assert.ok(current.buffers.some(buffer => buffer.evidence.some(value =>
      value.owner === t.bOwner && value.sequence === t.range.sequence)), `${name}: keep the actual sampled range`);
    assert.ok(result.rows["B12.a"].operations.some(operation => operation.evidence.some(value =>
      value.owner === t.bOwner && value.sequence === t.ack.sequence)), `${name}: keep the actual ack`);
    assert.equal(result.coverage, false, name);
  }
  assertTape(tooLate);
  const early = item(replay(tooLate, cut.cut), t.range.item);
  assert.ok(early.buffers.some(buffer => buffer.evidence.some(value => value.sequence === t.range.sequence)));
  assert.notEqual(early.page.state, "completed", "the later parse result cannot complete this earlier cut");
});

test("RC12 ordinary frame receipt bounds a partial owner prefix without claiming final delivery", () => {
  const t = tape();
  const info = { ...currentMedia, item: "partial-fragment" };
  const native = { request: "partial-r", wire: "partial-wire", traffic: "media" };
  const bw = { ...native, ...bPath, direction: "down" };
  const pw = { ...native, ...pPath, direction: "down" };
  const op = "browser-partial";
  const proxyOp = "proxy-partial";
  t.be(2, "Drain", op, "request-dispatch", "dispatch", { ...bw, ...info, direction: "up" });
  t.be(2, "B7.a", "partial-loader", "fragment", "begin", { ...bw, ...info });
  t.p(8000, "stream", { phase: "begin" });
  t.pe(8001, "Drain", proxyOp, "request-intake", "receive", { ...pw, direction: "up" });

  const proxyFrame = (at, cumulative, phase = "observe") => {
    const send = t.pe(at, "Drain", proxyOp, "native-send", phase, { ...pw, frameKind: "body", sizeBytes: 41 });
    t.p(at, "delivery-counter", { scope: t.scope, ...pw, op: proxyOp, layer: phase === "observe" ?
      "application-admitted" : "application-attempted", counter: "send-frame-bytes", mark: "sample", bytes: cumulative });
    return send;
  };
  const browserFrame = (at, cumulative, payload, reason) => {
    const receipt = t.be(at, "Drain", op, "response-receive", "receive",
      { ...bw, ...info, frameKind: "body", sizeBytes: 41, ...(reason ? { reason } : {}) });
    const counter = t.b(at, "delivery-counter", { scope: t.scope, ...bw, op, layer: "application-received",
      counter: "received-frame-bytes", mark: "sample", bytes: cumulative });
    t.b(at, "delivery-counter", { scope: t.scope, ...bw, op, layer: "body-received",
      counter: "received-payload", mark: "sample", bytes: payload, totalBytes: 17 });
    return { receipt, counter };
  };
  const firstDispatch = proxyFrame(8002, 41, "dispatch");
  const firstSend = proxyFrame(8003, 41);
  const attempted = t.records.find(row => row.layer === "application-attempted");
  const admitted = t.records.find(row => row.layer === "application-admitted");
  proxyFrame(8004, 82, "dispatch");
  const secondSend = proxyFrame(8005, 82);
  t.be(2.5, "Drain", op, "response-receive", "receive", { ...bw, ...info, frameKind: "header", status: 200, sizeBytes: 31 });
  t.b(2.5, "delivery-counter", { scope: t.scope, ...bw, op, layer: "application-received",
    counter: "received-frame-bytes", mark: "sample", bytes: 31 });
  const first = browserFrame(3, 72, 6);
  const cancelled = t.be(4, "HlsCancel", "partial-loader", "loader-cancel", "discard",
    { ...bw, ...info, outcome: "cancelled", reason: "aborted" });
  const early = t.locate(4, "partial-after-abort", "terminal", cancelled, { item: info.item });
  browserFrame(5, 113, 12, "post-cancel");
  const late = t.locate(6, "partial-late-bytes", "terminal", cancelled, { item: info.item });
  t.close();
  assertTape(t.records);

  const earlyResult = replay(t.records, early.cut);
  const pair = earlyResult.physical.lanePairs.find(pair => pair.directions.includes("down"));
  assert.deepEqual([pair?.browser.lane, pair?.proxy.lane], [bw.lane, pw.lane],
    "real scopes and lane occurrences pair, despite intentionally different native aliases");
  assert.ok(pair.evidence.some(value => value.owner === t.bOwner && value.sequence === first.receipt.sequence),
    "the browser owns receipt without a reference to a remote private op or sequence");
  assert.ok(pair.evidence.some(value => value.owner === t.pOwner && value.sequence === firstDispatch.sequence));
  const through = result => result.physical.prefixes.find(prefix => prefix.owner === t.pOwner)?.through;
  assert.ok(through(earlyResult) >= firstDispatch.sequence && through(earlyResult) <= firstSend.sequence &&
    through(earlyResult) < secondSend.sequence, "the later equal-size frame is not part of the first receiving cut");
  const lateResult = replay(t.records, late.cut);
  for (const [result, bytes] of [[earlyResult, 6], [lateResult, 12]]) {
    const attempt = item(result, info.item).transfer.attempts.find(value => value.wire === native.wire);
    assert.deepEqual([attempt?.receivedBytes, attempt?.acceptedBytes, attempt?.outcome], [bytes, null, "cancelled"]);
    assert.notEqual(item(result, info.item).transfer.state, "completed");
    assert.notEqual(item(result, info.item).transfer.remainingBytes, 0);
  }
  assert.deepEqual(replay([...t.records, { ...first.receipt }].reverse(), early.cut), earlyResult);
  for (const [name, records] of [
    ["wrong attempted prefix alone", replace(t, attempted, { bytes: 42 })],
    ["unobserved successful admission quantity", replace(t, admitted, { reason: "unobserved" })],
    ["counter on another lane", replace(t, first.counter, { lane: "counter-only-other-lane" })],
    ["counter cannot be compared", replace(t, first.counter, { bytes: 73 })],
    ["equal size on unrelated wire", replace(t, first.receipt, { request: "other-r", wire: "other-body-wire" })],
    ["equal size on unrelated scope", replace(t, first.receipt, { scope: { ...t.scope, generation: 2 } })],
    ["same-size header is not an ordinary body receipt", replace(t, first.receipt, { frameKind: "header", status: 200 })],
    ["no successful native handoff", replace(t, firstSend, { kind: "native-ambiguous", frameKind: undefined, reason: "unobserved" })],
    ["missing receiving application sample", t.records.map(row => row === first.counter ? withNeutralObservation(row) : row)]
  ]) {
    assertTape(records);
    const moved = replay(records, early.cut);
    assert.ok(!moved.physical.lanePairs.some(pair => pair.directions.includes("down")), name);
    assert.ok(through(moved) == null || through(moved) < firstDispatch.sequence, name);
  }
});

test("RC15 a same-page historical action cannot inflate the current cut's intervals", () => {
  const t = tape();
  const past = { ...t.scope, action: "historical-open", revision: 2, generation: 7 };
  const oldTransport = { ...t, scope: past,
    be: (at, row, op, kind, phase, fields) => t.be(at, row, op, kind, phase, { ...fields, scope: past }),
    pe: (at, row, op, kind, phase, fields) => t.pe(at, row, op, kind, phase, { ...fields, scope: past })
  };
  envelope(oldTransport, 3, 86, "old-native-envelope", "old-fragment", { request: "old-r", wire: "old-w", remoteAt: 7000 });
  const old = t.be(90, "R6", "historical-long-task", "long-task", "end",
    { scope: past, startedAt: 2, endedAt: 87, outcome: "success" });
  t.be(90, "B8.v", "old-page-envelope", "parse-bound", "end",
    { scope: past, reason: "native-internals", startedAt: 20, endedAt: 80 });
  envelope(t, 91, 99, "current-native-envelope", "current-fragment", { request: "current-r", wire: "current-w" });
  t.be(99.5, "B8.v", "current-page-envelope", "parse-bound", "end",
    { reason: "native-internals", startedAt: 96, endedAt: 98 });
  const current = t.be(100, "R6", "current-long-task", "long-task", "end",
    { startedAt: 96, endedAt: 99, outcome: "success" });
  const position = t.be(100, "B4.alloc", "position-for-current-cut", "position", "end", { value: 2, outcome: "success" });
  const cut = t.locate(101, "scope-isolation-cut", "allocation-ready", position);
  t.close();
  assertTape(t.records);
  const result = replay(t.records, cut.cut);
  assert.ok(result.intervals.spans.some(span => span.op === current.op && span.durationMs === 3));
  assert.ok(!result.intervals.spans.some(span => span.op === old.op));
  for (const [group, duration] of [["contention", 3], ["page-envelope", 2], ["link-observed", 8]]) {
    const total = result.intervals.totals.find(value => value.owner === t.bOwner && value.group === group);
    assert.deepEqual([total?.sumMs, total?.unionMs], [duration, duration], group);
  }
});

test("RC15 one proxy HTTP request has one envelope despite nested completion and duplicate EOF", () => {
  for (const kind of ["in-process", "loopback"]) {
    const t = closedTransfer({ localHttp(t, wire, origin) {
      const bounds = { ...wire, startedAt: origin + 0.25, endedAt: origin + 3.25, outcome: "success" };
      const end = t.pe(origin + 3.25, "HTTP", "native-http-path", kind, "end", bounds);
      const eof = t.pe(origin + 3.5, "HTTP", "actual-http-eof", "local-eof", "end",
        { ...bounds, predecessor: point(end) });
      t.records.push({ ...eof });
    } });
    assertTape(t.records);
    const result = replay(t.records, t.cut.cut);
    const spans = result.intervals.spans.filter(span =>
      span.owner === t.pOwner && span.row === "HTTP" && span.group === "request-envelope" && span.durationMs !== null);
    assert.deepEqual(spans.map(span => span.durationMs), [3], `${kind}: one HTTP request envelope`);
    const total = result.intervals.totals.find(value => value.owner === t.pOwner && value.group === "request-envelope");
    assert.deepEqual([total?.sumMs, total?.unionMs], [3, 3], `${kind}: EOF is not additive request work`);
  }
});

test("RC5 native header, byte count, admission and final are independent of semantic body validity", () => {
  const t = closedTransfer({ independent: true });
  const late = t.be(11, "B11", "after-body-cut", "metadata", "end", { player: "other-player", readyState: 1, outcome: "success" });
  t.close();
  assertTape(t.records);
  const valid = replay(t.records, t.cut.cut);
  const transfer = item(valid, t.info.item).transfer;
  assert.deepEqual([transfer.state, transfer.receivedBytes, transfer.acceptedBytes, transfer.remainingBytes],
    ["completed", 17, 17, 0]);
  assert.equal(valid.coverage, true);
  assert.deepEqual(replay([...t.records, { ...t.admission }, { ...t.acceptedCount }], t.cut.cut), valid,
    "duplicate reports of the identical native event do not charge bytes again");
  const markTooLate = t.records.map(row => row === t.admission ? withNeutralObservation(row) :
    row === late ? { ...t.admission, at: late.at, sequence: late.sequence } : row);
  const cases = [
    ["missing header", t.records.map(row => row === t.header ? withNeutralObservation(row) : row), 17],
    ["header status does not admit the body", replace(t, t.header, { status: 503 }), 17],
    ["header on other endpoint", replace(t, t.header, { lane: "old-header-lane" }), 17],
    ["different observed finite body amount", replace(t, t.arrived, { bytes: 16, totalBytes: 16 }), 16],
    ["physical receipt and native accepted counter disagree with semantic and admission lengths",
      t.records.map(row => row === t.arrived || row === t.acceptedCount ? { ...row, bytes: 16, totalBytes: 16 } : row), 16],
    ["no native admission", t.records.map(row => row === t.admission ? withNeutralObservation(row) : row), 17],
    ["wrong native admission attempt", replace(t, t.admission, { attempt: 1 }), 17],
    ["wrong native admission scope", replace(t, t.admission, { scope: { ...t.scope, generation: 9 } }), 17],
    ["native admission after the cut", markTooLate, 17],
    ["no native final receipt", t.records.map(row => row === t.receipt ? withNeutralObservation(row) : row), 17]
  ];
  for (const [name, records, received] of cases) {
    assertTape(records);
    const result = replay(records, t.cut.cut);
    assertGap(result, "missing-cut-witness");
    const value = item(result, t.info.item).transfer;
    assert.equal(value.receivedBytes, received, name);
    assert.equal(value.acceptedBytes, null, name);
    assert.notEqual(value.remainingBytes, 0, name);
    assert.notEqual(value.state, "completed", name);
    assert.ok(result.rows["B7.a"].operations.some(operation => operation.evidence.some(ref =>
      ref.owner === t.bOwner && ref.sequence === t.accepted.sequence)), `${name}: semantic observation survives`);
  }
});

function declaredAppend(t, transfer, {
  at = 12, physicalType = "video", logicalTracks, progressive = false, quota = false, muxedMembership = false, physicalBuffer = "physical-media-buffer", suffix = "",
  observedCreation, observedRanges = [[2, 4]], chunkToken = "exact-media-chunk", beforeAck
} = {}) {
  const media = { ...transfer.info, chunk: chunkToken };
  const visual = { ...media, buffer: physicalBuffer, trackType: physicalType, attempt: quota ? 1 : 0 };
  const parseRow = media.stream === "alt-audio" ? "B8.a" : "B8.v";
  const appendRow = media.stream === "alt-audio" ? "B12.a" : "B12.v";
  const parse = t.be(at, parseRow, `media-parse${suffix}`, "parse-dispatch", "dispatch",
    { ...media, request: transfer.bw.request, wire: transfer.bw.wire, predecessor: point(transfer.accepted) });
  const result = t.be(at + 1, parseRow, parse.op, "parse-result", "end",
    { ...media, ...(progressive ? {} : { predecessor: point(parse) }), outcome: "success" });
  const earlyQueue = progressive ? t.be(at + 2, appendRow, `media-append${suffix}`, "append-media", "queue",
    { ...visual, buffer: undefined, attempt: undefined, predecessor: point(result) }) : undefined;
  const created = observedCreation ?? t.be(at + 2, "B9", `create-media-buffer${suffix}`, "buffer-created", "end",
    { player: visual.player, selection: visual.selection, buffer: visual.buffer, trackType: physicalType, outcome: "success" });
  const nativeMembership = muxedMembership ? t.be(at + 2, "B9", `attach-native-av${suffix}`, "buffer-attached", "end", {
    player: visual.player, selection: visual.selection, stream: "main", item: visual.item, buffer: visual.buffer,
    trackType: "audiovideo", predecessor: point(created), outcome: "success"
  }) : created;
  const memberships = logicalTracks.map(([trackType, track]) =>
    t.be(at + 2, "B9", `attach-${trackType}${suffix}`, "buffer-attached", "end", {
      player: visual.player, selection: visual.selection, stream: muxedMembership ? "muxed" : visual.stream,
      item: visual.item, buffer: visual.buffer, trackType, track, predecessor: point(nativeMembership), outcome: "success"
    }));
  const queued = earlyQueue ?? t.be(at + 3, appendRow, `media-append${suffix}`, "append-media", "queue",
    { ...visual, predecessor: point(result) });
  const failed = quota ? t.be(at + 3, appendRow, queued.op, "append-media", "dispatch",
    { ...visual, attempt: 0, predecessor: point(queued) }) : undefined;
  if (failed) t.be(at + 3, appendRow, queued.op, "append-media", "discard",
    { ...visual, attempt: 0, predecessor: point(failed), outcome: "failed", reason: "quota-retry" });
  const released = beforeAck ? t.be(at + 4, appendRow, queued.op, "append-media", "release",
    { ...visual, predecessor: point(queued) }) : queued;
  const dispatch = t.be(at + 4, appendRow, queued.op, "append-media", "dispatch", { ...visual, predecessor: point(released) });
  beforeAck?.(dispatch, visual);
  const ack = t.be(at + 5, appendRow, queued.op, "append-media", "ack",
    { ...visual, ...(progressive ? {} : { predecessor: point(dispatch) }), outcome: "success" });
  const { player, selection, item, chunk, track, trackType, buffer, attempt } = visual;
  const range = t.b(at + 5, "delivery-range", { scope: t.scope, op: ack.op, player, selection, item, chunk,
    track, trackType, buffer, attempt, snapshot: `native-append-snapshot${suffix}`, phase: "ack", ranges: observedRanges });
  return { media, visual, parse, result, created, memberships, queued, dispatch, ack, range };
}

function muxedTape({ nativeMain = false } = {}) {
  const t = tape();
  const media = { ...currentMedia, selection: "current-muxed-selection", stream: nativeMain ? "main" : "muxed", track: undefined };
  const inventory = t.be(2, "AudioList", "inventory", "inventory", "observe",
    { player: media.player, selection: media.selection, audioState: "muxed", trackCount: 1 });
  const transfer = envelope(t, 5, 9, "muxed-attempt", "muxed-av", { media, row: "B7.v", proxyRow: "P12.v" });
  const append = declaredAppend(t, transfer, { physicalType: "audiovideo", muxedMembership: nativeMain, logicalTracks: [
    ["video", "logical-picture"], ["audio", "logical-sound"]
  ] });
  const cut = t.locate(18, "muxed-buffer", "buffer-observed", append.ack,
    { item: append.media.item, player: media.player, selection: media.selection });
  t.close();
  return { ...t, ...append, transfer, inventory, cut };
}

test("RC6 one actual muxed transfer and buffer prove two independently declared logical tracks", () => {
  const t = muxedTape();
  assertTape(t.records);
  const result = replay(t.records, t.cut.cut);
  const av = item(result, t.media.item);
  const logical = av.buffers.filter(value => value.required === true);
  assert.equal(result.coverage, true);
  assert.deepEqual(logical.map(value => [value.trackType, value.track, value.buffer, value.state, value.ranges]).sort(), [
    ["audio", "logical-sound", t.visual.buffer, "completed", [[2, 4]]],
    ["video", "logical-picture", t.visual.buffer, "completed", [[2, 4]]]
  ]);
  assert.ok(logical.every(buffer => !("acceptedBytes" in buffer)));
  assert.equal(av.transfer.attempts.length, 1);
  assert.deepEqual([av.transfer.attempts[0]?.wire, av.transfer.acceptedBytes], [t.transfer.bw.wire, 17]);
  assert.equal(result.items.filter(value => value.transfer.currentAttempt !== null).length, 1,
    "a muxed audio membership does not manufacture a second request");
  const sound = t.memberships.find(row => row.trackType === "audio");
  assert.ok(sound);
  for (const [name, records] of [
    ["no sound membership", t.records.map(row => row === sound ? withNeutralObservation(row) : row)],
    ["no owner memberships", t.records.map(row => t.memberships.includes(row) ? withNeutralObservation(row) : row)],
    ["old sound selection", replace(t, sound, { selection: "previous-sound-group" })],
    ["different physical sound buffer", replace(t, sound, { buffer: "retired-audio-buffer" })]
  ]) {
    assertTape(records);
    const result = replay(records, t.cut.cut);
    const av = item(result, t.media.item);
    assert.equal(av.transfer.acceptedBytes, 17, name);
    assert.equal(result.coverage, false, name);
    assert.ok(result.gaps.some(gap => gap.kind === "gap" &&
      (gap.item === av.item || ["B9", "AudioList"].includes(gap.row))), name);
    assert.ok(!av.buffers.some(buffer => buffer.trackType === "audio" && buffer.state === "completed"), name);
    if (name !== "no owner memberships") {
      assert.ok(av.buffers.some(buffer => buffer.trackType === "video" && buffer.state === "completed"), name);
    }
  }
});

function retainedTape({ target = 2, sample = [[2, 4]], retire = false, remove = false } = {}) {
  const t = tape();
  const media = { ...currentMedia, stream: "main", track: "picture-track" };
  t.be(2, "AudioList", "authoritative-absence", "inventory", "observe",
    { player: media.player, selection: media.selection, audioState: "absent", trackCount: 0 });
  const transfer = envelope(t, 5, 9, "prior-picture", "retained-picture", { media, row: "B7.v", proxyRow: "P12.v" });
  const earlier = declaredAppend(t, transfer, { logicalTracks: [["video", media.track]] });
  const next = { ...t.scope, generation: 1, seekId: "seek-new" };
  t.be(19, "AudioList", "current-authoritative-absence", "inventory", "observe",
    { scope: next, player: media.player, selection: media.selection, audioState: "absent", trackCount: 0 });
  if (retire) t.be(19, "B9", "detach-old-buffer", "buffer-retired", "end",
    { scope: next, ...earlier.visual, outcome: "success" });
  const { player, selection, item, track, trackType, buffer } = earlier.visual;
  const membership = { scope: next, player, selection, item, track, trackType, buffer };
  const retained = t.be(20, "B9", "still-selected-buffer", "buffer-attached", "end",
    { ...membership, outcome: "success", reason: "retained-page", predecessor: point(earlier.memberships[0]) });
  const range = t.b(20, "delivery-range", { ...membership, op: retained.op, snapshot: "current-seek-sample",
    phase: "retained", ranges: sample, targetPosition: target });
  if (remove) t.b(20.5, "delivery-range", { ...membership, op: "actual-removal",
    snapshot: "after-covered-seconds-removal", phase: "removed", ranges: [] });
  const cut = t.locate(21, "seek-retains-picture", "buffer-observed", retained, { scope: next, item, player, selection });
  t.close();
  return { ...t, earlier, retained, range, next, cut };
}

test("RC3 a seek can use a current exact retained range without new fetch, parse or append", () => {
  const t = retainedTape();
  assertTape(t.records);
  const result = replay(t.records, t.cut.cut, t.next);
  const current = result.items.find(value => value.scope.generation === t.next.generation && value.item === t.range.item);
  assert.ok(current);
  assert.equal(result.coverage, true);
  assert.equal(current.transfer.currentAttempt, null);
  assert.equal(current.transfer.acceptedBytes, null);
  assert.equal(current.page.state, "completed");
  const range = current.buffers.find(value => value.required === true);
  assert.deepEqual([range?.state, range?.buffer, range?.track, range?.snapshot, range?.ranges], [
    "completed", t.range.buffer, t.range.track, t.range.snapshot, [[2, 4]]
  ]);
  for (const row of [t.earlier.memberships[0], t.retained, t.range]) {
    assert.ok(range.evidence.some(value => value.owner === row.incarnation && value.sequence === row.sequence));
  }
  assert.ok(!["B7.v", "B8.v", "B12.v"].some(row =>
    result.rows[row].operations.some(operation => operation.scope.generation === t.next.generation)),
  "the old completed network and processing work does not become a new seek operation");
});

test("RC3 retained coverage rejects stale, evicted, empty and out-of-range current samples", () => {
  const t = retainedTape();
  const detached = retainedTape({ retire: true });
  const evicted = retainedTape({ remove: true });
  const empty = retainedTape({ sample: [] });
  const outside = retainedTape({ target: 1.99 });
  const endpoint = retainedTape({ target: 4 });
  for (const [name, records] of [
    ["no current membership", t.records.map(row => row === t.retained ? withNeutralObservation(row) : row)],
    ["no current sample", t.records.map(row => row === t.range ? withNeutralObservation(row) : row)],
    ["no current target", replace(t, t.range, { targetPosition: undefined, reason: "unobserved" })],
    ["wrong current logical track", replace(t, t.range, { track: "stale-track" })],
    ["wrong physical buffer", replace(t, t.range, { buffer: "abandoned-buffer" })],
    ["prior generation snapshot", replace(t, t.range, { scope: t.scope })],
    ["old ack relabelled against the retained operation", replace(t, t.range, { phase: "ack", targetPosition: undefined })],
    ["detachment", detached.records],
    ["sample covering target was superseded by an actual removal", evicted.records],
    ["observed empty", empty.records],
    ["outside first endpoint", outside.records],
    ["at excluded end", endpoint.records]
  ]) {
    assertTape(records);
    const result = replay(records, t.cut.cut, t.next);
    const current = result.items.find(value => value.scope.generation === t.next.generation && value.item === t.range.item);
    assert.equal(result.coverage, false, name);
    assert.ok(result.gaps.some(gap => gap.kind === "gap" &&
      (gap.item === t.range.item || gap.op === t.range.op || gap.reason === "missing-cut-witness")), name);
    assert.ok(!current?.buffers.some(value => value.state === "completed"), name);
    if (name === "observed empty") {
      assert.ok(current?.buffers.some(value => Array.isArray(value.ranges) && value.ranges.length === 0), name);
    }
  }
});

function progressiveTape({ retry = false, quota = false } = {}) {
  const t = tape();
  const media = { ...currentMedia, stream: "main", track: "picture-track" };
  const itemName = "progressive-picture";
  const inventory = t.be(2, "AudioList", "picture-sound-inventory", "inventory", "observe",
    { player: media.player, selection: media.selection, trackCount: 0, audioState: "absent" });
  if (retry) {
    const cancelled = { ...bPath, request: "cancelled-r", wire: "cancelled-wire", direction: "up", traffic: "media",
      ...media, item: itemName, attempt: 0 };
    t.be(3, "Drain", "old-media", "request-dispatch", "dispatch", cancelled);
    t.be(3, "B7.v", "old-load", "fragment", "begin", { ...cancelled, direction: "down" });
    t.be(4, "HlsCancel", "old-load", "loader-cancel", "discard",
      { ...cancelled, direction: "down", outcome: "cancelled", reason: "replaced" });
  }
  const attempt = retry ? 1 : 0;
  const transfer = envelope(t, 5, 9, "current-load", itemName, { media, row: "B7.v", proxyRow: "P12.v",
    request: "current-r", wire: "current-wire", attempt });
  const append = declaredAppend(t, transfer, { logicalTracks: [["video", media.track]], progressive: true, quota });
  const cut = t.locate(18, "progressive-buffer", "buffer-observed", append.ack,
    { item: itemName, player: media.player, selection: media.selection });
  t.close();
  return { ...t, ...append, transfer, inventory, cut };
}

test("RC17 queue-before-buffer and same-operation sparse results prove the actual execution", () => {
  for (const [retry, quota] of [[false, false], [true, false], [true, true]]) {
    const t = progressiveTape({ retry, quota });
    assertTape(t.records);
    assert.equal(t.queued.buffer, undefined);
    assert.equal(t.queued.attempt, undefined);
    assert.ok(t.queued.sequence < t.created.sequence);
    assert.equal(t.result.wire, undefined);
    assert.equal(t.result.predecessor, undefined);
    assert.equal(t.ack.wire, undefined);
    assert.equal(t.ack.predecessor, undefined);
    const result = replay(t.records, t.cut.cut);
    const current = item(result, t.media.item);
    assert.equal(result.coverage, true);
    assert.equal(current.transfer.currentAttempt?.op, t.transfer.dispatch.op);
    assert.equal(current.page.state, "completed");
    assert.deepEqual(current.buffers.filter(value => value.required === true).map(value =>
      [value.buffer, value.track, value.state]), [[t.visual.buffer, t.visual.track, "completed"]]);
    const attempts = result.rows["B12.v"].operations.filter(value => value.op === t.ack.op);
    assert.ok(!attempts.some(value => value.attempt === undefined), "the first queue is not a phantom execution");
    const actual = attempts.find(value => value.attempt === t.ack.attempt);
    assert.equal(actual?.state, "completed");
    assert.ok(attempts.some(value => value.evidence.some(entry => entry.sequence === t.queued.sequence)),
      "the same operation keeps its actual pre-creation queue observation");
    if (quota) assert.equal(attempts.find(value => value.attempt === 0)?.outcome, "failed");
  }
});

test("RC17 sparse completion does not inherit proof from another operation or attempt", () => {
  const t = progressiveTape({ retry: true, quota: true });
  for (const [name, old, patch] of [
    ["different parse operation", t.result, { op: "old-parse" }],
    ["earlier dispatch with a different operation", t.parse, { op: "old-parse-dispatch" }],
    ["different parse attempt", t.result, { attempt: 0 }],
    ["different chunk", t.result, { chunk: "old-parse-chunk" }],
    ["earlier parse missing the current request relation", t.parse, { request: undefined, wire: undefined, predecessor: undefined }],
    ["different append operation", t.ack, { op: "old-append" }],
    ["stale quota attempt completion", t.ack, { attempt: 0 }],
    ["old selection's callback", t.ack, { selection: "old-group-slot-zero" }]
  ]) {
    const records = replace(t, old, patch);
    assertTape(records);
    const result = replay(records, t.cut.cut);
    const current = item(result, t.media.item);
    assert.equal(current.transfer.acceptedBytes, 17, name);
    assert.equal(result.coverage, false, name);
    assert.notEqual(current.page.state, "completed", name);
    assert.ok(!current.buffers.some(value => value.buffer === undefined && value.required === true), name);
  }
});

test("RC6 empty pending audio inventory cannot be substituted for known audio absence", () => {
  const t = progressiveTape();
  const valid = replay(t.records, t.cut.cut);
  const picture = item(valid, t.media.item);
  assert.equal(valid.coverage, true);
  assert.ok(!picture.buffers.some(value => value.trackType === "audio" && value.required !== false));
  const pending = replace(t, t.inventory, { audioState: "unknown", trackCount: undefined, reason: "audio-unknown" });
  const missing = t.records.map(row => row === t.inventory ? withNeutralObservation(row) : row);
  for (const rows of [pending, missing]) {
    assertTape(rows);
    const result = replay(rows, t.cut.cut);
    assert.equal(result.coverage, false);
    assert.ok(result.gaps.some(gap => gap.kind === "gap" &&
      (gap.reason === "audio-unknown" || gap.row === "AudioList" || gap.item === t.media.item)));
    assert.equal(item(result, t.media.item).transfer.acceptedBytes, 17,
      "unknown audio leaves proof open, but does not undo proven physical delivery");
  }
});

test("RC2 current MAIN clock identity is distinct from the waiting audio selection", () => {
  for (const part of [undefined, 0]) {
    const t = tape();
    const audio = envelope(t, 2, 4, "actual-audio", "waiting-audio",
      { media: { ...currentMedia, selection: "audio-group-b-slot-zero", part } });
    t.be(5, "AudioList", "separate-audio", "inventory", "observe", {
      player: audio.info.player, selection: audio.info.selection, audioState: "separate", trackCount: 1
    });
    const main = { ...audio.info, selection: "current-main-level", stream: "main", track: "main-picture",
      item: "actual-main-fragment", chunk: part === undefined ? "whole-main-fragment" : "main-part-zero" };
    t.be(5, "Quality", "applied-main-selection", "picture-quality", "end",
      { player: main.player, selection: main.selection, change: "current-quality-intent", outcome: "success" });
    const wait = t.be(6, "AudioClock", "waiting-clock", "missing-picture-clock", "block",
      { ...audio.info, reason: "clock-pending" });
    const available = mainClock(t, 7, "available-main-clock", main);
    const waiting = t.locate(8, "available-not-taken", "page-blocked", wait, { item: audio.info.item });
    const take = t.be(9, "AudioClock", wait.op, "clock-consumed", "release",
      { ...audio.info, predecessor: point(available) });
    t.be(9, "AudioClock", take.op, "clock-consumed", "end",
      { ...audio.info, predecessor: point(take), outcome: "success" });
    const parse = t.be(10, "B8.a", "audio-after-exact-clock", "parse-dispatch", "dispatch",
      { ...audio.info, chunk: "audio-chunk", predecessor: point(take) });
    const done = t.be(11, "B8.a", parse.op, "parse-result", "end",
      { ...audio.info, chunk: parse.chunk, outcome: "success" });
    const consumed = t.locate(12, "taken-clock", "parsed", done, { item: audio.info.item });
    t.close();
    assertTape(t.records);
    const early = item(replay(t.records, waiting.cut), audio.info.item);
    assert.equal(early.page.state, "blocked");
    assert.equal(early.page.reason, "clock-pending");
    const valid = item(replay(t.records, consumed.cut), audio.info.item);
    assert.notEqual(valid.page.reason, "clock-pending");
    assert.ok(valid.page.predecessors.some(value => value.owner === t.bOwner && value.sequence === available.sequence));
    for (const patch of [{ selection: "old-main-level" }, { player: "obsolete-hls-owner" },
      { part: part === undefined ? 0 : 1 }, { scope: { ...t.scope, generation: 1 } }]) {
      const records = replace(t, available, patch);
      assertTape(records);
      const invalid = item(replay(records, consumed.cut), audio.info.item);
      assert.equal(invalid.page.state, "blocked");
      assert.equal(invalid.page.reason, "clock-pending");
      assert.ok(!invalid.page.predecessors.some(value => value.sequence === available.sequence));
    }
  }
});

test("RC17 actual demand release and disposition cannot be inferred from a loader or generic report", () => {
  const t = tape();
  const coords = { ...currentMedia, item: "current-demanded-audio", request: "current-demand-r", attempt: 1 };
  t.be(2, "B7.a", "current-loader", "fragment", "begin", coords);
  const unrelated = t.be(3, "Demand", "generic-report-demand", "demand-snapshot", "observe", { reason: "unobserved" });
  const before = t.be(4, "B4.alloc", "position-before-release", "position", "end", { value: 0, outcome: "success" });
  const early = t.locate(4, "before-demand-release", "allocation-ready", before);
  const release = t.be(5, "Demand", "current-ledger-request", "demand-release", "release", coords);
  const afterRelease = t.be(6, "B4.alloc", "position-after-release", "position", "end", { value: 0, outcome: "success" });
  const active = t.locate(6, "after-demand-release", "allocation-ready", afterRelease);
  const disposition = t.be(7, "Demand", release.op, "demand-release", "end",
    { ...coords, outcome: "success", predecessor: point(release) });
  const closed = t.locate(8, "ledger-terminal", "terminal", disposition, { item: coords.item });
  t.close();
  assertTape(t.records);
  const earlyDemand = item(replay(t.records, early.cut), coords.item).demand;
  assert.ok(!["active", "completed"].includes(earlyDemand.state));
  assert.ok(!earlyDemand.evidence.some(value => value.sequence === unrelated.sequence));
  const precise = item(replay(t.records, active.cut), coords.item).demand;
  assert.equal(precise.state, "active");
  assert.ok(precise.evidence.some(value => value.sequence === release.sequence));
  const current = item(replay(t.records, closed.cut), coords.item).demand;
  assert.equal(current.state, "completed");
  assert.ok(current.evidence.some(value => value.sequence === disposition.sequence));
  for (const patch of [{ attempt: 0 }, { request: "other-demand-r" }]) {
    const records = replace(t, disposition, patch);
    assertTape(records);
    const retry = item(replay(records, closed.cut), coords.item).demand;
    assert.notEqual(retry.state, "completed");
    assert.ok(!retry.evidence.some(value => value.sequence === disposition.sequence));
  }
});

test("RC2 an old audio group's slot zero cannot satisfy the current selection on the same buffer", () => {
  const t = tape();
  const media = { ...currentMedia, selection: "real-group-b", track: "audio-slot-zero" };
  t.be(2, "AudioChange", "applied-old-a", "soundtrack", "end", {
    player: media.player, selection: "real-group-a", track: media.track, stream: "alt-audio",
    change: "apply-a", outcome: "success"
  });
  t.be(3, "AudioChange", "applied-current-b", "soundtrack", "end", {
    player: media.player, selection: media.selection, track: media.track, stream: "alt-audio",
    change: "apply-b", outcome: "success"
  });
  t.be(4, "AudioList", "actual-audio-group", "inventory", "observe",
    { player: media.player, selection: media.selection, audioState: "separate", trackCount: 1 });
  const wire = envelope(t, 5, 9, "current-audio-group", "audio-group-b-body", { media });
  const append = declaredAppend(t, wire, { physicalType: "audio", logicalTracks: [["audio", media.track]] });
  const cut = t.locate(18, "same-slot-current-group", "buffer-observed", append.ack,
    { item: wire.info.item, player: media.player, selection: media.selection });
  t.close();
  assertTape(t.records);
  const valid = item(replay(t.records, cut.cut), wire.info.item);
  assert.ok(valid.buffers.some(value => value.buffer === append.visual.buffer && value.track === media.track &&
    value.selection === media.selection && value.state === "completed"));
  const late = replace(t, append.ack, { selection: "real-group-a" });
  assertTape(late);
  const result = replay(late, cut.cut);
  const current = item(result, wire.info.item);
  assert.equal(current.transfer.acceptedBytes, 17);
  assert.equal(result.coverage, false);
  assert.notEqual(current.page.state, "completed");
  assert.ok(!current.buffers.some(value => value.selection === media.selection && value.state === "completed"));
});

function pairedReport({ scoped = true, consumer = common.consumer, adoption = {}, demand = {} } = {}) {
  const t = tape();
  const reportWire = { wire: "report-wire", direction: "up", traffic: "report" };
  const proxy = { ...pPath, ...reportWire, consumer, scope: scoped ? { ...t.scope, consumer } : undefined };
  const capture = t.be(2, "C2", "browser-report", "report-capture", "begin");
  const published = t.be(3, "C2", capture.op, "report-published", "end", { outcome: "success", reportMode: "full" });
  t.be(4, "C2", capture.op, "replica-wire", "end", {
    ...bPath, ...reportWire, sizeBytes: 71, reportMode: "full", predecessor: point(published)
  });
  t.p(8000, "stream", { phase: "begin" });
  const receipt = t.pe(8001, "C2", "proxy-report", "replica-wire", "receive", { ...proxy, sizeBytes: 71 });
  const disposition = t.pe(8002, "C2", receipt.op, "report-adopted", "end", {
    ...proxy, predecessor: point(receipt), outcome: "success", ...adoption
  });
  t.pe(8003, "Demand", receipt.op, "demand-snapshot", "end", {
    ...proxy, predecessor: point(disposition), outcome: "success", ...demand
  });
  const body = envelope(t, 5, 9, "later-native-body", "media-prefix-anchor", { independent: true });
  const cut = t.locate(10, "current-report", "body-accepted", body.admission);
  t.close();
  assertTape(t.records);
  const result = replay(t.records, cut.cut);
  assert.equal(result.physical.prefixes.find(prefix => prefix.owner === t.pOwner)?.through, body.done.sequence);
  const report = result.rows.C2.reports[0];
  assert.equal(report?.disposition, "sent");
  return [report.adoption.state, report.demand.state];
}

for (const [coordinate, options, expected] of [
  ["adoption operation", { adoption: { op: "other-report-operation" } }, ["unknown", "unknown"]],
  ["adoption wire", { adoption: { wire: "other-report-wire" } }, ["unknown", "unknown"]],
  ["adoption lane", { adoption: { lane: "other-report-lane" } }, ["unknown", "unknown"]],
  ["adoption association", { adoption: { association: "other-association" } }, ["unknown", "unknown"]],
  ["Demand lane", { demand: { lane: "other-demand-lane" } }, ["completed", "unknown"]]
]) {
  test(`R5.6 exact report pairing rejects the wrong ${coordinate} even with a matching scope`, () => {
    for (const scoped of [false, true]) {
      assert.deepEqual(pairedReport({ scoped }), ["completed", "completed"], `exact relation, scoped=${scoped}`);
      assert.deepEqual(pairedReport({ scoped, ...options }), expected, `wrong ${coordinate}, scoped=${scoped}`);
    }
  });
}

test("R5.6 the same report wire does not prove adoption by a different authenticated consumer", () => {
  for (const scoped of [false, true]) {
    assert.deepEqual(pairedReport({ scoped }), ["completed", "completed"]);
    assert.deepEqual(pairedReport({ scoped, consumer: "independently-authenticated-other-viewer" }), ["unknown", "unknown"]);
  }
});

test("R5.4 a completed picture cut still requires the explicitly released separate audio item", () => {
  const t = tape();
  const picture = { ...currentMedia, stream: "main", track: "picture-track" };
  const soundSelection = "required-audio-group";
  t.be(2, "AudioList", "actual-inventory", "inventory", "end",
    { player: picture.player, selection: soundSelection, audioState: "separate", trackCount: 1, outcome: "success" });
  const transfer = envelope(t, 5, 9, "picture-wire", "finished-picture", { media: picture, row: "B7.v", proxyRow: "P12.v" });
  const append = declaredAppend(t, transfer, { logicalTracks: [["video", picture.track]] });
  const audio = { ...currentMedia, selection: soundSelection, item: "required-sound",
    buffer: "current-separate-audio", trackType: "audio", request: "still-pending-audio-request", attempt: 0 };
  const release = t.be(17.5, "Demand", "required-sound-ledger", "demand-release", "release", audio);
  const cut = t.locate(18, "picture-buffer-cut", "buffer-observed", append.ack,
    { item: transfer.info.item, player: picture.player, selection: picture.selection });
  t.close();
  assertTape(t.records);
  const result = replay(t.records, cut.cut);
  assert.equal(item(result, transfer.info.item).page.state, "completed");
  assert.equal(item(result, audio.item).demand.state, "active");
  assert.ok(result.gaps.some(gap => gap.reason === "missing-row-evidence" && gap.kind === "gap" &&
    gap.item === audio.item && gap.evidence.some(value => value.sequence === release.sequence)),
    "the separate selected audio must have its own named gap");
  assert.equal(result.coverage, false);
});

test("R5.2 replacing a same-slot audio selection removes the observed old group from current items", () => {
  const t = tape();
  const old = { ...currentMedia, selection: "applied-a", track: "same-slot" };
  const current = { ...old, selection: "applied-b" };
  t.be(2, "AudioChange", "choose-old-group", "soundtrack", "end",
    { player: old.player, selection: old.selection, track: old.track, stream: "alt-audio", change: "choose-a", outcome: "success" });
  const previous = envelope(t, 3, 5, "old-delivered", "observed-old-audio",
    { media: old, request: "old-request", wire: "old-wire" });
  const oldCut = t.locate(5.5, "old-group-before-switch", "body-accepted", previous.admission);
  t.be(6, "AudioChange", "choose-new-group", "soundtrack", "end", {
    player: current.player, selection: current.selection, track: current.track, stream: "alt-audio", change: "choose-b", outcome: "success"
  });
  const delivery = envelope(t, 8, 10, "new-delivered", "observed-current-audio",
    { media: current, request: "new-request", wire: "new-wire", remoteAt: 90010 });
  const newCut = t.locate(11, "new-group-after-switch", "body-accepted", delivery.admission);
  t.close();
  assertTape(t.records);
  assert.equal(item(replay(t.records, oldCut.cut), previous.info.item).transfer.acceptedBytes, 17);
  const result = replay(t.records, newCut.cut);
  assert.equal(item(result, delivery.info.item).transfer.acceptedBytes, 17);
  assert.ok(!result.items.some(value => value.item === previous.info.item), "old group is not a current item");
});

test("R5.3 one MAIN transfer and physical append prove both separately emitted muxed logical memberships", () => {
  const t = muxedTape({ nativeMain: true });
  assertTape(t.records);
  const project = records => item(replay(records, t.cut.cut), t.media.item);
  const av = project(t.records);
  assert.equal(t.dispatch.stream, "main", "the physical append must keep the stream the owner observed");
  assert.deepEqual([av.transfer.attempts.length, av.transfer.acceptedBytes], [1, 17]);
  assert.deepEqual(av.buffers.filter(buffer => buffer.required).map(buffer =>
    [buffer.trackType, buffer.track, buffer.buffer, buffer.state, buffer.ranges]).sort(), [
    ["audio", "logical-sound", t.visual.buffer, "completed", [[2, 4]]],
    ["video", "logical-picture", t.visual.buffer, "completed", [[2, 4]]]
  ]);
  const sound = t.memberships.find(row => row.trackType === "audio");
  const missing = replace(t, sound, withNeutralObservation(sound));
  assertTape(missing);
  const result = replay(missing, t.cut.cut);
  const partial = item(result, t.media.item);
  assert.equal(result.coverage, false);
  assert.equal(partial.transfer.acceptedBytes, 17);
  assert.ok(partial.buffers.some(buffer => buffer.trackType === "video" && buffer.state === "completed"));
  assert.ok(!partial.buffers.some(buffer => buffer.trackType === "audio" && buffer.state === "completed"));
});

test("R5.4 request-owned ledger rows do not need the HLS item's owner coordinates", () => {
  const t = tape();
  const info = { ...currentMedia, item: "retried-audio" };
  const stale = { request: "previous-request", attempt: 0 };
  const live = { request: "current-request", attempt: 1 };
  t.be(2, "B7.a", "previous-loader", "fragment", "begin", { ...info, ...stale });
  t.be(3, "HlsCancel", "previous-loader", "loader-cancel", "discard",
    { ...info, ...stale, outcome: "cancelled", reason: "replaced" });
  const cancelled = t.be(4, "Demand", "previous-ledger", "demand-release", "release", stale);
  t.be(5, "Demand", cancelled.op, "demand-release", "discard", { ...stale, outcome: "cancelled", reason: "aborted" });
  t.be(6, "B7.a", "current-loader", "fragment", "begin", { ...info, ...live, wire: "current-native-wire" });
  const pending = t.be(7, "B4.alloc", "before-ledger", "position", "end", { value: 0, outcome: "success" });
  const early = t.locate(7, "before-current-release", "allocation-ready", pending);
  const release = t.be(8, "Demand", "current-ledger", "demand-release", "release", live);
  const activePosition = t.be(9, "B4.alloc", "after-ledger", "position", "end", { value: 0, outcome: "success" });
  const active = t.locate(9, "after-current-release", "allocation-ready", activePosition);
  const terminal = t.be(10, "Demand", release.op, "demand-release", "end", { ...live, outcome: "success" });
  const closedPosition = t.be(11, "B4.alloc", "after-current-disposition", "position", "end", { value: 0, outcome: "success" });
  const closed = t.locate(11, "after-current-disposition", "allocation-ready", closedPosition);
  t.close();
  assertTape(t.records);
  const demandAt = (cut, rows = t.records) => item(replay(rows, cut.cut), info.item).demand;
  assert.ok(!["active", "completed"].includes(demandAt(early).state));
  const demand = demandAt(active);
  assert.equal(demand.state, "active");
  assert.ok(demand.evidence.some(value => value.sequence === release.sequence));
  assert.ok(!demand.evidence.some(value => value.sequence === cancelled.sequence || value.sequence === terminal.sequence));
  const complete = demandAt(closed);
  assert.equal(complete.state, "completed");
  assert.ok(complete.evidence.some(value => value.sequence === terminal.sequence));
  const wrongAttempt = replace(t, terminal, { attempt: stale.attempt });
  assertTape(wrongAttempt);
  assert.notEqual(demandAt(closed, wrongAttempt).state, "completed");
});

test("R5.5 an allocation cut can locate the adopted position terminal at media zero", () => {
  const t = tape();
  const begun = t.be(2, "B4.alloc", "adopt-position", "position", "begin");
  const premature = t.locate(2, "before-position-adoption", "allocation-ready", begun);
  const observed = t.be(3, "B4.alloc", begun.op, "position", "end", { value: 0, outcome: "success" });
  const ready = t.locate(4, "position-adopted", "allocation-ready", observed);
  t.close();
  assertTape(t.records);
  const result = replay(t.records, ready.cut);
  assert.ok(!result.gaps.some(gap => gap.reason === "missing-cut-witness"), "the position terminal is the exact witness");
  assertGap(replay(t.records, premature.cut), "missing-cut-witness");
  const wrongOperation = replace(t, observed, { op: "unrelated-position-op" });
  assertTape(wrongOperation);
  assertGap(replay(wrongOperation, ready.cut), "missing-cut-witness");
});

for (const retained of [false, true]) {
  test(`R5.1 ${retained ? "retained" : "new"} MAIN clock proves the dependency with independent audio coordinates`, () => {
    const t = tape();
    const main = envelope(t, 2, 4, "native-main", "current-main-item", {
      media: { ...currentMedia, stream: "main", selection: "main-quality", track: "main-video", sn: 3, part: 2, cc: 4 },
      request: "main-request", wire: "main-wire", row: "B7.v", proxyRow: "P12.v"
    });
    const receiveAudio = (begin, end) => envelope(t, begin, end, "native-sound", "current-audio-item", {
      media: { ...currentMedia, selection: "audio-group", sn: 8, part: 0, cc: 4 },
      request: "audio-request", wire: "audio-wire", remoteAt: 90010
    });
    const picture = { ...main.info, chunk: "main-chunk" };
    const cached = retained ? undefined : receiveAudio(5, 7);
    const wait = cached ? t.be(8, "AudioClock", "audio-clock-use", "missing-picture-clock", "block", {
      ...cached.info, reason: "clock-pending"
    }) : undefined;
    const startingAt = retained ? 5 : 9;
    const dispatch = t.be(startingAt, "B8.v", "main-native-parse", "parse-dispatch", "dispatch",
      { ...picture, predecessor: point(main.accepted), request: main.bw.request, wire: main.bw.wire });
    const parsed = t.be(startingAt + 1, "B8.v", dispatch.op, "parse-result", "end", { ...picture, outcome: "success" });
    const available = t.be(startingAt + 2, "AudioClock", "main-clock-available", "clock-available", "ready",
      { ...picture, predecessor: point(parsed) });
    const audio = cached ?? receiveAudio(8, 11);
    const sound = { ...audio.info, chunk: "audio-chunk" };
    const beforeTake = wait ? t.locate(12, "awaiting-audio-consume", "page-blocked", wait, { item: sound.item }) : undefined;
    const ready = retained ? t.be(13, "AudioClock", available.op, "clock-retained", "ready",
      { ...picture, predecessor: point(available) }) : available;
    const consume = t.be(14, "AudioClock", "audio-clock-use", "clock-consumed", "release", { ...sound, predecessor: point(ready) });
    t.be(15, "AudioClock", consume.op, "clock-consumed", "end", { ...sound, outcome: "success", predecessor: point(consume) });
    const audioParse = t.be(16, "B8.a", "actual-audio-parse", "parse-dispatch", "dispatch",
      { ...sound, request: audio.bw.request, wire: audio.bw.wire, predecessor: point(consume) });
    const result = t.be(17, "B8.a", audioParse.op, "parse-result", "end", { ...sound, outcome: "success" });
    const cut = t.locate(18, "actual-audio-parsed", "parsed", result, { item: sound.item });
    t.close();
    assertTape(t.records);
    if (beforeTake) {
      const waiting = item(replay(t.records, beforeTake.cut), sound.item);
      assert.deepEqual([waiting.page.state, waiting.page.reason], ["blocked", "clock-pending"]);
    }
    const used = item(replay(t.records, cut.cut), sound.item);
    assert.notEqual(used.page.reason, "clock-pending");
    assert.ok(used.page.predecessors.some(value => value.owner === t.bOwner && value.sequence === ready.sequence));
    const wrong = replace(t, ready, { item: "other-main-item", selection: "other-main-owner" });
    assertTape(wrong);
    const unproved = item(replay(wrong, cut.cut), sound.item);
    if (wait) assert.equal(unproved.page.reason, "clock-pending");
    assert.ok(!unproved.page.predecessors.some(value => value.sequence === ready.sequence));
  });
}

test("R5.9 timed HTTP EOF closes the one real envelope without leaving an open begin", () => {
  const t = tape();
  const startedAt = 90003.25;
  const endedAt = startedAt + 10;
  const httpOp = "actual-http-invocation";
  const first = envelope(t, 5, 9, "early-native", "earlier-prefix", {
    localHttp(tape, wire) {
      tape.pe(startedAt, "HTTP", httpOp, "in-process", "begin", { ...wire, startedAt });
    }
  });
  const opened = t.locate(10, "http-still-open", "body-accepted", first.admission);
  t.pe(endedAt, "HTTP", "actual-local-eof", "local-eof", "end", {
    ...first.pw, startedAt, endedAt, outcome: "success"
  });
  t.pe(endedAt, "HTTP", httpOp, "in-process", "end", { ...first.pw, outcome: "success" });
  const later = envelope(t, 11, 15, "late-native", "later-prefix", {
    request: "later-request", wire: "later-wire", remoteAt: 90020
  });
  const closed = t.locate(16, "http-really-closed", "body-accepted", later.admission);
  t.close();
  assertTape(t.records);
  const spans = result => result.intervals.spans.filter(interval =>
    interval.owner === t.pOwner && interval.group === "request-envelope" && interval.row === "HTTP");
  const totals = result => result.intervals.totals.find(total =>
    total.owner === t.pOwner && total.group === "request-envelope");
  const open = replay(t.records, opened.cut);
  assert.deepEqual(spans(open).map(span => [span.startAt, span.endAt, span.durationMs]), [[startedAt, null, null]]);
  assert.equal(totals(open)?.complete, false);
  const done = replay(t.records, closed.cut);
  assert.deepEqual(spans(done).map(span => [span.startAt, span.endAt, span.durationMs]), [[startedAt, endedAt, 10]]);
  assert.deepEqual([totals(done)?.sumMs, totals(done)?.unionMs, totals(done)?.complete], [10, 10, true]);
});

test("R5.1 same-coordinate MAIN readiness without its parse predecessor cannot release cached audio", () => {
  const t = audioTape();
  assertTape(t.records);
  const cut = "parse-done-append-queued";
  const valid = item(replay(t.records, cut), t.audio.info.item);
  assert.notEqual(valid.page.reason, "clock-pending");
  assert.ok(valid.page.predecessors.some(value => value.owner === t.bOwner && value.sequence === t.available.sequence));
  const legacy = audioTape({ legacyClock: true });
  assertTape(legacy.records);
  const invalid = item(replay(legacy.records, cut), legacy.audio.info.item);
  assert.deepEqual([invalid.page.state, invalid.page.reason], ["blocked", "clock-pending"]);
  assert.ok(!invalid.page.predecessors.some(value => value.owner === t.bOwner && value.sequence === legacy.available.sequence));
  assert.equal(invalid.transfer.acceptedBytes, 17, "missing MAIN proof does not undo physical audio delivery");
});

test("R5.5 a standalone position observation cannot certify allocation readiness", () => {
  const t = tape();
  const generic = t.be(2, "B4.alloc", "unconsumed-position", "position", "observe", { value: 0 });
  const early = t.locate(3, "position-only-observed", "allocation-ready", generic);
  const adopted = t.be(4, "B4.alloc", generic.op, "position", "end", { value: 0, outcome: "success" });
  const ready = t.locate(5, "position-really-adopted", "allocation-ready", adopted);
  t.close();
  assertTape(t.records);
  assert.ok(!replay(t.records, ready.cut).gaps.some(gap => gap.reason === "missing-cut-witness"));
  assertGap(replay(t.records, early.cut), "missing-cut-witness");
});

for (const [status, phase, outcome, reason] of [
  [202, "end", "failed", "retryable-response"],
  [503, "end", "failed", "retryable-response"],
  [undefined, "discard", "cancelled", "aborted"]
]) {
  test(`R5.9 timed HTTP EOF and consistent enclosing ${status ?? "socket discard"} close exactly one measured envelope`, () => {
      const t = tape();
      const startedAt = 90003.25;
      const endedAt = startedAt + 10;
      const httpOp = "actual-http-invocation";
      const request = "closed-local-request";
      t.p(90000, "stream", { phase: "begin" });
      t.pe(startedAt, "HTTP", httpOp, "direct-http", "begin", { request, startedAt });
      const first = envelope(t, 5, 9, "early-native", "earlier-prefix", { remoteAt: 90004 });
      const opened = t.locate(10, "failed-http-still-open", "body-accepted", first.admission);
      const details = { request, ...(status === undefined ? {} : { status }), outcome, reason };
      const eof = t.pe(endedAt, "HTTP", "actual-local-eof", "local-eof", "end", { ...details, startedAt, endedAt });
      const terminal = t.pe(endedAt, "HTTP", httpOp, "direct-http", phase, details);
      const later = envelope(t, 11, 15, "later-native", "later-prefix", {
        request: "later-request", wire: "later-wire", remoteAt: 90020
      });
      const closed = t.locate(16, "failed-http-really-closed", "body-accepted", later.admission);
      t.close();
      assertTape(t.records);
      const spans = result => result.intervals.spans.filter(span =>
        span.owner === t.pOwner && span.row === "HTTP" && span.group === "request-envelope");
      const totals = result => result.intervals.totals.find(total =>
        total.owner === t.pOwner && total.group === "request-envelope");
      const open = replay(t.records, opened.cut);
      assert.deepEqual(spans(open).map(span => [span.startAt, span.endAt, span.durationMs]), [[startedAt, null, null]]);
      assert.equal(totals(open)?.complete, false);
      const missing = replace(t, terminal, { op: "unrelated-invocation", request: "other-request" });
      const contrary = replace(t, terminal, { outcome: outcome === "failed" ? "cancelled" : "failed" });
      for (const records of [missing, contrary]) {
        assertTape(records);
        assert.equal(totals(replay(records, closed.cut))?.complete, false,
          "a timed EOF alone does not fill an independent missing or contradictory terminal");
      }
      const done = replay(t.records, closed.cut);
      assert.equal(done.rows.HTTP.operations.find(operation => operation.op === eof.op)?.outcome, outcome);
      assert.equal(done.rows.HTTP.operations.find(operation => operation.op === terminal.op)?.outcome, outcome);
      assert.deepEqual(spans(done).map(span => [span.startAt, span.endAt, span.durationMs]), [[startedAt, endedAt, 10]]);
      assert.deepEqual([totals(done)?.sumMs, totals(done)?.unionMs, totals(done)?.complete], [10, 10, true]);
    });
}

test("RC6 actual separate audio inventory belongs to the audio selection, not the MAIN cut selection", () => {
  const t = tape();
  const picture = { ...currentMedia, stream: "main", selection: "current-picture-selection", track: "picture-track" };
  const sound = { ...currentMedia, selection: "current-sound-selection", track: "separate-audio-track" };
  const inventory = t.be(2, "AudioList", "owned-audio-inventory", "inventory", "end",
    { player: sound.player, selection: sound.selection, audioState: "separate", trackCount: 1, outcome: "success" });
  const videoTransfer = envelope(t, 3, 5, "picture-native", "current-picture",
    { media: picture, row: "B7.v", proxyRow: "P12.v" });
  const pictureBuffer = declaredAppend(t, videoTransfer, { at: 6, logicalTracks: [["video", picture.track]] });
  const cutFields = { item: videoTransfer.info.item, player: picture.player, selection: picture.selection };
  const pictureOnly = t.locate(12, "picture-before-sound-request", "buffer-observed", pictureBuffer.ack, cutFields);
  const audioTransfer = envelope(t, 13, 15, "sound-native", "current-sound",
    { media: sound, request: "sound-request", wire: "sound-wire", remoteAt: 90010, attempt: 0 });
  t.be(16, "Demand", "sound-release", "demand-release", "release",
    { request: audioTransfer.bw.request, attempt: 0 });
  const audioBuffer = declaredAppend(t, audioTransfer, {
    at: 17, physicalType: "audio", logicalTracks: [["audio", sound.track]],
    physicalBuffer: "physical-audio-buffer", suffix: "-audio"
  });
  const complete = t.locate(23, "picture-with-sound-range", "buffer-observed", pictureBuffer.ack, cutFields);
  t.close();
  assertTape(t.records);
  const videoCompleted = result => item(result, videoTransfer.info.item).buffers
    .some(buffer => buffer.trackType === "video" && buffer.state === "completed");
  const audioCompleted = result => item(result, audioTransfer.info.item).buffers
    .some(buffer => buffer.required && buffer.trackType === "audio" && buffer.state === "completed");
  const alone = replay(t.records, pictureOnly.cut);
  assert.equal(videoCompleted(alone), true);
  assert.equal(alone.coverage, false, "picture alone cannot fulfill separate sound");
  assert.ok(alone.gaps.some(gap => gap.kind === "gap" &&
    gap.evidence.some(value => value.owner === t.bOwner && value.sequence === inventory.sequence)),
  "the missing separate sound obligation cites the current owner's real inventory");
  const both = replay(t.records, complete.cut);
  assert.equal(videoCompleted(both), true);
  assert.equal(audioCompleted(both), true);
  assert.equal(both.coverage, true);
  const wrongAudioRange = replace(t, audioBuffer.range, { selection: "replaced-sound-selection" });
  assertTape(wrongAudioRange);
  const stale = replay(wrongAudioRange, complete.cut);
  assert.equal(videoCompleted(stale), true);
  assert.equal(audioCompleted(stale), false);
  assertGap(stale, "missing-row-evidence", { item: audioTransfer.info.item });
});

for (const native of [false, true]) {
  test(`R7 an exact ${native ? "native" : "direct"} allocation refusal ends delivery before any media item exists`, () => {
    const t = tape();
    const request = 0;
    const physical = native ? { attempt: 1, wire: "allocated-wire", ...bPath } : {};
    const dispatch = t.be(2, "B1", "allocation-op", "allocation", "dispatch", { request, ...physical });
    const received = t.be(3, "B1", dispatch.op, "allocation", "receive", { request, ...physical });
    const refused = t.be(3, "B1", dispatch.op, "allocation", "end", { request, ...physical, outcome: "refused", reason: "terminal-response" });
    const cut = t.locate(4, "allocation-refused", "terminal", refused, { request });
    t.close();
    assertTape(t.records);

    const invalid = [
      ["missing terminal", t.records.map(row => row === refused ? withNeutralObservation(row) : row)],
      ["missing receipt", t.records.map(row => row === received ? withNeutralObservation(row) : row)],
      ["receipt for another request", replace(t, received, { request: 1 })],
      ["dispatch for a different operation", replace(t, dispatch, { op: "another-dispatch" })],
      ["terminal for another request", replace(t, refused, { request: 1 })],
      ["terminal for another operation", replace(t, refused, { op: "another-terminal" })],
      ["terminal for another generation", replace(t, refused, { scope: { ...t.scope, generation: 1 } })],
      ["terminal for a different allocation kind", replace(t, refused, { kind: "output-reused" })],
      ["retryable response", replace(t, refused, { reason: "retryable-response" })],
      ["ordinary failure", replace(t, refused, { outcome: "failed", reason: "failed" })],
      ["success", replace(t, refused, { outcome: "success", reason: undefined })],
      ["locator names a different request", replace(t, cut, { request: 1 })],
      ["locator omits the request", replace(t, cut, { request: undefined })],
      ["refusal after the cut", t.records.map(row => row === refused ? swapBrowserObservation(row, cut) :
        row === cut ? swapBrowserObservation(row, refused) : row)]
    ];
    if (native) {
      for (const edge of [dispatch, received, refused]) {
        for (const [key, value] of Object.entries({ attempt: 2, wire: "unrelated-wire", association: "other-association", lane: "other-lane" })) {
          invalid.push([`${edge.phase} disagrees on ${key}`, replace(t, edge, { [key]: value })]);
        }
      }
    }
    for (const [, records] of invalid) assertTape(records);

    const result = replay(t.records, cut.cut);
    assert.equal(result.coverage, true, "a witnessed refusal can close coverage without claiming media success");
    assert.deepEqual(Object.keys(result.rows).sort(), [...ROWS].sort());
    assert.deepEqual(result.items, [], "no media item or buffer was selected by the refused allocation");
    const current = result.rows.B1.operations.filter(value => value.relation === "current" && value.op === dispatch.op);
    assert.equal(current.length, 1);
    const [allocation] = current;
    assert.deepEqual([allocation.request, allocation.state, allocation.outcome, allocation.reason],
      [request, "failed", "refused", "terminal-response"]);
    assert.equal(allocation.attempt, physical.attempt);
    assert.equal(allocation.wire, physical.wire);
    assert.ok(allocation.evidence.some(value => value.owner === refused.incarnation && value.sequence === refused.sequence));

    for (const [property, records] of invalid) {
      const unproved = replay(records, cut.cut);
      assert.equal(unproved.coverage, false, property);
      assert.ok(unproved.gaps.some(gap => gap.kind === "gap"), property);
      assert.deepEqual(unproved.items, [], property);
    }
    const wrongOrigin = replace(t, cut, { originAt: 2 });
    assertTape(wrongOrigin);
    assertGap(replay(wrongOrigin, cut.cut), "unverified-origin");
  });
}

function withoutObservation(t, target) {
  return t.records.map(row => row === target ? withNeutralObservation(row) : row);
}

function underScope(t, scope, originAt) {
  const scopedEdge = write => (at, row, op, kind, phase, fields) => write(at, row, op, kind, phase, { ...fields, scope });
  return { ...t, scope, be: scopedEdge(t.be), pe: scopedEdge(t.pe),
    locate: (at, cut, kind, witness, fields) => t.locate(at, cut, kind, witness, { ...fields, scope, originAt }) };
}

function laterBrowserScope(t, how) {
  if (how === "retry") {
    const scope = { ...t.scope, revision: 2, generation: 1, seekId: "new-revision-seek" };
    t.b(5, "action", { page: scope.page, action: scope.action, revision: scope.revision,
      originAt: t.input.originAt, kind: "retry", phase: "revise" });
    return underScope(t, scope, t.input.originAt);
  }
  const scope = { ...t.scope, action: "current-seek", revision: 0, generation: 1, seekId: "new-seek" };
  t.b(5, "input", { page: scope.page, input: "new-seek-input", kind: "seek", phase: "begin", originAt: 5 });
  t.b(5, "action", { page: scope.page, action: scope.action, revision: scope.revision, kind: "seek",
    originAt: 5, phase: "begin" });
  t.b(5, "identity", { page: scope.page, action: scope.action, revision: scope.revision, input: "new-seek-input" });
  return underScope(t, scope, 5);
}

function lifetimeTape(how, retired = false) {
  const t = tape();
  const native = { player: "same-player", selection: "same-selection", buffer: "same-native-buffer", trackType: "video" };
  const created = t.be(2, "B9", "initial-creation", "buffer-created", "end", { ...native, outcome: "success" });
  if (retired) t.be(3, "B9", "already-retired", "buffer-retired", "end", { ...native, outcome: "success" });
  const current = laterBrowserScope(t, how);
  const attached = current.be(6, "B9", "attachment-to-current-media", "buffer-attached", "end",
    { ...native, item: "current-media", stream: "main", track: "picture-track", outcome: "success", predecessor: point(created) });
  const position = current.be(7, "B4.alloc", "current-position-ready", "position", "end", { value: 0, outcome: "success" });
  const cut = current.locate(8, "current-native-lifetime", "allocation-ready", position);
  t.close();
  return { ...t, scope: current.scope, created, attached, cut };
}

for (const how of ["retry", "seek"]) {
  test(`a witnessed native SourceBuffer lifetime crosses a ${how} without crediting retained bytes`, () => {
      const t = lifetimeTape(how);
      const retired = lifetimeTape(how, true);
      for (const [name, records] of [
        ["foreign browser", replace(t, t.attached, { predecessor: { ...point(t.created), owner: "other-browser" } })],
        ["foreign consumer", replace(t, t.created, { scope: { ...t.created.scope, consumer: "other-consumer" } })],
        ["foreign player", replace(t, t.created, { player: "other-player" })],
        ["foreign selection", replace(t, t.created, { selection: "other-selection" })],
        ["different physical buffer", replace(t, t.created, { buffer: "other-buffer" })],
        ["different physical buffer type", replace(t, t.created, { trackType: "audio" })],
        ["removed creation observation", withoutObservation(t, t.created)],
        ["witnessed prior retirement", retired.records]
      ]) {
        assertTape(records);
        const result = replay(records, t.cut.cut, t.scope);
        assertGap(result, "missing-predecessor", { op: t.attached.op });
        assert.equal(result.rows.B9.operations.find(value => value.op === t.attached.op)?.predecessors.length, 0, name);
      }
      assertTape(t.records);
      const result = replay(t.records, t.cut.cut, t.scope);
      assert.equal(result.coverage, true, `${how}: the exact live buffer's earlier creation is not a missing predecessor`);
      const attached = result.rows.B9.operations.find(value => value.op === t.attached.op);
      assert.deepEqual(attached.predecessors, [ref(t.created)]);
      const current = item(result, t.attached.item);
      assert.notEqual(current.transfer.state, "held");
      assert.equal(current.transfer.acceptedBytes, null);
      assert.ok(!current.buffers.some(value => value.state === "completed"));
    });
}

function seekPastRetentionTape() {
  const t = tape();
  const picture = { ...currentMedia, stream: "main", track: "picture-track" };
  const physical = { player: picture.player, selection: picture.selection,
    track: picture.track, trackType: "video", buffer: "old-live-buffer", item: "historical-media" };
  const created = t.be(2, "B9", "create-historical-buffer", "buffer-created", "end",
    { player: physical.player, selection: physical.selection, trackType: physical.trackType, buffer: physical.buffer,
      outcome: "success" });
  const prior = t.be(3, "B9", "attach-historical-item", "buffer-attached", "end",
    { ...physical, stream: "main", outcome: "success", predecessor: point(created) });
  const current = laterBrowserScope(t, "seek");
  current.be(6, "AudioList", "known-no-sound", "inventory", "observe",
    { player: picture.player, selection: picture.selection, audioState: "absent", trackCount: 0 });
  const retained = current.be(6, "B9", "earlier-range-retention", "buffer-attached", "end",
    { ...physical, stream: "main", outcome: "success", reason: "retained-page", predecessor: point(prior) });
  const sample = t.b(6, "delivery-range", { ...physical, scope: current.scope, op: retained.op,
    snapshot: "outside-current-target", phase: "retained", ranges: [[0, 1]], targetPosition: 3 });
  const transfer = envelope(current, 7, 9, "seek-body", "target-current-media", {
    media: picture, row: "B7.v", proxyRow: "P12.v"
  });
  const append = declaredAppend(current, transfer, { at: 10, logicalTracks: [["video", picture.track]], physicalBuffer: physical.buffer });
  t.b(15.5, "delivery-range", { scope: current.scope, op: "remove-only-earlier-seconds",
    player: physical.player, selection: physical.selection, buffer: physical.buffer, trackType: physical.trackType,
    track: physical.track, snapshot: "surviving-current-seconds", phase: "removed", ranges: [[2, 4]] });
  const cut = current.locate(16, "current-seek-after-proved-retention-miss", "buffer-observed", append.ack,
    { item: append.visual.item, player: picture.player, selection: picture.selection });
  t.close();
  return { ...t, ...append, sample, retained, scope: current.scope, cut };
}

test("a complete off-target retention sample does not become a missing current append", () => {
  const t = seekPastRetentionTape();
  assertTape(t.records);
  const result = replay(t.records, t.cut.cut, t.scope);
  assert.ok(!result.gaps.some(gap => gap.kind === "gap" && (gap.item === t.retained.item || gap.op === t.retained.op)),
    "the complete retained range is known to miss the seek target, even after removing its old seconds");
  const old = item(result, t.retained.item);
  assert.notEqual(old.transfer.state, "held");
  assert.equal(old.transfer.acceptedBytes, null);
  assert.ok(!old.buffers.some(buffer => buffer.required && buffer.state === "completed"));
  assert.ok(old.buffers.some(buffer => buffer.evidence.some(witness => witness.sequence === t.sample.sequence)),
    "retain the negative observation as evidence");
  const missingSample = withoutObservation(t, t.sample);
  assertTape(missingSample);
  const unknown = replay(missingSample, t.cut.cut, t.scope);
  assert.ok(unknown.gaps.some(gap => gap.kind === "gap" && (gap.item === t.retained.item || gap.op === t.retained.op)),
    "without the complete exact sample there is no proof of an off-target item");
});

function partialRemovalTape() {
  const t = tape();
  const picture = { ...currentMedia, stream: "main", track: "current-video-track" };
  t.be(2, "AudioList", "authoritative-no-audio", "inventory", "observe",
    { player: picture.player, selection: picture.selection, audioState: "absent", trackCount: 0 });
  const transfer = envelope(t, 5, 9, "target-body", "target-fragment", { row: "B7.v", proxyRow: "P12.v", media: picture });
  const append = declaredAppend(t, transfer, { logicalTracks: [["video", picture.track]] });
  const { player, selection, item, buffer, track, trackType } = append.visual;
  t.be(17.5, "B4.alloc", "position-inside-surviving-range", "position", "end", { value: 3, outcome: "success" });
  const earlier = t.locate(18, "before-real-flush", "buffer-observed", append.ack, { player, selection, item });
  const removed = t.b(19, "delivery-range", { scope: t.scope, op: "actual-native-flush",
    player, selection, buffer, track, trackType, snapshot: "actual-post-flush-ranges", phase: "removed",
    ranges: [[2, 4]] });
  const later = t.locate(20, "after-real-flush", "buffer-observed", append.ack, { player, selection, item });
  t.close();
  return { ...t, ...append, earlier, removed, later };
}

test("partial removal does not invalidate an independently witnessed surviving selected range", () => {
  const t = partialRemovalTape();
  const withOlderRanges = replace(t, t.range, { ranges: [[0, 1], [2, 4]] });
  assertTape(withOlderRanges);
  const before = replay(withOlderRanges, t.earlier.cut);
  assert.equal(before.coverage, true);
  assert.ok(item(before, t.visual.item).buffers.some(buffer =>
    buffer.state === "completed" && JSON.stringify(buffer.ranges) === "[[0,1],[2,4]]"));
  for (const ranges of [[], [[0, 1]]]) {
    const lost = withOlderRanges.map(row => row === t.removed ? { ...row, ranges } : row);
    assertTape(lost);
    const after = replay(lost, t.later.cut);
    assert.equal(after.coverage, false, "survival of the old seconds alone is not current selected coverage");
    assert.ok(!item(after, t.visual.item).buffers.some(buffer =>
      buffer.state === "completed" && buffer.ranges?.some(([start, end]) => start <= 2 && end >= 4)));
  }
  const after = replay(withOlderRanges, t.later.cut);
  assert.equal(after.coverage, true, "the actual flush left the selected append's current seconds present");
  const retained = item(after, t.visual.item).buffers.find(buffer => buffer.state === "completed");
  assert.deepEqual(retained?.ranges, [[2, 4]], "do not continue reporting the removed seconds");
  assert.ok(retained.evidence.some(witness => witness.sequence === t.removed.sequence),
    "survival uses the actual later snapshot, not a guess from the previous append");
});

test("a validated and parsed playlist has no SourceBuffer obligation at the media cut", () => {
  const t = tape();
  const picture = { ...currentMedia, stream: "main", track: "picture-track" };
  t.be(2, "AudioList", "known-no-separate-audio", "inventory", "observe",
    { player: picture.player, selection: picture.selection, audioState: "absent", trackCount: 0 });
  const list = envelope(t, 3, 5, "playlist-download", "current-playlist", {
    media: { ...picture, sn: undefined }, row: "B5", proxyRow: null, traffic: "playlist", load: "level-playlist", attempt: 0
  });
  const parsed = t.be(5.2, "B5", list.accepted.op, "parse-playlist", "end",
    { ...list.info, ...list.bw, predecessor: point(list.accepted), outcome: "success" });
  t.be(5.3, "Demand", "list-ledger", "demand-release", "release", { ...list.info, ...list.bw });
  const transfer = envelope(t, 6, 8, "picture-after-list", "current-picture",
    { media: picture, row: "B7.v", proxyRow: "P12.v", request: "picture-r", wire: "picture-w", remoteAt: 90010 });
  const pictureAppend = declaredAppend(t, transfer, { at: 9, logicalTracks: [["video", picture.track]] });
  const cut = t.locate(15, "picture-with-parsed-playlist", "buffer-observed", pictureAppend.ack,
    { player: picture.player, selection: picture.selection, item: pictureAppend.visual.item });
  t.close();
  assertTape(t.records);
  for (const records of [
    withoutObservation(t, parsed),
    replace(t, parsed, { predecessor: point(list.asked) }),
    withoutObservation(t, list.admission)
  ]) {
    assertTape(records);
    assert.notEqual(item(replay(records, cut.cut), list.info.item).page.state, "completed",
      "playlist completion requires its own valid body and causal parse");
  }
  const result = replay(t.records, cut.cut);
  assert.equal(result.coverage, true, "a proved parsed playlist is not an unfinished buffer append");
  const playlist = item(result, list.info.item);
  assert.equal(playlist.transfer.state, "completed");
  assert.equal(playlist.page.state, "completed");
  assert.ok(playlist.page.evidence.some(witness => witness.sequence === parsed.sequence));
  assert.ok(!playlist.buffers.some(buffer => buffer.state === "completed"));
});

test("another witnessed pending sound fragment is not the missing sound for a completed selected A/V cut", () => {
    const t = tape();
    const picture = { ...currentMedia, stream: "main", selection: "current-picture-selection", track: "picture-track" };
    const audio = { ...currentMedia, selection: "current-sound-selection", track: "audio-track" };
    t.be(2, "AudioList", "current-sound-inventory", "inventory", "end",
      { player: audio.player, selection: audio.selection, audioState: "separate", trackCount: 1, outcome: "success" });
    const videoTransfer = envelope(t, 3, 5, "picture-native", "selected-picture",
      { media: picture, row: "B7.v", proxyRow: "P12.v", attempt: 0 });
    const audioTransfer = envelope(t, 6, 8, "required-sound-native", "selected-sound",
      { media: audio, request: "selected-sound-r", wire: "selected-sound-w", remoteAt: 90010, attempt: 0 });
    t.be(8, "Demand", "selected-sound-ledger", "demand-release", "release", { ...audioTransfer.info, ...audioTransfer.bw });
    const video = declaredAppend(t, videoTransfer, { at: 9, logicalTracks: [["video", picture.track]] });
    const sound = declaredAppend(t, audioTransfer, { at: 15, physicalType: "audio", logicalTracks: [["audio", audio.track]],
      physicalBuffer: "separate-live-audio-buffer", suffix: "-sound" });
    const next = { ...audio, sn: 1, item: "next-pending-sound", request: "pending-sound-r", wire: "pending-sound-w",
      ...bPath, attempt: 0, traffic: "media" };
    const demand = t.be(21, "Demand", "next-sound-ledger", "demand-release", "release", next);
    t.be(21, "Drain", "next-sound-transport", "request-dispatch", "dispatch", { ...next, direction: "up" });
    const pending = t.be(21, "B7.a", "next-sound-load", "fragment", "begin", { ...next, direction: "down" });
    const cut = t.locate(22, "picture-and-actual-sound-before-next-fragment", "buffer-observed", video.ack,
      { player: picture.player, selection: picture.selection, item: video.visual.item });
    t.close();
    assertTape(t.records);
    const withoutSelectedSound = withoutObservation(t, sound.range);
    assertTape(withoutSelectedSound);
    assert.equal(replay(withoutSelectedSound, cut.cut).coverage, false,
      "the witnessed pending fragment does not substitute for an otherwise missing required audio range");
    const result = replay(t.records, cut.cut);
    assert.equal(result.coverage, true, "an independent pending fragment isn't a missing append for this selected cut");
    const current = item(result, next.item);
    assert.equal(current.transfer.state, "active");
    assert.notEqual(current.page.state, "completed");
    assert.ok(current.evidence.some(value => value.sequence === pending.sequence));
    assert.ok(current.demand.evidence.some(value => value.sequence === demand.sequence));
    assert.ok(item(result, audioTransfer.info.item).buffers.some(buffer =>
      buffer.required && buffer.state === "completed" && buffer.trackType === "audio"));
  });

function parserInitTape(trackType, prefilled = false) {
  const t = tape();
  const audio = trackType === "audio";
  const media = { ...currentMedia, stream: audio ? "alt-audio" : "main", track: undefined,
    player: "init-player", selection: audio ? "sound-selection" : "picture-selection", sn: 0 };
  t.be(2, "AudioList", "owned-separate-inventory", "inventory", "end",
    { player: media.player, selection: "sound-selection", audioState: "separate", trackCount: 1, outcome: "success" });
  const existing = prefilled ? envelope(t, 3, 5, "old-media-transfer", "prefilled-media-item", {
    media: { ...media, sn: 9, track: "actual-init-track" }, row: audio ? "B7.a" : "B7.v", proxyRow: audio ? "P12.a" : "P12.v",
    request: "old-media-request", wire: "old-media-wire", remoteAt: 89900, attempt: 0
  }) : undefined;
  const prefill = existing ? declaredAppend(t, existing, { at: 6, physicalType: trackType,
    logicalTracks: [[trackType, "actual-init-track"]], physicalBuffer: "exact-buffer-for-init",
    suffix: "-prefill", observedRanges: [[56, 64]], chunkToken: "earlier-media-chunk" }) : undefined;
  const shift = prefilled ? 10 : 0;
  const map = envelope(t, 3 + shift, 5 + shift, "init-map-download", "map-append-item", {
    media: { ...media, sn: "init" }, row: audio ? "B6.a.i" : "B6.v", proxyRow: audio ? "P13.a" : "P13.v",
    request: "map-request", wire: "map-wire", traffic: "init", load: "init-map", size: 21, attempt: 0
  });
  const body = envelope(t, 6 + shift, 8 + shift, "body-before-parser", "parser-media-item", {
    media, row: audio ? "B7.a" : "B7.v", proxyRow: audio ? "P12.a" : "P12.v",
    request: "media-request", wire: "media-wire", remoteAt: 90010, attempt: 0
  });
  const parent = { ...body.info, chunk: "one-actual-remux-chunk", request: body.bw.request, wire: body.bw.wire };
  const parseRow = audio ? "B8.a" : "B8.v";
  const parse = t.be(9 + shift, parseRow, "actual-media-parser", "parse-dispatch", "dispatch",
    { ...parent, predecessor: point(body.accepted) });
  const parsed = t.be(10 + shift, parseRow, parse.op, "parse-result", "end",
    { ...parent, predecessor: point(parse), outcome: "success" });
  const appendRow = audio ? "B10.a" : "B10.v";
  const init = { ...map.info, chunk: parent.chunk, trackType };
  const queue = t.be(11 + shift, appendRow, "append-parser-produced-init", "append-init", "queue",
    { ...init, attempt: undefined, predecessor: point(parsed) });
  const physical = { player: init.player, selection: init.selection, trackType, buffer: "exact-buffer-for-init" };
  const creation = prefill?.created ?? t.be(12 + shift, "B9", "create-current-init-buffer", "buffer-created", "end", { ...physical, outcome: "success" });
  const track = "actual-init-track";
  t.be(12 + shift, "B9", "attach-current-map-item", "buffer-attached", "end",
    { ...physical, track, stream: init.stream, item: init.item, outcome: "success", predecessor: point(creation) });
  const request = t.be(13 + shift, appendRow, queue.op, "append-init", "dispatch", { ...init, ...physical, track, predecessor: point(queue) });
  const ack = t.be(14 + shift, appendRow, queue.op, "append-init", "ack",
    { ...init, ...physical, track, outcome: "success", predecessor: point(request) });
  const range = t.b(14 + shift, "delivery-range", { ...physical, track, scope: t.scope, op: ack.op, item: init.item, chunk: init.chunk,
    attempt: init.attempt, snapshot: "init-ack-with-no-media-seconds", phase: "ack", ranges: prefilled ? [[56, 64]] : [] });
  const cut = t.locate(15 + shift, "actual-initialization-ack", "buffer-observed", ack,
    { player: init.player, selection: init.selection, item: init.item });
  t.close();
  return { ...t, map, body, parse, parsed, queue, cut, init, range, prefill };
}

for (const type of ["video", "audio"]) {
  test(`the ${type} init ACK follows its exact distinct media parser predecessor without adding media seconds`, () => {
      const t = parserInitTape(type);
      assertTape(t.records);
      for (const [name, records] of [
        ["absent explicit parser reference", replace(t, t.queue, { predecessor: undefined })],
        ["unrelated referenced body", replace(t, t.queue, { predecessor: point(t.body.accepted) })],
        ["only the parser result, no observed dispatch", withoutObservation(t, t.parse)],
        ["missing own map admission", withoutObservation(t, t.map.admission)],
        ...Object.entries({ chunk: "other-chunk", player: "other-player", selection: "other-selection",
          stream: type === "audio" ? "main" : "alt-audio", scope: { ...t.scope, generation: 2 }
        }).map(([field, value]) => [`foreign ${field}`,
          t.records.map(row => row === t.parse || row === t.parsed ? { ...row, [field]: value } : row)])
      ]) {
        assertTape(records);
        const result = replay(records, t.cut.cut);
        assert.equal(result.coverage, false, `${type}: ${name}`);
        assert.notEqual(item(result, t.init.item).page.state, "completed", `${type}: ${name}`);
      }
      const result = replay(t.records, t.cut.cut);
      assert.equal(result.coverage, true, `${type}: exact cross-item parser-to-init derivation witnesses the literal ACK`);
      const init = item(result, t.init.item);
      assert.equal(init.transfer.acceptedBytes, 21);
      assert.equal(init.page.state, "completed");
      assert.ok(init.page.predecessors.concat(init.buffers.flatMap(value => value.evidence))
        .some(value => value.owner === t.bOwner && value.sequence === t.parsed.sequence),
      "init completion remains connected to the independently witnessed parser result");
      const buffer = init.buffers.find(value => value.trackType === type && value.state === "completed");
      assert.deepEqual(buffer?.ranges, []);
      assert.notEqual(item(result, t.body.info.item).page.state, "completed", "init never completes the parent media append");
    });
}

for (const trackType of ["video", "audio"]) {
  test(`an earlier ${trackType} append ending at or before the seek target cannot invalidate the exact later selected item`, () => {
      const t = tape({ ...common, action: "active-seek" }, 1, "seek");
      const video = trackType === "video";
      const media = { ...currentMedia, stream: video ? "main" : "alt-audio",
        track: "selected-seek-track", sn: 14 };
      const row = video ? "B7.v" : "B7.a";
      const proxyRow = video ? "P12.v" : "P12.a";
      const beforeTarget = video ? [[56, 60]] : [[55.989333, 59.999999]];
      const atTarget = video ? [[60, 64]] : [[59.999999, 63.989333]];
      t.be(2, "B4.alloc", "actual-seek-position", "position", "end", { value: 60, outcome: "success" });
      t.be(2, "AudioList", "authoritative-current-inventory", "inventory", video ? "observe" : "end",
        { player: media.player, selection: media.selection, audioState: video ? "absent" : "separate",
          trackCount: video ? 0 : 1, ...(video ? {} : { outcome: "success" }) });
      const older = envelope(t, 3, 5, "earlier-seek-transfer", "earlier-append-item", { row, proxyRow, media });
      const previous = declaredAppend(t, older, { at: 6, physicalType: trackType, logicalTracks: [[trackType, media.track]],
        physicalBuffer: "same-native-buffer", suffix: "-earlier", chunkToken: "chunk-before-target", observedRanges: beforeTarget });
      const next = envelope(t, 12, 14, "current-seek-transfer", "target-append-item",
        { row, proxyRow, media: { ...media, sn: 15 }, request: "later-selected-r", wire: "later-selected-w", remoteAt: 90010 });
      const current = declaredAppend(t, next, { at: 15, physicalType: trackType, logicalTracks: [[trackType, media.track]],
        physicalBuffer: previous.visual.buffer, observedCreation: previous.created, suffix: "-current",
        chunkToken: "chunk-at-target", observedRanges: atTarget });
      const { player, selection, buffer, track } = current.visual;
      const removed = t.b(21, "delivery-range", { scope: t.scope, op: "actual-post-seek-removal", player, selection, buffer, trackType,
        track, snapshot: "current-target-survives", phase: "removed", ranges: atTarget });
      const cut = t.locate(22, "current-seek-selected-buffer", "buffer-observed", current.ack,
        { player, selection, item: current.visual.item });
      t.close();
      assertTape(t.records);
      for (const [name, records] of [
        ["selected append sample missing", withoutObservation(t, current.range)],
        ["selected target removed", replace(t, removed, { ranges: beforeTarget })]
      ]) {
        assertTape(records);
        const result = replay(records, cut.cut, t.scope);
        assert.equal(result.coverage, false, name);
        assert.ok(result.gaps.some(gap => gap.kind === "gap" && gap.item === current.visual.item),
          `${name}: name the genuinely missing selected item`);
        assert.ok(!item(result, current.visual.item).buffers.some(value => value.state === "completed" &&
          value.ranges?.some(([start, end]) => start <= 60 && 60 < end)), name);
      }
      const result = replay(t.records, cut.cut, t.scope);
      assert.ok(!result.gaps.some(gap => gap.kind === "gap" && gap.item === previous.visual.item),
        "the witnessed historical append at or before the half-open target is no current missing bound");
      assert.equal(result.coverage, true, "the distinct selected append independently witnesses the target");
      const historical = item(result, previous.visual.item);
      assert.ok(historical.buffers.some(entry => entry.evidence.some(witness => witness.sequence === previous.range.sequence)),
        "do not erase the actual earlier append range evidence");
      assert.ok(!historical.buffers.some(entry => entry.required && entry.state === "completed" &&
        entry.ranges?.some(([start, end]) => start <= 60 && 60 < end)), "no target credit for the older item");
      const selected = item(result, current.visual.item);
      assert.ok(selected.buffers.some(entry => entry.state === "completed" &&
        entry.ranges?.some(([start, end]) => start <= 60 && 60 < end)),
      "current coverage follows the precise later item, not prior bytes");
    });
}

function discardedRetirement(records) {
  return records.map(row => row.kind === "buffer-retired" ? {
    ...row, phase: "discard", outcome: "superseded", reason: "replaced"
  } : row);
}

test("an actual discarded superseded native buffer cannot be reattached across a revision", () => {
  const t = lifetimeTape("retry", true);
  const records = discardedRetirement(t.records);
  assertTape(records);
  const result = replay(records, t.cut.cut, t.scope);
  assertGap(result, "missing-predecessor", { op: t.attached.op });
  assert.equal(result.rows.B9.operations.find(value => value.op === t.attached.op)?.predecessors.length, 0,
    "the discarded native lifetime is not current even when every coordinate matches");
});

test("a discarded superseded buffer cannot provide current retained range proof", () => {
  const t = retainedTape({ retire: true });
  const records = discardedRetirement(t.records);
  assertTape(records);
  const result = replay(records, t.cut.cut, t.next);
  assert.equal(result.coverage, false);
  const current = result.items.find(value => value.scope.generation === t.next.generation && value.item === t.range.item);
  assert.ok(!current?.buffers.some(buffer => buffer.state === "completed"), "the retired native buffer has no current range");
  const live = retainedTape();
  assertTape(live.records);
  assert.equal(replay(live.records, live.cut.cut, live.next).coverage, true, "a genuinely live retained range still works");
});

function anchoredAttachmentChain({ flaw, muxed = false } = {}) {
  const t = tape();
  const native = { player: "same-player", selection: "same-selection", buffer: "same-native-buffer", trackType: "video" };
  const root = flaw === "non-B9" ? t.be(2, "B11", "unrelated-metadata", "metadata", "end",
    { player: native.player, readyState: 1, outcome: "success" }) :
    t.be(2, "B9", "physical-buffer-root", "buffer-created", "end", { ...native,
      ...(muxed ? { trackType: "audiovideo" } : {}),
      ...(flaw === "wrong-buffer" ? { buffer: "different-native-buffer" } : {}),
      ...(flaw === "wrong-type" ? { trackType: "audio" } : {}), outcome: "success" });
  const physical = muxed ? t.be(2.5, "B9", "native-muxed-member", "buffer-attached", "end",
    { ...native, item: "old-logical-item", stream: "main", trackType: "audiovideo", outcome: "success", predecessor: point(root) }) : root;
  const bridge = t.be(3, "B9", "old-logical-member", "buffer-attached", "end",
    { ...native, item: "old-logical-item", stream: muxed ? "muxed" : "main", track: "picture-track",
      outcome: "success", predecessor: point(physical) });
  const later = laterBrowserScope(t, "retry");
  const attached = later.be(6, "B9", "later-member", "buffer-attached", "end",
    { ...native, item: "new-logical-item", stream: muxed ? "muxed" : "main", track: "picture-track",
      outcome: "success", predecessor: point(bridge) });
  const position = later.be(7, "B4.alloc", "allocation-witness", "position", "end", { value: 0, outcome: "success" });
  const cut = later.locate(8, "later-lifetime", "allocation-ready", position);
  t.close();
  return { ...t, root, bridge, attached, scope: later.scope, cut };
}

test("a same-scope bridge cannot launder a false native buffer root into a later live lifetime", () => {
  for (const flaw of ["wrong-buffer", "wrong-type", "non-B9"]) {
    const t = anchoredAttachmentChain({ flaw });
    assertTape(t.records);
    const result = replay(t.records, t.cut.cut, t.scope);
    assertGap(result, "missing-predecessor", { op: t.attached.op });
    assert.equal(result.rows.B9.operations.find(value => value.op === t.attached.op)?.predecessors.length, 0, flaw);
  }
  for (const muxed of [false, true]) {
    const t = anchoredAttachmentChain({ muxed });
    assertTape(t.records);
    const result = replay(t.records, t.cut.cut, t.scope);
    assert.equal(result.coverage, true, "genuine root and native/logical membership survive scope renewal");
    assert.deepEqual(result.rows.B9.operations.find(value => value.op === t.attached.op)?.predecessors, [ref(t.bridge)]);
  }
});

function pictureAndSoundAtSeekTape(soundRange) {
  const t = tape({ ...common, action: "active-seek" }, 1, "seek");
  const picture = { ...currentMedia, stream: "main", selection: "current-picture-selection", track: "picture-track" };
  const sound = { ...currentMedia, stream: "alt-audio", selection: "current-sound-selection", track: "audio-track" };
  const inventory = t.be(2, "AudioList", "current-separate-inventory", "inventory", "end",
    { player: sound.player, selection: sound.selection, audioState: "separate", trackCount: 1, outcome: "success" });
  t.be(2, "B4.alloc", "actual-seek-target", "position", "end", { value: 60, outcome: "success" });
  const pictureTransfer = envelope(t, 3, 5, "selected-picture-body", "target-picture",
    { media: picture, row: "B7.v", proxyRow: "P12.v", attempt: 0 });
  const soundTransfer = envelope(t, 6, 8, "selected-sound-body", "target-sound",
    { media: sound, row: "B7.a", proxyRow: "P12.a", request: "sound-r", wire: "sound-w", remoteAt: 90010, attempt: 0 });
  const visual = declaredAppend(t, pictureTransfer, { at: 9, logicalTracks: [["video", picture.track]],
    observedRanges: [[56, 64]] });
  const audio = declaredAppend(t, soundTransfer, { at: 15, physicalType: "audio",
    logicalTracks: [["audio", sound.track]], physicalBuffer: "physical-sound-buffer", suffix: "-sound", observedRanges: soundRange });
  const cut = t.locate(21, "picture-at-active-target", "buffer-observed", visual.ack,
    { item: visual.visual.item, player: picture.player, selection: picture.selection });
  t.close();
  return { ...t, inventory, visual, audio, cut };
}

test("separate sound overlapping a picture but ending at the seek target cannot complete that picture cut", () => {
    const historical = pictureAndSoundAtSeekTape([[56, 60]]);
    assertTape(historical.records);
    const result = replay(historical.records, historical.cut.cut, historical.scope);
    assert.equal(result.coverage, false, "the half-open sound interval excludes the exact selected target");
    assert.ok(result.gaps.some(gap => gap.kind === "gap" &&
      (gap.row === "AudioList" || gap.item === historical.audio.visual.item)), "name the missing sound proof");
    assert.ok(item(result, historical.audio.visual.item).buffers.some(value =>
      value.evidence.some(witness => witness.sequence === historical.audio.range.sequence)),
    "preserve the actual earlier sound observation");
    const current = pictureAndSoundAtSeekTape([[60, 64]]);
    assertTape(current.records);
    const complete = replay(current.records, current.cut.cut, current.scope);
    assert.equal(complete.coverage, true, "sound starts at the inclusive target, and both current tracks have their own proof");
    assert.ok(item(complete, current.audio.visual.item).buffers.some(buffer =>
      buffer.trackType === "audio" && buffer.state === "completed" &&
      buffer.ranges?.some(([start, end]) => start <= 60 && 60 < end)));
  });

test("a parser-produced init ACK on a prefilled native buffer never claims existing media seconds", () => {
  const t = parserInitTape("video", true);
  assertTape(t.records);
  const result = replay(t.records, t.cut.cut);
  assert.equal(result.coverage, true, "the exact own map and media parser prove this init ACK even on a nonempty buffer");
  const initialized = item(result, t.init.item);
  assert.equal(initialized.page.state, "completed");
  assert.equal(initialized.transfer.acceptedBytes, 21);
  const init = initialized.buffers.find(value => value.state === "completed" && value.trackType === "video");
  assert.ok(init, "the actual init completed");
  assert.ok(init.ranges === null || init.ranges?.length === 0, "existing buffered seconds do not belong to init");
  assert.ok(init.evidence.some(value => value.sequence === t.range.sequence), "the actual native ACK sample stays in evidence");
  const prior = item(result, t.prefill.visual.item);
  assert.ok(prior.buffers.some(value => value.state === "completed" && value.ranges?.some(([start, end]) => start === 56 && end === 64)),
    "the older actual media item's own evidence keeps its prior range");
  const incomplete = withoutObservation(t, t.map.admission);
  assertTape(incomplete);
  assert.equal(replay(incomplete, t.cut.cut).coverage, false, "prefill cannot substitute for the init item's own accepted map");
});

function nativeSoundtrackRebindTape({
  viaAttachment = false, crossRevision = false, retired = false, withPicture = false, priorTransition = false,
  transitionTiming = "before"
} = {}) {
  const t = tape();
  const a = { ...currentMedia, selection: "soundtrack-group-a", track: "physical-audio-slot-zero", sn: 0 };
  const b = { ...a, selection: "soundtrack-group-b", ...(withPicture ? { sn: 7, part: 1 } : {}) };
  t.be(2, "AudioChange", "select-first-group", "soundtrack", "end", {
    player: a.player, selection: a.selection, track: a.track, stream: "alt-audio", change: "apply-first-group", outcome: "success"
  });
  const oldBody = envelope(t, 3, 5, "old-slot-zero-body", "old-group-item", {
    media: a, request: "old-group-r", wire: "old-group-w", size: 17
  });
  const older = declaredAppend(t, oldBody, { at: 6, physicalType: "audio", logicalTracks: [["audio", a.track]],
    physicalBuffer: "actually-live-audio-buffer", suffix: "-group-a", chunkToken: "group-a-chunk", observedRanges: [[0, 2]] });
  const oldCut = t.locate(11, "earlier-group-a-cut", "buffer-observed", older.ack,
    { item: older.visual.item, player: a.player, selection: a.selection });
  if (retired) t.be(11.5, "B9", "discarded-old-native-buffer", "buffer-retired", "discard",
    { player: a.player, selection: a.selection, buffer: older.visual.buffer,
      trackType: "audio", outcome: "superseded", reason: "replaced" });
  let current = t;
  if (crossRevision) {
    const scope = { ...t.scope, revision: 2, generation: 1, seekId: "new-revision-seek" };
    t.b(12, "action", { page: scope.page, action: scope.action, revision: scope.revision,
      originAt: t.input.originAt, kind: "retry", phase: "revise" });
    current = underScope(t, scope, t.input.originAt);
  }
  const earlierInventory = priorTransition ? current.be(12, "AudioList", "intermediate-group-inventory", "inventory", "end", {
    player: b.player, selection: "soundtrack-group-intermediate", audioState: "separate", trackCount: 1, outcome: "success"
  }) : undefined;
  const applySelection = at => current.be(at, "AudioChange", "select-second-group", "soundtrack", "end", {
    player: b.player, selection: b.selection, track: b.track, stream: "alt-audio", change: "apply-second-group", outcome: "success"
  });
  const earlyTransition = transitionTiming === "before" ? applySelection(12) : undefined;
  const inventory = current.be(12, "AudioList", "current-group-b-inventory", "inventory", "end", {
    player: b.player, selection: b.selection, audioState: "separate", trackCount: 1, outcome: "success"
  });
  if (withPicture) current.be(12, "B4.alloc", "selected-position", "position", "end", { value: 3, outcome: "success" });
  const newBody = envelope(current, 13, 15, "new-slot-zero-body", "new-group-item", {
    media: b, request: "new-group-r", wire: "new-group-w", size: 31, remoteAt: 90010, ...(withPicture ? { attempt: 0 } : {})
  });
  let pictureCut;
  let picture;
  if (withPicture) {
    current.be(15, "Demand", "required-group-b", "demand-release", "release", { ...newBody.info, ...newBody.bw });
    const media = { ...currentMedia, selection: "picture-selection", stream: "main", track: "picture-track", sn: 2 };
    const body = envelope(current, 15, 15.5, "picture-native", "observed-picture", {
      media, row: "B7.v", proxyRow: "P12.v", request: "picture-r", wire: "picture-w", remoteAt: 90020, attempt: 0
    });
    picture = declaredAppend(current, body, { at: 16, logicalTracks: [["video", media.track]], suffix: "-picture" });
  }
  const predecessor = viaAttachment ? older.memberships[0] : older.created;
  const append = declaredAppend(current, newBody, { at: withPicture ? 22 : 16, physicalType: "audio", logicalTracks: [["audio", b.track]],
    physicalBuffer: older.visual.buffer, observedCreation: predecessor, suffix: "-group-b",
    chunkToken: "group-b-chunk", observedRanges: [[2, 4]],
    beforeAck: picture ? dispatch => {
      const { item, player, selection } = picture.visual;
      pictureCut = current.locate(dispatch.at, "picture-with-sound-rebind-pending", "buffer-observed", picture.ack, { item, player, selection });
    } : undefined });
  const transition = transitionTiming === "after" ? applySelection(append.range.at) : earlyTransition;
  const cut = current.locate(withPicture ? 28 : 22, "actual-current-group-b-cut", "buffer-observed", append.ack,
    { item: append.visual.item, player: b.player, selection: b.selection });
  t.close();
  return { ...t, older, oldBody, oldCut, newBody, append, predecessor, cut, scope: current.scope, earlierInventory, transition, inventory, picture, pictureCut };
}

for (const viaAttachment of [false, true]) {
  test(`an actual same-scope soundtrack rebind through a native ${viaAttachment ? "attachment" : "creation"} proves only the new selection's own work`, () => {
      const t = nativeSoundtrackRebindTape({ viaAttachment });
      const attachment = t.append.memberships[0];
      const otherScope = nativeSoundtrackRebindTape({ viaAttachment, crossRevision: true });
      const retired = nativeSoundtrackRebindTape({ viaAttachment, retired: true });
      for (const [name, tape, records] of [
        ["foreign owner", t, replace(t, attachment, { predecessor: { ...point(t.predecessor), owner: "foreign-page" } })],
        ["wrong native buffer", t, replace(t, t.older.created, { buffer: "other-physical-buffer" })],
        ["wrong native type", t, replace(t, t.older.created, { trackType: "video" })],
        ["foreign consumer", t, replace(t, t.older.created, { scope: { ...t.older.created.scope, consumer: "other-consumer" } })],
        ["unobserved native root", t, withoutObservation(t, t.older.created)],
        ["cross-revision different selection", otherScope, otherScope.records],
        ["actual physical retirement", retired, retired.records]
      ]) {
        assertTape(records);
        const result = replay(records, tape.cut.cut, tape.scope);
        assertGap(result, "missing-predecessor", { op: tape.append.memberships[0].op });
        assert.equal(result.rows.B9.operations.find(value => value.op === tape.append.memberships[0].op)?.predecessors.length, 0, name);
      }
      for (const [name, records] of [
        ["B admission missing", withoutObservation(t, t.newBody.admission)],
        ["B parser dispatch missing", withoutObservation(t, t.append.parse)]
      ]) {
        assertTape(records);
        const result = replay(records, t.cut.cut, t.scope);
        assert.equal(result.coverage, false, name);
        const selected = item(result, t.append.visual.item);
        assert.notEqual(selected.page.state, "completed", name);
        assert.notEqual(selected.transfer.acceptedBytes, 17, "old A/0 accepted bytes never become current B/0 credit");
      }
      assertTape(t.records);
      const old = item(replay(t.records, t.oldCut.cut), t.older.visual.item);
      assert.equal(old.transfer.acceptedBytes, 17);
      assert.ok(old.buffers.some(buffer => buffer.state === "completed" && buffer.selection === t.older.visual.selection));
      const result = replay(t.records, t.cut.cut, t.scope);
      assert.equal(result.coverage, true, "a witnessed same-scope group B attachment is a new logical selection on the same live native buffer");
      assert.deepEqual(result.rows.B9.operations.find(value => value.op === attachment.op)?.predecessors, [ref(t.predecessor)]);
      assert.ok(!result.items.some(value => value.item === t.older.visual.item), "A/0 stays historical");
      const selected = item(result, t.append.visual.item);
      assert.equal(selected.transfer.acceptedBytes, 31);
      assert.equal(selected.page.state, "completed");
      const buffer = selected.buffers.find(value => value.state === "completed" && value.required);
      assert.equal(buffer?.selection, t.append.visual.selection);
      assert.equal(buffer?.buffer, t.older.visual.buffer);
      assert.deepEqual(buffer?.ranges, [[2, 4]]);
      assert.ok(buffer.evidence.some(value => value.sequence === t.append.range.sequence), "only B's actual range proves B");
    });
}

test("same-scope native audio rebind needs the observed current selection before pending sound is known",
  () => {
    const t = nativeSoundtrackRebindTape({ withPicture: true, transitionTiming: "absent" });
    const { records, inventory, predecessor, append, picture, pictureCut } = t;
    const [attachment] = append.memberships;
    assert.deepEqual(predecessor.scope, attachment.scope, "the existing native lifetime is in this very scope");
    assert.deepEqual(attachment.predecessor, point(predecessor));
    assert.equal(predecessor.buffer, attachment.buffer);
    assert.notEqual(predecessor.selection, attachment.selection);
    assert.deepEqual([inventory.row, inventory.kind, inventory.outcome, inventory.selection, attachment.selection],
      ["AudioList", "inventory", "success", append.visual.selection, append.visual.selection]);
    assert.ok(predecessor.sequence < inventory.sequence && inventory.sequence < attachment.sequence);
    assert.equal(picture.visual.cc, append.visual.cc);
    assert.notEqual(picture.visual.sn, append.visual.sn);
    assert.notEqual(picture.visual.part, append.visual.part);
    assert.ok(append.dispatch.sequence < pictureCut.sequence && pictureCut.sequence < append.ack.sequence);
    const missingChange = replace(t, inventory, { selection: predecessor.selection });
    for (const copy of [records, missingChange]) {
      assertTape(copy);
      assert.deepEqual(copy.map(ref), records.map(ref), "the selected inventory is stale, not a gap in owner sequence");
    }
    const pictureProof = result => item(result, picture.visual.item).buffers.find(buffer =>
      buffer.required && buffer.trackType === "video");
    const audioProof = result => result.items.find(value => value.item === append.visual.item)?.buffers.find(buffer =>
      buffer.required && buffer.trackType === "audio" && buffer.selection === attachment.selection);
    const audioGaps = result => result.gaps.filter(gap => gap.kind === "gap" &&
      (gap.item === append.visual.item || gap.op === attachment.op || gap.row === "AudioList"));
    const unproved = replay(missingChange, pictureCut.cut);
    assert.deepEqual(pictureProof(unproved)?.ranges, picture.range.ranges);
    assert.equal(unproved.coverage, false);
    assert.ok(audioGaps(unproved).length > 0, "the unchanged current attachment alone cannot certify the rebind");
    assertGap(unproved, "missing-predecessor", { op: attachment.op });

    const pending = replay(records, pictureCut.cut);
    assert.deepEqual(pictureProof(pending)?.ranges, picture.range.ranges);
    assert.deepEqual(audioGaps(pending), []);
    assert.equal(pending.coverage, true, "current attachment plus its selected inventory proves pending audio");
    const active = audioProof(pending);
    assert.deepEqual([active?.state, active?.snapshot, active?.ranges], ["active", null, null]);
    assert.ok(active.evidence.some(value => value.sequence === attachment.sequence));
    assert.ok(!active.evidence.some(value => value.sequence >= append.ack.sequence), "the later audio ACK is not in this cut");
    const completed = audioProof(replay(records, t.cut.cut));
    assert.deepEqual([completed?.state, completed?.ranges], ["completed", append.range.ranges]);
    assert.ok(completed.evidence.some(value => value.sequence === append.range.sequence));
  });

function competingSoundtrackChanges() {
  const t = nativeSoundtrackRebindTape({ withPicture: true, priorTransition: true, transitionTiming: "absent" });
  const { earlierInventory, inventory, predecessor } = t;
  const [attachment] = t.append.memberships;
  const changes = t.records.filter(row => row.row === "AudioList" &&
    predecessor.sequence < row.sequence && row.sequence < attachment.sequence);
  assert.deepEqual(changes, [earlierInventory, inventory], "both transitions follow creation and precede the current attachment");
  for (const change of changes) {
    assert.equal(change.producer, "browser");
    assert.equal(change.incarnation, attachment.incarnation);
    assert.deepEqual(change.scope, attachment.scope);
    assert.deepEqual([change.kind, change.phase, change.outcome, change.player, change.audioState],
      ["inventory", "end", "success", attachment.player, "separate"]);
  }
  assert.deepEqual(predecessor.scope, attachment.scope);
  assert.equal(predecessor.buffer, attachment.buffer);
  assert.notEqual(predecessor.selection, attachment.selection);
  assert.deepEqual(attachment.predecessor, point(predecessor));
  assert.notEqual(earlierInventory.selection, attachment.selection);
  assert.equal(inventory.selection, attachment.selection);
  assertTape(t.records);
  return { ...t, attachment };
}

test("the latest actual in-scope soundtrack transition proves the current native attachment",
  () => {
    const t = competingSoundtrackChanges();
    const result = replay(t.records, t.pictureCut.cut, t.scope);
    const membership = result.rows.B9.operations.find(value => value.op === t.attachment.op);
    assert.deepEqual(membership?.predecessors, [ref(t.predecessor)],
      "the latest observed selected inventory, not the earlier different selection, permits the exact native creation as predecessor");
    assert.equal(result.coverage, true, "the current picture and its still-pending sound are covered");
    const pending = item(result, t.append.visual.item).buffers.find(buffer =>
      buffer.required && buffer.trackType === "audio" && buffer.selection === t.attachment.selection);
    assert.deepEqual([pending?.state, pending?.ranges], ["active", null], "later sound completion is not borrowed");
  });

test("a matching soundtrack transition from another generation cannot prove the current native attachment",
  () => {
    const t = competingSoundtrackChanges();
    const { records, inventory, attachment } = t;
    const generation = attachment.scope.generation + 1;
    const foreign = replace(t, inventory, { scope: { ...inventory.scope, generation } });
    assertTape(foreign);
    assert.deepEqual(foreign.filter((row, index) => row !== records[index]),
      [{ ...inventory, scope: { ...inventory.scope, generation } }], "only the actual transition's generation changes");
    assert.ok(!foreign.some(row => ["AudioList", "AudioChange"].includes(row.row) && row.incarnation === attachment.incarnation &&
      row.selection === attachment.selection && sameDeliveryScope(row.scope, attachment.scope)),
      "there is no genuine current transition for this selection");
    const result = replay(foreign, t.pictureCut.cut, t.scope);
    const membership = result.rows.B9.operations.find(value => value.op === attachment.op);
    assert.deepEqual(membership?.predecessors, [], "a foreign generation supplies no current native membership proof");
    assertGap(result, "missing-predecessor", { row: "B9", op: attachment.op, item: attachment.item });
    const picture = item(result, t.picture.visual.item).buffers.find(buffer => buffer.required && buffer.trackType === "video");
    assert.deepEqual(picture?.ranges, t.picture.range.ranges, "the real current picture is still independently proved");
  });

test("completed current sound on the same native buffer does not require an early explicit switch terminal",
  () => {
    for (const transitionTiming of ["absent", "after"]) {
      const t = nativeSoundtrackRebindTape({ withPicture: true, transitionTiming });
      const { scope, predecessor, inventory, transition, append } = t;
      const [attachment] = append.memberships;
      assertTape(t.records);
      assert.deepEqual(inventory.scope, scope);
      assert.deepEqual([inventory.producer, inventory.incarnation, inventory.player, inventory.selection, inventory.audioState],
        ["browser", attachment.incarnation, attachment.player, attachment.selection, "separate"]);
      assert.ok(inventory.sequence < attachment.sequence);
      assert.notEqual(predecessor.selection, attachment.selection);
      assert.deepEqual(attachment.predecessor, point(predecessor));
      const explicitChanges = t.records.filter(row => row.row === "AudioChange" &&
        row.incarnation === attachment.incarnation && row.selection === attachment.selection && sameDeliveryScope(row.scope, scope));
      if (transitionTiming === "after") {
        assert.deepEqual(explicitChanges, [transition]);
        assert.ok(append.range.sequence < transition.sequence && transition.sequence < t.cut.sequence);
      } else {
        assert.deepEqual(explicitChanges, []);
      }
      const result = replay(t.records, t.cut.cut, scope);
      const membership = result.rows.B9.operations.find(value => value.op === attachment.op);
      assert.deepEqual(membership?.predecessors, [ref(predecessor)], transitionTiming);
      assert.equal(result.coverage, true, transitionTiming);
      const selected = item(result, append.visual.item);
      assert.equal(selected.transfer.acceptedBytes, 31, transitionTiming);
      assert.equal(selected.page.state, "completed", transitionTiming);
      const sound = selected.buffers.find(buffer => buffer.required && buffer.trackType === "audio");
      assert.deepEqual([sound?.state, sound?.selection, sound?.buffer, sound?.ranges],
        ["completed", attachment.selection, predecessor.buffer, append.range.ranges], transitionTiming);
      assert.ok(sound.evidence.some(value => value.owner === append.range.incarnation &&
        value.sequence === append.range.sequence), "only the current item's own native ACK sample proves its range");
    }
  });

function sparseNativeReceipt({ competing = false, firstMarks = false } = {}) {
  const t = tape();
  const native = { request: "sparse-request", wire: "sparse-wire", traffic: "media" };
  const bw = { ...bPath, ...native, direction: "down" };
  const pw = { ...pPath, ...native, direction: "down" };
  const remoteOp = "sparse-proxy-send";
  const localOp = "sparse-browser-receive";
  const appCounter = (write, at, who, path, layer, bytes, counter, mark = "sample") =>
    write(at, "delivery-counter", { scope: t.scope, op: who, ...path, layer, counter, bytes, mark });
  const browserCount = (at, bytes) => appCounter(t.b, at, localOp, bw, "application-received", bytes, "browser-epoch");

  t.p(8000, "stream", { phase: "begin" });
  t.pe(8001, "Drain", remoteOp, "request-intake", "receive", { ...pw, direction: "up" });
  if (competing) t.pe(8001, "Drain", remoteOp, "request-intake", "receive", { ...pw, direction: "up" });
  if (firstMarks) {
    appCounter(t.p, 8001, remoteOp, pw, "application-attempted", 0, "proxy-attempt", "first");
    appCounter(t.p, 8001, remoteOp, pw, "application-admitted", 0, "proxy-admit", "first");
  }
  t.be(2, "Drain", localOp, "request-dispatch", "dispatch", { ...bw, direction: "up" });
  browserCount(3, 1188);
  t.be(3, "Drain", localOp, "response-receive", "receive", { ...bw, frameKind: "header", sizeBytes: 1188, status: 200 });

  const frames = [65574, 131148, 262296].map((bytes, index) => {
    const proxyAt = 8002 + index;
    const attempted = appCounter(t.p, proxyAt, remoteOp, pw, "application-attempted", bytes, "proxy-attempt");
    const dispatch = t.pe(proxyAt, "Drain", remoteOp, "native-send", "dispatch", { ...pw, frameKind: "body", sizeBytes: 65574 });
    const admitted = appCounter(t.p, proxyAt, remoteOp, pw, "application-admitted", bytes, "proxy-admit");
    const successful = t.pe(proxyAt, "Drain", remoteOp, "native-send", "observe", { ...pw, frameKind: "body", sizeBytes: 65574 });
    const browserAt = 4 + index;
    const sample = browserCount(browserAt, 1188 + bytes);
    const receipt = t.be(browserAt, "Drain", localOp, "response-receive", "receive",
      { ...bw, frameKind: "body", sizeBytes: 65574 });
    const position = t.be(browserAt, "B4.alloc", `sparse-anchor-${index}`, "position", "end", { value: 6, outcome: "success" });
    const cut = t.locate(browserAt, `sparse-cut-${index}`, "allocation-ready", position);
    return { sample, receipt, cut, attempted, dispatch, admitted, successful };
  });
  // Same lane and packet size on a different late attempt is not this request.
  const other = { ...pw, request: "new-request", wire: "new-wire" };
  t.pe(8010, "Drain", "late-attempt", "request-intake", "receive", { ...other, direction: "up" });
  appCounter(t.p, 8010, "late-attempt", other, "application-attempted", 65574, "retry-attempt");
  t.pe(8010, "Drain", "late-attempt", "native-send", "dispatch", { ...other, frameKind: "body", sizeBytes: 65574 });
  appCounter(t.p, 8010, "late-attempt", other, "application-admitted", 65574, "retry-admit");
  t.pe(8010, "Drain", "late-attempt", "native-send", "observe", { ...other, frameKind: "body", sizeBytes: 65574 });
  t.close();
  return { ...t, frames, native };
}

test("pre-edge counters match the exact repeated native receipt without borrowing the neighbor",
  { timeout: 5000 }, () => {
    const t = sparseNativeReceipt();
    assertTape(t.records);
    const [{ sample, receipt, dispatch, admitted, successful }, second, third] = t.frames;
    const through = result => result.physical.prefixes.find(prefix => prefix.owner === t.pOwner)?.through;
    const missed = (result, receipt, reason) => result.gaps.some(gap => gap.kind === "gap" && gap.reason === reason &&
      gap.row === "Drain" && gap.request === t.native.request &&
      gap.evidence.some(value => value.owner === t.bOwner && value.sequence === receipt.sequence));

    const movedReceipt = swapBrowserObservation(receipt, sample);
    for (const [records, label, wrong = receipt] of [
      [t.records.map(row => row === sample ? swapBrowserObservation(sample, receipt) :
        row === receipt ? movedReceipt : row), "count moved across first receipt", movedReceipt],
      [t.records.map(row => row === sample ? withNeutralObservation(row) : row), "missing first count"],
      [replace(t, second.sample, { bytes: sample.bytes - 1 }), "counter regression", second.receipt],
      [replace(t, sample, { counter: "other-counter-epoch" }), "wrong counter epoch"],
      [replace(t, sample, { lane: "foreign-lane" }), "wrong counter lane"],
      [replace(t, sample, { request: "other-request" }), "wrong counter request"],
      [replace(t, sample, { scope: { ...t.scope, generation: 1 } }), "wrong counter scope"],
      [replace(t, admitted, { reason: "unobserved" }), "missing actual admission count"],
      [replace(t, successful, { kind: "native-ambiguous", frameKind: undefined, reason: "unobserved" }), "missing successful native handoff"]
    ]) {
      assertTape(records);
      const broken = replay(records, third.cut.cut);
      assert.ok(missed(broken, wrong, "missing-peer"), label);
      const witness = broken.physical.lanePairs.find(pair => pair.directions.includes("down"));
      assert.ok(!witness?.evidence.some(value => value.owner === t.bOwner && value.sequence === wrong.sequence), label);
    }

    for (const frame of t.frames) {
      const result = replay(t.records, frame.cut.cut);
      assert.equal(through(result), frame.dispatch.sequence,
        `sparse pre-edge receipt ${frame.receipt.sequence} authenticates only its exact remote dispatch`);
      assert.ok(result.physical.lanePairs.some(pair => pair.directions.includes("down") &&
        pair.evidence.some(value => value.owner === t.pOwner && value.sequence === frame.dispatch.sequence) &&
        pair.evidence.some(value => value.owner === t.bOwner && value.sequence === frame.receipt.sequence)));
      assert.ok(!missed(result, frame.receipt, "missing-peer"));
      assert.ok(!result.physical.counters.some(counter => counter.status === "completed" && counter.layer === "body-accepted"),
        "no ordinary body receipt certifies terminal completion");
    }

    const ambiguous = sparseNativeReceipt({ competing: true });
    assertTape(ambiguous.records);
    const result = replay(ambiguous.records, ambiguous.frames[0].cut.cut);
    assert.ok(missed(result, ambiguous.frames[0].receipt, "ambiguous-peer"), "competing actual intakes cannot authenticate one prefix");
    assert.ok(through(result) == null || through(result) < dispatch.sequence);
  });

test("an ordinary receipt cannot borrow a conflicting proof-only admitted counter beyond its dispatch",
  { timeout: 5000 }, () => {
    const t = sparseNativeReceipt({ firstMarks: true });
    const [{ receipt, cut, dispatch, admitted, successful }, later] = t.frames;
    assert.ok(dispatch.sequence < admitted.sequence && admitted.sequence < successful.sequence &&
      successful.sequence < later.dispatch.sequence);
    const prefix = result => result.physical.prefixes.find(value => value.owner === t.pOwner);
    const peer = result => result.physical.lanePairs.some(pair => pair.directions.includes("down") &&
      pair.evidence.some(value => value.owner === t.bOwner && value.sequence === receipt.sequence) &&
      pair.evidence.some(value => value.owner === t.pOwner && value.sequence === dispatch.sequence));
    const bounded = (result, maximum, label) => {
      assert.ok(prefix(result) === undefined || prefix(result).through <= maximum, label);
      assert.ok(!result.rows.Drain.operations.some(op => op.evidence.some(value =>
        value.owner === t.pOwner && value.sequence > maximum)), label);
      assert.ok(!result.physical.counters.some(value => value.status === "completed" && value.layer === "body-accepted"), label);
    };
    const first = replay(t.records, cut.cut);
    assertTape(t.records);
    const exact = { ...admitted };
    const conflict = { ...admitted, bytes: admitted.bytes + 1 };
    assertTape([exact, conflict]);
    for (const duplicate of [[exact, ...t.records], [...t.records, exact]]) {
      assert.deepEqual(replay(duplicate, cut.cut), first, "an identical record has no second effect");
    }
    for (const [rows, label] of [
      [replace(t, admitted, { reason: "unobserved" }), "missing observed admission quantity"],
      [[...t.records, conflict], "original first"],
      [[conflict, ...t.records], "conflicting count first"],
      [replace(t, admitted, { lane: "foreign-proxy-lane" }), "foreign admission lane"],
      [replace(t, admitted, { request: "foreign-request" }), "foreign admission request"],
      [replace(t, admitted, { counter: "foreign-epoch" }), "foreign admission epoch"]
    ]) {
      assertTape(rows);
      const unproved = replay(rows, cut.cut);
      assert.ok(!peer(unproved), label);
      assert.ok(unproved.gaps.some(gap => gap.kind === "gap" &&
        (gap.reason === "conflicting-duplicate" && gap.evidence.some(value => value.owner === t.pOwner && value.sequence === admitted.sequence) ||
         gap.reason === "missing-peer" && gap.row === "Drain" &&
         gap.evidence.some(value => value.owner === t.bOwner && value.sequence === receipt.sequence))), label);
      bounded(unproved, dispatch.sequence - 1, label);
    }
    assert.equal(prefix(first)?.through, dispatch.sequence, "the successful return certifies the dispatch, not its own later sequence");
    assert.ok(peer(first), "the non-conflicting admission certifies the exact receipt");
    bounded(first, dispatch.sequence, "neither the proof-only counter nor any later send reaches the early cut");
  });

test("a trace that names the row SessionRetry is refused as one that names an unknown row", () => {
  const t = tape();
  const retry = row => t.be(10, row, "retry-a", "retry-timer", "begin");
  for (const row of ["PlaylistRetry", "HlsCancel"]) assert.equal(contract.validateActualTrace(retry(row)), null, row);
  const unknown = contract.validateActualTrace(retry("NoSuchRow"));
  assert.notEqual(unknown, null);
  assert.deepEqual(contract.validateActualTrace(retry("SessionRetry")), unknown);
});

// Contract-only B6.a.p cases: an old independently measured native load, an
// actual current selection observation, and two unrelated real position cuts.
// A retention observation is not a new parser milestone or network attempt.
const PLAYLIST_RETENTION = { timeout: 10000 };
const playlistIdentity = { player: "playlist-player", selection: "sound-selection", item: "accepted-audio-playlist", stream: "alt-audio" };
function playlistRetentionTape() {
  const t = tape();
  const selection = { player: playlistIdentity.player, selection: playlistIdentity.selection, audioState: "separate", trackCount: 1, outcome: "success" };
  t.be(2, "AudioList", "old-audio-inventory", "inventory", "end", selection);
  const load = envelope(t, 3, 5, "old-audio-transport", playlistIdentity.item, {
    media: playlistIdentity, row: "B6.a.p", proxyRow: null, request: "old-audio-request", wire: "old-audio-wire", traffic: "playlist", load: "audio-playlist", attempt: 0
  });
  const parsed = t.be(5.2, "B6.a.p", load.accepted.op, "parse-playlist", "end",
    { ...load.info, ...load.bw, predecessor: point(load.accepted), outcome: "success" });
  const oldCut = t.locate(5.3, "old-native-playlist", "body-accepted", load.admission, { player: playlistIdentity.player, selection: playlistIdentity.selection, item: playlistIdentity.item });
  const next = { ...t.scope, revision: 2, generation: 1, seekId: "new-revision-seek" };
  t.b(6, "action", { page: next.page, action: next.action, revision: next.revision, originAt: t.input.originAt, kind: "retry", phase: "revise" });
  const current = underScope(t, next, t.input.originAt);
  current.be(6.1, "AudioList", "current-audio-inventory", "inventory", "end", selection);
  const beforePosition = current.be(6.2, "B4.alloc", "before-playlist-observation", "position", "end", { value: 0, outcome: "success" });
  const before = current.locate(6.3, "before-playlist-retention", "allocation-ready", beforePosition);
  const retained = current.be(7, "B6.a.p", "current-playlist-retention", "playlist-retained", "end", {
    ...playlistIdentity, predecessor: point(parsed), outcome: "success", reason: "retained-page"
  });
  const afterPosition = current.be(7.1, "B4.alloc", "after-playlist-observation", "position", "end", { value: 1, outcome: "success" });
  const after = current.locate(7.2, "after-playlist-retention", "allocation-ready", afterPosition);
  const replacement = current.be(8, "AudioChange", "actual-audio-replacement", "soundtrack", "end", {
    player: playlistIdentity.player, selection: "replacement-selection", stream: "alt-audio", outcome: "success"
  });
  const replacementPosition = current.be(8.1, "B4.alloc", "after-actual-replacement", "position", "end", { value: 2, outcome: "success" });
  const later = current.locate(8.2, "after-playlist-replacement", "allocation-ready", replacementPosition);
  t.close();
  return { ...t, load, parsed, oldCut, before, retained, after, replacement, later, next };
}
const retainedOp = (result, t) => result.rows["B6.a.p"].operations.find(operation => operation.op === t.retained.op);
const certifiedRetention = (result, t) => {
  const op = retainedOp(result, t);
  return op?.state === "held" && ["current", "retained"].includes(op.relation);
};
const nativeRetainedReplay = (records, t, cut = t.after) => replay(records, cut.cut, t.next);
const replaceWithNeutral = (t, target) => t.records.map(row => row === target ? withNeutralObservation(row) : row);
const validNewRetention = (record) => assert.equal(contract.validateActualTrace(record), null, JSON.stringify(record));

test("playlist retention historical native transfer and parse are independently proved without a current observation", () => {
  const t = playlistRetentionTape();
  const records = replaceWithNeutral(t, t.retained);
  assertTape(records);
  const history = replay(records, t.oldCut.cut);
  assert.equal(history.coverage, true);
  const observed = item(history, playlistIdentity.item);
  assert.equal(observed.transfer.state, "completed");
  assert.equal(observed.transfer.acceptedBytes, 17);
  assert.equal(observed.page.state, "completed");
  assert.ok(observed.page.evidence.some(witness => witness.sequence === t.parsed.sequence));
  const before = nativeRetainedReplay(records, t);
  assert.equal(before.rows["B6.a.p"].state, "unknown", "an old native playlist does not establish a current retention");
  assert.ok(!certifiedRetention(before, t));
});

test("playlist retention validates only strict bounded browser B6.a.p positive and unavailable variants", PLAYLIST_RETENTION, () => {
  const t = playlistRetentionTape(), row = t.retained;
  validNewRetention(row);
  const max = "x".repeat(128);
  const maximal = { ...row, incarnation: max, op: "o".repeat(128), player: max, selection: max, item: max,
    scope: { page: max, action: max, consumer: max, seekId: max, generation: max, revision: Number.MAX_SAFE_INTEGER },
    sequence: Number.MAX_SAFE_INTEGER, predecessor: { owner: max, op: "p".repeat(128), phase: "end", sequence: Number.MAX_SAFE_INTEGER - 1 } };
  const oversized = Buffer.byteLength(JSON.stringify(maximal));
  assert.ok(oversized > MAX_ACTUAL_TRACE_BYTES, "individual maximum identities do not bypass the aggregate record bound");
  assert.equal(contract.validateActualTrace(maximal)?.reason, "size");
  const bounded = { ...maximal, item: max.slice(0, max.length - (oversized - MAX_ACTUAL_TRACE_BYTES)) };
  assert.equal(Buffer.byteLength(JSON.stringify(bounded)), MAX_ACTUAL_TRACE_BYTES);
  validNewRetention(bounded);
  assert.equal(contract.validateActualTrace({ ...bounded, item: `${bounded.item}x` })?.reason, "size");
  for (const [label, patch] of [
    ["foreign row", { row: "B5" }], ["foreign producer", { producer: "proxy", incarnation: "other-owner" }],
    ["foreign browser page", { incarnation: "other-page" }], ["foreign predecessor owner", { predecessor: { ...row.predecessor, owner: "other-page" } }],
    ["preceding request not a completed parse", { predecessor: { ...row.predecessor, phase: "dispatch" } }],
    ["future predecessor", { predecessor: { ...row.predecessor, sequence: row.sequence + 1 } }],
    ["zero predecessor", { predecessor: { ...row.predecessor, sequence: 0 } }],
    ["same operation", { op: row.predecessor.op }], ["wrong scope", { scope: { ...row.scope, seekId: 2 } }],
    ["missing player", { player: undefined }], ["missing selection", { selection: undefined }], ["missing item", { item: undefined }],
    ["wrong stream", { stream: "main" }], ["missing stream", { stream: undefined }],
    ["missing predecessor", { predecessor: undefined }], ["wrong phase", { phase: "ready" }],
    ["missing success", { outcome: undefined }], ["wrong reason", { reason: "retained-proxy" }],
    ["byte reconstruction", { sizeBytes: 0 }], ["transfer identity", { request: "new-request", wire: "new-wire", attempt: 0 }],
    ["parse time", { startedAt: 6, endedAt: 7 }], ["deadline", { dueAt: 8 }], ["HTTP status", { status: 200 }],
    ["retained init", { initMode: "page-retained" }], ["media fragment", { sn: 0, chunk: "chunk", buffer: "buffer" }],
    ["oversized identity", { item: "x".repeat(129) }]
  ]) {
    const invalid = Object.fromEntries(Object.entries({ ...row, ...patch }).filter(([, value]) => value !== undefined));
    assert.ok(contract.validateActualTrace(invalid), label);
  }
  const { item: _item, outcome: _outcome, predecessor: _prior, ...unknownBase } = row;
  for (const reason of ["missing-bound", "missing-predecessor", "missing-identity", "unobserved"]) {
    const unknown = { ...unknownBase, phase: "observe", reason };
    validNewRetention(unknown);
    for (const fake of [{ predecessor: row.predecessor }, { outcome: "success" }, { sizeBytes: 0 }, { reason: "retained-page" }]) {
      assert.ok(contract.validateActualTrace({ ...unknown, ...fake }), `unknown cannot become positive: ${JSON.stringify(fake)}`);
    }
  }
});

test("playlist retention only establishes current held lineage after publication and projects no new transfer or time", PLAYLIST_RETENTION, () => {
  const t = playlistRetentionTape();
  assertTape(t.records);
  const prefix = nativeRetainedReplay(t.records, t, t.before);
  assert.equal(prefix.rows["B6.a.p"].state, "unknown");
  assert.equal(retainedOp(prefix, t), undefined, "suffix cannot establish an earlier cut");
  const result = nativeRetainedReplay(t.records, t);
  assert.ok(certifiedRetention(result, t), JSON.stringify(result.rows["B6.a.p"]));
  const op = retainedOp(result, t);
  assert.equal(op.relation, "retained");
  assert.deepEqual(op.scope, t.next);
  assert.deepEqual([op.player, op.selection, op.item, op.stream], Object.values(playlistIdentity));
  const observed = item(result, playlistIdentity.item);
  assert.equal(observed.transfer.state, "held");
  assert.deepEqual([observed.transfer.currentAttempt, observed.transfer.remainingBytes, observed.transfer.totalBytes,
    observed.transfer.receivedBytes, observed.transfer.acceptedBytes], [null, null, null, null, null]);
  assert.deepEqual(observed.transfer.attempts, []);
  assert.deepEqual(observed.buffers, []);
  assert.equal(observed.page.remainingWork, null);
  assert.ok(!result.intervals.spans.some(span => span.op === t.retained.op));
  const evidence = [...op.evidence, ...op.predecessors, ...observed.evidence, ...observed.transfer.evidence, ...observed.page.evidence, ...observed.page.predecessors];
  for (const witness of [t.retained, t.parsed, t.load.accepted, t.load.asked, t.load.dispatch, t.load.receipt, t.load.done]) {
    assert.ok(evidence.some(locator => locator.owner === witness.incarnation && locator.sequence === witness.sequence), `exact lineage ${witness.kind}`);
  }
  assert.equal(nativeRetainedReplay(t.records, t, t.later).rows["B6.a.p"].state, "unknown", "actual later selection replacement retracts retention");
  assert.deepEqual(nativeRetainedReplay(t.records, t), result, "later replacement must not rewrite earlier immutable cut");
});

test("playlist retention refuses mismatched native scope, ambiguous slots or attempts, and missing transfer or parse authority", PLAYLIST_RETENTION, () => {
  const t = playlistRetentionTape();
  validNewRetention(t.retained);
  const denied = [
    ["foreign consumer", replace(t, t.retained, { scope: { ...t.next, consumer: "foreign-consumer" } })],
    ["stale revision", replace(t, t.retained, { scope: t.scope })],
    ["stale seek", replace(t, t.retained, { scope: { ...t.next, seekId: t.scope.seekId } })],
    ["stale generation", replace(t, t.retained, { scope: { ...t.next, generation: t.scope.generation } })],
    ["different action", replace(t, t.retained, { scope: { ...t.next, action: "other-action" } })],
    ["different player", replace(t, t.retained, { player: "different-player" })],
    ["different selection", replace(t, t.retained, { selection: "different-selection" })],
    ["different item", replace(t, t.retained, { item: "different-item" })],
    ["wrong parser op", replace(t, t.retained, { predecessor: { ...t.retained.predecessor, op: "different-parser" } })],
    ["wrong parser row", replace(t, t.parsed, { row: "B5" })],
    ["wrong historical attempt", replace(t, t.parsed, { attempt: 1 })],
    ["body is not parse", replace(t, t.retained, { predecessor: point(t.load.accepted) })],
    ["missing old parser", replaceWithNeutral(t, t.parsed)],
    ["missing old body", replaceWithNeutral(t, t.load.accepted)],
    ["missing old dispatch", replaceWithNeutral(t, t.load.dispatch)],
    ["missing old receipt", replaceWithNeutral(t, t.load.receipt)],
    ["missing old acceptance", replaceWithNeutral(t, t.load.admission)],
    ["ambiguous native dispatch", t.records.map(row => row.op === "old-audio-inventory" ? { ...t.load.dispatch, sequence: row.sequence, at: row.at } : row)],
    ["missing exact acceptance counter", replaceWithNeutral(t, t.load.acceptedCount)],
    ["disputed original parse slot", [...t.records, { ...t.parsed, item: "unrelated-playlist" }]],
    ["disputed current native slot", [...t.records, { ...t.retained, item: "different-item" }]],
    ["replacement before claim", replace(t, t.before, { event: "delivery-edge", row: "AudioChange", kind: "soundtrack", phase: "end",
      player: playlistIdentity.player, selection: "replacement-selection", stream: "alt-audio", outcome: "success", cut: undefined, originAt: undefined })]
  ];
  for (const [reason, rows] of denied) {
    const records = rows.map(row => Object.fromEntries(Object.entries(row).filter(([, value]) => value !== undefined)));
    assertTape(records);
    const result = nativeRetainedReplay(records, t);
    assert.ok(!certifiedRetention(result, t), reason);
    assert.ok(!result.items.some(value => value.transfer.state === "held" && value.item === playlistIdentity.item), reason);
  }
});

test("playlist retention explicit current unavailable remains unknown and never invents a retained item", PLAYLIST_RETENTION, () => {
  const t = playlistRetentionTape();
  const rows = replace(t, t.retained, { phase: "observe", reason: "missing-predecessor", predecessor: undefined, outcome: undefined, item: undefined })
    .map(row => Object.fromEntries(Object.entries(row).filter(([, value]) => value !== undefined)));
  assertTape(rows);
  const result = nativeRetainedReplay(rows, t);
  const op = retainedOp(result, t);
  assert.equal(op?.state, "unknown");
  assert.equal(op?.reason, "missing-predecessor");
  assert.deepEqual(op?.predecessors, []);
  assert.equal(op?.outcome, null);
  assert.ok(op?.evidence.some(locator => locator.owner === t.retained.incarnation && locator.sequence === t.retained.sequence));
  assert.ok(!result.items.some(value => value.transfer.state === "held"));
  assert.ok(!result.intervals.spans.some(span => span.op === t.retained.op));
});

test("playlist retention retracts after an actual current native audio inventory becomes unknown, without rewriting the earlier cut", PLAYLIST_RETENTION, () => {
  const t = playlistRetentionTape();
  const unknown = { row: "AudioList", kind: "inventory", phase: "observe", audioState: "unknown", reason: "audio-unknown",
    selection: playlistIdentity.selection, stream: undefined, outcome: undefined };
  const observations = scope => replace(t, t.replacement, { ...unknown, scope })
    .map(row => Object.fromEntries(Object.entries(row).filter(([, value]) => value !== undefined)));
  const unrelated = observations({ ...t.next, consumer: "another-consumer" });
  assertTape(unrelated);
  assert.ok(certifiedRetention(nativeRetainedReplay(unrelated, t, t.later), t), "an unrelated consumer's unknown selection cannot retire this native association");
  const records = observations(t.next);
  assertTape(records);
  const earlier = nativeRetainedReplay(records, t);
  assert.ok(certifiedRetention(earlier, t), "actual previously installed playlist remains held at the earlier cut");
  const later = nativeRetainedReplay(records, t, t.later);
  assert.equal(later.rows["B6.a.p"].state, "unknown", "a later actual current native inventory has withdrawn the known separate-audio selection");
  assert.ok(!certifiedRetention(later, t));
  assert.ok(!later.items.some(value => value.item === playlistIdentity.item && value.transfer.state === "held"));
  assert.deepEqual(nativeRetainedReplay(records, t), earlier);
});

function directPlaylistProof(records, t, throughSequence, options = {}) {
  assert.equal(typeof deliveryReplay.resolvePlaylistRetentions, "function", "the shared exact retained lineage query is independent of a current cut selector");
  return deliveryReplay.resolvePlaylistRetentions(records, { scope: t.next, throughSequence, originAt: t.input.originAt, ...options });
}
const directRow = (result, record) => result.find(row => row.owner === record.incarnation && row.sequence === record.sequence);
function assertDirectHeld(result, retained, t) {
  const proof = directRow(result, retained);
  assert.equal(proof?.state, "held");
  assert.equal(proof.reason, "retained-page");
  assert.deepEqual(proof.scope, t.next);
  for (const row of [retained, t.parsed, t.load.accepted, t.load.asked, t.load.dispatch, t.load.receipt, t.load.done, t.oldCut]) {
    assert.ok(proof.evidence.some(loc => loc.owner === row.incarnation && loc.sequence === row.sequence), `exact source ${row.kind}`);
  }
  return proof;
}
const unknownAudioInventory = t => ({ ...t.replacement, row: "AudioList", kind: "inventory", phase: "observe", audioState: "unknown",
  reason: "audio-unknown", selection: playlistIdentity.selection, stream: undefined, outcome: undefined });
const omitUndefined = row => Object.fromEntries(Object.entries(row).filter(([, value]) => value !== undefined));

test("playlist retention direct native proof requires no current selected cut and respects visible browser chronology", PLAYLIST_RETENTION, () => {
  const t = playlistRetentionTape();
  const noCurrentCuts = t.records.map(row => row.event === "delivery-cut" && row !== t.oldCut ? withNeutralObservation(row) : row);
  const records = noCurrentCuts.map(row => row === t.replacement ? omitUndefined(unknownAudioInventory(t)) : row);
  assertTape(records);
  assert.equal(records.filter(row => row.event === "delivery-cut").length, 1, "only the real historical accepted-body milestone remains");
  const earlier = directPlaylistProof(records, t, t.before.sequence);
  assert.ok(!earlier.some(row => row.state === "held"));
  let work = 0;
  const visible = directPlaylistProof(records, t, t.retained.sequence, { charge(count) { assert.ok(Number.isSafeInteger(count) && count >= 0); work += count; } });
  assertDirectHeld(visible, t.retained, t);
  assert.ok(work > 0 && work < records.length * records.length * 4, `charged bounded query work=${work}`);
  const later = directPlaylistProof(records, t, t.later.sequence);
  assert.ok(!later.some(row => row.state === "held"));
  assert.deepEqual(directPlaylistProof(records, t, t.retained.sequence), visible, "future observation cannot rewrite the prior query");
  const noPriorCut = records.map(row => row === t.oldCut ? withNeutralObservation(row) : row);
  assert.ok(!directPlaylistProof(noPriorCut, t, t.retained.sequence).some(row => row.state === "held"));
  const oldPeerAbsent = records.filter(row => row.incarnation !== t.pOwner);
  assert.ok(!directPlaylistProof(oldPeerAbsent, t, t.retained.sequence).some(row => row.state === "held"));
  const beforeClaimUnknown = records.map(row => row.sequence === t.before.sequence && row.incarnation === t.bOwner ?
    omitUndefined({ ...unknownAudioInventory(t), sequence: row.sequence, at: row.at }) : row);
  assertTape(beforeClaimUnknown);
  assert.ok(!directPlaylistProof(beforeClaimUnknown, t, t.retained.sequence).some(row => row.state === "held"));
});

// A real arbitrary-sequence paired checkpoint, with an intentionally filtered
// readiness slot kept solely in raw continuity. The old accepted transfer is
// precisely the unchanged native request/receipt/counters and actual old cut.
function playlistApertureTape() {
  const base = playlistRetentionTape();
  const proxyOwner = base.pOwner, workerOwner = "playlist-worker-owner", page = base.bOwner;
  const capture = "6d55e226-f34b-4dd7-b2a7-f6287ffeebff";
  const epoch = "1798811230.25", workerEpoch = "1798811243.5";
  const checkpointRef = row => ({ owner: row.incarnation, sequence: row.sequence, epoch: row.epoch });
  const pair = (phase, nonce, browserAt, sequence, proxyAt, pSequence, workerAt, wSequence, scope) => {
    const body = { capture, checkpoint: nonce, page, phase, ...(scope ? { scope } : {}) };
    const w = { version: 2, producer: "worker", incarnation: workerOwner, sequence: wSequence, at: workerAt, event: "capture-checkpoint", ...body, epoch: workerEpoch, highWater: wSequence };
    const p = { version: 2, producer: "proxy", incarnation: proxyOwner, sequence: pSequence, at: proxyAt, event: "capture-checkpoint", ...body, epoch, highWater: pSequence, worker: checkpointRef(w) };
    const b = { version: 2, producer: "browser", incarnation: page, sequence, at: browserAt, event: "capture-checkpoint", ...body, worker: checkpointRef(w), proxy: checkpointRef(p) };
    assert.ok(contract.matchesCaptureCheckpointReceipt(b, p, w));
    return { b, p, w };
  };
  const bSequence = sequence => sequence + Number(sequence >= 4) + Number(sequence >= base.retained.sequence);
  const pSequence = sequence => sequence === 1 ? 31 : sequence + 31;
  const remap = row => {
    const sequence = row.producer === "browser" ? bSequence(row.sequence) : pSequence(row.sequence);
    const predecessor = row.predecessor && { ...row.predecessor, sequence: row.predecessor.owner === page ? bSequence(row.predecessor.sequence) : pSequence(row.predecessor.sequence) };
    return { ...row, sequence, ...(predecessor ? { predecessor } : {}) };
  };
  const start = pair("start", "50325dd2-fc14-4a63-84e8-66f391b42774", 1, 4, 90000, 31, 80000, 17);
  const filtered = { version: 2, producer: "proxy", incarnation: proxyOwner, sequence: 32, at: 90000,
    event: "readiness-observation", page, action: base.scope.action, revision: base.scope.revision, consumer: base.scope.consumer,
    seekId: base.scope.seekId, request: "unreceived-control-request", phase: "computed", result: "not-received", serviceStart: 90000, serviceEnd: 90000, ready: true };
  const oldProxy = base.records.filter(row => row.producer === "proxy" && row.event !== "stream").map(remap);
  const oldDone = oldProxy.at(-1);
  const currentRequest = "current-diagnostic-request", currentWire = "current-diagnostic-wire";
  const currentNative = { request: currentRequest, wire: currentWire, traffic: "control", direction: "up" };
  const intake = { version: 2, producer: "proxy", incarnation: proxyOwner, sequence: oldDone.sequence + 1, at: oldDone.at + 1,
    event: "delivery-edge", scope: base.next, row: "Drain", op: "current-diagnostic-intake", kind: "request-intake", phase: "receive", ...pPath, ...currentNative };
  const { page: _page, ...scope } = base.next;
  const sample = pair("sample", "60325dd2-fc14-4a63-84e8-66f391b42774", 6.8, bSequence(base.retained.sequence) - 1,
    intake.at + 1, intake.sequence + 1, 80001, 18, { ...scope, request: currentRequest });
  const browser = base.records.filter(row => row.producer === "browser").map(row => {
    const mapped = remap(row);
    if (row === base.before) {
      const { cut: _cut, originAt: _origin, ...rest } = mapped;
      return { ...rest, event: "delivery-edge", row: "Drain", kind: "request-dispatch", phase: "dispatch", op: "current-diagnostic-dispatch", ...bPath, ...currentNative };
    }
    if (row.event === "stream" && row.phase === "end") return { ...mapped, highWater: mapped.sequence };
    return mapped;
  });
  browser.push(start.b, sample.b);
  browser.sort((a, b) => a.sequence - b.sequence);
  const rawProxy = [start.p, filtered, ...oldProxy, intake, sample.p], rawWorker = [start.w, sample.w];
  const prefixes = [rawProxy, rawWorker].map(records => ({ owner: records[0].incarnation, fromSequence: records[0].sequence,
    throughSequence: records.at(-1).sequence, at: sample.b.at, records, startReceipt: start.b, proxyStart: start.p, workerStart: start.w }));
  const records = [...browser, ...rawProxy.filter(row => row !== filtered), ...rawWorker];
  const t = { ...base, retained: remap(base.retained), parsed: remap(base.parsed), oldCut: remap(base.oldCut),
    load: Object.fromEntries(Object.entries(base.load).map(([key, value]) => [key, value?.event ? remap(value) : value])) };
  assertTape([...browser, ...rawProxy, ...rawWorker]);
  return { t, records, prefixes, rawProxy, rawWorker, filtered, start, sample, oldDone };
}

test("playlist retention direct proof admits arbitrary native aperture only through actual verified paired continuity and exact logical source evidence", PLAYLIST_RETENTION, () => {
  const a = playlistApertureTape(), { t, records, prefixes } = a;
  const query = (rows = records, verifiedPrefixes = prefixes) => directPlaylistProof(rows, t, t.retained.sequence, { verifiedPrefixes });
  const held = assertDirectHeld(query(), t.retained, t);
  assert.ok(!held.evidence.some(loc => loc.owner === a.filtered.incarnation && loc.sequence === a.filtered.sequence), "filtered readiness supplies continuity, never actual transfer proof");
  for (const marker of [a.start.b, a.start.p, a.start.w]) {
    assert.ok(held.evidence.some(loc => loc.owner === marker.incarnation && loc.sequence === marker.sequence), "actual native start triple supplies window authority");
  }
  for (const marker of [a.sample.b, a.sample.p, a.sample.w]) {
    assert.ok(held.evidence.some(loc => loc.owner === marker.incarnation && loc.sequence === marker.sequence), "actual native boundary sample triple supplies visible window authority");
  }
  assert.ok(!query(records, []).some(row => row.state === "held"), "an arbitrary native starting sequence has no standalone authority");
  assert.ok(!certifiedRetention(replay(records, t.after.cut, t.next), t), "standalone cuts still require strict owner begin");
  const replacePrefix = (owner, fields) => prefixes.map(prefix => prefix.owner === owner ? { ...prefix, ...fields } : prefix);
  const peer = a.rawProxy[0].incarnation;
  const missingStart = records.filter(row => row !== a.start.b);
  const missingReceipt = records.filter(row => row.incarnation !== t.load.receipt.incarnation || row.sequence !== t.load.receipt.sequence);
  const omittedActualPeer = records.filter(row => row.incarnation !== a.oldDone.incarnation || row.sequence !== a.oldDone.sequence);
  const selfLoss = { version: 2, producer: "proxy", incarnation: peer, sequence: a.filtered.sequence, at: a.filtered.at,
    event: "loss", reason: "capture-gap", count: 1, owner: peer };
  const aliasLoss = { ...selfLoss, owner: "unrelated-source-alias" };
  assertTape([selfLoss, aliasLoss]);
  const withRaw = row => a.rawProxy.map(record => record === a.filtered ? row : record);
  const lossRecords = [...records, aliasLoss];
  assertDirectHeld(query(lossRecords, replacePrefix(peer, { records: withRaw(aliasLoss) })), t.retained, t);
  for (const [label, rows, authority] of [
    ["missing actual browser start", missingStart, prefixes],
    ["missing native transfer receipt", missingReceipt, prefixes],
    ["peer absent from admitted view despite raw continuity", omittedActualPeer, prefixes],
    ["forged start receipt", records, replacePrefix(peer, { startReceipt: { ...a.start.b, checkpoint: a.sample.b.checkpoint } })],
    ["wrong paired worker", records, replacePrefix(peer, { workerStart: { ...a.start.w, incarnation: "wrong-worker-owner" } })],
    ["unwitnessed first sequence", records, replacePrefix(peer, { fromSequence: a.filtered.sequence })],
    ["raw continuity missing interior slot", records, replacePrefix(peer, { records: a.rawProxy.filter(row => row !== a.filtered) })],
    ["actual self interruption", [...records, selfLoss], replacePrefix(peer, { records: withRaw(selfLoss) })],
    ["peer beyond verified high-water", records, replacePrefix(peer, { throughSequence: a.oldDone.sequence - 1, records: a.rawProxy.filter(row => row.sequence < a.oldDone.sequence) })]
  ]) assert.ok(!query(rows, authority).some(value => value.state === "held"), label);
});

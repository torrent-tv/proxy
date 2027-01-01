import assert from "node:assert/strict";
import { test } from "node:test";
import * as trace from "../../contract/actual-trace.js";
import * as contract from "../../contract/envelope.js";
import { atom, browserCut, context, deliveryScope, epoch, nativeRecord, proxyOwner, scope, tape, target, unknown } from "./helpers/forecast-prediction-fixtures.js";

const event = (type, fields) => nativeRecord("proxy", proxyOwner, 2, 70, type, fields);
const validate = contract.validateActualTrace;
const valid = row => assert.equal(validate(row), null, `${row.event}/${row.phase ?? row.atom ?? row.target} is a bounded v2 forecast fact`);
const invalid = (row, label) => assert.ok(validate(row)?.reason, label);

function prediction(patch = {}) {
  return event("prediction-atom", { cut: "cut-a", ordinal: 1, ...atom("atom-a", patch) });
}
function bind(actual = { kind: "opening", row: "Merge", op: "native-op", edge: "native-edge" }, patch = {}) {
  return event("prediction-bind", { target: "physical-lifetime", epoch, scope, actual, ...patch });
}
function begin(patch = {}) {
  return event("prediction-cut", { phase: "begin", cut: "cut-a", kind: "proxy-continuity", scope,
    epoch, captureAt: 60, originAt: 50, atoms: 1, state: "known", result: "original-result", ...patch });
}

test("the v2 dispatch and envelope publish exactly the bounded forecast record families", () => {
  for (const api of [trace, contract]) {
    assert.equal(api.MAX_FORECAST_PREDICTION_ATOMS, 128, "the capture cap is shared by producer and reader");
    assert.equal(api.MAX_FORECAST_PREDICTION_PREDECESSORS, 8);
    assert.deepEqual([...api.FORECAST_PREDICTION_EVENTS].sort(),
      ["prediction-atom", "prediction-bind", "prediction-cut", "prediction-reference"]);
  }
  const reference = event("prediction-reference", { kind: "proxy-continuity", result: "original-result", scope, state: "retained" });
  const seal = event("prediction-cut", { phase: "seal", cut: "cut-a", atoms: 1, state: "complete" });
  for (const row of [begin(), seal, prediction(), bind(), reference]) {
    valid(row);
    const decoded = JSON.parse(JSON.stringify(row));
    assert.deepEqual(decoded, row);
    valid(decoded);
  }
  for (const row of [begin(), seal, prediction(), bind(), reference]) {
    invalid({ ...row, observedAt: row.at }, "publication is the sole envelope clock");
  }
  invalid({ ...reference, state: "computed" }, "a reference cannot calculate a new result");
  invalid({ ...reference, originAt: 20 }, "a poll cannot rebase the prediction");
});

test("capture count, original time and proxy request scope are strict", () => {
  valid(begin({ atoms: 128, originAt: 0 }));
  valid(begin({ atoms: 0, state: "unknown", reason: "overflow" }));
  for (const [label, patch] of [
    ["one beyond atom bound", { atoms: 129 }], ["fractional count", { atoms: 1.5 }],
    ["publication precedes input capture", { captureAt: 71 }], ["capture precedes model origin", { originAt: 61 }],
    ["unknown is not an epoch", { epoch: "unknown" }], ["noncanonical epoch", { epoch: "01770000000000" }],
    ["unsafe numeric epoch", { epoch: "9007199254740992" }], ["proxy cut lacks request", { scope: { ...scope, request: undefined } }],
    ["unknown seek is not null seek", { scope: { ...scope, seekId: undefined } }],
    ["readiness run is mandatory", { result: undefined }], ["startup has no readiness result", { kind: "proxy-startup" }],
    ["numeric attempt belongs to a different namespace", { scope: { ...scope, attempt: 7 } }],
    ["known state cannot carry a reason", { reason: "unavailable" }]
  ]) invalid(begin(patch), label);
  const seal = event("prediction-cut", { phase: "seal", cut: "cut-a", atoms: 0, state: "incomplete", reason: "capture-gap" });
  valid(seal);
  invalid({ ...seal, state: "complete" }, "a loss cannot seal as complete");
  invalid({ ...seal, reason: "unavailable" }, "seal describes capture integrity, not model availability");
});

test("prediction atoms keep known zero and original finite bounds without coercion", () => {
  const knownZero = prediction({ work: { state: "known", amount: 0, unit: "bytes" }, service: { state: "known", durationMs: 0 },
    release: { state: "known", at: 0 }, start: { state: "known", at: 0 }, finish: { state: "known", at: 0 }, floorAt: 0 });
  valid(knownZero);
  valid(prediction({ work: unknown("unavailable"), finish: { state: "bounded", minAt: 300, maxAt: 400 } }));
  for (const [label, patch] of [
    ["invented amount in unknown work", { work: { state: "unknown", reason: "unavailable", amount: 0 } }],
    ["negative work", { work: { state: "known", amount: -1, unit: "bytes" } }],
    ["unsafe mark", { finish: { state: "known", at: Number.MAX_SAFE_INTEGER + 1 } }],
    ["nonfinite mark", { finish: { state: "known", at: Number.POSITIVE_INFINITY } }],
    ["inverted mark", { finish: { state: "bounded", minAt: 400, maxAt: 300 } }],
    ["finish before start", { finish: { state: "known", at: 99 } }],
    ["not-before exceeds modeled release", { floorAt: 101 }],
    ["milestone cannot carry a replayable service", { role: "milestone" }],
    ["measurements are not arbitrary operations", { operation: "custom" }],
    ["extra nested field", { start: { state: "known", at: 100, source: "raw-source" } }],
    ["unlisted reason cannot carry a source key", { binding: { state: "unmapped", reason: "startup-work-remaining-unknown-secret" } }]
  ]) invalid(prediction(patch), label);
});

test("a sampled rate needs an exact owner and compatible captured quantity", () => {
  const sample = { id: "sample-a", scope: "scope-a", validity: "valid", owner: proxyOwner, epoch,
    startedAt: 10, completedAt: 20, ageMs: 40 };
  const work = { state: "known", amount: 6, unit: "bytes" };
  const service = { state: "known", rate: 3, unit: "bytes", sample };
  valid(prediction({ work, service }));
  for (const [label, patch] of [
    ["unit mismatch", { unit: "pieces" }], ["nonpositive rate", { rate: 0 }], ["no sample", { sample: undefined }],
    ["invalid sample", { sample: { ...sample, validity: "invalid" } }],
    ["missing clock owner", { sample: { ...sample, owner: undefined } }],
    ["inverted sample", { sample: { ...sample, startedAt: 21 } }],
    ["unknown epoch", { sample: { ...sample, epoch: "unknown" } }]
  ]) invalid(prediction({ work, service: { ...service, ...patch } }), label);
});

test("atom and predecessor bounds are independent of the serialized byte budget", () => {
  const atoms = Array.from({ length: 8 }, (_, i) => `pred-${i}`);
  const base = prediction({ atom: "x".repeat(32), predecessors: { state: "known", atoms } });
  valid({ ...base, ordinal: 128 });
  for (const [label, row] of [
    ["zero ordinal", { ...base, ordinal: 0 }], ["ordinal past cap", { ...base, ordinal: 129 }],
    ["overlong local atom ID", { ...base, atom: "a".repeat(33) }],
    ["duplicate predecessor", { ...base, predecessors: { state: "known", atoms: [atoms[0], atoms[0]] } }],
    ["ninth predecessor", { ...base, predecessors: { state: "known", atoms: [...atoms, "extra"] } }],
    ["self dependency", { ...base, predecessors: { state: "known", atoms: [base.atom] } }],
    ["parallel lane cannot point to a serial occupant", { ...base, resource: { state: "known", lane: "a", policy: "parallel", predecessor: "b" } }]
  ]) invalid(row, label);
});

test("oversized or cyclic input cannot be serialized as partial forecast evidence", () => {
  const id = "x".repeat(128);
  const max = Number.MAX_SAFE_INTEGER;
  const work = { state: "known", amount: max, unit: "bytes" };
  const start = max - 1000;
  const row = prediction({
    atom: "a".repeat(32), row: "P4.1", work, floorAt: start,
    predecessors: { state: "known", atoms: Array.from({ length: 8 }, (_, i) => String(i).repeat(32)) },
    resource: { state: "known", lane: id, policy: "serial", predecessor: "p".repeat(32) },
    service: { state: "known", durationMs: 1000, rate: max, unit: "bytes",
      sample: { id: "sample-a", scope: "scope-a", validity: "valid", owner: id, epoch, startedAt: start, completedAt: start, ageMs: 0 } },
    release: { state: "bounded", minAt: start, maxAt: start },
    start: { state: "bounded", minAt: start, maxAt: start },
    finish: { state: "bounded", minAt: max, maxAt: max },
    binding: target("target-a", "proxy", id)
  });
  const large = { ...row, incarnation: id, sequence: max, at: max, cut: id };
  const bytes = Buffer.byteLength(JSON.stringify(large));
  assert.ok(bytes > 1900 && bytes <= 2027, `fixture must cross the byte cap with valid fields; got ${bytes}`);
  const edge = { ...large, cut: id.slice(0, id.length - (bytes - 1900)) };
  assert.equal(Buffer.byteLength(JSON.stringify(edge)), 1900);
  valid(edge);
  assert.equal(validate({ ...edge, cut: `${edge.cut}x` })?.reason, "size");
  const raw = {};
  raw.loop = raw;
  const circulated = prediction({ work: { state: "known", amount: 1, unit: "bytes", details: raw } });
  invalid(circulated, "cyclic raw capture is rejected before sink delivery");

  const emitted = [];
  const stream = contract.createActualTrace({ producer: "proxy", incarnation: proxyOwner, now: () => 70,
    emit: record => emitted.push(record) });
  const { event: type, version: _version, producer: _producer, incarnation: _incarnation,
    sequence: _sequence, at: _at, ...fields } = circulated;
  const { event: beginType, version: _beginVersion, producer: _beginProducer, incarnation: _beginIncarnation,
    sequence: _beginSequence, at: _beginAt, ...capture } = begin();
  stream.write(beginType, capture);
  stream.write(type, fields);
  assert.deepEqual(emitted.map(record => record.event), ["stream", "prediction-cut", "loss"]);
});

test("native binding unions cannot substitute a raw row, legacy attempt or partial terminal key", () => {
  valid(bind());
  valid(bind({ kind: "job", job: "native-job" }));
  const delivery = { kind: "delivery", row: "P12.v", op: "actual-segment", phase: "end", sequence: 10 };
  valid(bind(delivery));
  invalid(bind({ kind: "opening", row: "not-a-row", op: "native-op", edge: "native-edge" }), "unknown row");
  invalid(bind({ kind: "job", job: "native-job", row: "Merge" }), "no additional job coordinates");
  invalid(bind({ ...delivery, sequence: 0 }), "terminal sequence starts at one");
  invalid(bind({ ...delivery, phase: "ready" }), "readiness is not a terminal");
  invalid(bind(delivery, { scope: { ...scope, generation: undefined } }), "delivery must name its generation");
});

test("bounded browser endpoints cannot invent a point, sample array or owner", () => {
  const f = tape();
  const write = f.stream("browser", scope.page, 10);
  const support = { startedAt: 40, samples: 2, immediateProbability: 0, minimumMs: 0, maximumMs: 12 };
  const { header } = browserCut(write, "frame-a", { endpoint: { earliestAt: 70, latestAt: 90, support } });
  valid(header);
  for (const [label, patch] of [
    ["wrong browser incarnation", { incarnation: "old-page" }], ["zero forecast revision", { forecastRevision: 0 }],
    ["action origin later than model origin", { actionOriginAt: 59 }],
    ["required is not text", { report: { ...header.report, required: "false" } }],
    ["required is not an integer", { report: { ...header.report, required: 0 } }],
    ["unpaired bounds", { endpoint: { earliestAt: 70 } }],
    ["point outside original interval", { endpoint: { earliestAt: 70, latestAt: 90, pointAt: 91 } }],
    ["later observations cannot be used at capture", { endpoint: { support: { ...support, startedAt: 61 } } }],
    ["raw empirical sample array", { endpoint: { support: { ...support, values: [0, 12] } } }],
    ["unknown endpoint cannot claim a point", { state: "unknown", reason: "model-unavailable", endpoint: { pointAt: 80 } }]
  ]) invalid({ ...header, ...patch }, label);
});

test("prediction submission is acknowledged only after the synchronous sink accepts the record", () => {
  const submitted = [];
  let refuseEvent = null;
  const stream = trace.createActualTrace({ producer: "proxy", incarnation: proxyOwner, now: () => 70,
    emit: row => {
      if (row.event === refuseEvent) throw new Error("diagnostic sink refused the record");
      submitted.push(row);
      return "not-the-submitted-record";
    } });
  function write(row) {
    const { event, version: _version, producer: _producer, incarnation: _incarnation,
      sequence: _sequence, at: _at, ...body } = row;
    return stream.write(event, body);
  }
  assert.equal(stream.write("identity", context()), undefined, "legacy identity is still only a submission");
  assert.equal(submitted.at(-1).event, "identity");
  const delivery = stream.write("delivery-edge", { row: "P12.v", op: "native-fragment", phase: "begin", kind: "fragment-route",
    scope: deliveryScope(), request: scope.request, output: "output-a", item: "item-a" });
  assert.equal(delivery, submitted.at(-1), "the pre-existing delivery acknowledgement is preserved");
  for (const row of [begin(), prediction(), bind(),
    event("prediction-reference", { kind: "proxy-continuity", state: "retained", scope, result: "original-result" })]) {
    const accepted = write(row);
    assert.ok(accepted, `${row.event} acknowledges the original bounded record on submission`);
    assert.equal(accepted, submitted.at(-1));
    valid(accepted);
    refuseEvent = row.event;
    const count = submitted.length;
    assert.equal(write(row), undefined, `${row.event} cannot acknowledge a throwing sink`);
    assert.equal(submitted.length, count);
    refuseEvent = null;
    assert.equal(write({ ...row, privateField: "not-an-admitted-field" }), undefined);
    assert.equal(submitted.at(-1).event, "loss");
  }
  stream.close();
  const count = submitted.length;
  assert.equal(write(begin()), undefined);
  assert.equal(submitted.length, count);
});

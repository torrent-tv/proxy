import assert from "node:assert/strict";
import { test } from "node:test";
import { reconstructActualTrace, validateActualTrace } from "../../contract/envelope.js";

const owner = "proxy-epoch";
const resource = "input-copy";
const early = "previous-copy";
const header = "next-header";
const stretch = "next-stretch";
const credit = { unit: "bytes", total: 23, done: 23, remaining: 0 };
const lifecycle = (at, job, process, phase, fields = {}) => ({ at, event: "job", job, process, resource, phase, ...fields });
const link = (at, job, value) => ({ at, event: "work-link", job, relation: "sample", value });
const sample = (id, sampleStart, sampleEnd, participantCount, quantity) => ({
  at: sampleEnd, event: "work-service", sample: id, resource, kind: "stretch-copy", provenance: "measured",
  sampleStart, sampleEnd, participantCount, periodMs: 15, scope: "copy-scope", model: "effective",
  calibration: "copy-busy-period", ...quantity
});

function copyTape({ headerJob = header, headerOwner = owner, stretchStart = 100, terminal = true, quantity = credit } = {}) {
  return [
    { at: 1, event: "stream", phase: "begin" },
    lifecycle(10, early, "Header", "start"),
    lifecycle(30, early, "Header", "end", { outcome: "success" }),
    sample("independent", 10, 30, 1, credit),
    link(35, early, "independent"),
    lifecycle(50, header, "Header", "start", { jobOwner: headerOwner }),
    lifecycle(60, header, "Header", "end", { outcome: "success" }),
    sample("target", 60, 100, 2, quantity),
    lifecycle(stretchStart, stretch, "Stretch", "start", { observedAt: 110 }),
    link(120, headerJob, "target"),
    link(121, stretch, "target"),
    ...(terminal ? [lifecycle(125, stretch, "Stretch", "end", { outcome: "success" })] : []),
    { at: 130, event: "stream", phase: "end" }
  ].map((fields, i) => {
    const sequence = i + 1;
    return { version: 2, producer: "proxy", incarnation: owner, sequence, ...fields,
      ...(fields.event === "stream" && fields.phase === "end" ? { highWater: sequence } : {}) };
  });
}

function readings(replay, id) {
  return replay.work.filter(row => row.event === "work-service" && row.incarnation === owner && row.sample === id);
}

function assertIndependent(replay, tape) {
  assert.deepEqual(readings(replay, "independent"), [tape.find(row => row.sample === "independent")]);
  assert.deepEqual(replay.work.filter(row => row.relation === "sample" && row.value === "independent"),
    [tape.find(row => row.value === "independent")]);
  assert.equal(replay.jobs.find(job => job.job === early)?.outcome, "success");
}

function assertUnavailable(replay, original) {
  const actual = readings(replay, "target");
  assert.deepEqual(actual.map(row => [row.provenance, row.sampleStart, row.sampleEnd, row.total, row.done, row.remaining, row.periodMs]),
    [["unavailable", original.sampleStart, original.sampleEnd, undefined, undefined, undefined, undefined]],
    "the sample keeps its observation bracket without a measured rate");
  assert.equal(validateActualTrace(actual[0]), null, "the unavailable reading must carry a bounded reason");
}

for (const [reason, options] of [
  ["a participant ended in an earlier period", { headerJob: early }],
  ["a participant starts after the observed period but before its link", { stretchStart: 101 }],
  ["a participant start claims another owner", { headerOwner: "other-proxy-epoch" }]
]) {
  test(`a copy rate stays unavailable when ${reason}`, () => {
    const tape = copyTape(options);
    const original = tape.find(row => row.sample === "target");
    assert.equal(validateActualTrace(original), null, "here the measurement itself has valid positive completed bytes");
    assert.equal(tape.filter(row => row.relation === "sample" && row.value === "target").length, original.participantCount);

    const replay = reconstructActualTrace(tape);
    assertIndependent(replay, tape);
    assertUnavailable(replay, original);
  });
}

for (const [description, quantity] of [
  ["all byte fields are absent", {}],
  ["total is absent", { unit: "bytes", done: 23, remaining: 0 }],
  ["done is absent", { unit: "bytes", total: 23, remaining: 0 }],
  ["remaining is absent", { unit: "bytes", total: 23, done: 23 }],
  ["an allowed non-byte unit is supplied", { ...credit, unit: "packets" }],
  ["the credited byte count is zero", { unit: "bytes", total: 0, done: 0, remaining: 0 }],
  ["the conserved byte count is only partially completed", { ...credit, done: 22, remaining: 1 }]
]) {
  test(`a measured copy sample is rejected when ${description}`, () => {
    const tape = copyTape({ quantity });
    const original = tape.find(row => row.sample === "target");
    const replay = reconstructActualTrace(tape);
    assertIndependent(replay, tape);
    assert.deepEqual({
      validation: validateActualTrace(original),
      invalidFields: replay.reasons.includes("invalid-fields"),
      measured: readings(replay, "target").filter(row => row.provenance === "measured")
    }, { validation: { reason: "invalid-fields" }, invalidFields: true, measured: [] });
  });
}

test("copy participants can touch either time boundary and link after the observation", () => {
  const tape = copyTape();
  const original = tape.find(row => row.sample === "target");
  const cut = reconstructActualTrace(tape.filter(row => row.sequence <= original.sequence));
  assertUnavailable(cut, original);
  const replay = reconstructActualTrace(tape);
  assertIndependent(replay, tape);
  assert.deepEqual(replay.reasons, []);
  assert.deepEqual(readings(replay, "target"), [original]);
});

test("a live copy participant does not need a known terminal", () => {
  const tape = copyTape({ terminal: false }).slice(0, -1);
  const original = tape.find(row => row.sample === "target");
  const replay = reconstructActualTrace(tape);
  assertIndependent(replay, tape);
  assert.ok(replay.reasons.includes("incomplete-job"));
  assert.deepEqual(readings(replay, "target"), [original]);
});

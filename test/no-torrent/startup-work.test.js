import assert from "node:assert/strict";
import test from "node:test";
import { codeOf, sourceOf } from "./helpers/source-text.js";
import * as readiness from "../../services/viewer/playback-readiness.js";
import { forecastOpeningWork } from "../../services/viewer/playback-readiness.js";
import { scheduleStartupWork } from "../../services/viewer/startup-work.js";

const service = (key, unit, rate, id, amount, actionId = "open-1") => ({ key, unit, rate,
  rateKey: key,
  appliesTo: { id, actionId, operationId: `operation:${id}`, amount, unit },
  capture: { id: `capture:${key}`, validity: "valid", actionId, owner: key, clockEpoch: 1,
    startedAt: 100, completedAt: 200, ageMs: 0 } });

test("a known cache hit contributes zero remaining work", () => {
  const result = scheduleStartupWork([
    { id: "P2", actionId: "open-1", kind: "work", state: "complete" },
    { id: "P3", actionId: "open-1", operationId: "operation:P3", kind: "work", state: "pending",
      remainingWork: { amount: 4, unit: "plan-fields" }, service: service("proxy-main", "plan-fields", 2, "P3", 4), dependsOn: ["P2"] }
  ]);

  assert.equal(result.reason, null);
  assert.equal(result.finishSeconds, 2);
  assert.equal(result.atoms[0].finishSeconds, 0);
});

test("missing source bytes use the matching measured byte service", () => {
  const result = scheduleStartupWork([
    { id: "W8", actionId: "open-1", operationId: "operation:W8", kind: "work", state: "pending",
      remainingWork: { amount: 300, unit: "bytes" }, service: service("torrent:source", "bytes", 100, "W8", 300) }
  ]);

  assert.equal(result.reason, null);
  assert.equal(result.finishSeconds, 3);
});

test("an inapplicable absent index is skipped while a required unknown index is named", () => {
  const skipped = scheduleStartupWork([
    { id: "P5", actionId: "open-1", kind: "work", enabled: false, state: "pending" }
  ]);
  const required = scheduleStartupWork([
    { id: "P5", actionId: "open-1", kind: "work", state: "pending", remainingWork: { amount: 1, unit: "index-bytes" } }
  ]);

  assert.equal(skipped.finishSeconds, 0);
  assert.equal(skipped.reason, null);
  assert.equal(required.finishSeconds, null);
  assert.equal(required.reason, "startup-work-service-unknown:P5");
  assert.deepEqual(required.unknownAtoms, ["P5"]);
});

test("a retry is extra work under the same original action", () => {
  const result = scheduleStartupWork([
    { id: "A2.1/attempt-0", actionId: "open-1", kind: "work", state: "complete" },
    { id: "A2.1/attempt-1", actionId: "open-1", operationId: "operation:A2.1/attempt-1", kind: "work", state: "pending",
      remainingWork: { amount: 2, unit: "requests" }, service: service("browser-control", "requests", 1, "A2.1/attempt-1", 2),
      dependsOn: ["A2.1/attempt-0"] }
  ]);

  assert.equal(result.finishSeconds, 2);
  assert.deepEqual(result.atoms.map(atom => atom.id), ["A2.1/attempt-0", "A2.1/attempt-1"]);
});

test("pending viewer permission is an external wait and has no numeric completion", () => {
  const result = scheduleStartupWork([
    { id: "A2.4.3", actionId: "open-1", kind: "external-wait", state: "pending" }
  ]);

  assert.equal(result.finishSeconds, null);
  assert.equal(result.reason, "startup-external-wait:A2.4.3");
  assert.deepEqual(result.unknownAtoms, ["A2.4.3"]);
});

test("measured matching work and service are scheduled once with true predecessors", () => {
  const result = scheduleStartupWork([
    { id: "P2", actionId: "open-1", operationId: "operation:P2", kind: "work", state: "pending",
      remainingWork: { amount: 1, unit: "read-units" }, service: service("file-read", "read-units", 2, "P2", 1) },
    { id: "P3", actionId: "open-1", operationId: "operation:P3", kind: "work", state: "pending",
      remainingWork: { amount: 9, unit: "read-units" }, service: service("file-read", "read-units", 2, "P3", 9), dependsOn: ["P2"] },
    { id: "A12", actionId: "open-1", kind: "envelope", children: ["P2", "P3"] }
  ]);

  assert.equal(result.reason, null);
  assert.ok(Math.abs(result.finishSeconds - 5) < 1e-9);
  assert.equal(result.atoms[2].state, "non-work");
});

test("one shared service cannot silently mix incompatible rate captures", () => {
  const result = scheduleStartupWork([
    { id: "P2", actionId: "open-1", operationId: "operation:P2", kind: "work", state: "pending",
      remainingWork: { amount: 1, unit: "read-units" }, service: service("file-read", "read-units", 1, "P2", 1) },
    { id: "P3", actionId: "open-1", operationId: "operation:P3", kind: "work", state: "pending",
      remainingWork: { amount: 9, unit: "read-units" }, service: service("file-read", "read-units", 3, "P3", 9), dependsOn: ["P2"] }
  ]);

  assert.equal(result.finishSeconds, null);
  assert.equal(result.reason, "startup-work-service-mismatch:P3");
  assert.deepEqual(result.unknownAtoms, ["P3"]);
});

test("required video and audio range merges share one synchronous service but use their own measured rates", () => {
  const lane = "proxy-main-thread";
  const unit = "input-ranges";
  const current = (sourceKey, fileIndex, outputKey) => ({ sourceKey, fileIndex, outputKey,
    segmentIndex: 4, pass: 3, revision: 2, pieceLength: 1024, sourceLifetime: 1, clockEpoch: 1 });
  const previous = (observation, outputKey, pass, actionId, inputRangeCount, startedAt, completedAt) => ({
    ...observation, relation: "prior-compatible-merge", outputKey, pass, revision: 1,
    validity: "valid", owner: "proxy-playback-resolution", actionId, actionIds: [actionId],
    clock: "performance", clockEpoch: 1, startedAt, completedAt, ageMs: 6100 - completedAt, inputRangeCount,
    rate: inputRangeCount * 1000 / (completedAt - startedAt)
  });
  const videoCurrent = current("video-source", 0, "current-video-output");
  const audioCurrent = current("audio-source", 1, "current-audio-output");
  const video = { key: lane, unit, rate: 2, rateKey: "video-prior",
    capture: { ...previous(videoCurrent, "previous-video-output", 1, "prior-video", 4, 100, 2100), id: "video-capture" } };
  const audio = { key: lane, unit, rate: 4, rateKey: "audio-prior",
    capture: { ...previous(audioCurrent, "previous-audio-output", 2, "prior-audio", 12, 2600, 5600), id: "audio-capture" } };
  const videoId = `P4.1/${JSON.stringify(["video-source", 0, "current-video-output", 4])}`;
  const audioId = `P4.1/${JSON.stringify(["audio-source", 1, "current-audio-output", 4])}`;
  video.appliesTo = { id: videoId, actionId: "open-1", operationId: "video-current", amount: 4, unit };
  audio.appliesTo = { id: audioId, actionId: "open-1", operationId: "audio-current", amount: 12, unit };
  const result = scheduleStartupWork([
    { id: videoId, actionId: "open-1", operationId: "video-current", observation: videoCurrent, kind: "work", state: "pending",
      remainingWork: { amount: 4, unit }, service: video },
    { id: audioId, actionId: "open-1", operationId: "audio-current", observation: audioCurrent, kind: "work", state: "pending",
      remainingWork: { amount: 12, unit }, service: audio }
  ], { expectedAtomIds: ["P4.1"] });

  assert.equal(result.reason, null);
  assert.equal(result.finishSeconds, 5, "4/2 + 12/4, never max(4/2, 12/4)");
  assert.deepEqual(result.atoms.map(atom => [atom.id, atom.state, atom.startsAt, atom.finishSeconds]), [
    [videoId, "scheduled", 0, 2], [audioId, "scheduled", 2, 5]
  ]);
  assert.ok(result.atoms.every(atom => atom.serviceKey === lane && atom.actionId === "open-1"));
  assert.deepEqual(result.atoms.map(atom => atom.serviceCapture), [video.capture, audio.capture],
    "each merge preserves its own previous source, output, action and clock interval on the shared queue");
});

test("missing opening records name the atoms whose work and service are unknown", () => {
  const result = forecastOpeningWork(null);

  assert.equal(result.finishSeconds, null);
  assert.equal(result.reason, "startup-work-records-unavailable");
  assert.ok(result.unknownAtoms.includes("A2.4.3"));
  assert.ok(result.unknownAtoms.includes("P5"));
});

test("an empty record set names all expected opening atoms", () => {
  const result = scheduleStartupWork([], { expectedAtomIds: ["P2", "P5"] });

  assert.equal(result.finishSeconds, null);
  assert.deepEqual([...result.unknownAtoms].sort(), ["P2", "P5"]);
});

test("an empty record set without an explicit coverage list is missing evidence", () => {
  const result = scheduleStartupWork([]);

  assert.equal(result.finishSeconds, null);
});

test("partial coverage preserves the measured atom and leaves the opening total unknown", () => {
  const result = scheduleStartupWork([
    { id: "P2", actionId: "open-1", operationId: "operation:P2", kind: "work", state: "pending",
      remainingWork: { amount: 4, unit: "read-units" }, service: service("file-read", "read-units", 2, "P2", 4) }
  ], { expectedAtomIds: ["P2", "P5"] });

  assert.equal(result.atoms.find(atom => atom.id === "P2")?.finishSeconds, 2);
  assert.equal(result.finishSeconds, null);
  assert.deepEqual(result.unknownAtoms, ["P5"]);
});

test("explicit completion and inapplicability account for expected atoms", () => {
  const completed = { id: "P2", actionId: "open-1", kind: "work", state: "complete" };
  const inapplicable = { id: "P5", actionId: "open-1", kind: "work", enabled: false, state: "pending" };
  const coverage = { expectedAtomIds: ["P2", "P5"] };

  const accountedFor = scheduleStartupWork([completed, inapplicable], coverage);
  assert.equal(accountedFor.finishSeconds, 0);
  assert.deepEqual(accountedFor.unknownAtoms, []);
  assert.equal(accountedFor.atoms.find(atom => atom.id === "P2")?.finishSeconds, 0);
  assert.equal(accountedFor.atoms.find(atom => atom.id === "P5")?.finishSeconds, 0);

  const missingCompletion = scheduleStartupWork([inapplicable], coverage);
  assert.equal(missingCompletion.finishSeconds, null);
  assert.deepEqual(missingCompletion.unknownAtoms, ["P2"]);

  const missingInapplicability = scheduleStartupWork([completed], coverage);
  assert.equal(missingInapplicability.finishSeconds, null);
  assert.deepEqual(missingInapplicability.unknownAtoms, ["P5"]);
});

function measured(id, { lane = "worker-a", scope = "rate-a", owner = "owner-a",
  unit = "widgets", amount = 6, rate = 3, captureId = "measurement-a", ageMs = 0, dependsOn = [] } = {}) {
  const operationId = `operation:${id}`;
  return { id, actionId: "opening", operationId, kind: "work", state: "pending", dependsOn,
    remainingWork: { amount, unit },
    observation: { relation: "prior-compatible-merge", pass: -1 },
    service: { key: lane, rateKey: scope, unit, rate,
      appliesTo: { id, actionId: "opening", operationId, amount, unit },
      capture: { id: captureId, owner, validity: "valid", clockEpoch: 5, startedAt: 10,
        completedAt: 20, ageMs, actionId: "opening", relation: "opaque", sourceKey: "uninterpreted" } }
  };
}

test("unrelated owners serialize distinct rate scopes on one lane and overlap on another lane until a true dependency", () => {
  const records = [
    measured("alpha"),
    measured("beta", { scope: "rate-b", owner: "owner-b", unit: "tokens", amount: 8, rate: 2, captureId: "measurement-b" }),
    measured("gamma", { lane: "worker-b", scope: "rate-c", captureId: "measurement-c", amount: 9 }),
    measured("delta", { lane: "worker-b", scope: "rate-d", captureId: "measurement-d", dependsOn: ["beta"] })
  ];
  const result = scheduleStartupWork(records);
  assert.equal(result.reason, null);
  assert.deepEqual(result.atoms.map(atom => [atom.startsAt, atom.finishSeconds]), [[0, 2], [2, 6], [0, 3], [6, 8]]);
  assert.equal(result.finishSeconds, 8);
});

for (const [boundary, amount, rate] of [["overflow", 1e308, 1e-308], ["underflow", 1e-308, 1e308]]) {
  test(`positive work with quotient ${boundary} remains explicitly unknown while independent work stays measurable`, () => {
    const result = scheduleStartupWork([
      measured("extreme", { amount, rate }),
      measured("later-on-extreme-lane", { amount: rate, rate }),
      measured("dependent", { lane: "worker-b", scope: "rate-b", captureId: "measurement-b", dependsOn: ["extreme"] }),
      measured("later-on-dependent-lane", { lane: "worker-b", scope: "rate-b", captureId: "measurement-b" }),
      measured("independent", { lane: "worker-c", scope: "rate-c", captureId: "measurement-c" })
    ]);
    const extreme = result.atoms.find(atom => atom.id === "extreme");
    const dependent = result.atoms.find(atom => atom.id === "dependent");
    const independent = result.atoms.find(atom => atom.id === "independent");
    assert.equal(extreme.finishSeconds, null, "unrepresentable positive duration is not a number");
    assert.notEqual(extreme.state, "scheduled");
    assert.ok(result.unknownAtoms.includes("extreme"));
    assert.equal(dependent.finishSeconds, null, "the unknown prerequisite blocks its dependent");
    assert.notEqual(dependent.state, "scheduled");
    assert.ok(result.unknownAtoms.includes("dependent"));
    for (const id of ["later-on-extreme-lane", "later-on-dependent-lane"]) {
      const later = result.atoms.find(atom => atom.id === id);
      assert.equal(later.finishSeconds, null, "an unknown earlier operation blocks its serial lane");
      assert.notEqual(later.state, "scheduled");
      assert.ok(result.unknownAtoms.includes(id));
    }
    assert.equal(independent.state, "scheduled");
    assert.equal(independent.finishSeconds, 2);
    assert.equal(result.finishSeconds, null);
    assert.ok(result.reason?.includes("extreme"), "the reason names the nonrepresentable work");
  });
}

for (const [boundary, amount] of [["overflow", 1e308], ["rounding to its start", 1]]) {
  test(`serial finish ${boundary} leaves later work unknown without erasing finite independent finishes`, () => {
    const result = scheduleStartupWork([
      measured("first", { amount: 1e308, rate: 1 }),
      measured("second", { amount, rate: 1 }),
      measured("later-on-second-lane", { amount: 1, rate: 1 }),
      measured("dependent", { lane: "worker-b", scope: "rate-b", captureId: "measurement-b", dependsOn: ["second"] }),
      measured("later-on-dependent-lane", { lane: "worker-b", scope: "rate-b", captureId: "measurement-b" }),
      measured("independent", { lane: "worker-c", scope: "rate-c", captureId: "measurement-c" })
    ]);
    const first = result.atoms.find(atom => atom.id === "first");
    const independent = result.atoms.find(atom => atom.id === "independent");
    assert.equal(first.state, "scheduled");
    assert.equal(first.finishSeconds, 1e308, "the first finite large duration is representable");
    for (const id of ["second", "later-on-second-lane", "dependent", "later-on-dependent-lane"]) {
      const unknown = result.atoms.find(atom => atom.id === id);
      assert.equal(unknown.finishSeconds, null, `nonrepresentable finish blocks ${id}`);
      assert.notEqual(unknown.state, "scheduled");
      assert.ok(result.unknownAtoms.includes(id));
    }
    assert.equal(independent.state, "scheduled");
    assert.equal(independent.finishSeconds, 2);
    assert.equal(result.finishSeconds, null);
    assert.ok(result.reason?.includes("second"), "the reason names the nonrepresentable work");
  });
}

test("capture age and opaque owner provenance do not change generic rate consistency", () => {
  const first = measured("alpha");
  const second = measured("beta", { ageMs: 99 });
  second.service.capture.sourceKey = "another opaque diagnostic";
  second.service.capture.relation = "any owner-defined relation";
  second.service.capture.actionId = "prior-opening";
  const result = scheduleStartupWork([first, second]);
  assert.equal(result.finishSeconds, 4);
  assert.deepEqual(result.atoms.map(atom => atom.serviceCapture), [first.service.capture, second.service.capture]);
});

test("a rate scope cannot disagree about its lane, rate or capture evidence", () => {
  for (const changes of [{ lane: "worker-b" }, { rate: 4 }, { captureId: "other-measurement" }, { owner: "other-owner" }]) {
    const result = scheduleStartupWork([measured("alpha"), measured("beta", changes)]);
    assert.equal(result.reason, "startup-work-service-mismatch:beta", JSON.stringify(changes));
    assert.equal(result.finishSeconds, null);
  }
});

test("one immutable capture cannot supply conflicting evidence even across distinct scopes and lanes", () => {
  for (const changes of [{ rate: 4 }, { owner: "other-owner" }, { unit: "other-unit" }]) {
    const result = scheduleStartupWork([measured("alpha"), measured("beta", { scope: "rate-b", lane: "worker-b", ...changes })]);
    assert.equal(result.reason, "startup-work-service-mismatch:beta", JSON.stringify(changes));
    assert.equal(result.finishSeconds, null);
  }
  for (const field of ["startedAt", "completedAt", "clockEpoch"]) {
    const second = measured("beta", { scope: "rate-b", lane: "worker-b" });
    second.service.capture[field] += 1;
    assert.equal(scheduleStartupWork([measured("alpha"), second]).reason, "startup-work-service-mismatch:beta", field);
  }
});

test("positive work with a missing or unequal exact-work binding is unknown", () => {
  const invalid = record => {
    const result = scheduleStartupWork([record]);
    assert.equal(result.reason, "startup-work-service-unknown:alpha");
    assert.equal(result.finishSeconds, null);
  };
  const withoutBinding = measured("alpha");
  delete withoutBinding.service.appliesTo;
  invalid(withoutBinding);
  for (const [field, value] of Object.entries({ id: "other", actionId: "other", operationId: "other", amount: 7, unit: "other" })) {
    const missing = measured("alpha");
    delete missing.service.appliesTo[field];
    invalid(missing);
    const wrong = measured("alpha");
    wrong.service.appliesTo[field] = value;
    invalid(wrong);
  }
});

test("matching absent or empty operation identities cannot schedule positive work", () => {
  for (const empty of [false, true]) {
    const record = measured("alpha");
    if (empty) {
      record.operationId = "";
      record.service.appliesTo.operationId = "";
    } else {
      delete record.operationId;
      delete record.service.appliesTo.operationId;
    }
    const result = scheduleStartupWork([record]);
    assert.equal(result.reason, "startup-work-service-unknown:alpha", empty ? "empty identity" : "absent identity");
    assert.equal(result.finishSeconds, null);
  }
});

test("positive work rejects missing identities and invalid measurement boundaries", () => {
  const invalid = (mutate, description) => {
    const record = measured("alpha");
    mutate(record);
    const result = scheduleStartupWork([record]);
    assert.equal(result.reason, "startup-work-service-unknown:alpha", description);
    assert.equal(result.finishSeconds, null);
  };
  for (const field of ["operationId"]) {
    invalid(record => { delete record[field]; }, field);
    invalid(record => { record[field] = ""; }, field);
  }
  for (const field of ["key", "rateKey"]) {
    invalid(record => { delete record.service[field]; }, field);
    invalid(record => { record.service[field] = ""; }, field);
  }
  for (const field of ["id", "owner"]) {
    invalid(record => { delete record.service.capture[field]; }, field);
    invalid(record => { record.service.capture[field] = ""; }, field);
  }
  invalid(record => { record.service.capture.completedAt = record.service.capture.startedAt; }, "zero elapsed");
  invalid(record => { record.service.capture.completedAt = 9; }, "negative elapsed");
  invalid(record => { record.service.capture.completedAt = Infinity; }, "nonfinite elapsed");
  invalid(record => { record.service.capture.clockEpoch = NaN; }, "unknown clock");
  invalid(record => { record.service.capture.validity = "invalid"; }, "invalid capture");
  for (const age of [-1, NaN, Infinity]) invalid(record => { record.service.capture.ageMs = age; }, String(age));
  for (const rate of [0, -1, NaN, Infinity]) invalid(record => { record.service.rate = rate; }, String(rate));
  invalid(record => { record.service.unit = "different"; }, "unit mismatch");
  invalid(record => { delete record.service.unit; }, "missing service unit");
});

test("invalid logical identity, mixed actions, invalid remaining work and unknown predecessors do not produce a number", () => {
  assert.equal(scheduleStartupWork([measured("alpha"), measured("alpha")]).reason, "startup-work-identity-invalid");
  const second = measured("beta");
  second.actionId = "other";
  assert.equal(scheduleStartupWork([measured("alpha"), second]).reason, "startup-work-action-mismatch:beta");
  for (const amount of [-1, NaN, Infinity, null]) {
    const record = measured("alpha", { amount });
    assert.equal(scheduleStartupWork([record]).reason, "startup-work-remaining-unknown:alpha");
  }
  const record = measured("alpha");
  delete record.remainingWork.unit;
  assert.equal(scheduleStartupWork([record]).reason, "startup-work-remaining-unknown:alpha");
  assert.equal(scheduleStartupWork([measured("alpha", { dependsOn: ["missing"] })]).reason,
    "startup-work-predecessor-unknown:alpha:missing");
  const zero = measured("alpha", { amount: 0 });
  delete zero.service;
  assert.equal(scheduleStartupWork([zero]).finishSeconds, 0);
});

test("the generic scheduler has no opening inventory or range-merge compatibility policy", () => {
  const code = codeOf(sourceOf("services/viewer/startup-work.js"));
  assert.doesNotMatch(code, /["'`]P4\.1|["'`]A2\.4\.3|prior-compatible-merge|input-ranges|proxy-playback-resolution|proxy-main-thread|\b(?:sourceKey|fileIndex|outputKey|segmentIndex|pieceLength|sourceLifetime|inputRangeCount|actionIds|revision|relation|pass)\b/);
  assert.deepEqual(scheduleStartupWork(null).unknownAtoms, []);
  assert.ok(forecastOpeningWork(null).unknownAtoms.includes("P4.1"));
});

test("the progress route does not reconstruct range-merge identity or unit", () => {
  const code = codeOf(sourceOf("services/server/ViewerRequests.js"));
  assert.doesNotMatch(code, /["'`]P4\.1|["'`]input-ranges/);
});


test("opening evidence uses the immutable 33 inputs of the existing scheduler unchanged", () => {
  const expected = [
    "A0.0", "A0.1", "A0.2", "A1", "A2.1", "A2.2.1", "A2.2.2", "A2.2.3", "A2.2.4",
    "A2.2.5", "A2.2m", "A2.2c", "A2.3", "A2.4.1", "A2.4.2", "A2.4.3", "A2.4.4",
    "A2.4.5", "A3", "A4", "A6", "A9", "A15", "W2", "W3", "W4", "W5", "P2", "P3", "P4", "P4.1", "P5", "X1"
  ];
  assert.deepEqual([...forecastOpeningWork(null).unknownAtoms].sort(), [...expected].sort());
  assert.deepEqual(readiness.OPENING_ATOM_IDS, expected, "the real scheduler's manifest is also exposed to the diagnostic");
  assert.ok(Object.isFrozen(readiness.OPENING_ATOM_IDS));
});

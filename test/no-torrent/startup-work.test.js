import assert from "node:assert/strict";
import test from "node:test";
import { scheduleStartupWork } from "../../services/viewer/startup-work.js";

const service = (key, unit, rate, actionId = "open-1") => ({ key, unit, rate,
  capture: { validity: "valid", actionId, owner: key, clockEpoch: 1,
    startedAt: 100, completedAt: 200, ageMs: 0 } });

test("a known cache hit contributes zero remaining work", () => {
  const result = scheduleStartupWork([
    { id: "P2", actionId: "open-1", kind: "work", state: "complete" },
    { id: "P3", actionId: "open-1", kind: "work", state: "pending", remainingWork: { amount: 4, unit: "plan-fields" },
      service: service("proxy-main", "plan-fields", 2), dependsOn: ["P2"] }
  ]);

  assert.equal(result.reason, null);
  assert.equal(result.finishSeconds, 2);
  assert.equal(result.atoms[0].finishSeconds, 0);
});

test("missing source bytes use the matching measured byte service", () => {
  const result = scheduleStartupWork([
    { id: "W8", actionId: "open-1", kind: "work", state: "pending", remainingWork: { amount: 300, unit: "bytes" },
      service: service("torrent:source", "bytes", 100) }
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
    { id: "A2.1/attempt-1", actionId: "open-1", kind: "work", state: "pending",
      remainingWork: { amount: 2, unit: "requests" }, service: service("browser-control", "requests", 1),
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
    { id: "P2", actionId: "open-1", kind: "work", state: "pending", remainingWork: { amount: 1, unit: "read-units" },
      service: service("file-read", "read-units", 2) },
    { id: "P3", actionId: "open-1", kind: "work", state: "pending", remainingWork: { amount: 9, unit: "read-units" },
      service: service("file-read", "read-units", 2), dependsOn: ["P2"] },
    { id: "A12", actionId: "open-1", kind: "envelope", children: ["P2", "P3"] }
  ]);

  assert.equal(result.reason, null);
  assert.ok(Math.abs(result.finishSeconds - 5) < 1e-9);
  assert.equal(result.atoms[2].state, "non-work");
});

test("one shared service cannot silently mix incompatible rate captures", () => {
  const result = scheduleStartupWork([
    { id: "P2", actionId: "open-1", kind: "work", state: "pending", remainingWork: { amount: 1, unit: "read-units" },
      service: service("file-read", "read-units", 1) },
    { id: "P3", actionId: "open-1", kind: "work", state: "pending", remainingWork: { amount: 9, unit: "read-units" },
      service: service("file-read", "read-units", 3), dependsOn: ["P2"] }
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
  const video = { key: lane, unit, rate: 2,
    capture: previous(videoCurrent, "previous-video-output", 1, "prior-video", 4, 100, 2100) };
  const audio = { key: lane, unit, rate: 4,
    capture: previous(audioCurrent, "previous-audio-output", 2, "prior-audio", 12, 2600, 5600) };
  const videoId = `P4.1/${JSON.stringify(["video-source", 0, "current-video-output", 4])}`;
  const audioId = `P4.1/${JSON.stringify(["audio-source", 1, "current-audio-output", 4])}`;
  const result = scheduleStartupWork([
    { id: videoId, actionId: "open-1", observation: videoCurrent, kind: "work", state: "pending",
      remainingWork: { amount: 4, unit }, service: video },
    { id: audioId, actionId: "open-1", observation: audioCurrent, kind: "work", state: "pending",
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
  const result = scheduleStartupWork(null);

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
    { id: "P2", actionId: "open-1", kind: "work", state: "pending",
      remainingWork: { amount: 4, unit: "read-units" }, service: service("file-read", "read-units", 2) }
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

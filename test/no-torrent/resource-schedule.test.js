/**
 * @file The shared-resource schedule of the start forecast, alone
 * (torrent-tv/meta#257): chains of stages dispatched by events, the processor
 * and the copy service divided between the stages active at once, memory as
 * admission. Plain values and generators; nothing here reaches a torrent.
 *
 * Figures in the scenarios: processor capacity share 1, no background run and
 * penalty 1 for every count unless stated. A chain is recorded by the time each
 * of its stages completed, which the scheduler hands back to the generator.
 */

import test from "node:test";
import assert from "node:assert/strict";

const MB = 1_000_000;
const COPY = "torrent-thread-reads";

/** The module under test, loaded when a test runs so that one missing file fails each test on its own. */
async function scheduler() {
  return (await import("../../services/viewer/resource-schedule.js")).scheduleResources;
}

const near = (actual, expected, message) =>
  assert.ok(Math.abs(actual - expected) < 1e-9, `${message ?? ""} ${actual} against ${expected}`);

/** The penalty of `others` other jobs: 1 for every count unless `by` names it. */
function processorOf({ capacityShare = 1, by = {}, counts = 3, background = { outputs: [], costSecondsPerSecond: 0 } } = {}) {
  return { capacityShare, background,
    penalties: Array.from({ length: counts }, (_, others) => ({ others, penalty: by[others] ?? 1, measured: others === 0 || others in by })) };
}

/**
 * A chain of the named stages, in order. `times[name]` is when the stage
 * completed; for an admission, `times.granted` is the value it was granted.
 */
function chainOf(id, stages, times = {}) {
  return { id, output: id, times, stages: (function* () {
    for (const [name, stage] of stages) {
      const answer = yield stage;
      times[name] = answer.at;
      if (stage.kind === "admit") times.granted = answer.granted;
    }
  })() };
}

const cpu = amount => ({ kind: "work", resource: "processor", amount });
const copy = (amount, key = COPY) => ({ kind: "work", resource: "copy", key, amount });
/** A copy stage that names no copy resource: no `key` at all, or the stated null. */
const nameless = (amount, ...key) => ({ kind: "work", resource: "copy", ...(key.length > 0 ? { key: key[0] } : {}), amount });
const intrinsic = cost => ({ effective: null, scopeKey: null, cost });

function run(chains, { processor = processorOf(), service = new Map(), memory = { roomBytes: 1e12 }, copyCapacity = new Map() } = {}) {
  return scheduler().then(scheduleResources => scheduleResources({
    chains: chains.map(({ id, output, stages }) => ({ id, output, stages })), processor, service, memory, copyCapacity }));
}

// AC-1
test("two encodes at once share the machine: 2 s of work each at costs 0.5 and 0.5 end at 2 s and the machine's use is 1", { todo: "AC-1" }, async () => {
  const video = chainOf("video", [["work", cpu(2)]]);
  const audio = chainOf("audio", [["work", cpu(2)]]);
  const answer = await run([video, audio], { service: new Map([["video", intrinsic(0.5)], ["audio", intrinsic(0.5)]]) });
  assert.equal(answer.unavailable, null);
  near(video.times.work, 2);
  near(audio.times.work, 2);
  near(answer.summary.maxMachineShare, 1);
  assert.equal(answer.summary.intrinsicIntervals, 1);
  assert.equal(answer.summary.effectiveIntervals, 0);
});

test("a machine that leaves encoders half of it gives them half the speed and is used no more than half", { todo: "AC-1" }, async () => {
  const video = chainOf("video", [["work", cpu(2)]]);
  const audio = chainOf("audio", [["work", cpu(2)]]);
  const answer = await run([video, audio], { processor: processorOf({ capacityShare: 0.5 }),
    service: new Map([["video", intrinsic(0.5)], ["audio", intrinsic(0.5)]]) });
  near(video.times.work, 4, "0.5 / (0.5 + 0.5) = 0.5x");
  near(audio.times.work, 4);
  near(answer.summary.maxMachineShare, 0.5);
});

test("a measured penalty for one other job slows both: 2.5 s, not 2 s", { todo: "AC-1" }, async () => {
  const video = chainOf("video", [["work", cpu(2)]]);
  const audio = chainOf("audio", [["work", cpu(2)]]);
  const answer = await run([video, audio], { processor: processorOf({ by: { 1: 1.25 } }),
    service: new Map([["video", intrinsic(0.5)], ["audio", intrinsic(0.5)]]) });
  near(video.times.work, 2.5, "1 / (1.25 x 1) = 0.8x");
  near(audio.times.work, 2.5);
  near(answer.summary.maxMachineShare, 1, "the penalty is paid out of the machine's capacity");
});

test("a background encoder takes its share: 2 s of work at cost 0.5 beside a background cost of 0.5 ends at 2 s", { todo: "AC-1" }, async () => {
  const video = chainOf("video", [["work", cpu(2)]]);
  const answer = await run([video], { processor: processorOf({ background: { outputs: ["other"], costSecondsPerSecond: 0.5 } }),
    service: new Map([["video", intrinsic(0.5)]]) });
  near(video.times.work, 2, "1 / (0.5 + 0.5) = 1x, where alone it would be 2x");
  near(answer.summary.maxMachineShare, 1);
});

test("a copy and an encode are on different resources and overlap", { todo: "AC-1" }, async () => {
  const video = chainOf("video", [["work", cpu(2)]]);
  const audio = chainOf("audio", [["copy", copy(2 * MB)], ["work", cpu(1)]]);
  await run([video, audio], { service: new Map([["video", intrinsic(0.5)], ["audio", intrinsic(0.5)]]),
    copyCapacity: new Map([[COPY, MB]]) });
  near(video.times.work, 1, "alone on the processor while the other copies: 2 s at 2x");
  near(audio.times.copy, 2);
  near(audio.times.work, 2.5, "the processor is free again: 1 s at 2x");
});

test("two copies on one copy resource share its capacity equally: 2 MB each at 2 MB/s end at 2 s", { todo: "AC-1" }, async () => {
  const video = chainOf("video", [["copy", copy(2 * MB)], ["work", cpu(1)]]);
  const audio = chainOf("audio", [["copy", copy(2 * MB)], ["work", cpu(1)]]);
  await run([video, audio], { service: new Map([["video", intrinsic(0.5)], ["audio", intrinsic(0.5)]]),
    copyCapacity: new Map([[COPY, 2 * MB]]) });
  near(video.times.copy, 2);
  near(audio.times.copy, 2);
  near(video.times.work, 3, "then both encode at 1x");
  near(audio.times.work, 3);
});

test("two copies on two copy resources do not share: both end at 1 s", { todo: "AC-1" }, async () => {
  const video = chainOf("video", [["copy", copy(2 * MB, "disk-a")], ["work", cpu(1)]]);
  const audio = chainOf("audio", [["copy", copy(2 * MB, "disk-b")], ["work", cpu(1)]]);
  await run([video, audio], { service: new Map([["video", intrinsic(0.5)], ["audio", intrinsic(0.5)]]),
    copyCapacity: new Map([["disk-a", 2 * MB], ["disk-b", 2 * MB]]) });
  near(video.times.copy, 1);
  near(audio.times.copy, 1);
  near(video.times.work, 2);
  near(audio.times.work, 2);
});

test("two tails of 10 s of work at costs 0.5 and 0.5 end together at 10 s", { todo: "AC-1" }, async () => {
  const video = chainOf("video", [["tail", cpu(10)]]);
  const audio = chainOf("audio", [["tail", cpu(10)]]);
  await run([video, audio], { service: new Map([["video", intrinsic(0.5)], ["audio", intrinsic(0.5)]]) });
  near(video.times.tail, 10);
  near(audio.times.tail, 10);
});

// AC-2
test("the soundtrack ends first and the picture takes the machine from then: 3 s and 1 s of work end at 2 s and 1 s", { todo: "AC-2" }, async () => {
  const video = chainOf("video", [["work", cpu(3)]]);
  const audio = chainOf("audio", [["work", cpu(1)]]);
  const answer = await run([video, audio], { service: new Map([["video", intrinsic(0.5)], ["audio", intrinsic(0.5)]]) });
  near(audio.times.work, 1, "both at 1x");
  near(video.times.work, 2, "1 s at 1x, then 2 s of work alone at 2x");
  near(answer.summary.maxMachineShare, 1, "alone it is used fully too: 2 x 0.5");
});

test("a job that ends hands its capacity to a job that started later on the same resource", { todo: "AC-2" }, async () => {
  const video = chainOf("video", [["work", cpu(3)]]);
  const audio = chainOf("audio", [["until", { kind: "until", at: 1 }], ["work", cpu(1)]]);
  await run([video, audio], { service: new Map([["video", intrinsic(0.5)], ["audio", intrinsic(0.5)]]) });
  // 0..1 the picture alone at 2x (2 s done); 1..2 both at 1x (audio's 1 s done, picture 1 s more done = 3 s).
  near(audio.times.work, 2);
  near(video.times.work, 2);
});

test("an admission waits for the release of the memory that holds the room, and is told the time of the release", { todo: "AC-2" }, async () => {
  const holder = chainOf("audio", [["work", cpu(2)], ["release", { kind: "release", bytes: 6 * MB }]]);
  const calls = [];
  const waiting = chainOf("video", [["admit", { kind: "admit", choose: (room, at) => {
    calls.push([room, at]);
    return room >= 5 * MB ? { bytes: 5 * MB, value: "admitted" } : null;
  } }], ["work", cpu(1)]]);
  await run([holder, waiting], { memory: { roomBytes: 4 * MB },
    service: new Map([["video", intrinsic(0.5)], ["audio", intrinsic(0.5)]]) });
  near(holder.times.work, 1, "2 s of work alone at 2x");
  assert.deepEqual(calls[0], [4 * MB, 0], "asked at once, with the room the snapshot left");
  assert.deepEqual(calls.at(-1), [10 * MB, 1], "and again at the release, with the room it gave back");
  near(waiting.times.admit, 1);
  assert.equal(waiting.times.granted, "admitted", "what the choice returned is what the chain is given");
  near(waiting.times.work, 1.5, "alone on the processor again: 1 s of work at 2x");
});

test("memory an admission reserved is not given to the next one until it is released", { todo: "AC-2" }, async () => {
  const first = chainOf("audio", [["admit", { kind: "admit", choose: room => room >= 6 * MB ? { bytes: 6 * MB, value: 1 } : null }],
    ["work", cpu(1)], ["release", { kind: "release", bytes: 6 * MB }]]);
  const second = chainOf("video", [["admit", { kind: "admit", choose: room => room >= 6 * MB ? { bytes: 6 * MB, value: 2 } : null }]]);
  await run([first, second], { memory: { roomBytes: 10 * MB }, service: new Map([["audio", intrinsic(0.5)]]) });
  near(first.times.admit, 0);
  near(second.times.admit, 0.5, "10 MB hold one 6 MB admission; the second comes when the first's work (0.5 s) is done");
});

test("memory that no chain of the schedule releases leaves the admission unanswered by name", { todo: "AC-2" }, async () => {
  const waiting = chainOf("video", [["admit", { kind: "admit", choose: room => room >= 5 * MB ? { bytes: 5 * MB, value: 1 } : null }]]);
  const answer = await run([waiting], { memory: { roomBytes: 4 * MB } });
  assert.equal(answer.unavailable.reason, "encoder-memory-release-unknown");
  assert.equal(answer.unavailable.term, "release");
  assert.equal(answer.unavailable.chainId, "video");
});

test("the room that holds the first piece exactly is enough: no wait", { todo: "AC-2" }, async () => {
  const exact = chainOf("video", [["admit", { kind: "admit", choose: room => room >= 5 * MB ? { bytes: 5 * MB, value: 1 } : null }]]);
  const answer = await run([exact], { memory: { roomBytes: 5 * MB } });
  assert.equal(answer.unavailable, null);
  near(exact.times.admit, 0);
});

test("an admission with no known room is named, not taken for unlimited", { todo: "AC-2" }, async () => {
  const waiting = chainOf("video", [["admit", { kind: "admit", choose: () => ({ bytes: 1, value: 1 }) }]]);
  const answer = await run([waiting], { memory: { roomBytes: null } });
  assert.equal(answer.unavailable.reason, "encoder-memory-unavailable");
  assert.equal(answer.unavailable.term, "capacity");
});

// AC-3
test("a rate measured with both running is used unchanged while both run, then costs take over: 1 s and 1.64 s", { todo: "AC-3" }, async () => {
  const video = chainOf("video", [["work", cpu(2.56)]]);
  const audio = chainOf("audio", [["work", cpu(1.28)]]);
  const both = "audio\nvideo";
  const answer = await run([video, audio], { processor: processorOf({ by: { 1: 1.25 } }),
    service: new Map([["video", { effective: 1.28, scopeKey: both, cost: 0.5 }], ["audio", { effective: 1.28, scopeKey: both, cost: 0.125 }]]) });
  near(audio.times.work, 1, "1.28 s at 1.28x: the measured rate carries no second penalty");
  near(video.times.work, 1.64, "1.28 s at 1.28x, then 1.28 s alone at 1 / 0.5 = 2x");
  assert.equal(answer.summary.effectiveIntervals, 1);
  assert.equal(answer.summary.intrinsicIntervals, 1);
});

test("a rate measured with the picture alone is not used while the soundtrack runs too, and is used once the picture runs alone: 1 s and 1.4267 s", { todo: "AC-3" }, async () => {
  const video = chainOf("video", [["work", cpu(2.56)]]);
  const audio = chainOf("audio", [["work", cpu(1.28)]]);
  const answer = await run([video, audio], { processor: processorOf({ by: { 1: 1.25 } }),
    service: new Map([["video", { effective: 3, scopeKey: "video", cost: 0.5 }], ["audio", { effective: 3, scopeKey: "video", cost: 0.125 }]]) });
  near(audio.times.work, 1, "both running is not the set {video}: 1 / (1.25 x (0.5 + 0.125)) = 1.28x, not 3x");
  near(video.times.work, 1 + 1.28 / 3, "1.28 s done at 1 s; the picture alone is the measured set, so the other 1.28 s run at 3x, not at 2x");
  assert.equal(answer.summary.intrinsicIntervals, 1);
  assert.equal(answer.summary.effectiveIntervals, 1);
});

test("a rate measured beside a background run is used only while that run is the background", { todo: "AC-3" }, async () => {
  const video = chainOf("video", [["work", cpu(4)]]);
  const withIt = processorOf({ background: { outputs: ["other"], costSecondsPerSecond: null } });
  const answer = await run([video], { processor: withIt, service: new Map([["video", { effective: 2, scopeKey: "other\nvideo", cost: 0.5 }]]) });
  assert.equal(answer.unavailable, null, "the effective rate needs neither the background's cost nor a penalty");
  near(video.times.work, 2);
});

test("a rate measured as 0 in its scope completes nothing: the chain ends at infinity", { todo: "AC-3" }, async () => {
  const video = chainOf("video", [["work", cpu(1)], ["more", cpu(1)]]);
  await run([video], { service: new Map([["video", { effective: 0, scopeKey: "video", cost: null }]]) });
  assert.equal(video.times.work, Number.POSITIVE_INFINITY);
});

// AC-4
test("a soundtrack with no cost and no rate in scope is named: processor, intrinsic cost, its chain", { todo: "AC-4" }, async () => {
  const video = chainOf("video", [["work", cpu(2)]]);
  const audio = chainOf("audio", [["work", cpu(2)]]);
  const answer = await run([video, audio], { service: new Map([["video", intrinsic(0.5)], ["audio", intrinsic(null)]]) });
  assert.equal(answer.unavailable.reason, "processor-cost-unavailable");
  assert.equal(answer.unavailable.term, "intrinsic-cost");
  assert.equal(answer.unavailable.chainId, "audio");
});

test("a cost that is not positive is not a cost", { todo: "AC-4" }, async () => {
  for (const cost of [0, -1, Number.NaN]) {
    const video = chainOf("video", [["work", cpu(2)]]);
    const answer = await run([video], { service: new Map([["video", intrinsic(cost)]]) });
    assert.equal(answer.unavailable?.reason, "processor-cost-unavailable", `cost ${cost}`);
  }
});

test("a background run with no cost is named with its outputs", { todo: "AC-4" }, async () => {
  const video = chainOf("video", [["work", cpu(2)]]);
  const answer = await run([video], { processor: processorOf({ background: { outputs: ["other"], costSecondsPerSecond: null } }),
    service: new Map([["video", intrinsic(0.5)]]) });
  assert.equal(answer.unavailable.reason, "processor-cost-unavailable");
  assert.equal(answer.unavailable.term, "background-cost");
  assert.deepEqual(answer.unavailable.outputs, ["other"]);
});

test("no processor facts are named, not taken for a free machine", { todo: "AC-4" }, async () => {
  const video = chainOf("video", [["work", cpu(2)]]);
  const answer = await run([video], { processor: null, service: new Map([["video", intrinsic(0.5)]]) });
  assert.equal(answer.unavailable.reason, "processor-allocation-unavailable");
  assert.equal(answer.unavailable.term, "capacity");
});

test("two overlapping copies, one with no copy resource, are named", { todo: "AC-4" }, async () => {
  for (const stage of [nameless(2 * MB), nameless(2 * MB, null)]) {
    const other = chainOf("audio", [["copy", stage]]);
    const answer = await run([chainOf("video", [["copy", copy(2 * MB)]]), other], { copyCapacity: new Map([[COPY, 2 * MB]]) });
    assert.equal(answer.unavailable.reason, "copy-resource-unavailable", JSON.stringify(stage));
    assert.equal(answer.unavailable.term, "resource-identity");
  }
});

test("one copy with no copy resource is alone and needs no identity to be shared", { todo: "AC-4" }, async () => {
  const audio = chainOf("audio", [["copy", nameless(2 * MB)]]);
  const answer = await run([audio], { copyCapacity: new Map([[COPY, 2 * MB]]) });
  assert.notEqual(answer.unavailable?.reason, "copy-resource-unavailable");
});

test("a copy resource with no capacity is the copy service being unavailable", { todo: "AC-4" }, async () => {
  const video = chainOf("video", [["copy", copy(2 * MB, "disk-a")]]);
  const answer = await run([video], { copyCapacity: new Map() });
  assert.equal(answer.unavailable.reason, "copy-service-unavailable");
});

// The stages that carry no work.
test("a release date, a measured delay and a join add no work and no capacity", { todo: "AC-1" }, async () => {
  const video = chainOf("video", [["until", { kind: "until", at: 3 }], ["delay", { kind: "delay", seconds: 2 }],
    ["all", { kind: "all", stages: [{ kind: "delay", seconds: 1 }, copy(2 * MB)] }],
    ["late", { kind: "until", at: 1 }]]);
  await run([video], { copyCapacity: new Map([[COPY, MB]]) });
  near(video.times.until, 3);
  near(video.times.delay, 5);
  near(video.times.all, 7, "the join completes when the 2 s copy has");
  near(video.times.late, 7, "a date already past completes at once");
});

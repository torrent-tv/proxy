/**
 * @file The shared-resource schedule of the start forecast, alone
 * (torrent-tv/meta#257): chains of stages dispatched by events, the processor
 * and the copy service divided between the stages active at once, memory as
 * admission. Plain values and generators; nothing here reaches a torrent.
 *
 * Figures in the scenarios: processor capacity share 1, no background run and
 * penalty 1 for every count unless stated. A chain is recorded by the time each
 * of its stages completed, which the scheduler hands back to the generator.
 *
 * Memory is the ledger of `EncodeInputs` and its rule (design 4.2.3), which the
 * scheduler carries and never reads inside; the scenarios take the real rule
 * (`realMemory`): the room is the allowance less what is held, a hold already
 * there is a whole reservation, and a release gives back what the rule says the
 * hold frees, which can be less than the claim it made (a common range of a file
 * that still has an owner stays).
 */

import test from "node:test";
import assert from "node:assert/strict";
import { realMemory } from "./support/memory-facts.js";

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
/** A track's facts with a reading of `speed` taken while `outputs` ran, one entry per run. */
const measured = (speed, outputs, cost) => ({ effective: speed, scopeKey: [...outputs].sort().join("\n"), cost });

const whole = bytes => ({ kind: "whole", bytes });
/** A claim on the shared store: inclusive `ranges` of `file`, of which `commonRanges` are the container's. */
const shared = (file, ranges, commonRanges = []) => ({ kind: "shared", files: [{ file, ranges, commonRanges }] });

/** An admission of `claim` for `hold`: granted with `value` when the rule admits the claim, as the forecast's `choose` does. */
const admitting = (hold, claim, value = hold) => ({ kind: "admit",
  choose: fits => fits(hold, claim) ? { hold, claim, value } : null });
const releasing = hold => ({ kind: "release", hold });

async function run(chains, { processor = processorOf(), service = new Map(), memory, copyCapacity = new Map() } = {}) {
  const scheduleResources = await scheduler();
  return scheduleResources({ chains: chains.map(({ id, output, stages }) => ({ id, output, stages })), processor, service,
    memory: memory === undefined ? await realMemory({ allowedBytes: 1e12 }) : memory, copyCapacity });
}

// AC-1
test("two encodes at once share the machine: 2 s of work each at costs 0.5 and 0.5 end at 2 s and the machine's use is 1", async () => {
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

test("a machine that leaves encoders half of it gives them half the speed and is used no more than half", async () => {
  const video = chainOf("video", [["work", cpu(2)]]);
  const audio = chainOf("audio", [["work", cpu(2)]]);
  const answer = await run([video, audio], { processor: processorOf({ capacityShare: 0.5 }),
    service: new Map([["video", intrinsic(0.5)], ["audio", intrinsic(0.5)]]) });
  near(video.times.work, 4, "0.5 / (0.5 + 0.5) = 0.5x");
  near(audio.times.work, 4);
  near(answer.summary.maxMachineShare, 0.5);
});

test("a measured penalty for one other job slows both: 2.5 s, not 2 s", async () => {
  const video = chainOf("video", [["work", cpu(2)]]);
  const audio = chainOf("audio", [["work", cpu(2)]]);
  const answer = await run([video, audio], { processor: processorOf({ by: { 1: 1.25 } }),
    service: new Map([["video", intrinsic(0.5)], ["audio", intrinsic(0.5)]]) });
  near(video.times.work, 2.5, "1 / (1.25 x 1) = 0.8x");
  near(audio.times.work, 2.5);
  near(answer.summary.maxMachineShare, 1, "the penalty is paid out of the machine's capacity");
});

test("a background encoder takes its share: 2 s of work at cost 0.5 beside a background cost of 0.5 ends at 2 s", async () => {
  const video = chainOf("video", [["work", cpu(2)]]);
  const answer = await run([video], { processor: processorOf({ background: { outputs: ["other"], costSecondsPerSecond: 0.5 } }),
    service: new Map([["video", intrinsic(0.5)]]) });
  near(video.times.work, 2, "1 / (0.5 + 0.5) = 1x, where alone it would be 2x");
  near(answer.summary.maxMachineShare, 1);
});

test("a copy and an encode are on different resources and overlap", async () => {
  const video = chainOf("video", [["work", cpu(2)]]);
  const audio = chainOf("audio", [["copy", copy(2 * MB)], ["work", cpu(1)]]);
  await run([video, audio], { service: new Map([["video", intrinsic(0.5)], ["audio", intrinsic(0.5)]]),
    copyCapacity: new Map([[COPY, MB]]) });
  near(video.times.work, 1, "alone on the processor while the other copies: 2 s at 2x");
  near(audio.times.copy, 2);
  near(audio.times.work, 2.5, "the processor is free again: 1 s at 2x");
});

test("two copies on one copy resource share its capacity equally: 2 MB each at 2 MB/s end at 2 s", async () => {
  const video = chainOf("video", [["copy", copy(2 * MB)], ["work", cpu(1)]]);
  const audio = chainOf("audio", [["copy", copy(2 * MB)], ["work", cpu(1)]]);
  await run([video, audio], { service: new Map([["video", intrinsic(0.5)], ["audio", intrinsic(0.5)]]),
    copyCapacity: new Map([[COPY, 2 * MB]]) });
  near(video.times.copy, 2);
  near(audio.times.copy, 2);
  near(video.times.work, 3, "then both encode at 1x");
  near(audio.times.work, 3);
});

test("two copies on two copy resources do not share: both end at 1 s", async () => {
  const video = chainOf("video", [["copy", copy(2 * MB, "disk-a")], ["work", cpu(1)]]);
  const audio = chainOf("audio", [["copy", copy(2 * MB, "disk-b")], ["work", cpu(1)]]);
  await run([video, audio], { service: new Map([["video", intrinsic(0.5)], ["audio", intrinsic(0.5)]]),
    copyCapacity: new Map([["disk-a", 2 * MB], ["disk-b", 2 * MB]]) });
  near(video.times.copy, 1);
  near(audio.times.copy, 1);
  near(video.times.work, 2);
  near(audio.times.work, 2);
});

test("two tails of 10 s of work at costs 0.5 and 0.5 end together at 10 s", async () => {
  const video = chainOf("video", [["tail", cpu(10)]]);
  const audio = chainOf("audio", [["tail", cpu(10)]]);
  await run([video, audio], { service: new Map([["video", intrinsic(0.5)], ["audio", intrinsic(0.5)]]) });
  near(video.times.tail, 10);
  near(audio.times.tail, 10);
});

// AC-2
test("the soundtrack ends first and the picture takes the machine from then: 3 s and 1 s of work end at 2 s and 1 s", async () => {
  const video = chainOf("video", [["work", cpu(3)]]);
  const audio = chainOf("audio", [["work", cpu(1)]]);
  const answer = await run([video, audio], { service: new Map([["video", intrinsic(0.5)], ["audio", intrinsic(0.5)]]) });
  near(audio.times.work, 1, "both at 1x");
  near(video.times.work, 2, "1 s at 1x, then 2 s of work alone at 2x");
  near(answer.summary.maxMachineShare, 1, "alone it is used fully too: 2 x 0.5");
});

test("a job that ends hands its capacity to a job that started later on the same resource", async () => {
  const video = chainOf("video", [["work", cpu(3)]]);
  const audio = chainOf("audio", [["until", { kind: "until", at: 1 }], ["work", cpu(1)]]);
  await run([video, audio], { service: new Map([["video", intrinsic(0.5)], ["audio", intrinsic(0.5)]]) });
  // 0..1 the picture alone at 2x (2 s done); 1..2 both at 1x (audio's 1 s done, picture 1 s more done = 3 s).
  near(audio.times.work, 2);
  near(video.times.work, 2);
});

// Rule: an admission is granted when the ledger's rule admits its claim; the scheduler keeps the ledger the rule answers
// and a release gives back what the rule says the hold frees (design 4.6, stages 3 and 4).
test("an admission waits for the release of the memory that holds the room, and is told the time of the release", async () => {
  // 6 MB are held by `run-a`, 4 MB of room: the 5 MB claim waits for the release at 1 s (2 s of work alone at 2x).
  const holder = chainOf("audio", [["work", cpu(2)], ["release", releasing("run-a")]]);
  const asked = [];
  const waiting = chainOf("video", [["admit", { kind: "admit", choose: (fits, at) => {
    const answer = fits("run-v", whole(5 * MB));
    asked.push([answer?.chargedBytes ?? null, at]);
    return answer ? { hold: "run-v", claim: whole(5 * MB), value: "admitted" } : null;
  } }], ["work", cpu(1)]]);
  await run([holder, waiting], { memory: await realMemory({ allowedBytes: 10 * MB, wholes: [{ hold: "run-a", bytes: 6 * MB }] }),
    service: new Map([["video", intrinsic(0.5)], ["audio", intrinsic(0.5)]]) });
  near(holder.times.work, 1, "2 s of work alone at 2x");
  assert.deepEqual(asked[0], [null, 0], "asked at once: 5 MB against 4 MB of room");
  assert.deepEqual(asked.at(-1), [5 * MB, 1], "and again at the release, with the rule's answer: 5 MB charged");
  near(waiting.times.admit, 1);
  assert.equal(waiting.times.granted, "admitted", "what the choice returned is what the chain is given");
  near(waiting.times.work, 1.5, "alone on the processor again: 1 s of work at 2x");
});

test("memory an admission took is not given to the next one until it is released: the rule's ledger is kept", async () => {
  const first = chainOf("audio", [["admit", admitting("a", whole(6 * MB))], ["work", cpu(1)], ["release", releasing("a")]]);
  const second = chainOf("video", [["admit", admitting("v", whole(6 * MB))]]);
  await run([first, second], { memory: await realMemory({ allowedBytes: 10 * MB }), service: new Map([["audio", intrinsic(0.5)]]) });
  near(first.times.admit, 0);
  near(second.times.admit, 0.5, "10 MB hold one 6 MB claim; the second comes when the first's work (1 s at 2x = 0.5 s) is done");
});

test("a release gives back what the rule says the hold frees, not the bytes it was charged: 2 of 6 MB leave the 7 MB claim waiting", async () => {
  // `a` is charged 6 MB, 4 MB of which `b` then pins too (charged 0): releasing `a` frees 2 MB (room 4 -> 6 MB, under 7 MB).
  const holder = chainOf("audio", [["admit", admitting("a", shared("f", [[0, 4 * MB - 1], [4 * MB, 6 * MB - 1]]))],
    ["also", admitting("b", shared("f", [[0, 4 * MB - 1]]))], ["work", cpu(1)], ["release", releasing("a")]]);
  const waiting = chainOf("video", [["admit", admitting("v", whole(7 * MB))]]);
  const answer = await run([holder, waiting], { memory: await realMemory({ allowedBytes: 10 * MB }), service: new Map([["audio", intrinsic(0.5)]]) });
  assert.equal(answer.unavailable.reason, "encoder-memory-release-unknown", "room after the release is 4 + 2 = 6 MB: no release is left to come");
  assert.equal(answer.unavailable.chainId, "video");
});

test("memory that no chain of the schedule releases leaves the admission unanswered by name", async () => {
  const waiting = chainOf("video", [["admit", admitting("v", whole(5 * MB))]]);
  const answer = await run([waiting], { memory: await realMemory({ allowedBytes: 4 * MB }) });
  assert.equal(answer.unavailable.reason, "encoder-memory-release-unknown");
  assert.equal(answer.unavailable.term, "release");
  assert.equal(answer.unavailable.chainId, "video");
});

test("the room that holds the first claim exactly is enough: no wait", async () => {
  const exact = chainOf("video", [["admit", admitting("v", whole(5 * MB))]]);
  const answer = await run([exact], { memory: await realMemory({ allowedBytes: 5 * MB }) });
  assert.equal(answer.unavailable, null);
  near(exact.times.admit, 0);
});

test("a claim one byte over the room waits", async () => {
  const over = chainOf("video", [["admit", admitting("v", whole(5 * MB + 1))]]);
  const answer = await run([over], { memory: await realMemory({ allowedBytes: 5 * MB }) });
  assert.equal(answer.unavailable.reason, "encoder-memory-release-unknown");
});

test("an admission with no memory facts is named, not taken for unlimited", async () => {
  const waiting = chainOf("video", [["admit", { kind: "admit", choose: () => ({ value: 1 }) }]]);
  const answer = await run([waiting], { memory: null });
  assert.equal(answer.unavailable.reason, "encoder-memory-unavailable");
  assert.equal(answer.unavailable.term, "capacity");
  assert.equal(answer.unavailable.chainId, "video");
});

test("unknown memory stays unknown after a release: a chain that releases a hold and then asks is named, and nothing is admitted", async () => {
  const chain = chainOf("video", [["work", cpu(1)], ["release", releasing("h")], ["admit", { kind: "admit", choose: () => ({ value: "granted" }) }]]);
  const answer = await run([chain], { memory: null, service: new Map([["video", intrinsic(0.5)]]) });
  assert.equal(answer.unavailable.reason, "encoder-memory-unavailable");
  assert.equal(answer.unavailable.term, "capacity");
  assert.equal(answer.unavailable.chainId, "video");
  assert.equal(chain.times.granted, undefined, "no admission was granted on a room nobody knows");
});

test("the holds an admission releases are released first, in the same instant, with no other admission between: the exchange is granted at 1 s, the claim that waited at 2 s", async () => {
  // Room 5 MB. At 0 s `a` takes 4 MB and `w` (4 MB) waits behind it. At 1 s the chain exchanges `a` for `b` (4 MB):
  // releasing `a` gives room 5, `b` takes 4, `w` is asked after the exchange and still waits; `b` is released at 2 s, and `w` is admitted.
  const exchanging = chainOf("audio", [["admit", admitting("a", whole(4 * MB))], ["until", { kind: "until", at: 1 }],
    ["exchange", { ...admitting("b", whole(4 * MB)), releasing: ["a"] }], ["until2", { kind: "until", at: 2 }], ["release", releasing("b")]]);
  const waiting = chainOf("video", [["admit", admitting("w", whole(4 * MB))]]);
  await run([exchanging, waiting], { memory: await realMemory({ allowedBytes: 5 * MB }) });
  near(exchanging.times.exchange, 1);
  near(waiting.times.admit, 2, "a retry between the release and the exchange's own claim would admit it at 1 s and leave the exchange waiting for ever");
});

test("a refused whole claim keeps its trim in the schedule: 30 bytes are free after the unused part goes, 40 are refused, and a claim of 30 asked next is admitted at once", async () => {
  // The real rule over allowance 100, a whole hold of 70 and file f's common part [0, 19] pinned by none (90 held). Rule (design 4.6
  // stage 3): a refused whole claim leaves the trimmed ledger, as `#hold` does; with the part gone 30 bytes are free, so the shared claim of 30 fits.
  const memory = await realMemory({ allowedBytes: 100, wholes: [{ hold: "w", bytes: 70 }], ownedFiles: ["f"],
    parts: [{ file: "f", first: 0, last: 19, common: true, loading: false, pins: [] }] });
  const refused = chainOf("audio", [["admit", { kind: "admit", choose: fits => fits("whole", { kind: "whole", bytes: 40 })
    ? { hold: "whole", claim: { kind: "whole", bytes: 40 }, value: 1 } : null }]]);
  const claim = { kind: "shared", files: [{ file: "g", ranges: [[0, 29]], commonRanges: [] }] };
  const next = chainOf("video", [["admit", { kind: "admit", choose: fits => fits("shared", claim) ? { hold: "shared", claim, value: 1 } : null }]]);
  await run([refused, next], { memory });
  near(next.times.admit, 0, "with the trim not kept only 10 bytes would be free");
  assert.equal(refused.times.admit, undefined, "the whole claim of 40 is never admitted");
});

test("an admission whose choice names no claim takes no memory", async () => {
  const free = chainOf("audio", [["admit", { kind: "admit", choose: () => ({ value: "free" }) }]]);
  const taking = chainOf("video", [["admit", admitting("v", whole(5 * MB))]]);
  await run([free, taking], { memory: await realMemory({ allowedBytes: 5 * MB }) });
  assert.equal(free.times.granted, "free");
  near(taking.times.admit, 0, "the whole room is still there");
});

test("asking whether a claim fits commits nothing: a choice that probes 3 MB and takes 5 MB leaves the other 5 MB", async () => {
  const probing = chainOf("audio", [["admit", { kind: "admit", choose: fits => {
    fits("probe", whole(3 * MB));
    return fits("held", whole(5 * MB)) ? { hold: "held", claim: whole(5 * MB), value: 1 } : null;
  } }]]);
  const next = chainOf("video", [["admit", admitting("v", whole(5 * MB))]]);
  await run([probing, next], { memory: await realMemory({ allowedBytes: 10 * MB }) });
  near(probing.times.admit, 0);
  near(next.times.admit, 0, "10 MB less the 5 MB taken leave 5 MB; the 3 MB probe took nothing");
});

test("what the rule says of a claim, the charge and the copy split, reaches the choice", async () => {
  let seen;
  // Two ranges of the file apart from each other: the larger, 6 MB, is copied after the answer.
  const claim = shared("f", [[0, MB - 1], [2 * MB, 8 * MB - 1]]);
  const chain = chainOf("video", [["admit", { kind: "admit", choose: fits => {
    seen = fits("v", claim);
    return { hold: "v", claim, value: seen };
  } }]]);
  await run([chain], { memory: await realMemory({ allowedBytes: 10 * MB }) });
  assert.equal(seen.chargedBytes, 7 * MB);
  assert.deepEqual(seen.copy, { headerBytes: MB, deferredBytes: 6 * MB });
});

// AC-3
test("a rate measured with both running is used unchanged, and for the picture once it runs alone: 1 s and 2 s", async () => {
  const video = chainOf("video", [["work", cpu(2.56)]]);
  const audio = chainOf("audio", [["work", cpu(1.28)]]);
  const both = "audio\nvideo";
  const answer = await run([video, audio], { processor: processorOf({ by: { 1: 1.25 } }),
    service: new Map([["video", { effective: 1.28, scopeKey: both, cost: 0.5 }], ["audio", { effective: 1.28, scopeKey: both, cost: 0.125 }]]) });
  near(audio.times.work, 1, "1.28 s at 1.28x: the measured rate carries no second penalty");
  near(video.times.work, 2, "the reading beside the soundtrack covers the picture alone: 2.56 s at 1.28x");
  assert.equal(answer.summary.effectiveIntervals, 2);
  assert.equal(answer.summary.intrinsicIntervals, 0);
});

test("a rate measured with the picture alone serves it until the soundtrack starts, then costs take over for both: 2 s and 2 s", async () => {
  const video = chainOf("video", [["work", cpu(3.28)]]);
  const audio = chainOf("audio", [["start", { kind: "until", at: 1 }], ["work", cpu(1.28)]]);
  const answer = await run([video, audio], { processor: processorOf({ by: { 1: 1.25 } }),
    service: new Map([["video", measured(2, ["video"], 0.5)], ["audio", measured(2, ["video"], 0.125)]]) });
  near(video.times.work, 2, "2 s of work at 2x, then 1.28 s at 1 / (1.25 x 0.625) = 1.28x");
  near(audio.times.work, 2);
  near(answer.summary.effectiveSeconds, 1);
  near(answer.summary.intrinsicSeconds, 1);
});

test("a rate measured with the picture alone is not used while the soundtrack runs too, and is used once the picture runs alone: 1 s and 1.4267 s", async () => {
  const video = chainOf("video", [["work", cpu(2.56)]]);
  const audio = chainOf("audio", [["work", cpu(1.28)]]);
  const answer = await run([video, audio], { processor: processorOf({ by: { 1: 1.25 } }),
    service: new Map([["video", { effective: 3, scopeKey: "video", cost: 0.5 }], ["audio", { effective: 3, scopeKey: "video", cost: 0.125 }]]) });
  near(audio.times.work, 1, "both running is not the set {video}: 1 / (1.25 x (0.5 + 0.125)) = 1.28x, not 3x");
  near(video.times.work, 1 + 1.28 / 3, "1.28 s done at 1 s; the picture alone is the measured set, so the other 1.28 s run at 3x, not at 2x");
  assert.equal(answer.summary.intrinsicIntervals, 1);
  assert.equal(answer.summary.effectiveIntervals, 1);
});

test("a rate measured beside a background run is used only while that run is the background", async () => {
  const video = chainOf("video", [["work", cpu(4)]]);
  const withIt = processorOf({ background: { outputs: ["other"], costSecondsPerSecond: null } });
  const answer = await run([video], { processor: withIt, service: new Map([["video", { effective: 2, scopeKey: "other\nvideo", cost: 0.5 }]]) });
  assert.equal(answer.unavailable, null, "the effective rate needs neither the background's cost nor a penalty");
  near(video.times.work, 2);
});

test("a rate measured as 0 in its scope completes nothing: the chain ends at infinity", async () => {
  const video = chainOf("video", [["work", cpu(1)], ["more", cpu(1)]]);
  await run([video], { service: new Map([["video", { effective: 0, scopeKey: "video", cost: null }]]) });
  assert.equal(video.times.work, Number.POSITIVE_INFINITY);
});

// AC-4
test("a soundtrack with no cost and no rate in scope is named: processor, intrinsic cost, its chain", async () => {
  const video = chainOf("video", [["work", cpu(2)]]);
  const audio = chainOf("audio", [["work", cpu(2)]]);
  const answer = await run([video, audio], { service: new Map([["video", intrinsic(0.5)], ["audio", intrinsic(null)]]) });
  assert.equal(answer.unavailable.reason, "processor-cost-unavailable");
  assert.equal(answer.unavailable.term, "intrinsic-cost");
  assert.equal(answer.unavailable.chainId, "audio");
});

test("a cost that is not positive is not a cost", async () => {
  for (const cost of [0, -1, Number.NaN]) {
    const video = chainOf("video", [["work", cpu(2)]]);
    const answer = await run([video], { service: new Map([["video", intrinsic(cost)]]) });
    assert.equal(answer.unavailable?.reason, "processor-cost-unavailable", `cost ${cost}`);
  }
});

test("a background run with no cost is named with its outputs", async () => {
  const video = chainOf("video", [["work", cpu(2)]]);
  const answer = await run([video], { processor: processorOf({ background: { outputs: ["other"], costSecondsPerSecond: null } }),
    service: new Map([["video", intrinsic(0.5)]]) });
  assert.equal(answer.unavailable.reason, "processor-cost-unavailable");
  assert.equal(answer.unavailable.term, "background-cost");
  assert.deepEqual(answer.unavailable.outputs, ["other"]);
});

test("no processor facts are named, not taken for a free machine", async () => {
  const video = chainOf("video", [["work", cpu(2)]]);
  const answer = await run([video], { processor: null, service: new Map([["video", intrinsic(0.5)]]) });
  assert.equal(answer.unavailable.reason, "processor-allocation-unavailable");
  assert.equal(answer.unavailable.term, "capacity");
});

test("two overlapping copies, one with no copy resource, are named", async () => {
  for (const stage of [nameless(2 * MB), nameless(2 * MB, null)]) {
    const other = chainOf("audio", [["copy", stage]]);
    const answer = await run([chainOf("video", [["copy", copy(2 * MB)]]), other], { copyCapacity: new Map([[COPY, 2 * MB]]) });
    assert.equal(answer.unavailable.reason, "copy-resource-unavailable", JSON.stringify(stage));
    assert.equal(answer.unavailable.term, "resource-identity");
  }
});

test("one copy with no copy resource is alone and needs no identity to be shared", async () => {
  const audio = chainOf("audio", [["copy", nameless(2 * MB)]]);
  const answer = await run([audio], { copyCapacity: new Map([[COPY, 2 * MB]]) });
  assert.notEqual(answer.unavailable?.reason, "copy-resource-unavailable");
});

test("a copy resource with no capacity is the copy service being unavailable", async () => {
  const video = chainOf("video", [["copy", copy(2 * MB, "disk-a")]]);
  const answer = await run([video], { copyCapacity: new Map() });
  assert.equal(answer.unavailable.reason, "copy-service-unavailable");
});

// The stages that carry no work.
test("a release date, a measured delay and a join add no work and no capacity", async () => {
  const video = chainOf("video", [["until", { kind: "until", at: 3 }], ["delay", { kind: "delay", seconds: 2 }],
    ["all", { kind: "all", stages: [{ kind: "delay", seconds: 1 }, copy(2 * MB)] }],
    ["late", { kind: "until", at: 1 }]]);
  await run([video], { copyCapacity: new Map([[COPY, MB]]) });
  near(video.times.until, 3);
  near(video.times.delay, 5);
  near(video.times.all, 7, "the join completes when the 2 s copy has");
  near(video.times.late, 7, "a date already past completes at once");
});

// AC-L (round 3, design 4.6 item 6): the summary tells how many seconds of the schedule each model served the processor.
test("the seconds of the schedule are summed by the model that served the processor: 2 s effective, none intrinsic", async () => {
  // The figures of "a rate measured with both running is used unchanged": 1.28 s of work each at the measured 1.28x take 1 s with both running; the picture's
  // other 1.28 s alone take 1 s at the same rate, which its reading covers.
  const video = chainOf("video", [["work", cpu(2.56)]]);
  const audio = chainOf("audio", [["work", cpu(1.28)]]);
  const both = "audio\nvideo";
  const answer = await run([video, audio], { processor: processorOf({ by: { 1: 1.25 } }),
    service: new Map([["video", { effective: 1.28, scopeKey: both, cost: 0.5 }], ["audio", { effective: 1.28, scopeKey: both, cost: 0.125 }]]) });
  near(answer.summary.effectiveSeconds, 2);
  near(answer.summary.intrinsicSeconds, 0);
});

test("an interval with no processing stage adds to neither model: a copy of 1 s, then 1 s of work at 2x, is 0.5 s intrinsic", async () => {
  const video = chainOf("video", [["copy", copy(2 * MB)], ["work", cpu(1)]]);
  const answer = await run([video], { service: new Map([["video", intrinsic(0.5)]]), copyCapacity: new Map([[COPY, 2 * MB]]) });
  near(video.times.work, 1.5);
  near(answer.summary.effectiveSeconds, 0);
  near(answer.summary.intrinsicSeconds, 0.5);
});

test("the step to a completion that never comes adds nothing: a rate of 0 ends at infinity and leaves the seconds finite", async () => {
  const video = chainOf("video", [["work", cpu(1)]]);
  const answer = await run([video], { service: new Map([["video", { effective: 0, scopeKey: "video", cost: 0.5 }]]) });
  assert.equal(video.times.work, Infinity);
  assert.equal(answer.summary.effectiveSeconds, 0);
  assert.equal(answer.summary.intrinsicSeconds, 0);
});

// ---------------------------------------------------------------------------------------------------------------
// When each kind of service first began (torrent-tv/meta#263, design section 3)
// ---------------------------------------------------------------------------------------------------------------

test("the schedule says when each chain's encoder was first served by its measured rate and by an opening",
  async () => {
    const scopeKey = "a\nb";
    const service = new Map(["a", "b"].map(id => [id, { effective: 1, scopeKey, cost: 0.5 }]));
    const a = chainOf("a", [["open", { kind: "delay", seconds: 2 }], ["work", cpu(2)]]);
    const b = chainOf("b", [["work", cpu(10)]]);

    const answer = await run([a, b], { service });

    assert.equal(answer.unavailable, null);
    const first = id => {
      const { effective, intrinsic, delay } = answer.firstServed.chains.get(id);
      return { effective, intrinsic, delay };
    };
    assert.deepEqual(first("a"), { effective: 2, intrinsic: null, delay: 0 });
    assert.deepEqual(first("b"), { effective: 0, intrinsic: null, delay: null });
    assert.equal(answer.firstServed.copy, null);
  });

test("the schedule says when a chain whose reading does not cover the two running was first served by its price", async () => {
  const service = new Map(["a", "b"].map(id => [id, measured(1, [id], 0.5)]));
  const a = chainOf("a", [["open", { kind: "delay", seconds: 2 }], ["work", cpu(2)]]);
  const b = chainOf("b", [["work", cpu(10)]]);

  const answer = await run([a, b], { service });

  const { effective, intrinsic, delay } = answer.firstServed.chains.get("a");
  assert.deepEqual({ effective, intrinsic, delay }, { effective: null, intrinsic: 2, delay: 0 });
  assert.equal(answer.firstServed.chains.get("b").effective, 0);
  assert.equal(answer.firstServed.chains.get("b").intrinsic, 2);
});

test("an opening that spans another chain's step is dated from when it began", async () => {
  const opening = chainOf("a", [["open", { kind: "delay", seconds: 2 }]]);
  const work = chainOf("b", [["work", cpu(1)]]);

  const answer = await run([opening, work], { service: new Map([["b", intrinsic(0.5)]]) });

  assert.equal(answer.firstServed.chains.get("a").delay, 0);
});

test("an opening of no length is not one, and the first copy is the earliest of every chain's", async () => {
    const encoder = chainOf("a", [["open", { kind: "delay", seconds: 0 }], ["work", cpu(1)]]);
    const later = chainOf("late", [["wait", { kind: "until", at: 5 }], ["copy", copy(MB)]]);
    const sooner = chainOf("soon", [["wait", { kind: "until", at: 3 }], ["copy", copy(MB)]]);

    const answer = await run([encoder, later, sooner], { service: new Map([["a", intrinsic(0.5)]]),
      copyCapacity: new Map([[COPY, MB]]) });

    assert.equal(answer.firstServed.chains.get("a").delay, null);
    assert.equal(answer.firstServed.copy, 3);
  });

// A live run's remaining opening, as the forecast's chain yields it: until its end, marked `opening`.
const openingRemainder = at => ({ kind: "until", at, opening: true });
/** A run that waits for its piece's bytes until `bytesAt` and only then comes to what remains of its opening. */
const waitsThenOpens = (id, bytesAt, openingEndsAt) => chainOf(id, [["bytes", { kind: "until", at: bytesAt }],
  ["open", { kind: "all", stages: [openingRemainder(openingEndsAt), { kind: "until", at: 0 }] }], ["work", cpu(1)]]);

test("an opening that ended while its run waited for bytes is noted when the run came to it",
  async () => {
    const service = new Map(["over", "ending"].map(id => [id, intrinsic(0.5)]));

    const answer = await run([waitsThenOpens("over", 2, 1), waitsThenOpens("ending", 2, 2)], { service });

    assert.equal(answer.firstServed.chains.get("over").delay, 2);
    assert.equal(answer.firstServed.chains.get("ending").delay, 2);
  });

test("a chain that comes to a second opening keeps the moment of the first", async () => {
  const twice = chainOf("video", [["first", openingRemainder(1)], ["bytes", { kind: "until", at: 3 }],
    ["second", openingRemainder(5)], ["work", cpu(1)]]);

  const answer = await run([twice], { service: new Map([["video", intrinsic(0.5)]]) });

  assert.equal(answer.firstServed.chains.get("video").delay, 0);
});

test("a live run with no opening left at the snapshot notes none when its run comes to it", async () => {
  const answer = await run([waitsThenOpens("video", 2, 0)], { service: new Map([["video", intrinsic(0.5)]]) });

  assert.equal(answer.firstServed.chains.get("video").delay, null);
});

test("an opening still under way when its run comes to it is noted at that moment", async () => {
  const answer = await run([waitsThenOpens("video", 0.5, 1)], { service: new Map([["video", intrinsic(0.5)]]) });

  assert.equal(answer.firstServed.chains.get("video").delay, 0.5);
});

// ---------------------------------------------------------------------------------------------------------------
// A reading serves every interval it covers (torrent-tv/meta#503, AC-15)
//
// Figures unless stated: 2 s of work each, costs 0.5 (picture) and 0.125 (sound), penalty 1.25 beside any number of
// other runs and 1 alone, share 1, the picture read at 1.5x and the sound at 4x.
// ---------------------------------------------------------------------------------------------------------------

const COVERING = () => processorOf({ by: { 1: 1.25, 2: 1.25, 3: 1.25 }, counts: 4 });
const beside = (outputs, cost) => ({ ...COVERING(), background: { outputs, costSecondsPerSecond: cost } });

/**
 * One of the three logged starts: 8388.635 s of film left for each track, with the share, the penalty for the one
 * other run, the prices, and each reading's speed and the set it was taken in.
 */
async function loggedStart({ share, penalty, picture, sound }) {
  const video = chainOf("video", [["work", cpu(8388.635)]]);
  const audio = chainOf("audio", [["work", cpu(8388.635)]]);
  const answer = await run([video, audio], { processor: processorOf({ capacityShare: share, by: { 1: penalty }, counts: 2 }),
    service: new Map([["video", measured(picture.speed, picture.set, picture.cost)],
      ["audio", measured(sound.speed, sound.set, sound.cost)]]) });
  return { video, audio, answer };
}

test("the start of run 1, both read beside three sound runs: the picture ends at 6453 s", async () => {
  const set = ["audio", "audio", "audio", "video"];
  const { video } = await loggedStart({ share: 0.3942, penalty: 1.96,
    picture: { speed: 1.30, set, cost: 0.367 }, sound: { speed: 3.23, set, cost: 0.00594 } });
  assert.equal(Math.round(video.times.work), 6453);
});

test("the start of run 2, the picture read beside two sound runs and the sound beside one: the picture ends at 7210 s",
  async () => {
    const { video } = await loggedStart({ share: 0.3686, penalty: 2.69,
      picture: { speed: 1.1635, set: ["audio", "audio", "video"], cost: 0.367 },
      sound: { speed: 10.195, set: ["audio", "video"], cost: 0.02788 } });
    assert.equal(Math.round(video.times.work), 7210);
  });

test("the start of 2.125.0, the picture read alone: priced until the sound ends at 473 s, then 1.58x to 5544 s",
  async () => {
    // The sound's price 0.01 is chosen: the log does not state it.
    const { video, audio } = await loggedStart({ share: 0.482, penalty: 2.03,
      picture: { speed: 1.58, set: ["video"], cost: 0.288 },
      sound: { speed: 17.73, set: ["audio", "video"], cost: 0.01 } });
    assert.equal(Math.round(audio.times.work), 473);
    assert.equal(Math.round(video.times.work), 5544);
  });

test("a picture measured below real time beside the sound keeps that rate once the sound has ended: 125 s, not the 2x of its price",
  async () => {
    const video = chainOf("video", [["work", cpu(100)]]);
    const audio = chainOf("audio", [["work", cpu(10)]]);
    await run([video, audio], { processor: COVERING(), service: new Map([
      ["video", measured(0.8, ["audio", "video"], 0.5)], ["audio", measured(10, ["audio", "video"], 0.125)]]) });
    near(audio.times.work, 1);
    near(video.times.work, 125);
  });

test("another encoder in the background that the readings did not have puts both tracks on their price: 2.5 s", async () => {
  const video = chainOf("video", [["work", cpu(2)]]);
  const audio = chainOf("audio", [["work", cpu(2)]]);
  await run([video, audio], { processor: beside(["other"], 0.375), service: new Map([
    ["video", measured(1.5, ["audio", "video"], 0.5)], ["audio", measured(4, ["audio", "video"], 0.125)]]) });
  near(video.times.work, 2.5, "1 / (1.25 x (0.5 + 0.125 + 0.375)) = 0.8x");
  near(audio.times.work, 2.5);
});

test("a picture read beside another viewer's film is served at that rate once the film has gone: 1.333 s",
  async () => {
    const video = chainOf("video", [["work", cpu(2)]]);
    await run([video], { processor: COVERING(), service: new Map([["video", measured(1.5, ["film-x", "video"], 0.5)]]) });
    near(video.times.work, 2 / 1.5);
  });

test("a picture read beside another viewer's film is priced when a third film runs in that film's place: 2 s", async () => {
  const video = chainOf("video", [["work", cpu(2)]]);
  await run([video], { processor: beside(["film-y"], 0.3), service: new Map([["video", measured(1.5, ["film-x", "video"], 0.5)]]) });
  near(video.times.work, 2, "1 / (1.25 x (0.5 + 0.3)) = 1x");
});

test("a picture whose reading is of another rendition is priced while the covered sound is served at its own rate: 1.18 s and 0.5 s",
  async () => {
    const video = chainOf("video", [["work", cpu(2)]]);
    const audio = chainOf("audio", [["work", cpu(2)]]);
    const answer = await run([video, audio], { processor: COVERING(), service: new Map([
      ["video", measured(3, ["audio", "video-other"], 0.5)], ["audio", measured(4, ["audio", "video"], 0.125)]]) });
    near(audio.times.work, 0.5);
    near(video.times.work, 1.18, "0.5 s at 1 / (1.25 x (0.5 + 0.125)) = 1.28x, both prices counted, then 1.36 s alone at 2x");
    assert.equal(answer.summary.effectiveIntervals, 0, "an interval with a priced track counts as intrinsic");
    assert.equal(answer.summary.intrinsicIntervals, 2);
  });

test("a reading taken beside two sound runs covers the interval with one: 1.333 s and 0.5 s", async () => {
  const video = chainOf("video", [["work", cpu(2)]]);
  const audio = chainOf("audio", [["work", cpu(2)]]);
  await run([video, audio], { processor: COVERING(), service: new Map([
    ["video", measured(1.5, ["audio", "audio", "video"], 0.5)], ["audio", measured(4, ["audio", "audio", "video"], 0.125)]]) });
  near(video.times.work, 2 / 1.5);
  near(audio.times.work, 0.5);
});

test("a reading taken beside one sound run does not cover the interval with two: both are priced, 1.875 s", async () => {
  const video = chainOf("video", [["work", cpu(2)]]);
  const audio = chainOf("audio", [["work", cpu(2)]]);
  await run([video, audio], { processor: beside(["audio"], 0.125), service: new Map([
    ["video", measured(1.5, ["audio", "video"], 0.5)], ["audio", measured(4, ["audio", "video"], 0.125)]]) });
  near(video.times.work, 1.875, "1 / (1.25 x (0.5 + 0.125 + 0.125))");
  near(audio.times.work, 1.875);
});

test("where every track is covered no cost, penalty or capacity is asked for", async () => {
  const video = chainOf("video", [["work", cpu(2)]]);
  const audio = chainOf("audio", [["work", cpu(2)]]);
  const set = ["audio", "other", "video"];
  const answer = await run([video, audio], {
    processor: { capacityShare: null, penalties: [], background: { outputs: ["other"], costSecondsPerSecond: null } },
    service: new Map([["video", measured(1.5, set, null)], ["audio", measured(4, set, null)]]) });
  assert.equal(answer.unavailable, null);
  near(video.times.work, 2 / 1.5);
  near(audio.times.work, 0.5);
});

test("beside a covered track, the priced track with no cost is named", async () => {
  const video = chainOf("video", [["work", cpu(2)]]);
  const audio = chainOf("audio", [["work", cpu(2)]]);
  const answer = await run([video, audio], { processor: COVERING(), service: new Map([
    ["video", measured(1.5, ["audio", "video"], 0.5)], ["audio", intrinsic(null)]]) });
  assert.equal(answer.unavailable?.term, "intrinsic-cost");
  assert.equal(answer.unavailable?.chainId, "audio");
});

test("a covered track with no cost is named where another track is priced, which its cost takes part in", async () => {
  const video = chainOf("video", [["work", cpu(2)]]);
  const audio = chainOf("audio", [["work", cpu(2)]]);
  const answer = await run([video, audio], { processor: COVERING(), service: new Map([
    ["video", measured(1.5, ["audio", "video"], null)], ["audio", intrinsic(0.125)]]) });
  assert.equal(answer.unavailable?.term, "intrinsic-cost");
  assert.equal(answer.unavailable?.chainId, "video");
});

test("a covering set with no measured speed, or one that is no speed, leaves the track on its price", async () => {
  for (const speed of [null, -1]) {
    const video = chainOf("video", [["work", cpu(2)]]);
    await run([video], { processor: COVERING(), service: new Map([["video", measured(speed, ["audio", "video"], 0.5)]]) });
    near(video.times.work, 1, `a speed of ${speed}: 2 s of work at 1 / 0.5 = 2x`);
  }
});

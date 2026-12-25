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
 * scheduler carries and never reads inside. Here the rule is a stand-in over a
 * ledger of the room left and the bytes each hold frees when it ends
 * (`stubMemory`): a claim of N bytes is admitted when the room holds N, and a
 * release gives back what the ledger says that hold frees, which can be less
 * than the claim it made (a range another hold pins stays).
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

/**
 * A memory rule over a ledger `{ room, frees }`: `room` bytes are free and
 * `frees[hold]` is what releasing `hold` gives back. A claim `{ bytes, keeps }`
 * is admitted when `bytes <= room`; the hold then frees `bytes - keeps` when it
 * ends (`keeps` is what another hold still pins). A refusal answers
 * `refused: true` with the ledger it was given.
 */
function stubMemory({ room, frees = {} }) {
  return { ledger: { room, frees },
    admit: (ledger, hold, claim) => claim.bytes > ledger.room ? { ledger, refused: true }
      : { ledger: { room: ledger.room - claim.bytes, frees: { ...ledger.frees, [hold]: claim.bytes - (claim.keeps ?? 0) } },
        chargedBytes: claim.bytes, copy: claim.copy ?? { headerBytes: 0, deferredBytes: 0 } },
    release: (ledger, hold) => ({ ledger: { room: ledger.room + (ledger.frees[hold] ?? 0), frees: { ...ledger.frees, [hold]: 0 } },
      freedBytes: ledger.frees[hold] ?? 0 }) };
}

/** An admission of `bytes` for `hold`: granted with `value` when the rule admits the claim, as the forecast's `choose` does. */
const admitting = (hold, bytes, value = hold, extra = {}) => ({ kind: "admit",
  choose: fits => fits(hold, { bytes, ...extra }) ? { hold, claim: { bytes, ...extra }, value } : null });
const releasing = hold => ({ kind: "release", hold });

function run(chains, { processor = processorOf(), service = new Map(), memory = stubMemory({ room: 1e12 }), copyCapacity = new Map() } = {}) {
  return scheduler().then(scheduleResources => scheduleResources({
    chains: chains.map(({ id, output, stages }) => ({ id, output, stages })), processor, service, memory, copyCapacity }));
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
    const answer = fits("run-v", { bytes: 5 * MB });
    asked.push([answer?.chargedBytes ?? null, at]);
    return answer ? { hold: "run-v", claim: { bytes: 5 * MB }, value: "admitted" } : null;
  } }], ["work", cpu(1)]]);
  await run([holder, waiting], { memory: stubMemory({ room: 4 * MB, frees: { "run-a": 6 * MB } }),
    service: new Map([["video", intrinsic(0.5)], ["audio", intrinsic(0.5)]]) });
  near(holder.times.work, 1, "2 s of work alone at 2x");
  assert.deepEqual(asked[0], [null, 0], "asked at once: 5 MB against 4 MB of room");
  assert.deepEqual(asked.at(-1), [5 * MB, 1], "and again at the release, with the rule's answer: 5 MB charged");
  near(waiting.times.admit, 1);
  assert.equal(waiting.times.granted, "admitted", "what the choice returned is what the chain is given");
  near(waiting.times.work, 1.5, "alone on the processor again: 1 s of work at 2x");
});

test("memory an admission took is not given to the next one until it is released: the rule's ledger is kept", async () => {
  const first = chainOf("audio", [["admit", admitting("a", 6 * MB)], ["work", cpu(1)], ["release", releasing("a")]]);
  const second = chainOf("video", [["admit", admitting("v", 6 * MB)]]);
  await run([first, second], { memory: stubMemory({ room: 10 * MB }), service: new Map([["audio", intrinsic(0.5)]]) });
  near(first.times.admit, 0);
  near(second.times.admit, 0.5, "10 MB hold one 6 MB claim; the second comes when the first's work (1 s at 2x = 0.5 s) is done");
});

test("a release gives back what the rule says the hold frees, not the bytes it was charged: 2 of 6 MB leave the 7 MB claim waiting", async () => {
  // `a` was charged 6 MB, 4 MB of which another hold still pins: releasing it frees 2 MB (room 4 -> 6 MB, under 7 MB).
  const holder = chainOf("audio", [["admit", admitting("a", 6 * MB, "a", { keeps: 4 * MB })], ["work", cpu(1)], ["release", releasing("a")]]);
  const waiting = chainOf("video", [["admit", admitting("v", 7 * MB)]]);
  const answer = await run([holder, waiting], { memory: stubMemory({ room: 10 * MB }), service: new Map([["audio", intrinsic(0.5)]]) });
  assert.equal(answer.unavailable.reason, "encoder-memory-release-unknown", "room after the release is 4 + 2 = 6 MB: no release is left to come");
  assert.equal(answer.unavailable.chainId, "video");
});

test("memory that no chain of the schedule releases leaves the admission unanswered by name", async () => {
  const waiting = chainOf("video", [["admit", admitting("v", 5 * MB)]]);
  const answer = await run([waiting], { memory: stubMemory({ room: 4 * MB }) });
  assert.equal(answer.unavailable.reason, "encoder-memory-release-unknown");
  assert.equal(answer.unavailable.term, "release");
  assert.equal(answer.unavailable.chainId, "video");
});

test("the room that holds the first claim exactly is enough: no wait", async () => {
  const exact = chainOf("video", [["admit", admitting("v", 5 * MB)]]);
  const answer = await run([exact], { memory: stubMemory({ room: 5 * MB }) });
  assert.equal(answer.unavailable, null);
  near(exact.times.admit, 0);
});

test("a claim one byte over the room waits", async () => {
  const over = chainOf("video", [["admit", admitting("v", 5 * MB + 1)]]);
  const answer = await run([over], { memory: stubMemory({ room: 5 * MB }) });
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
  const exchanging = chainOf("audio", [["admit", admitting("a", 4 * MB)], ["until", { kind: "until", at: 1 }],
    ["exchange", { ...admitting("b", 4 * MB), releasing: ["a"] }], ["until2", { kind: "until", at: 2 }], ["release", releasing("b")]]);
  const waiting = chainOf("video", [["admit", admitting("w", 4 * MB)]]);
  await run([exchanging, waiting], { memory: stubMemory({ room: 5 * MB }) });
  near(exchanging.times.exchange, 1);
  near(waiting.times.admit, 2, "a retry between the release and the exchange's own claim would admit it at 1 s and leave the exchange waiting for ever");
});

test("a refused whole claim keeps its trim in the schedule: 30 bytes are free after the unused part goes, 40 are refused, and a claim of 30 asked next is admitted at once", async () => {
  // The real rule over allowance 100, a whole hold of 70 and file f's common part [0, 19] pinned by none (90 held). Rule (design 4.6
  // stage 3): a refused whole claim leaves the trimmed ledger, as `#hold` does; with the part gone 30 bytes are free, so the shared claim of 30 fits.
  const { realMemory } = await import("./support/memory-facts.js");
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
  const taking = chainOf("video", [["admit", admitting("v", 5 * MB)]]);
  await run([free, taking], { memory: stubMemory({ room: 5 * MB }) });
  assert.equal(free.times.granted, "free");
  near(taking.times.admit, 0, "the whole room is still there");
});

test("asking whether a claim fits commits nothing: a choice that probes 3 MB and takes 5 MB leaves the other 5 MB", async () => {
  const probing = chainOf("audio", [["admit", { kind: "admit", choose: fits => {
    fits("probe", { bytes: 3 * MB });
    return fits("held", { bytes: 5 * MB }) ? { hold: "held", claim: { bytes: 5 * MB }, value: 1 } : null;
  } }]]);
  const next = chainOf("video", [["admit", admitting("v", 5 * MB)]]);
  await run([probing, next], { memory: stubMemory({ room: 10 * MB }) });
  near(probing.times.admit, 0);
  near(next.times.admit, 0, "10 MB less the 5 MB taken leave 5 MB; the 3 MB probe took nothing");
});

test("what the rule says of a claim, the charge and the copy split, reaches the choice", async () => {
  let seen;
  const chain = chainOf("video", [["admit", { kind: "admit", choose: fits => {
    seen = fits("v", { bytes: 7 * MB, copy: { headerBytes: MB, deferredBytes: 6 * MB } });
    return { hold: "v", claim: { bytes: 7 * MB }, value: seen };
  } }]]);
  await run([chain], { memory: stubMemory({ room: 10 * MB }) });
  assert.equal(seen.chargedBytes, 7 * MB);
  assert.deepEqual(seen.copy, { headerBytes: MB, deferredBytes: 6 * MB });
});

// AC-3
test("a rate measured with both running is used unchanged while both run, then costs take over: 1 s and 1.64 s", async () => {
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
test("the seconds of the schedule are summed by the model that served the processor: 1 s effective, then 0.64 s intrinsic", async () => {
  // The figures of "a rate measured with both running is used unchanged": 1.28 s of work each at the measured 1.28x take 1 s with both running; the picture's
  // other 1.28 s alone at 1 / 0.5 = 2x take 0.64 s (intrinsic: the measured set is not the picture alone).
  const video = chainOf("video", [["work", cpu(2.56)]]);
  const audio = chainOf("audio", [["work", cpu(1.28)]]);
  const both = "audio\nvideo";
  const answer = await run([video, audio], { processor: processorOf({ by: { 1: 1.25 } }),
    service: new Map([["video", { effective: 1.28, scopeKey: both, cost: 0.5 }], ["audio", { effective: 1.28, scopeKey: both, cost: 0.125 }]]) });
  near(answer.summary.effectiveSeconds, 1);
  near(answer.summary.intrinsicSeconds, 0.64);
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

test("the schedule says when each chain's encoder was first served by its measured rate, by its price and by an opening",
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
    assert.deepEqual(first("b"), { effective: 2, intrinsic: 0, delay: null });
    assert.equal(answer.firstServed.copy, null);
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

import test from "node:test";
import assert from "node:assert/strict";
import { Viewers } from "../../services/viewer/Viewers.js";
import { SourcePreparation, preparationInterval } from "../../services/viewer/SourcePreparation.js";
import { TorrentContents } from "../../services/torrent/Contents.js";
import { pauseCoefficient } from "../../services/viewer/PriorityMap.js";
import { assertGrowsInProportion } from "./helpers/delivery-growth.js";
import { codeOf, sourceOf } from "./helpers/source-text.js";
import { SEEK_B, withSeek } from "./helpers/viewer-seeks.js";

/** The ports of a chosen embedded subtitle whose viewer has no output, so no piece. */
const NO_PIECE = { segmentSeconds: 4, pieceEndFor: () => null };

test("retired source preparation is withdrawn and a late result cannot restore it", async () => {
  const viewers = new Viewers();
  const viewer = viewers.selectsFile("person", "source", 0);
  const reads = [], withdrawn = [];
  const preparation = new SourcePreparation({ viewers, candidatesFor: async () => [0],
    inspect: async work => { reads.push(work); return { kind: "result" }; },
    withdraw: work => withdrawn.push(work) });
  await preparation.refresh();
  const original = reads.find(work => work.selected);
  original.urgentReady = true;
  assert.equal(preparation.urgentReadyFor(viewer), true);
  preparation.forget("source");
  assert.equal(preparation.accepts(original), false);
  assert.equal(preparation.ownsFile("source", 0), false);
  assert.equal(preparation.urgentReadyFor(viewer), false);
  assert.ok(withdrawn.includes(original));
  preparation.result(original, { kind: "result" });
  await preparation.refresh();
  const current = reads.findLast(work => work.selected);
  assert.notEqual(current, original);
  assert.equal(preparation.accepts(current), true);
});

test("chosen embedded subtitle input follows an output viewer and is withdrawn on seek or off", async () => {
  const viewers = new Viewers();
  const viewer = viewers.selectsFile("viewer", "source", 0);
  viewers.of({ id: "output" }, "viewer");
  viewers.selectsSubtitle("viewer", "source", 0, 2);
  const reads = [], withdrawn = [];
  const preparation = new SourcePreparation({ viewers, ...NO_PIECE, candidatesFor: async () => [0],
    inspect: async work => { reads.push(work); return { kind: "result" }; }, withdraw: work => withdrawn.push(work) });
  await preparation.refresh();
  const original = reads.find(work => work.role === "subtitle-embedded" && work.statement === "packets");
  assert.ok(original);
  assert.equal(original.trackIndex, 2);
  assert.equal(preparation.demandFor(original).priority, 100);
  assert.equal(preparation.subtitleReadyFor(viewer), true);
  viewer.moveTo(20);
  assert.equal(preparation.subtitleReadyFor(viewer), false);
  await preparation.refresh();
  assert.ok(withdrawn.includes(original));
  const current = reads.findLast(work => work.role === "subtitle-embedded" && work.statement === "packets");
  assert.notEqual(current, original);
  assert.match(current.positions, /20/);
  assert.equal(preparation.subtitleReadyFor(viewer), true);
  viewers.clearsSubtitle("viewer", "source");
  await preparation.refresh();
  assert.equal(preparation.demandFor(current), null);
  assert.ok(withdrawn.includes(current));
});

test("another track chosen in place of one that was read is waited for until its own read", async () => {
  const { viewers, viewer } = watching();
  const { prepare, preparation } = answering({ viewers });
  viewers.selectsSubtitle("viewer", "source", 0, 2);
  await prepare();
  assert.equal(preparation.subtitleReadyFor(viewer), true);
  viewers.selectsSubtitle("viewer", "source", 0, 3);
  assert.equal(preparation.subtitleReadyFor(viewer), false);
  await prepare();
  assert.equal(preparation.subtitleReadyFor(viewer), true);
});

test("a chosen embedded subtitle the proxy refuses to read is not waited for", async () => {
  const viewers = new Viewers();
  const viewer = viewers.selectsFile("viewer", "source", 0);
  viewers.of({ id: "output" }, "viewer");
  viewers.selectsSubtitle("viewer", "source", 0, 2);
  const reads = [];
  const preparation = new SourcePreparation({ viewers, ...NO_PIECE, candidatesFor: async () => [0],
    inspect: async work => {
      reads.push(work);
      // The packet index answers that this track is not one it can read, so the
      // cues are never asked for: that refusal is the whole answer.
      return work.role === "subtitle-embedded" && work.statement === "packets"
        ? { kind: "terminal", reason: "subtitle-track-not-supported" } : { kind: "result" };
    }, withdraw: () => {} });
  await preparation.refresh();
  assert.ok(reads.some(work => work.role === "subtitle-embedded" && work.statement === "packets"));
  assert.equal(reads.some(work => work.statement === "subtitle-cues"), false);
  assert.equal(preparation.subtitleReadyFor(viewer), true);
  viewer.moveTo(20);
  assert.equal(preparation.subtitleReadyFor(viewer), false);
});

test("a chosen embedded subtitle is not ready before its cues are read", async () => {
  const viewers = new Viewers();
  const viewer = viewers.selectsFile("viewer", "source", 0);
  viewers.of({ id: "output" }, "viewer");
  viewers.selectsSubtitle("viewer", "source", 0, 2);
  const preparation = new SourcePreparation({ viewers, ...NO_PIECE, candidatesFor: async () => [0],
    inspect: async work => work.statement === "subtitle-cues" ? { kind: "needs-ranges" } : { kind: "result" },
    withdraw: () => {} });
  await preparation.refresh();
  assert.equal(preparation.subtitleReadyFor(viewer), false);
});

test("a paused direct viewer keeps urgency until exact input is held, then yields to the other viewer", async () => {
  const viewers = new Viewers();
  const paused = viewers.selectsFile("paused", "source", 0, 1000, { wantsToPlay: false });
  viewers.selectsFile("watching", "source", 0, 1000, { wantsToPlay: true });
  let held = false;
  const reads = [], repriced = [];
  const preparation = new SourcePreparation({ viewers, candidatesFor: async () => [0],
    inputReady: async work => held && work.inputRanges[0][0] === 17 && work.inputRanges[0][1] === 81,
    priorityFor: (viewer, priority) => {
      const coefficient = pauseCoefficient({ playing: viewer.playing || viewer.waiting,
        viewerCount: viewers.forSource("source").length, pauseSeconds: 20, allowanceSeconds: 4,
        urgentReady: preparation.urgentReadyFor(viewer) });
      return 1 + Math.floor((priority - 1) * coefficient);
    }, inspect: async work => {
      reads.push(work);
      if (work.selected) work.inputRanges = [[17, 81]];
      return { kind: "result" };
    }, withdraw: () => {}, reprice: (work, demand) => repriced.push([work, demand]) });
  await preparation.refresh();
  const pausedWork = reads.find(work => work.ownerId === "paused");
  const watchingWork = reads.find(work => work.ownerId === "watching");
  assert.equal(preparation.demandFor(pausedWork).priority, 100);
  assert.equal(preparation.demandFor(pausedWork).urgent, true);
  held = true;
  await preparation.bytesChanged("source", 0);
  assert.equal(preparation.demandFor(pausedWork).priority, 17);
  assert.equal(preparation.demandFor(pausedWork).urgent, false);
  assert.equal(preparation.demandFor(watchingWork).priority, 100);
  assert.ok(repriced.some(([work, demand]) => work === pausedWork && demand.priority === 17));
  held = false;
  await preparation.bytesChanged("source", 0);
  assert.equal(preparation.demandFor(pausedWork).urgent, true);
  held = true;
  await preparation.bytesChanged("source", 0);
  viewers.hasGone("watching");
  await preparation.refresh();
  assert.equal(preparation.demandFor(pausedWork).priority, 100);
  assert.equal(paused.outputs.size, 0);
});

test("two direct viewers prepare their own positions and one seek preserves the other's input", async () => {
  const viewers = new Viewers();
  withSeek(viewers.selectsFile("first", "source", 0, 100, { positionSeconds: 10 }), SEEK_B);
  viewers.selectsFile("second", "source", 0, 100, { positionSeconds: 300 });
  const reads = [], withdrawn = [];
  const preparation = new SourcePreparation({ viewers, candidatesFor: async () => [0],
    inspect: async work => { reads.push(work); return { kind: "result" }; },
    withdraw: work => withdrawn.push(work) });
  await preparation.refresh();
  const first = reads.find(work => work.selected && work.ownerId === "first");
  const second = reads.find(work => work.selected && work.ownerId === "second");
  assert.deepEqual(JSON.parse(first.positions), [["first", 10]]);
  assert.deepEqual(JSON.parse(second.positions), [["second", 300]]);
  viewers.reportSource("first", "source", 0, { positionSeconds: 80,
    seekId: SEEK_B, playing: false, waiting: true }, 200);
  await preparation.refresh();
  assert.ok(withdrawn.includes(first));
  assert.equal(withdrawn.includes(second), false);
  assert.equal(preparation.accepts(second), true);
  assert.deepEqual(JSON.parse(reads.findLast(work => work.ownerId === "first").positions), [["first", 80]]);
});

test("source-only viewers retain the full source at the lowest priority until an output takes over", async () => {
  const viewers = new Viewers();
  const viewer = viewers.selectsFile("person", "source", 0);
  const reads = [], withdrawn = [];
  const preparation = new SourcePreparation({ viewers, candidatesFor: async () => [0],
    relatedFilesFor: () => [{ fileIndex: 0, role: "source-rest" }],
    inspect: async work => { reads.push(work); return { kind: "result" }; },
    withdraw: work => withdrawn.push(work) });
  await preparation.refresh();
  const work = reads.find(work => work.role === "source-rest" && work.statement === "packets");
  assert.equal(preparation.demandFor(work).priority, 1);
  assert.equal(preparation.demandFor(work).urgent, false);
  assert.ok(reads.indexOf(work) > reads.findIndex(work => work.statement === "packets" && work.selected));
  viewer.outputs.add("picture");
  await preparation.refresh();
  assert.equal(preparation.demandFor(work), null);
  assert.ok(withdrawn.includes(work));
});

test("source-rest waits for the playback map before deciding whether to scan", async () => {
  const viewers = new Viewers();
  const viewer = viewers.selectsFile("person", "source", 0);
  viewers.of({ id: "hls" }, "person");
  const reads = [];
  let playbackApplied = false;
  let sourceRestNeeded = true;
  const preparation = new SourcePreparation({ viewers, candidatesFor: async () => [0],
    relatedFilesFor: () => [{ fileIndex: 0, role: "source-rest" }],
    playbackAppliedFor: () => playbackApplied,
    sourceRestNeededFor: () => sourceRestNeeded,
    inspect: async work => { reads.push(work); return { kind: "result" }; }, withdraw: () => {} });
  await preparation.refresh();
  assert.equal(reads.some(work => work.role === "source-rest" && work.statement === "packets"), false);

  playbackApplied = true;
  sourceRestNeeded = false;
  await preparation.refresh();
  assert.equal(reads.some(work => work.role === "source-rest" && work.statement === "packets"), false);
  assert.equal(viewer.outputs.size, 1);
});

test("a direct playback map still prepares its full source-rest packet index", async () => {
  const viewers = new Viewers();
  viewers.selectsFile("person", "source", 0);
  const reads = [];
  const preparation = new SourcePreparation({ viewers, candidatesFor: async () => [0],
    relatedFilesFor: () => [{ fileIndex: 0, role: "source-rest" }],
    playbackAppliedFor: () => true,
    sourceRestNeededFor: () => true,
    inspect: async work => { reads.push(work); return { kind: "result" }; }, withdraw: () => {} });
  await preparation.refresh();
  assert.ok(reads.some(work => work.role === "source-rest" && work.statement === "packets"));
});

test("a seek before an output exists withdraws old input and prepares the new position", async () => {
  const viewers = new Viewers();
  viewers.selectsFile("person", "source", 0, 1000, { positionSeconds: 8 });
  const reads = [], withdrawn = [];
  const preparation = new SourcePreparation({ viewers, candidatesFor: async () => [0],
    inspect: async work => { reads.push(work); return { kind: "result" }; },
    withdraw: work => withdrawn.push(work) });
  await preparation.refresh();
  const old = reads.find(work => work.statement === "packets" && work.selected);
  viewers.selectsFile("person", "source", 0, 2000, { positionSeconds: 40 });
  await preparation.refresh();
  const current = reads.findLast(work => work.statement === "packets" && work.selected);
  assert.notEqual(current, old);
  assert.ok(withdrawn.includes(old));
  assert.equal(preparation.accepts(old), false);
  assert.equal(preparation.accepts(current), true);
  assert.equal(preparation.ownsFile("source", 0), true);
  viewers.hasGone("person");
  await preparation.refresh();
  assert.equal(preparation.ownsFile("source", 0), false);
});

test("all candidate declarations precede visible-file indexes in reading order", async () => {
  const viewers = new Viewers();
  viewers.selectsSource("person", "source");
  viewers.visibleFiles("person", "source", [2]);
  const reads = [];
  const preparation = new SourcePreparation({ viewers, candidatesFor: async () => [8, 2],
    inspect: async work => { reads.push([work.fileIndex, work.statement, preparation.demandFor(work)]); return { kind: "result" }; },
    withdraw: () => {} });
  await preparation.refresh();
  assert.deepEqual(reads.map(([index, statement]) => [index, statement]),
    [[8, "tracks"], [8, "media-info"], [2, "tracks"], [2, "media-info"], [2, "packets"]]);
  assert.ok(reads.every(([, , demand]) => demand.deadlineAt === Infinity && demand.urgent === false));
});

test("selection withdraws other files and reprices existing declarations before indexed preparation", async () => {
  const viewers = new Viewers();
  viewers.selectsSource("person", "source");
  viewers.visibleFiles("person", "source", [1, 2]);
  const reads = [], withdrawn = [], repriced = [];
  const preparation = new SourcePreparation({ viewers, candidatesFor: async () => [1, 2],
    inspect: async work => { reads.push(work); return { kind: work.fileIndex === 1 && work.statement === "tracks" ? "needs-ranges" : "result" }; },
    withdraw: work => withdrawn.push(work), reprice: (work, demand) => repriced.push([work, demand]) });
  await preparation.refresh();
  assert.equal(reads.some(work => work.statement === "packets"), false);
  viewers.selectsFile("person", "source", 2);
  await preparation.refresh();
  assert.ok(withdrawn.some(work => work.fileIndex === 1));
  const old = reads.find(work => work.fileIndex === 1 && work.statement === "tracks");
  assert.equal(preparation.accepts(old), false);
  preparation.result(old, { kind: "result" });
  assert.ok(repriced.some(([work, demand]) => work.fileIndex === 2 && demand.deadlineAt === 0 && demand.urgent));
  assert.ok(reads.some(work => work.fileIndex === 2 && work.statement === "packets" && work.selected));
  const count = reads.length;
  viewers.hasGone("person");
  await preparation.refresh();
  assert.equal(reads.length, count);
  assert.equal(preparation.demandFor(reads.at(-1)), null);
});

test("a newer source is prepared without waiting for obsolete torrent metadata", async () => {
  const viewers = new Viewers();
  viewers.selectsSource("person", "old");
  let started;
  const entering = new Promise(resolve => { started = resolve; });
  const reads = [];
  const preparation = new SourcePreparation({ viewers,
    candidatesFor: source => source === "old" ? (started(), new Promise(() => {})) : Promise.resolve([0]),
    inspect: async work => { reads.push(work.sourceKey); return { kind: "result" }; }, withdraw: () => {} });
  const first = preparation.refresh();
  await entering;
  viewers.selectsSource("person", "new");
  await preparation.refresh();
  await first;
  assert.deepEqual(reads, ["new", "new"]);
});

test("selected input precedes related audio and the next episode, which are withdrawn on selection change", async () => {
  const viewers = new Viewers();
  viewers.selectsFile("person", "source", 0);
  const reads = [], withdrawn = [];
  const preparation = new SourcePreparation({ viewers, candidatesFor: async () => [0, 3],
    relatedFilesFor: (_source, index) => index === 0 ? [{ fileIndex: 1, role: "audio" }, { fileIndex: 2, role: "subtitle" }, { fileIndex: 3, role: "next-episode" }] : [],
    inspect: async work => { reads.push([work, preparation.demandFor(work)]); return { kind: "result" }; },
    withdraw: work => withdrawn.push(work) });
  await preparation.refresh();
  const selected = reads.findIndex(([work]) => work.fileIndex === 0 && work.statement === "packets");
  const spare = reads.findIndex(([work]) => work.role === "audio");
  assert.ok(selected >= 0 && spare > selected);
  assert.ok(reads.filter(([work]) => work.ownerFileIndex !== undefined).every(([, demand]) => !demand.urgent && demand.deadlineAt === Infinity && demand.priority < 100));
  assert.ok(reads.some(([work]) => work.role === "next-episode" && work.statement === "packets"));
  assert.equal(reads.some(([work]) => work.role === "subtitle" && work.statement === "packets"), false);
  assert.deepEqual(reads.filter(([work]) => work.role === "subtitle").map(([work]) => work.statement), ["subtitle-file"]);
  viewers.selectsFile("person", "source", 3);
  await preparation.refresh();
  assert.ok(withdrawn.some(work => work.role === "audio"));
  assert.ok(withdrawn.some(work => work.role === "next-episode"));
});

test("a chosen embedded subtitle is read two segments ahead, so windows planned a segment apart overlap", () => {
  assert.deepEqual(preparationInterval(undefined, 20, 4), { from: 20, to: 24 });
  const first = preparationInterval("subtitle-embedded", 21.3, 4);
  // The next plan comes when the viewer is reported in the next segment, up to
  // one report (1.5 s) after its start.
  const next = preparationInterval("subtitle-embedded", 25.5, 4);
  assert.deepEqual(first, { from: 21.3, to: 29.3 });
  assert.ok(next.from < first.to);
});

test("a chosen embedded subtitle is read to a segment past the end of the viewer's piece", () => {
  assert.deepEqual(preparationInterval("subtitle-embedded", 0, 4, 10), { from: 0, to: 14 });
});

test("a chosen embedded subtitle is read two segments ahead when its viewer's piece ends sooner or is not known", () => {
  assert.deepEqual(preparationInterval("subtitle-embedded", 7, 4, 10), { from: 7, to: 15 });
  assert.deepEqual(preparationInterval("subtitle-embedded", 6, 4, 10), { from: 6, to: 14 });
  assert.deepEqual(preparationInterval("subtitle-embedded", 0, 4, null), { from: 0, to: 8 });
  assert.deepEqual(preparationInterval("subtitle-embedded", -6, 4, null), { from: -6, to: 2 }, "a file whose clock starts before zero");
});

test("the end of a piece is asked for the viewer of the chosen subtitle, in their file, at their second", async () => {
  const { viewers, viewer } = watching(3);
  viewer.moveTo(12);
  viewers.selectsSubtitle("viewer", "source", 3, 2);
  const asked = [];
  const preparation = new SourcePreparation({ viewers, candidatesFor: async () => [3], withdraw: () => {},
    segmentSeconds: 4, pieceEndFor: (...place) => { asked.push(place); return null; },
    inspect: async () => ({ kind: "result" }) });
  await preparation.refresh();
  assert.equal(preparation.subtitleReadyFor(viewer), true);
  assert.ok(asked.length > 0);
  for (const [person, fileIndex, seconds] of asked) {
    assert.deepEqual([person.id, fileIndex, seconds], ["viewer", 3, 12]);
  }
});

/**
 * A viewer who chose the subtitle track 1 of the file they opened. The reads of `pending` have not ended; a packet read keeps
 * the packets of its viewer's place, as `PreparationReads` does, or null when the index does not cover it (`covered`).
 */
function chosenSubtitle({ pending = ["subtitle-cues"], refused = [], covered = true } = {}) {
  const viewers = new Viewers();
  const viewer = viewers.selectsFile("viewer", "source", 0);
  viewers.of({ id: "output" }, "viewer");
  viewer.moveTo(100);
  viewers.selectsSubtitle("viewer", "source", 0, 1);
  const reads = [];
  const preparation = new SourcePreparation({ viewers, ...NO_PIECE, candidatesFor: async () => [0], withdraw: () => {},
    inspect: async work => {
      reads.push(work);
      if (work.role !== "subtitle-embedded") return { kind: "result" };
      if (refused.includes(work.statement)) return { kind: "terminal", reason: "subtitle-track-not-supported" };
      if (work.statement === "packets") work.cuePackets = covered
        ? [{ at: viewers.get(work.ownerId).position.seconds, track: work.trackIndex }] : null;
      return { kind: pending.includes(work.statement) ? "needs-ranges" : "result" };
    } });
  const readOf = (person = viewer) => {
    assert.equal(typeof preparation.subtitleReadOf, "function", "the preparation does not state the current read of a chosen subtitle");
    return preparation.subtitleReadOf(person);
  };
  const lastRead = statement => reads.findLast(work => work.role === "subtitle-embedded" && work.statement === statement);
  return { viewers, viewer, preparation, readOf, lastRead };
}

for (const step of ["tracks", "media-info", "packets"]) {
  test(`the current read of a chosen subtitle is its ${step} read while that has not ended, and has no packets`, async () => {
    const { preparation, readOf, lastRead } = chosenSubtitle({ pending: [step] });
    await preparation.refresh();
    assert.deepEqual(readOf(), { operationId: lastRead(step).key, step, sourceKey: "source", fileIndex: 0, trackIndex: 1, packets: null });
  });
}

test("the current read of a chosen subtitle is the read of its cues, with the packets its packet read kept", async () => {
  const { preparation, readOf, lastRead } = chosenSubtitle();
  await preparation.refresh();
  assert.deepEqual(readOf(), { operationId: lastRead("subtitle-cues").key, step: "subtitle-cues", sourceKey: "source", fileIndex: 0,
    trackIndex: 1, packets: [{ at: 100, track: 1 }] });
});

test("of several reads that have not ended the first in the order of the read is the current one", async () => {
  const { preparation, readOf, lastRead } = chosenSubtitle({ pending: ["tracks", "media-info"] });
  await preparation.refresh();
  assert.ok(lastRead("media-info"), "both were asked");
  assert.equal(readOf().step, "tracks");
});

test("a packet read that ended without known packets leaves the read of the cues with none known", async () => {
  const { preparation, readOf } = chosenSubtitle({ covered: false });
  await preparation.refresh();
  const { step, packets } = readOf();
  assert.deepEqual({ step, packets }, { step: "subtitle-cues", packets: null });
});

test("a chosen subtitle the preparation has not come to is not started", () => {
  assert.deepEqual(chosenSubtitle().readOf(), { operationId: null, step: "not-started", sourceKey: "source", fileIndex: 0,
    trackIndex: 1, packets: null });
});

test("a subtitle that was read, one that was refused and none chosen have no current read", async () => {
  const read = chosenSubtitle({ pending: [] });
  await read.preparation.refresh();
  assert.equal(read.readOf(), null, "read");
  const refused = chosenSubtitle({ refused: ["packets"] });
  await refused.preparation.refresh();
  assert.equal(refused.readOf(), null, "refused");
  const off = chosenSubtitle();
  await off.preparation.refresh();
  off.viewers.clearsSubtitle("viewer", "source");
  assert.equal(off.readOf(), null, "turned off");
});

test("another chosen track has nothing of the read of the track before it", async () => {
  const { viewers, preparation, readOf } = chosenSubtitle();
  await preparation.refresh();
  viewers.selectsSubtitle("viewer", "source", 0, 2);
  const { step, trackIndex, packets } = readOf();
  assert.deepEqual({ step, trackIndex, packets }, { step: "not-started", trackIndex: 2, packets: null });
  await preparation.refresh();
  assert.deepEqual(readOf().packets, [{ at: 100, track: 2 }]);
});

test("a seek leaves the packets of the old position: the packet read starts again at the new one", async () => {
  const { viewer, preparation, readOf, lastRead } = chosenSubtitle();
  await preparation.refresh();
  const before = readOf().operationId;
  viewer.moveTo(900);
  const { operationId, step, packets } = readOf();
  assert.deepEqual({ operationId, step, packets }, { operationId: null, step: "not-started", packets: null },
    "the reads of the old position are no read of the new one");
  await preparation.refresh();
  assert.deepEqual(readOf().packets, [{ at: 900, track: 1 }]);
  assert.equal(readOf().operationId, lastRead("subtitle-cues").key);
  assert.notEqual(readOf().operationId, before);
});

test("the read of one viewer is not the read of another who chose the same track", async () => {
  const { viewers, preparation, readOf } = chosenSubtitle();
  await preparation.refresh();
  assert.equal(readOf().step, "subtitle-cues");
  const other = viewers.selectsFile("other", "source", 0);
  viewers.selectsSubtitle("other", "source", 0, 1);
  assert.equal(readOf(other).step, "not-started");
});

test("a forgotten source has no read of the chosen subtitle left", async () => {
  const { preparation, readOf } = chosenSubtitle();
  await preparation.refresh();
  assert.equal(readOf().step, "subtitle-cues");
  preparation.forget("source");
  assert.deepEqual([readOf().step, readOf().packets], ["not-started", null]);
});

/** Lets every read that answers at once be asked, with no wait for a time. */
const settle = () => new Promise(resolve => setImmediate(resolve));

const files = count => Array.from({ length: count }, (_, index) => index);

/** One read, in words. */
const readName = work => [work.fileIndex, work.statement, work.selected ? "selected" : null, work.role ?? null]
  .filter(part => part !== null).join(" ");

/**
 * A preparation whose every read answers at once and says so while the pass runs, as `PreparationReads` does. `asked`
 * holds each read with its priority, `!` for urgent, and its place in the order; `passes` counts the passes over the
 * source.
 */
function answering({ viewers, candidates = () => [0], related = () => [], kindOf = () => "result", answered = () => {}, tracksOf = () => null }) {
  const asked = [], works = [], repriced = [], withdrawn = [];
  const log = { asked, works, repriced, withdrawn, passes: 0 };
  const preparation = new SourcePreparation({ viewers, ...NO_PIECE, relatedFilesFor: related, subtitleTracksFor: tracksOf,
    candidatesFor: async source => { log.passes++; return candidates(source); },
    reprice: work => repriced.push(work), withdraw: work => withdrawn.push(work),
    inspect: async work => {
      const { priority, urgent, order } = preparation.demandFor(work);
      asked.push(`${readName(work)} @${priority}${urgent ? "!" : ""} #${order}`);
      works.push(work);
      const result = { kind: kindOf(work) };
      preparation.result(work, result);
      answered(work);
      return result;
    } });
  const prepare = async () => { await preparation.refresh(); await settle(); };
  return { preparation, log, prepare };
}

/** A film with a second soundtrack, a subtitle file and a next episode, as the proxy states them. */
const filmWithSidecars = (_source, fileIndex) => fileIndex === 0
  ? [{ fileIndex: 0, role: "source-rest" }, { fileIndex: 1, role: "audio" }, { fileIndex: 2, role: "subtitle" },
    { fileIndex: 3, role: "next-episode" }]
  : [];

function watching(fileIndex = 0, consumer = "viewer", viewers = new Viewers(), source = "source") {
  const viewer = viewers.selectsFile(consumer, source, fileIndex);
  return { viewers, viewer };
}

test("a chosen embedded subtitle and the sidecars of the opened film are read in this order, at these priorities", async () => {
  const { viewers, viewer } = watching();
  viewers.selectsSubtitle("viewer", "source", 0, 2);
  const { log, prepare, preparation } = answering({ viewers, candidates: () => [0, 3], related: filmWithSidecars });
  await prepare();
  assert.deepEqual(log.asked, ["0 tracks @100! #0", "0 media-info @100! #0", "0 packets selected @100! #0",
    "0 tracks source-rest @1 #2", "0 media-info source-rest @1 #2", "0 packets source-rest @1 #2",
    "1 tracks audio @10 #3", "1 media-info audio @10 #3", "1 packets audio @10 #3", "2 subtitle-file subtitle @10 #4",
    "3 tracks next-episode @5 #5", "3 media-info next-episode @5 #5", "3 packets next-episode @5 #5",
    "0 tracks subtitle-embedded @100! #6", "0 media-info subtitle-embedded @100! #6",
    "0 packets subtitle-embedded @100! #6", "0 subtitle-cues subtitle-embedded @100! #6"]);
  assert.equal(preparation.subtitleReadyFor(viewer), true);
});

test("a chosen subtitle file is read urgently in its turn among the film's sidecars, and then is ready", async () => {
  const { viewers, viewer } = watching();
  viewers.selectsSubtitle("viewer", "source", 2);
  const { log, prepare, preparation } = answering({ viewers, candidates: () => [0, 3], related: filmWithSidecars });
  await prepare();
  assert.deepEqual(log.asked, ["0 tracks @100! #0", "0 media-info @100! #0", "0 packets selected @100! #0",
    "0 tracks source-rest @1 #2", "0 media-info source-rest @1 #2", "0 packets source-rest @1 #2",
    "1 tracks audio @10 #3", "1 media-info audio @10 #3", "1 packets audio @10 #3", "2 subtitle-file subtitle @100! #4",
    "3 tracks next-episode @5 #5", "3 media-info next-episode @5 #5", "3 packets next-episode @5 #5"]);
  assert.equal(preparation.subtitleReadyFor(viewer), true);
});

test("a read that answers after its pass has ended lets the reads that waited for it be asked", async () => {
  const viewers = new Viewers();
  viewers.selectsSource("person", "source");
  viewers.visibleFiles("person", "source", [0, 1]);
  let late = true;
  const { log, prepare, preparation } = answering({ viewers, candidates: () => [0, 1],
    kindOf: work => late && work.fileIndex === 0 && work.statement === "tracks" ? "needs-ranges" : "result" });
  await prepare();
  assert.deepEqual(log.asked, ["0 tracks @100 #0", "0 media-info @100 #0", "1 tracks @100 #1", "1 media-info @100 #1"]);
  late = false;
  preparation.result(log.works[0], { kind: "result" });
  await settle();
  assert.deepEqual(log.asked.slice(4), ["0 packets @100 #0", "1 packets @100 #1"]);
});

test("a refused declaration is an answer: the film's packets are read and the refused sidecar's are not", async () => {
  const { viewers } = watching();
  const { log, prepare } = answering({ viewers, related: filmWithSidecars,
    kindOf: work => (work.fileIndex === 0 && work.statement === "tracks" && !work.role) ||
      (work.role === "audio" && work.statement === "media-info") ? "terminal" : "result" });
  await prepare();
  assert.deepEqual(log.asked, ["0 tracks @100! #0", "0 media-info @100! #0", "0 packets selected @100! #0",
    "0 tracks source-rest @1 #1", "0 media-info source-rest @1 #1", "0 packets source-rest @1 #1",
    "1 tracks audio @10 #2", "1 media-info audio @10 #2", "2 subtitle-file subtitle @10 #3",
    "3 tracks next-episode @5 #4", "3 media-info next-episode @5 #4", "3 packets next-episode @5 #4"]);
});

test("opening another film withdraws the reads of the sidecars of the first and reads the new film", async () => {
  const { viewers } = watching();
  const { log, prepare, preparation } = answering({ viewers, candidates: () => [0, 3], related: filmWithSidecars });
  await prepare();
  const before = log.asked.length;
  viewers.selectsFile("viewer", "source", 3);
  await prepare();
  assert.deepEqual(log.withdrawn.map(readName).sort(), ["0 media-info", "0 media-info source-rest", "0 packets selected",
    "0 packets source-rest", "0 tracks", "0 tracks source-rest", "1 media-info audio", "1 packets audio", "1 tracks audio",
    "2 subtitle-file subtitle", "3 media-info next-episode", "3 packets next-episode", "3 tracks next-episode"]);
  assert.deepEqual(log.asked.slice(before), ["3 tracks @100! #1", "3 media-info @100! #1", "3 packets selected @100! #1"]);
  assert.deepEqual([0, 1, 2, 3].map(index => preparation.ownsFile("source", index)), [false, false, false, true]);
  viewers.selectsFile("viewer", "source", 0);
  await prepare();
  assert.equal(preparation.ownsFile("source", 1), true, "a withdrawn sidecar is read again when its film is opened again");
  assert.ok(log.asked.slice(before).some(read => read.startsWith("1 tracks audio ")));
});

/** Three videos on the screen; the media report of the first changes which files are videos. */
function changingShelf(before, after) {
  const viewers = new Viewers();
  viewers.selectsSource("person", "source");
  viewers.visibleFiles("person", "source", [0, 1, 2]);
  let videos = before;
  return answering({ viewers, candidates: () => videos,
    answered: work => { if (work.fileIndex === 0 && work.statement === "media-info") videos = after; } });
}

test("a video that a media report adds is read once, like the others", async () => {
  const { log, prepare, preparation } = changingShelf([0, 1], [0, 1, 2]);
  await prepare();
  assert.deepEqual(log.works.map(readName).sort(), files(3).flatMap(index =>
    [`${index} media-info`, `${index} packets`, `${index} tracks`]));
  assert.ok(log.works.every(work => preparation.accepts(work)));
});

test("a video that a media report removes is not owned afterwards and every read made of it is withdrawn", async () => {
  const { log, prepare, preparation } = changingShelf([0, 1, 2], [0, 1]);
  await prepare();
  assert.equal(preparation.ownsFile("source", 2), false);
  assert.ok(log.works.filter(work => work.fileIndex === 2).every(work => log.withdrawn.includes(work) && !preparation.accepts(work)));
  assert.deepEqual(log.works.filter(work => work.fileIndex !== 2).map(readName).sort(),
    files(2).flatMap(index => [`${index} media-info`, `${index} packets`, `${index} tracks`]));
});

test("reads that answer while their pass runs lead to one more pass, which reprices each read once", async () => {
  const viewers = new Viewers();
  viewers.selectsSource("person", "source");
  viewers.visibleFiles("person", "source", files(5));
  const { log, prepare } = answering({ viewers, candidates: () => files(5) });
  await prepare();
  assert.equal(log.works.length, 15);
  assert.equal(log.passes, 2);
  assert.deepEqual(log.repriced.map(readName).sort(), log.works.map(readName).sort());
});

test("what a result changes is applied when the running pass has ended, in one more pass", async () => {
  const { log, prepare } = changingShelf([0, 1, 2], [0, 1]);
  await prepare();
  assert.deepEqual(log.works.map(readName), ["0 tracks", "0 media-info", "1 tracks", "1 media-info", "2 tracks", "2 media-info",
    "0 packets", "1 packets", "2 packets"]);
  assert.deepEqual(log.withdrawn.map(readName).sort(), ["2 media-info", "2 packets", "2 tracks"]);
  assert.equal(log.passes, 2);
});

test("a read that needs bytes or memory, answering while its pass runs, starts no pass", async () => {
  for (const kind of ["needs-ranges", "needs-memory"]) {
    const { viewers } = watching();
    const { log, prepare } = answering({ viewers, kindOf: () => kind });
    await prepare();
    assert.equal(log.passes, 1, kind);
  }
});

test("the questions about a file answer for that source alone, and nothing is left of a forgotten one", async () => {
  const viewers = new Viewers();
  const { viewer: first } = watching(0, "first", viewers, "one");
  const { viewer: second } = watching(0, "second", viewers, "two");
  viewers.selectsSubtitle("first", "one", 1);
  viewers.selectsSubtitle("second", "two", 1);
  const { prepare, preparation } = answering({ viewers,
    related: () => [{ fileIndex: 1, role: "subtitle" }],
    kindOf: work => work.sourceKey === "two" ? "needs-ranges" : "result" });
  await prepare();
  const answers = () => [preparation.ownsFile("one", 0), preparation.ownsFile("one", 1), preparation.ownsFile("two", 0),
    preparation.ownsFile("one", 9), preparation.subtitleReadyFor(first), preparation.subtitleReadyFor(second)];
  assert.deepEqual(answers(), [true, true, true, false, true, false]);
  preparation.forget("one");
  assert.deepEqual(answers(), [false, false, true, false, false, false]);
});

test("a chosen subtitle file is waited for until its own read has answered, a refusal included", async () => {
  for (const [kind, ready] of [["needs-ranges", false], ["terminal", true], ["result", true]]) {
    const { viewers, viewer } = watching();
    viewers.selectsSubtitle("viewer", "source", 2);
    // The file is beside both films, and each film has its own read of it.
    const related = (source, fileIndex) => fileIndex === 3 ? [{ fileIndex: 2, role: "subtitle" }] : filmWithSidecars(source, fileIndex);
    const { prepare, preparation } = answering({ viewers, candidates: () => [0, 3], related,
      kindOf: work => work.statement === "subtitle-file" ? kind : "result" });
    await prepare();
    assert.equal(preparation.subtitleReadyFor(viewer), ready, kind);
    viewers.selectsFile("viewer", "source", 3);
    viewers.selectsSubtitle("viewer", "source", 2);
    assert.equal(preparation.subtitleReadyFor(viewer), false, `${kind}: read for another film`);
  }
});

/** Track 1 is a text, track 2 a picture; the table has no other. */
const TABLE = [{ declaredIndex: 1, isTextBased: () => true }, { declaredIndex: 2, isTextBased: () => false }];

for (const [what, fileIndex, trackIndex, refused] of [
  ["a text track of the film", 0, 1, false],
  ["a track of pictures", 0, 2, true],
  ["a track the film does not have", 0, 3, true],
  ["the film itself as a subtitle file", 0, null, true],
  ["a subtitle file beside the film", 2, null, false],
  ["a soundtrack file as a subtitle file", 1, null, true],
  ["a file that is not beside the film", 9, null, true],
  ["a track of another file", 2, 1, true]
]) {
  test(`${what}, chosen before the film's track table is read, is waited for until then and is ${refused ? "refused" : "still waited for"} after it (AC 3.2)`, async () => {
    const { viewers, viewer } = watching();
    let isRead = false;
    assert.equal(viewers.selectsSubtitle("viewer", "source", fileIndex, trackIndex), true);
    const { prepare, preparation, log } = answering({ viewers, related: filmWithSidecars, tracksOf: () => isRead ? TABLE : null,
      kindOf: work => work.statement === "tracks" ? (isRead ? "result" : "needs-ranges") : work.role?.startsWith("subtitle") ? "needs-ranges" : "result" });
    await prepare();
    assert.equal(preparation.subtitleReadyFor(viewer), false, "nothing is known of the film yet");
    isRead = true;
    for (const work of log.works.filter(({ statement }) => statement === "tracks")) preparation.result(work, { kind: "result" });
    await prepare();
    assert.equal(preparation.subtitleReadyFor(viewer), refused);
    assert.deepEqual(viewer.subtitle, { sourceKey: "source", fileIndex, trackIndex }, "the choice is kept as stated");
  });
}

test("bytes that arrive for a file are weighed against the reads of that file of that source alone", async () => {
  const viewers = new Viewers();
  watching(0, "first", viewers, "one");
  watching(1, "other", viewers, "one");
  watching(0, "second", viewers, "two");
  watching(0, "later", viewers, "one");
  const weighed = [], changed = [];
  let held = false;
  const preparation = new SourcePreparation({ viewers, candidatesFor: async () => [0, 1], withdraw: () => {},
    inputReady: async work => { weighed.push(work); return held; },
    readyChanged: (work, ready) => changed.push([work, ready]),
    inspect: async work => { if (work.selected) work.inputRanges = [[0, 9]]; return { kind: "result" }; } });
  await preparation.refresh();
  await settle();
  weighed.length = 0;
  changed.length = 0;
  held = true;
  await preparation.bytesChanged("one", 0);
  assert.deepEqual(weighed.map(work => [work.sourceKey, work.fileIndex, work.ownerId]), [["one", 0, "first"], ["one", 0, "later"]]);
  assert.deepEqual(changed.map(([work, ready]) => [work.sourceKey, work.fileIndex, ready]),
    [["one", 0, true], ["one", 0, true]]);
});

test("a withdrawn read says nothing about its file when the file is opened again, until it is read again", async () => {
  const { viewers, viewer } = watching();
  viewers.selectsSubtitle("viewer", "source", 2);
  const { prepare, preparation } = answering({ viewers, candidates: () => [0, 3], related: filmWithSidecars });
  await prepare();
  viewers.selectsFile("viewer", "source", 3);
  await prepare();
  viewers.selectsFile("viewer", "source", 0);
  viewers.selectsSubtitle("viewer", "source", 2);
  assert.equal(preparation.subtitleReadyFor(viewer), false);
  assert.equal(preparation.ownsFile("source", 1), false);
});

test("videos that come onto the screen later have their packets read", async () => {
  const viewers = new Viewers();
  viewers.selectsSource("person", "source");
  viewers.visibleFiles("person", "source", [0]);
  const { log, prepare } = answering({ viewers, candidates: () => [0, 1] });
  await prepare();
  viewers.visibleFiles("person", "source", [0, 1]);
  await prepare();
  assert.ok(log.asked.includes("1 packets @100 #1"), log.asked.join("; "));
});

test("an opened film that is not listed among the videos is read and kept", async () => {
  const { viewers } = watching();
  const { log, prepare, preparation } = answering({ viewers, candidates: () => [] });
  await prepare();
  assert.deepEqual(log.asked, ["0 tracks @100! #0", "0 media-info @100! #0", "0 packets selected @100! #0"]);
  assert.equal(preparation.ownsFile("source", 0), true);
});

test("a sidecar that stops belonging to one opened film is withdrawn for that film alone", async () => {
  const viewers = new Viewers();
  watching(0, "first", viewers);
  watching(3, "second", viewers);
  const sidecars = { 0: [1, 2], 3: [1] };
  const { log, prepare } = answering({ viewers, candidates: () => [0, 3],
    related: (_source, film) => sidecars[film].map(fileIndex => ({ fileIndex, role: "audio" })) });
  const withdrawnSidecars = () => log.withdrawn.map(work => `${work.fileIndex} of ${work.ownerFileIndex} ${work.statement}`)
    .sort();
  await prepare();
  sidecars[3] = [];
  await prepare();
  assert.deepEqual(withdrawnSidecars(), ["1 of 3 media-info", "1 of 3 packets", "1 of 3 tracks"]);
  log.withdrawn.length = 0;
  sidecars[0] = [2];
  await prepare();
  assert.deepEqual(withdrawnSidecars(), ["1 of 0 media-info", "1 of 0 packets", "1 of 0 tracks"]);
});

test("a refresh asked for while a pass runs covers the results that arrived before it", async () => {
  const { viewers } = watching();
  let passes = 0, reads = 0;
  const preparation = new SourcePreparation({ viewers, candidatesFor: async () => { passes++; return [0]; },
    withdraw: () => {},
    inspect: async work => {
      if (reads++ === 0) {
        preparation.result(work, { kind: "result" });
        preparation.refresh();
      }
      return { kind: "result" };
    } });
  await preparation.refresh();
  await settle();
  assert.equal(passes, 2);
});

test("one read answering after its pass leads to exactly one pass", async () => {
  const { viewers } = watching();
  const works = [];
  let passes = 0;
  const preparation = new SourcePreparation({ viewers, candidatesFor: async () => { passes++; return [0]; },
    withdraw: () => {},
    inspect: async work => { works.push(work); return { kind: works.length === 1 ? "needs-ranges" : "result" }; } });
  await preparation.refresh();
  await settle();
  assert.equal(passes, 1);
  preparation.result(works[0], { kind: "result" });
  await settle();
  assert.equal(passes, 2);
});

test("a pass that fails after a read has answered is followed by one more, which asks what is left", async () => {
  const { viewers } = watching();
  const asked = [], failures = [];
  const preparation = new SourcePreparation({ viewers, candidatesFor: async () => [0], withdraw: () => {},
    failed: error => failures.push(error.message),
    inspect: async work => {
      asked.push(readName(work));
      if (asked.length === 1) preparation.result(work, { kind: "result" });
      if (asked.length === 2) throw new Error("the read failed");
      return { kind: "result" };
    } });
  await preparation.refresh();
  await settle();
  assert.deepEqual(failures, ["the read failed"]);
  assert.deepEqual(asked, ["0 tracks", "0 media-info", "0 media-info", "0 packets selected"]);
});

/**
 * Two torrents: the files of the first are known, those of the second come when `metadataArrives` is called. `asked`
 * holds each read with its torrent, `calls` how often each torrent's files were asked for; `kindOf` answers a read.
 */
function twoTorrents({ viewers, files: first, kindOf, related = () => [] }) {
  let metadataArrives;
  const metadata = new Promise(resolve => { metadataArrives = () => resolve([0]); });
  const asked = [], works = [], calls = { first: 0, second: 0 };
  const preparation = new SourcePreparation({ viewers, withdraw: () => {}, relatedFilesFor: related,
    candidatesFor: source => { calls[source]++; return source === "first" ? first : metadata; },
    inspect: async work => {
      asked.push(`${work.sourceKey} ${readName(work)}`);
      works.push(work);
      return kindOf(work);
    } });
  return { preparation, asked, works, calls, metadataArrives };
}

test("a late result ends the wait for another torrent's files, and the opened film is read on at once",
  async () => {
    const { viewers } = watching(0, "one", new Viewers(), "first");
    viewers.selectsSource("two", "second");
    viewers.visibleFiles("two", "second", [0]);
    const { preparation, asked, works, calls, metadataArrives } = twoTorrents({ viewers, files: [0],
      kindOf: work => ({ kind: work.sourceKey === "first" && work.statement !== "packets" ? "needs-ranges" : "result" }) });
    void preparation.refresh();
    await settle();
    assert.deepEqual(asked, ["first 0 tracks", "first 0 media-info"]);
    for (const work of [...works]) preparation.result(work, { kind: "result" });
    await settle();
    assert.deepEqual(asked.slice(2), ["first 0 packets selected"], "the second torrent's files have not come");
    assert.ok(calls.second > 1, "the second torrent's files are asked for again");
    metadataArrives();
    await settle();
    assert.deepEqual(asked.slice(3), ["second 0 tracks", "second 0 media-info", "second 0 packets"]);
  });

test("results that arrive together during a wait, and one during a read, lead to one more pass each time, not one each",
  async () => {
    const viewers = new Viewers();
    viewers.selectsSource("one", "first");
    viewers.visibleFiles("one", "first", [0, 1]);
    viewers.selectsSource("two", "second");
    viewers.visibleFiles("two", "second", [0]);
    let answer;
    const held = new Promise(resolve => { answer = () => resolve({ kind: "result" }); });
    const { preparation, asked, works, calls, metadataArrives } = twoTorrents({ viewers, files: [0, 1],
      kindOf: work => {
        if (work.sourceKey === "first") return { kind: work.statement === "packets" ? "result" : "needs-ranges" };
        return work.statement === "tracks" ? held : { kind: "result" };
      } });
    void preparation.refresh();
    await settle();
    const unanswered = [...works];
    assert.equal(unanswered.length, 4);
    for (const work of unanswered.slice(0, 3)) preparation.result(work, { kind: "result" });
    await settle();
    metadataArrives();
    await settle();
    assert.equal(asked.at(-1), "second 0 tracks", "the pass is reading");
    const passes = calls.first;
    assert.ok(passes <= 2, `${passes} passes for three results that arrived together`);
    preparation.result(unanswered[3], { kind: "result" });
    await settle();
    assert.equal(calls.first, passes, "a pass that is reading is not broken off");
    answer();
    await settle();
    assert.equal(calls.first, passes + 1);
    assert.equal(new Set(asked).size, asked.length, `a read was asked twice: ${asked.join("; ")}`);
  });

/** A film opened in the first torrent, with audio sidecars, and a video on the screen from the second. */
function filmBeforeAnotherTorrent(sidecarIndices) {
  const { viewers } = watching(0, "one", new Viewers(), "first");
  viewers.selectsSource("two", "second");
  viewers.visibleFiles("two", "second", [0]);
  const sidecars = source => source === "first" ? sidecarIndices.map(fileIndex => ({ fileIndex, role: "audio" })) : [];
  return { viewers, sidecars };
}

/** The reads of the sidecars in `early` need ranges; they all answer while the tracks of `during` are being read. */
function answeredDuringALaterSidecar(early, during) {
  const { viewers, sidecars } = filmBeforeAnotherTorrent([...early, during]);
  const waiting = [];
  const two = twoTorrents({ viewers, files: [0], related: sidecars, kindOf: work => {
    if (early.includes(work.fileIndex) && work.statement === "tracks") {
      waiting.push(work);
      return { kind: "needs-ranges" };
    }
    if (work.fileIndex === during && work.statement === "tracks") {
      for (const read of waiting) two.preparation.result(read, { kind: "result" });
    }
    return { kind: "result" };
  } });
  return two;
}

test("a read that answers while its torrent is read is used before another torrent's files are waited for",
  async () => {
    const { preparation, asked } = answeredDuringALaterSidecar([1], 2);
    void preparation.refresh();
    await settle();
    assert.ok(asked.includes("first 1 packets audio"), asked.join("; "));
  });

test("several results that wait at the next torrent start the preparation again once", async () => {
  const { preparation, asked, calls, metadataArrives } = answeredDuringALaterSidecar([1, 2], 3);
  void preparation.refresh();
  await settle();
  assert.ok(["first 1 packets audio", "first 2 packets audio"].every(read => asked.includes(read)), asked.join("; "));
  assert.deepEqual(calls, { first: 2, second: 1 });
  metadataArrives();
  await settle();
  assert.deepEqual(calls, { first: 2, second: 1 });
});

test("results in every reading of the first torrent do not keep the second from being reached, and nothing is read twice",
  async () => {
    const { viewers } = filmBeforeAnotherTorrent([]);
    /** Chosen: a torrent has a finite number of reads, so the readings that bring a result come to an end. */
    const readingsSupplied = 10;
    let readings = 0, supplying = true;
    const answer = work => {
      if (supplying && readings <= readingsSupplied) two.preparation.result(work, { kind: "result" });
    };
    const two = twoTorrents({ viewers, files: [0],
      related: source => {
        if (source === "first") {
          readings++;
          if (two.works.length) answer(two.works[0]);
        }
        return [];
      },
      kindOf: work => {
        if (work.sourceKey === "first") answer(work);
        return { kind: "result" };
      } });
    void two.preparation.refresh();
    await settle();
    assert.ok(two.calls.second > 0, "the second torrent is reached");
    supplying = false;
    two.metadataArrives();
    await settle();
    assert.deepEqual(two.asked.filter(read => read.startsWith("second")),
      ["second 0 tracks", "second 0 media-info", "second 0 packets"]);
    assert.equal(new Set(two.asked).size, two.asked.length, `a read was asked twice: ${two.asked.join("; ")}`);
  });

test("a result that arrives in the reading a result caused is used before another torrent is waited for too",
  async () => {
    const { viewers, sidecars } = filmBeforeAnotherTorrent([1, 2, 3]);
    const waiting = new Map();
    const two = twoTorrents({ viewers, files: [0], related: sidecars, kindOf: work => {
      if ([1, 2].includes(work.fileIndex) && work.statement === "tracks") {
        waiting.set(work.fileIndex, work);
        return { kind: "needs-ranges" };
      }
      if (work.fileIndex === 3 && work.statement === "tracks") {
        two.preparation.result(waiting.get(2), { kind: "result" });
      }
      // Sidecar 2's packets are first asked in the reading its tracks caused.
      if (work.fileIndex === 2 && work.statement === "packets") {
        two.preparation.result(waiting.get(1), { kind: "result" });
      }
      return { kind: "result" };
    } });
    void two.preparation.refresh();
    await settle();
    assert.ok(two.asked.includes("first 1 packets audio"), two.asked.join("; "));
  });

test("a read answering after its pass reprices each read there is once", async () => {
  const { viewers } = watching();
  const works = [], repriced = [];
  const preparation = new SourcePreparation({ viewers, candidatesFor: async () => [0], withdraw: () => {},
    reprice: work => repriced.push(work.statement),
    inspect: async work => { works.push(work); return { kind: works.length === 1 ? "needs-ranges" : "result" }; } });
  await preparation.refresh();
  await settle();
  repriced.length = 0;
  preparation.result(works[0], { kind: "result" });
  await settle();
  assert.deepEqual(repriced, ["tracks", "media-info"]);
});

test("forgetting a torrent whose files are awaited ends the wait, and the next torrent is read", async () => {
  const { viewers } = watching(0, "one", new Viewers(), "first");
  const asked = [];
  const preparation = new SourcePreparation({ viewers, withdraw: () => {},
    candidatesFor: source => source === "first" ? new Promise(() => {}) : [0],
    inspect: async work => { asked.push(`${work.sourceKey} ${readName(work)}`); return { kind: "result" }; } });
  void preparation.refresh();
  await settle();
  viewers.selectsFile("one", "second", 0);
  preparation.forget("first");
  await settle();
  assert.deepEqual(asked, ["second 0 tracks", "second 0 media-info", "second 0 packets selected"]);
});

test("a refresh while the first torrent is read does not leave what an answer allows waiting for the second",
  async () => {
    const { viewers, sidecars } = filmBeforeAnotherTorrent([]);
    const two = twoTorrents({ viewers, files: [0], related: sidecars, kindOf: () => {
      if (two.works.length === 1) return { kind: "needs-ranges" };
      if (two.works.length === 2) {
        two.preparation.result(two.works[0], { kind: "result" });
        void two.preparation.refresh();
      }
      return { kind: "result" };
    } });
    void two.preparation.refresh();
    await settle();
    assert.ok(two.asked.includes("first 0 packets selected"), two.asked.join("; "));
  });

test("forgetting a third torrent while the first is read does not leave the first's reads waiting for the second",
  async () => {
    const { viewers } = filmBeforeAnotherTorrent([]);
    viewers.selectsSource("three", "third");
    const two = twoTorrents({ viewers, files: [0], kindOf: () => {
      if (two.works.length === 1) two.preparation.forget("third");
      return { kind: "result" };
    } });
    void two.preparation.refresh();
    await settle();
    assert.deepEqual(two.asked, ["first 0 tracks", "first 0 media-info", "first 0 packets selected"]);
  });

/** `size` videos on the screen, none opened. */
function shelf(size, viewers = new Viewers()) {
  viewers.selectsSource("person", "source");
  viewers.visibleFiles("person", "source", files(size));
  return viewers;
}

test("preparing videos whose reads answer during the pass takes time in proportion to the videos", async () => {
  await assertGrowsInProportion(40, async size => async () => {
    const { prepare } = answering({ viewers: shelf(size), candidates: () => files(size) });
    return prepare;
  });
});

test("preparing a film with a chosen subtitle and many sidecars takes time in proportion to the sidecars",
  async () => {
    await assertGrowsInProportion(32, async size => {
      const sidecars = files(size).map(index => ({ fileIndex: index + 1, role: "audio" }));
      return async () => {
        const { viewers } = watching();
        viewers.selectsSubtitle("viewer", "source", 0, 2);
        const { prepare } = answering({ viewers, related: () => sidecars });
        return prepare;
      };
    });
  });

/**
 * A preparation that has run with a third of its packet reads not answered. Each run of the step is one of them
 * answering, after the pass that asked it has ended.
 */
async function oneLateResult({ viewers, candidates, related = () => [] }) {
  const late = [];
  let packetReads = 0;
  const preparation = new SourcePreparation({ viewers, relatedFilesFor: related, candidatesFor: async () => candidates,
    withdraw: () => {},
    inspect: async work => {
      if (work.statement === "packets" && packetReads++ % 3 === 0) { late.push(work); return { kind: "needs-ranges" }; }
      return { kind: "result" };
    } });
  await preparation.refresh();
  await settle();
  return async () => {
    const work = late.pop();
    return async () => { preparation.result(work, { kind: "result" }); await settle(); };
  };
}

test("one read answering after its pass takes time in proportion to the videos", async () => {
  await assertGrowsInProportion(2000, size => oneLateResult({ viewers: shelf(size), candidates: files(size) }));
});

test("one read answering after its pass takes time in proportion to the sidecars", async () => {
  await assertGrowsInProportion(1000, size => {
    const sidecars = files(size).map(index => ({ fileIndex: index + 1, role: "audio" }));
    return oneLateResult({ viewers: watching().viewers, candidates: [0], related: () => sidecars });
  });
});

/** The reads of `size` videos, and a viewer who opened the first of them, with or without a subtitle track chosen. */
async function preparedShelf(size, { subtitle }) {
  const viewers = shelf(size);
  const { viewer } = watching(0, "reader", viewers);
  if (subtitle) viewers.selectsSubtitle("reader", "source", 0, 2);
  const works = [];
  const preparation = new SourcePreparation({ viewers, ...NO_PIECE, candidatesFor: async () => files(size), withdraw: () => {},
    inspect: async work => { works.push(work); return { kind: work.statement === "subtitle-cues" ? "needs-ranges" : "result" }; } });
  await preparation.refresh();
  await settle();
  return { preparation, viewer, works };
}

const QUESTIONS = [
  { name: "whether each file is owned", subtitle: false,
    ask: ({ preparation }, index) => preparation.ownsFile("source", index) },
  { name: "what arrived bytes of each file make ready", subtitle: false,
    ask: ({ preparation }, index) => preparation.bytesChanged("source", index) },
  { name: "once per file whether a viewer's chosen subtitle is read", subtitle: true,
    ask: ({ preparation, viewer }) => preparation.subtitleReadyFor(viewer) },
  { name: "once per file whether a viewer's input is urgently ready", subtitle: false,
    ask: ({ preparation, viewer }) => preparation.urgentReadyFor(viewer) },
  { name: "once per file which read a viewer's chosen subtitle waits for", subtitle: true,
    ask: ({ preparation, viewer }) => preparation.subtitleReadOf(viewer) }
];

for (const { name, subtitle, ask } of QUESTIONS) {
  test(`asking ${name} takes time in proportion to the files`, async () => {
    await assertGrowsInProportion(200, async size => {
      const prepared = await preparedShelf(size, { subtitle });
      return async () => async () => { for (let index = 0; index < size; index++) await ask(prepared, index); };
    });
  });
}

test("asking whether each read is still wanted takes time in proportion to the reads", async () => {
  await assertGrowsInProportion(2000, async size => {
    const { preparation, works } = await preparedShelf(size, { subtitle: false });
    return async () => () => { for (const work of works) preparation.accepts(work); };
  });
});

test("each question about a chosen video says which videos are chosen", async () => {
  const viewers = new Viewers();
  viewers.selectsFile("one", "source", 0);
  viewers.selectsFile("two", "source", 3);
  viewers.selectsFile("three", "source", 0);
  const calls = [];
  const { prepare } = answering({ viewers, candidates: () => [0, 3], related: (_source, fileIndex, selected) => {
    calls.push([fileIndex, selected && [...selected].sort()]);
    return [];
  } });
  const callsOfOnePass = async () => {
    await prepare();
    calls.length = 0;
    await prepare();
    return new Map(calls);
  };
  assert.deepEqual(await callsOfOnePass(), new Map([[0, [0, 3]], [3, [0, 3]]]));
  viewers.hasGone("two");
  assert.deepEqual(await callsOfOnePass(), new Map([[0, [0]]]));
});

test("asking whether a chosen subtitle file is beside the video keeps what was found beside the other chosen videos", () => {
  const viewers = new Viewers();
  const viewer = viewers.selectsFile("one", "source", 0);
  viewers.selectsFile("two", "source", 1);
  viewers.selectsFile("elsewhere", "other", 0);
  viewers.selectsSubtitle("one", "source", 2, null);
  const contents = new TorrentContents({ files: ["a.mkv", "b.mkv", "a.srt", "b.srt"].map(path => ({ path, length: 1 })) });
  contents.keepFor([0, 1]);
  const kept = contents.sidecarsOf(1);
  const preparation = new SourcePreparation({ viewers, withdraw: () => {}, subtitleTracksFor: () => [],
    relatedFilesFor: (_source, fileIndex, selected) => {
      contents.keepFor(selected ?? []);
      return contents.sidecarsOf(fileIndex).subtitles.map(file => ({ fileIndex: file.fileIndex, role: "subtitle" }));
    } });
  assert.equal(preparation.subtitleReadyFor(viewer), false, "the file is beside the video, so it is waited for");
  assert.equal(contents.sidecarsOf(1), kept, "the other chosen video is not searched again");
});

// The proxy cannot be started here without a torrent client, so its wiring is read from the source text.
test("the proxy states the chosen videos before it asks what is beside one", () => {
  const server = codeOf(sourceOf("server.js")).replace(/\s+/g, " ");
  const port = server.split(" relatedFilesFor: ")[1].split(" priorityFor: ")[0];
  const handed = /^\(sourceKey, fileIndex, (\w+)\) => \{/.exec(port)?.[1];
  assert.ok(handed, "the port does not take the chosen videos");
  const stated = port.indexOf(`contents.keepFor(${handed});`);
  assert.ok(stated >= 0, "the chosen videos are not stated");
  assert.ok(stated < port.indexOf("contents.sidecarsOf(fileIndex)"), "they are stated after the question");
});

test("a file of a source that is not registered yet is read once it is, and another viewer's files all the time (AC 3.2)", async () => {
  let preparation;
  const viewers = new Viewers({ onChange: () => { void preparation?.refresh(); } });
  const registered = new Set(["there"]);
  viewers.selectsFile("early", "missing", 2);
  viewers.selectsFile("other", "there", 0);
  let asked = 0;
  const read = [];
  const readOf = (sourceKey) => read.filter((work) => work.sourceKey === sourceKey).map(({ fileIndex, statement }) => `${fileIndex} ${statement}`);
  const failures = [];
  preparation = new SourcePreparation({ viewers, withdraw() {}, failed: (error) => { failures.push(error); },
    candidatesFor: async (sourceKey) => (registered.has(sourceKey) ? [0, 2] : []),
    inspect: async (work) => {
      asked += 1;
      if (!registered.has(work.sourceKey)) return { kind: "needs-source" };
      read.push(work);
      return { kind: "result" };
    } });
  await preparation.refresh();
  assert.deepEqual(readOf("there"), ["0 tracks", "0 media-info", "0 packets"]);
  assert.deepEqual(readOf("missing"), []);
  const before = asked;
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(asked, before, "it does not ask again by itself");

  viewers.selectsFile("other", "there", 2);
  await preparation.refresh();
  assert.ok(readOf("there").includes("2 packets"), "the other viewer's next file, while the first one's source is still missing");

  registered.add("missing");
  viewers.sourceRegistered("early", "missing");
  await preparation.refresh();
  assert.deepEqual(readOf("missing"), ["2 tracks", "2 media-info", "2 packets"]);
  assert.deepEqual(failures, []);
});

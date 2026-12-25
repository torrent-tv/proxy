/**
 * @file Where a Matroska file's clusters are, found from what is downloaded —
 * and what is read out of them, in what order, within what memory.
 *
 * RFC 9559 §22.1 says each subtitle frame SHOULD be named by the Cues table, and
 * a file may have no Cues at all. Until 2026-10-01 such a file showed no
 * subtitles ever. Every check builds a file element by element, says which
 * byte ranges are "downloaded", and runs passes of the walk the way arriving
 * pieces would. Fakes only.
 */

import test from "node:test";
import assert from "node:assert/strict";

import { MatroskaContainer } from "../../services/media/container/MatroskaContainer.js";
import { walkHeldClusters } from "../../services/media/container/matroska-clusters.js";
import { simpleBlock } from "./helpers/matroska-blocks.js";
import { assertLinear, seeded, shuffled } from "./helpers/matroska-growth.js";
import {
  ID,
  buildMatroska,
  clusterData,
  cueBlock,
  element,
  heldOver,
  idBytes,
  pictureBlock,
  readerOver,
  trackEntry,
  uintElement
} from "./helpers/matroska-file.js";

const TRACKS = [
  trackEntry({ number: 1, type: 1, codecId: "V_MPEG4/ISO/AVC", language: "jpn" }),
  trackEntry({ number: 2, type: 17, codecId: "S_TEXT/UTF8" })
];

/** One cluster a second-and-a-bit long with one line on track 2 and a picture. */
function plainCluster(ticks, text, picture = Buffer.alloc(16, 7)) {
  return {
    ticks,
    data: clusterData({
      ticks,
      blocks: [pictureBlock({ track: 1, payload: picture }), cueBlock({ track: 2, relativeTicks: 0, durationTicks: 900, text })]
    })
  };
}

async function planOf(file) {
  const { read } = readerOver(file);
  const container = new MatroskaContainer({ readRange: read, fileSize: file.length });
  return { container, plan: await container.readSubtitlePlan() };
}

async function pass(container, plan, progress, held) {
  const result = await container.readHeldCues(plan, plan.tracks[0], progress, held);
  return { ...result, texts: (result.found.get(2) ?? []).map((cue) => cue.text) };
}

test("a Cues table that names only the picture still leads to every subtitle line", async () => {
  const { file } = buildMatroska({
    tracks: TRACKS,
    cues: [1],
    clusters: [plainCluster(0, "a"), plainCluster(10_000, "b"), plainCluster(20_000, "c")]
  });
  const { container, plan } = await planOf(file);
  assert.equal(plan.cuesState, "complete");
  assert.deepEqual(plan.tracks[0].clusterPositions, [], "the table names no cluster for the subtitle track");
  const result = await pass(container, plan, {}, heldOver(file, [[0, file.length - 1]]));
  assert.deepEqual(result.texts.sort(), ["a", "b", "c"]);
});

test("with no Cues, the chain reads what is joined up and the search finds what lies past a gap", async () => {
  const { file, clusterAt } = buildMatroska({
    tracks: TRACKS,
    cues: null,
    clusters: [plainCluster(0, "a"), plainCluster(10_000, "b"), plainCluster(20_000, "c"), plainCluster(30_000, "d")]
  });
  const { container, plan } = await planOf(file);
  assert.equal(plan.cuesState, "absent");
  const progress = {};
  const gap = [clusterAt[2], clusterAt[3] - 1];
  const first = await pass(container, plan, progress, heldOver(file, [[0, gap[0] - 1], [gap[1] + 1, file.length - 1]]));
  assert.deepEqual(first.texts.sort(), ["a", "b", "d"], "the third cluster is not downloaded; the fourth is found by searching");
  assert.equal(first.stats.fromSearch, 1);

  const second = await pass(container, plan, progress, heldOver(file, [[0, file.length - 1]]));
  assert.deepEqual(second.texts, ["c"], "the gap filled: the chain reaches the third, and nothing is read twice");
  assert.deepEqual(second.withdrawn, [], "the search was right, so nothing is taken back");
});

test("the walk reads the structure of a cluster, not the frames of its picture", async () => {
  // Pictures of 64 KB: a walk that read them would move them all.
  const picture = Buffer.alloc(64 * 1024, 7);
  const { file } = buildMatroska({
    tracks: TRACKS,
    cues: [1],
    clusters: [plainCluster(0, "a", picture), plainCluster(10_000, "b", picture), plainCluster(20_000, "c", picture)]
  });
  const { container, plan } = await planOf(file);
  const reads = [];
  const held = heldOver(file, [[0, file.length - 1]], { portionBytes: 4 * 1024 * 1024, reads });
  const result = await pass(container, plan, {}, held);
  assert.deepEqual(result.texts.sort(), ["a", "b", "c"]);
  const moved = reads.reduce((sum, { start, end }) => sum + (end - start + 1), 0);
  assert.ok(moved < picture.length, `${moved} bytes read for three clusters of ${picture.length}-byte pictures`);
});

test("with no Cues, the search stops at the first cluster it accepts and the chain knows the rest", async () => {
  const picture = Buffer.alloc(64 * 1024, 7);
  const { file, clusterAt } = buildMatroska({
    tracks: TRACKS,
    cues: null,
    clusters: [0, 10_000, 20_000, 30_000, 40_000].map((ticks, index) => plainCluster(ticks, String(index), picture))
  });
  const { container, plan } = await planOf(file);
  const reads = [];
  // The first cluster's header is not here, so nothing establishes the chain:
  // only the search can start it.
  const held = heldOver(file, [[0, clusterAt[0] - 1], [clusterAt[0] + 12, file.length - 1]], { portionBytes: 32 * 1024, reads });
  const result = await pass(container, plan, {}, held);
  assert.deepEqual(result.texts.sort(), ["1", "2", "3", "4"]);
  assert.equal(result.stats.fromSearch, 4, "found by the search, then by its chain");
  const searchedPast = reads.filter(({ start }) => start > clusterAt[2]).reduce((sum, { start, end }) => sum + (end - start + 1), 0);
  assert.ok(searchedPast < picture.length, `${searchedPast} bytes read past the third cluster`);
});

test("a Cluster id inside a picture's bytes is checked and refused, and gives no line", async () => {
  // An id, a plausible size and some bytes — inside a SimpleBlock's payload.
  const fake = Buffer.concat([idBytes(ID.CLUSTER), Buffer.from([0x88]), Buffer.alloc(8, 0x41)]);
  const { file, clusterAt } = buildMatroska({
    tracks: TRACKS,
    cues: null,
    clusters: [plainCluster(0, "a"), plainCluster(10_000, "b", Buffer.concat([Buffer.alloc(8), fake, Buffer.alloc(8)]))]
  });
  const { container, plan } = await planOf(file);
  // The second cluster's own header is not downloaded, so nothing establishes it.
  const result = await pass(
    container,
    plan,
    {},
    heldOver(file, [[0, clusterAt[1] - 1], [clusterAt[1] + 12, file.length - 1]])
  );
  assert.deepEqual(result.texts, ["a"]);
  assert.ok(result.stats.rejectedCandidates >= 1, "the false start was looked at and refused");
});

test("a candidate that a cluster the file establishes later turns out to contain is taken back, with its lines", async () => {
  // A whole, well-formed cluster hidden inside a picture block of a real one.
  const hidden = element(
    ID.CLUSTER,
    clusterData({ ticks: 12_000, blocks: [cueBlock({ track: 2, relativeTicks: 0, durationTicks: 500, text: "hidden" })] })
  );
  const { file, clusterAt } = buildMatroska({
    tracks: TRACKS,
    cues: null,
    clusters: [
      plainCluster(0, "a"),
      plainCluster(10_000, "b", Buffer.concat([Buffer.alloc(4), hidden, Buffer.alloc(4)])),
      plainCluster(20_000, "c")
    ]
  });
  const { container, plan } = await planOf(file);
  const progress = {};
  const hiddenAt = file.indexOf(hidden);
  const first = await pass(
    container,
    plan,
    progress,
    heldOver(file, [[0, clusterAt[1] - 1], [clusterAt[1] + 12, file.length - 1]])
  );
  assert.ok(first.texts.includes("hidden"), "the search found it and its structure held");

  const second = await pass(container, plan, progress, heldOver(file, [[0, file.length - 1]]));
  assert.deepEqual(second.withdrawn, [hiddenAt], "the real cluster around it takes it back");
  assert.deepEqual(second.texts, ["b"], "and gives its own line");
});

test("a cluster whose bytes are only partly here is read once, when they all are", async () => {
  const { file, clusterAt } = buildMatroska({
    tracks: TRACKS,
    cues: [1],
    clusters: [plainCluster(0, "a"), plainCluster(10_000, "b")]
  });
  const { container, plan } = await planOf(file);
  const progress = {};
  const partly = await pass(container, plan, progress, heldOver(file, [[0, clusterAt[1] + 20]]));
  assert.deepEqual(partly.texts, ["a"]);
  const whole = await pass(container, plan, progress, heldOver(file, [[0, file.length - 1]]));
  assert.deepEqual(whole.texts, ["b"]);
  const again = await pass(container, plan, progress, heldOver(file, [[0, file.length - 1]]));
  assert.deepEqual(again.texts, [], "nothing is read twice");
});

test("a cluster of unknown size ends where the next top-level element begins", async () => {
  const { file } = buildMatroska({
    tracks: TRACKS,
    cues: null,
    clusters: [plainCluster(0, "a"), { ...plainCluster(10_000, "b"), unknownSize: true }, plainCluster(20_000, "c")]
  });
  const { container, plan } = await planOf(file);
  const progress = {};
  const held = heldOver(file, [[0, file.length - 1]]);
  const first = await pass(container, plan, progress, held);
  const second = await pass(container, plan, progress, held);
  assert.deepEqual([...first.texts, ...second.texts].sort(), ["a", "b", "c"]);
});

test("a CRC-32 before the Timestamp is a cluster like any other; a candidate whose CRC is wrong is refused", async () => {
  const withCrc = (ticks, text, crc) => ({
    ticks,
    data: clusterData({ ticks, crc, blocks: [cueBlock({ track: 2, relativeTicks: 0, durationTicks: 500, text })] })
  });
  for (const [crc, expected] of [[true, ["b", "c"]], ["wrong", ["c"]]]) {
    const { file, clusterAt } = buildMatroska({
      tracks: TRACKS,
      cues: null,
      clusters: [withCrc(0, "a", false), withCrc(10_000, "b", crc), withCrc(20_000, "c", false)]
    });
    const { container, plan } = await planOf(file);
    // The first cluster's header is not here, so the second is reached only by
    // the search, which checks the CRC.
    const result = await pass(container, plan, {}, heldOver(file, [[0, clusterAt[0] - 1], [clusterAt[0] + 12, file.length - 1]]));
    assert.deepEqual(result.texts.sort(), expected, `crc ${crc}`);
    if (crc === "wrong") {
      assert.ok(result.stats.rejectedCandidates >= 1);
    }
  }
});

test("a candidate whose end has not arrived waits, and is read when it has", async () => {
  const { file, clusterAt } = buildMatroska({
    tracks: TRACKS,
    cues: null,
    clusters: [plainCluster(0, "a"), plainCluster(10_000, "b"), plainCluster(20_000, "c")]
  });
  const { container, plan } = await planOf(file);
  const progress = {};
  const first = await pass(
    container,
    plan,
    progress,
    heldOver(file, [[0, clusterAt[1] - 1], [clusterAt[2], clusterAt[2] + 20]])
  );
  assert.deepEqual(first.texts, ["a"]);
  assert.equal(first.stats.pendingCandidates, 1, "found, and waiting for its bytes");
  const second = await pass(container, plan, progress, heldOver(file, [[0, clusterAt[1] - 1], [clusterAt[2], file.length - 1]]));
  assert.deepEqual(second.texts, ["c"]);
});

test("an id cut by the end of what is downloaded is found once the run grows", async () => {
  const { file, clusterAt } = buildMatroska({
    tracks: TRACKS,
    cues: null,
    clusters: [plainCluster(0, "a"), plainCluster(10_000, "b"), plainCluster(20_000, "c")]
  });
  const { container, plan } = await planOf(file);
  const progress = {};
  // The run ends two bytes into the third cluster's id.
  await pass(container, plan, progress, heldOver(file, [[0, clusterAt[1] - 1], [clusterAt[1] + 12, clusterAt[2] + 1]]));
  const grown = await pass(container, plan, progress, heldOver(file, [[0, clusterAt[1] - 1], [clusterAt[1] + 12, file.length - 1]]));
  assert.ok(grown.texts.includes("c"), "the cut id was searched again and found");
});

test("the cluster a viewer stands in is read first, then the one before it, then onward", async () => {
  const clusters = [0, 10_000, 20_000, 30_000, 40_000].map((ticks) => plainCluster(ticks, `at ${ticks / 1000}`));
  // A line that starts in the 10 s cluster and is still on screen at 25 s.
  clusters[1] = {
    ticks: 10_000,
    data: clusterData({ ticks: 10_000, blocks: [cueBlock({ track: 2, relativeTicks: 0, durationTicks: 16_000, text: "at 10" })] })
  };
  const { file } = buildMatroska({ tracks: TRACKS, cues: [1], clusters });
  const { container, plan } = await planOf(file);
  const progress = {};
  const held = heldOver(file, [[0, file.length - 1]], { wantedSeconds: [25] });
  const first = await pass(container, plan, progress, held);
  assert.deepEqual(first.texts, ["at 20", "at 10"], "the pass ends with what is on screen, to be pushed at once");
  assert.equal(first.more, true, "and says there is more to read now");
  const second = await pass(container, plan, progress, held);
  assert.deepEqual(second.texts, ["at 30", "at 40", "at 0"], "then onward from the viewer, then the rest");
  assert.equal(second.more, false);
});

test("a pass reading the rest stops when a viewer moves, and the next one starts from there", async () => {
  const clusters = [0, 10_000, 20_000, 30_000, 40_000, 50_000].map((ticks) => plainCluster(ticks, `at ${ticks / 1000}`));
  const { file } = buildMatroska({ tracks: TRACKS, cues: [1], clusters });
  const { container, plan } = await planOf(file);
  const progress = {};
  let viewer = [];
  let readsBeforeSeek = 2;
  const held = heldOver(file, [[0, file.length - 1]]);
  held.wantedSeconds = () => {
    // The viewer seeks to 45 s after the pass has read two clusters.
    readsBeforeSeek -= 1;
    if (readsBeforeSeek < 0) {
      viewer = [45];
    }
    return viewer;
  };
  const first = await pass(container, plan, progress, held);
  assert.equal(first.more, true, "stopped for the viewer who moved");
  const second = await pass(container, plan, progress, held);
  assert.deepEqual(second.texts.slice(0, 1), ["at 40"], "the next pass reads where the viewer now is first");
});

test("no read is larger than one portion, and a block larger than one is refused while the rest is read", async () => {
  const portion = 96;
  const { file } = buildMatroska({
    tracks: TRACKS,
    cues: [1],
    clusters: [
      plainCluster(0, "short"),
      {
        ticks: 10_000,
        data: clusterData({ ticks: 10_000, blocks: [cueBlock({ track: 2, relativeTicks: 0, durationTicks: 500, text: "x".repeat(200) })] })
      },
      plainCluster(20_000, "also short")
    ]
  });
  const { container, plan } = await planOf(file);
  const reads = [];
  const result = await pass(container, plan, {}, heldOver(file, [[0, file.length - 1]], { portionBytes: portion, reads }));
  assert.deepEqual(result.texts.sort(), ["also short", "short"]);
  assert.equal(result.stats.refusedElements, 1);
  assert.ok(reads.every(({ start, end }) => end - start + 1 <= portion), "every read stayed within one portion");
});


// Passes of the walk over clusters built side by side, with no file head before them: the plan states where the first
// one begins and which tracks the file declares (torrent-tv/meta#582).

/** A Cluster of `blocks` at `ticks`, its size stated unless `unknown`. */
function clusterOf(ticks, blocks, { unknown = false } = {}) {
  const data = clusterData({ ticks, blocks });
  return unknown ? Buffer.concat([idBytes(ID.CLUSTER), Buffer.from([0xff]), data]) : element(ID.CLUSTER, data);
}

const line = (text) => cueBlock({ track: 2, relativeTicks: 0, durationTicks: 500, text });

/** What `walkHeldClusters` is told of `file`: where its first cluster begins and which tracks it declares. */
function walkPlan(file, { cuesState = "absent", entryPoints = [], tracks = [1, 2], subtitles = [2] } = {}) {
  return {
    fileSize: file.length, segmentEnd: file.length, firstClusterAt: 0, cuesState, entryPoints,
    allTrackNumbers: tracks, subtitleTrackNumbers: subtitles, secondsPerTick: 0.001
  };
}

const whole = (file) => [[0, file.length - 1]];

/** One pass over `ranges` of the file, with the text of every line it found. */
async function walkPass(plan, progress, file, ranges, options = {}) {
  const result = await walkHeldClusters({ plan, progress, held: heldOver(file, ranges, options) });
  const blocks = [...result.found.values()].flat();
  return {
    texts: blocks.map((block) => block.payload.toString()),
    sources: blocks.map((block) => block.source),
    covered: result.covered, indexed: result.indexed, withdrawn: result.withdrawn, more: result.more, stats: result.stats
  };
}

/** What a pass says beside its lines, without the count of bytes it read. */
function said({ texts, covered, indexed, withdrawn, more, stats }) {
  const { bytesWalked, ...counted } = stats;
  return { texts, covered, indexed, withdrawn, more, stats: counted };
}

const COUNTERS = { refusedElements: 0, rejectedCandidates: 0, contradictions: 0, fromSearch: 0, unreadable: 0, pendingCandidates: 0 };

test("clusters of unknown size are read one pass after another, in the order of the file", async () => {
  const file = Buffer.concat([
    clusterOf(0, [line("a")]),
    clusterOf(10_000, [line("b")], { unknown: true }),
    clusterOf(20_000, [line("c")], { unknown: true }),
    clusterOf(30_000, [line("d")])
  ]);
  const plan = walkPlan(file);
  const progress = {};
  const passes = [];
  for (let number = 0; number < 4; number += 1) {
    passes.push(said(await walkPass(plan, progress, file, whole(file))));
  }
  assert.deepEqual(passes, [
    { texts: ["a", "b", "c", "d"], covered: 4, indexed: 4, withdrawn: [], more: false, stats: { ...COUNTERS } },
    { texts: [], covered: 4, indexed: 4, withdrawn: [], more: false, stats: { ...COUNTERS } },
    { texts: [], covered: 4, indexed: 4, withdrawn: [], more: false, stats: { ...COUNTERS } },
    { texts: [], covered: 4, indexed: 4, withdrawn: [], more: false, stats: { ...COUNTERS } }
  ]);
});

test("a Cluster id in a picture's bytes is refused whatever stands after it, and counted once", async () => {
  const junk = (after) => Buffer.concat([Buffer.alloc(8), idBytes(ID.CLUSTER), after, Buffer.alloc(16)]);
  const file = Buffer.concat([
    clusterOf(0, [line("a")]),
    clusterOf(10_000, [
      pictureBlock({ track: 1, payload: junk(Buffer.from([0x88, 1, 2, 3, 4, 5, 6, 7, 8])) }),
      pictureBlock({ track: 1, payload: junk(Buffer.from([0xff, 0xe7, 0x81, 1, 0x41, 0x81, 0])) }),
      line("b")
    ])
  ]);
  const bAt = clusterOf(0, [line("a")]).length;
  const plan = walkPlan(file);
  // The second cluster's header is not here, so the search looks through its bytes.
  const headerless = [[0, bAt - 1], [bAt + 12, file.length - 1]];
  const progress = {};
  const first = said(await walkPass(plan, progress, file, headerless));
  const second = said(await walkPass(plan, progress, file, whole(file)));
  assert.deepEqual(first, { texts: ["a"], covered: 1, indexed: 1, withdrawn: [], more: false, stats: { ...COUNTERS, rejectedCandidates: 2 } });
  assert.deepEqual(second, { texts: ["b"], covered: 2, indexed: 2, withdrawn: [], more: false, stats: { ...COUNTERS, rejectedCandidates: 2 } });
});

test("Cues entries that name no cluster are unreadable or outside the walk, and the clusters around them are read", async () => {
  const a = clusterOf(0, [pictureBlock({ track: 1, payload: Buffer.alloc(32, 0) }), line("a")]);
  const gap = element(ID.VOID, Buffer.alloc(8));
  const b = clusterOf(10_000, [line("b")]);
  const file = Buffer.concat([a, gap, b]);
  const inPicture = a.indexOf(Buffer.alloc(32)) + 8;
  const plan = walkPlan(file, {
    cuesState: "complete",
    entryPoints: [
      { at: inPicture, seconds: 1 },
      { at: a.length, seconds: 2 },
      { at: a.length + gap.length, seconds: 10 },
      { at: file.length + 5, seconds: 11 }
    ]
  });
  const result = said(await walkPass(plan, {}, file, whole(file)));
  assert.deepEqual(result, {
    texts: ["a", "b"], covered: 2, indexed: 2, withdrawn: [], more: false, stats: { ...COUNTERS, unreadable: 1 }
  });
});

/**
 * A file in which the search takes a cluster for one that is not, in an order that puts its parts into the walk before
 * their parent: `U` and `T` stand in the picture of the last cluster, `V` and `W` in the picture of the first, `W`
 * states a size that reaches `T`, and `T` one that reaches `U`.
 */
function contradictedFile() {
  const fake = (ticks, text) => clusterOf(ticks, [line(text)]);
  const t = fake(20_000, "t");
  const u = fake(30_000, "u");
  const v = fake(5_000, "v");
  // W: its header, a Timestamp, a line, and a Void that runs on over the bytes of the file up to T.
  const wHead = (voidLength) => {
    const inside = Buffer.concat([uintElement(ID.TIMESTAMP, 10_000), line("w")]);
    const voidHead = Buffer.concat([idBytes(ID.VOID), Buffer.alloc(4)]);
    voidHead.writeUInt32BE(0x10000000 + voidLength, 1);
    const size = Buffer.alloc(4);
    size.writeUInt32BE(0x10000000 + inside.length + voidHead.length + voidLength, 0);
    return Buffer.concat([idBytes(ID.CLUSTER), size, inside, voidHead]);
  };
  const placeholder = wHead(0);
  const first = clusterOf(0, [
    pictureBlock({ track: 1, payload: Buffer.concat([Buffer.alloc(8), v, Buffer.alloc(8), placeholder, Buffer.alloc(8)]) }),
    line("r")
  ]);
  const last = clusterOf(40_000, [pictureBlock({ track: 1, payload: Buffer.concat([Buffer.alloc(8), t, u]) })]);
  const file = Buffer.concat([first, last]);
  const tAt = file.indexOf(t);
  const wAt = file.indexOf(placeholder);
  wHead(tAt - wAt - placeholder.length).copy(file, wAt);
  return { file, vAt: file.indexOf(v), wAt, tAt, uAt: file.indexOf(u), lastAt: first.length };
}

test("a contradicted start is withdrawn with everything chained from it, the directly contradicted ones first", async () => {
  const { file, vAt, wAt, tAt, uAt, lastAt } = contradictedFile();
  const plan = walkPlan(file);
  const progress = {};
  const tail = (from) => [[from, file.length - 1]];
  assert.deepEqual((await walkPass(plan, progress, file, tail(uAt))).texts, ["u"]);
  assert.deepEqual((await walkPass(plan, progress, file, tail(tAt))).texts, ["t"]);
  assert.deepEqual((await walkPass(plan, progress, file, tail(vAt))).texts, ["v", "w"]);
  // The first cluster's header arrives: V and W lie inside it, T was chained from W, and U from T.
  const settled = await walkPass(plan, progress, file, [[0, lastAt - 1], [lastAt + 12, file.length - 1]]);
  assert.deepEqual(settled.withdrawn, [vAt, wAt, tAt, uAt]);
  assert.deepEqual(said({ ...settled, withdrawn: [] }), {
    texts: ["r"], covered: 1, indexed: 1, withdrawn: [], more: false,
    stats: { ...COUNTERS, contradictions: 5, fromSearch: 4, unreadable: 1 }
  });
  const after = said(await walkPass(plan, progress, file, whole(file)));
  assert.deepEqual([after.texts, after.withdrawn, after.covered, after.indexed], [[], [], 2, 2], "nothing withdrawn comes back");
});

/** `file` in pieces of `size` bytes, as inclusive ranges. */
function piecesOf(file, size) {
  const pieces = [];
  for (let at = 0; at < file.length; at += size) {
    pieces.push([at, Math.min(file.length, at + size) - 1]);
  }
  return pieces;
}

/**
 * Each element of the file as a piece. Where only a search leads to a cluster, the walk before torrent-tv/meta#582 did
 * not find every one when pieces cut through elements, so a file with gaps arrives in whole elements.
 */
function elementPieces(parts) {
  let at = 0;
  return parts.map((part) => [at, (at += part.length) - 1]);
}

/** Inclusive ranges, joined where they touch. */
function joined(pieces) {
  const out = [];
  for (const [from, to] of [...pieces].sort((left, right) => left[0] - right[0])) {
    if (out.length > 0 && from <= out.at(-1)[1] + 1) {
      out.at(-1)[1] = Math.max(out.at(-1)[1], to);
    } else {
      out.push([from, to]);
    }
  }
  return out;
}

/**
 * The walk while the pieces arrive one by one, and then until two passes in a row say nothing new. The lines held at
 * the end are those found, less those of a withdrawn start.
 */
async function walkArrivals(plan, file, pieces) {
  const progress = {};
  const lines = new Map();
  const held = [];
  let last;
  const run = async () => {
    last = await walkPass(plan, progress, file, joined(held));
    for (const at of last.withdrawn) {
      lines.delete(at);
    }
    last.texts.forEach((text, place) => {
      const at = last.sources[place];
      lines.set(at, [...(lines.get(at) ?? []), text]);
    });
  };
  for (const piece of pieces) {
    held.push(piece);
    await run();
  }
  let quiet = 0;
  for (let number = 0; quiet < 2; number += 1) {
    assert.ok(number < 4 * pieces.length + 20, "the walk comes to rest");
    const before = `${last.covered}/${last.indexed}`;
    await run();
    quiet = last.texts.length === 0 && last.withdrawn.length === 0 && !last.more && before === `${last.covered}/${last.indexed}`
      ? quiet + 1
      : 0;
  }
  return { texts: [...lines.values()].flat().sort(), covered: last.covered, indexed: last.indexed };
}

/**
 * A file of `count` clusters drawn from `random`, each with a picture and one line. `shape` says which of the hard
 * cases they may hold: `unknown` sizes, `junk` holding the Cluster id, `hidden` whole clusters inside a picture, and
 * `gaps` of bytes that are no element between clusters, which only a search gets over. A gap never stands after a
 * cluster of unknown size, and a hidden cluster never stands in a file with gaps: nothing there would contradict it.
 */
function generatedFile(random, count, shape) {
  const parts = [];
  const lines = [];
  for (let number = 0; number < count; number += 1) {
    const ticks = number * 10_000;
    const picture = [Buffer.alloc(4 + Math.floor(random() * 40))];
    if (shape.junk && random() < 0.3) {
      picture.push(idBytes(ID.CLUSTER), Buffer.from([0x88]), Buffer.alloc(8, 0x41), Buffer.alloc(4));
    }
    if (shape.hidden && random() < 0.3) {
      picture.push(clusterOf(ticks + 1_000, [line(`hidden ${number}`)]), Buffer.alloc(4));
    }
    const unknown = Boolean(shape.unknown) && random() < 0.3;
    const text = `line ${number}`;
    lines.push(text);
    parts.push(clusterOf(ticks, [pictureBlock({ track: 1, payload: Buffer.concat(picture) }), line(text)], { unknown }));
    if (shape.gaps && !unknown && random() < 0.4) {
      parts.push(Buffer.alloc(16));
    }
  }
  return { file: Buffer.concat(parts), parts, lines: lines.sort() };
}

test("whatever order the pieces arrive in, the walk ends with the same lines of the same clusters", async () => {
  const random = seeded(58201);
  const { file, lines } = generatedFile(random, 8, { unknown: true, junk: true, hidden: true });
  const plan = walkPlan(file);
  const pieces = piecesOf(file, 40);
  const orders = [pieces, [...pieces].reverse(), ...Array.from({ length: 6 }, () => shuffled(pieces, random))];
  for (const order of orders) {
    assert.deepEqual(await walkArrivals(plan, file, order), { texts: lines, covered: 8, indexed: 8 });
  }
});

test("once every byte of a generated file has arrived, the clusters found are those it was built with", async () => {
  const shapes = [
    { unknown: true, junk: true },
    { junk: true, hidden: true },
    { unknown: true, junk: true, hidden: true },
    { junk: true, gaps: true },
    { unknown: true, gaps: true }
  ];
  for (let number = 0; number < 100; number += 1) {
    const random = seeded(58300 + number);
    const count = 1 + Math.floor(random() * 12);
    const shape = shapes[number % shapes.length];
    const { file, parts, lines } = generatedFile(random, count, shape);
    const pieces = shuffled(shape.gaps ? elementPieces(parts) : piecesOf(file, 24 + Math.floor(random() * 80)), random);
    assert.deepEqual(await walkArrivals(walkPlan(file), file, pieces), { texts: lines, covered: count, indexed: count },
      `seed ${58300 + number}`);
  }
});

test("hundreds of clusters found by searching, arriving in any order, are all read once", async () => {
  const random = seeded(58401);
  const { file, parts, lines } = generatedFile(random, 300, { gaps: true, junk: true });
  const pieces = shuffled(elementPieces(parts), random);
  assert.deepEqual(await walkArrivals(walkPlan(file), file, pieces), { texts: lines, covered: 300, indexed: 300 });
});

test("a start whose header read answered that its bytes are not there is tried again on the next pass", async () => {
  const file = Buffer.concat([clusterOf(0, [line("a")]), clusterOf(10_000, [line("b")]), clusterOf(20_000, [line("c")])]);
  const plan = walkPlan(file);
  const progress = {};
  const held = heldOver(file, whole(file));
  let refused = false;
  const read = held.read;
  held.read = async (start, end) => {
    if (start === 0 && !refused) {
      refused = true;
      const error = new Error("the piece was dropped");
      error.name = "BytesUnavailable";
      throw error;
    }
    return read(start, end);
  };
  const texts = async () => {
    const result = await walkHeldClusters({ plan, progress, held });
    return [...result.found.values()].flat().map((block) => block.payload.toString());
  };
  assert.deepEqual(await texts(), ["b", "c"], "the pass reads what the search finds and does not come back to the refused start");
  assert.deepEqual(await texts(), ["a"]);
});

// The cost of the walk, at n and 16n (torrent-tv/meta#582). The portion is stated, as a torrent states its piece
// length, so that the reads of the checking reader are not the whole file each time.

/** Clusters side by side, `gapAfter(number)` bytes that are no element after each. */
function clustersFor(count, { gapAfter = () => 0, track = 2 } = {}) {
  const parts = [];
  for (let number = 0; number < count; number += 1) {
    parts.push(clusterOf(number * 100, [simpleBlock({ track, trackBytes: 2, relative: 0 })]));
    const gap = gapAfter(number);
    if (gap > 0) {
      parts.push(Buffer.alloc(gap));
    }
  }
  return Buffer.concat(parts);
}

/** A run is one pass of a fresh walk over the whole file, which reads all `clusters` of it. */
function freshWalk(file, plan, clusters) {
  const held = heldOver(file, whole(file), { portionBytes: 4096 });
  return async () => async () => {
    const result = await walkHeldClusters({ plan, progress: {}, held });
    assert.equal(result.covered, clusters);
  };
}

test("a chain of clusters sixteen times as long takes less than 64 times as long to walk", async () => {
  await assertLinear(350, async (count) => {
    const file = clustersFor(count);
    return freshWalk(file, walkPlan(file, { cuesState: "complete" }), count);
  });
});

test("sixteen times as many clusters that only a search finds take less than 64 times as long to walk", async () => {
  await assertLinear(250, async (count) => {
    const file = clustersFor(count, { gapAfter: () => 16 });
    return freshWalk(file, walkPlan(file), count);
  });
});

test("sixteen times as many clusters, half of them chained and half searched, take less than 64 times as long", async () => {
  await assertLinear(350, async (count) => {
    const file = clustersFor(count, { gapAfter: (number) => (number >= count / 2 ? 16 : 0) });
    return freshWalk(file, walkPlan(file), count);
  });
});

const numbersTo = (count) => Array.from({ length: count }, (_, place) => place + 1);

test("sixteen times as many clusters and subtitle tracks take less than 64 times as long to walk", async () => {
  await assertLinear(300, async (count) => {
    const file = clustersFor(count, { track: count });
    const tracks = numbersTo(count);
    return freshWalk(file, walkPlan(file, { cuesState: "complete", tracks, subtitles: tracks }), count);
  });
});

test("a searched cluster of sixteen times the blocks and tracks takes less than 64 times as long to check", async () => {
  await assertLinear(6000, async (count) => {
    const block = simpleBlock({ track: count, trackBytes: 3, relative: 0, payload: 1 });
    // Bytes that are no element stand before it, so only the search finds the cluster, and checks every block of it.
    const file = Buffer.concat([Buffer.alloc(16), clusterOf(0, Array.from({ length: count }, () => block))]);
    const tracks = numbersTo(count);
    return freshWalk(file, walkPlan(file, { tracks, subtitles: tracks }), 1);
  });
});

/**
 * What a search through bytes that hold no cluster reads and has finished with, worked out byte by byte: every stretch of
 * a downloaded run not finished with yet, of at least the id's four bytes, a portion at a time, the next one overlapping
 * by three; the last eleven bytes of a run that does not end the file are left for when it grows.
 */
function searchedByByte(done, ranges, portion) {
  const reads = [];
  const finish = (from, to) => done.fill(1, from, Math.max(from, to + 1));
  for (const [from, to] of ranges) {
    let at = from;
    while (at + 3 <= to) {
      let start = at;
      while (start <= to && done[start]) {
        start += 1;
      }
      let end = start;
      while (end < to && !done[end + 1]) {
        end += 1;
      }
      if (start > to || end - start + 1 < 4) {
        break;
      }
      const last = Math.min(end, start + portion - 1);
      reads.push([start, last]);
      if (last < end) {
        finish(start, last - 3);
        at = last - 2;
      } else {
        finish(start, end === to && to < done.length - 1 ? end - 11 : end);
        at = end + 1;
      }
    }
  }
  return reads;
}

/** The runs of set bytes. */
function runsOf(done) {
  const runs = [];
  done.forEach((set, at) => {
    if (set && runs.at(-1)?.[1] === at - 1) {
      runs.at(-1)[1] = at;
    } else if (set) {
      runs.push([at, at]);
    }
  });
  return runs;
}

test("the search reads no finished byte again and keeps what it has finished with as separate runs", async () => {
  for (let seed = 58500; seed < 58700; seed += 1) {
    const random = seeded(seed);
    const file = Buffer.alloc(64 + Math.floor(random() * 300));
    const portion = 4 + Math.floor(random() * 40);
    // The first sixteen bytes never arrive, so the walk has no start to read a header at.
    const pieces = shuffled(piecesOf(file.subarray(16), 1 + Math.floor(random() * 30)), random)
      .map(([from, to]) => [from + 16, to + 16]);
    const progress = {};
    const done = new Uint8Array(file.length);
    for (let count = 1; count <= pieces.length; count += 1) {
      const ranges = joined(pieces.slice(0, count));
      const reads = [];
      await walkHeldClusters({
        plan: walkPlan(file), progress, held: heldOver(file, ranges, { portionBytes: portion, reads })
      });
      const expected = searchedByByte(done, ranges, portion);
      assert.deepEqual(
        { reads: reads.map(({ start, end }) => [start, end]), finished: [...progress.matroska.scanned] },
        { reads: expected, finished: runsOf(done) },
        `seed ${seed}, ${count} pieces`
      );
    }
  }
});

test("an id found on the last byte of a cluster that becomes known is dropped as inside it", async () => {
  // The last byte of the picture and the bytes after the cluster read as a Cluster id and a size.
  const picture = pictureBlock({ track: 1, payload: Buffer.concat([Buffer.alloc(8), Buffer.from([0x1f])]) });
  const cluster = clusterOf(0, [line("a"), picture]);
  const file = Buffer.concat([cluster, idBytes(ID.CLUSTER).subarray(1), Buffer.from([0x90]), Buffer.alloc(16)]);
  const plan = walkPlan(file);
  const progress = {};
  const upTo = cluster.length + 8;
  const first = said(await walkPass(plan, progress, file, [[12, upTo]]));
  assert.equal(first.stats.pendingCandidates, 1, "found, and waiting for its bytes");
  const second = said(await walkPass(plan, progress, file, [[0, upTo]]));
  assert.deepEqual(second, { texts: ["a"], covered: 1, indexed: 1, withdrawn: [], more: false, stats: { ...COUNTERS } });
});

test("a cluster that becomes known over bytes already searched is not searched again past them", async () => {
  const cluster = clusterOf(0, [pictureBlock({ track: 1, payload: Buffer.alloc(200) }), line("a")]);
  const file = Buffer.concat([cluster, Buffer.alloc(32)]);
  const plan = walkPlan(file);
  const progress = {};
  await walkPass(plan, progress, file, [[40, 60], [100, 120]]);
  const searched = [...progress.matroska.scanned];
  // The header arrives, and a run that begins inside the cluster, past both searched stretches.
  await walkPass(plan, progress, file, [[0, 63], [130, cluster.length - 1]]);
  assert.deepEqual([...progress.matroska.scanned], searched, "the cluster's own bytes are stepped over");
});

test("a candidate is held against the last cluster before it, not against another element between them", async () => {
  const before = Buffer.concat([clusterOf(10_000, [line("a")]), element(ID.VOID, Buffer.alloc(8)), Buffer.alloc(16)]);
  const file = Buffer.concat([before, clusterOf(5_000, [line("earlier")]), clusterOf(20_000, [line("c")])]);
  const result = said(await walkPass(walkPlan(file), {}, file, whole(file)));
  assert.deepEqual(result.texts, ["a", "c"]);
  assert.equal(result.stats.rejectedCandidates, 1);
});

test("the search starts past the whole of a known cluster and no further", async () => {
  const cluster = clusterOf(0, [line("a")]);
  const file = Buffer.concat([cluster, Buffer.alloc(32)]);
  const progress = {};
  await walkPass(walkPlan(file), progress, file, whole(file));
  assert.deepEqual([...progress.matroska.scanned], [[cluster.length, file.length - 1]]);
});

/** A file of one picture holding `hidden`, then the line "r"; its first cluster's header may be left out. */
function hiding(hidden) {
  const file = clusterOf(0, [pictureBlock({ track: 1, payload: Buffer.concat([Buffer.alloc(8), ...hidden, Buffer.alloc(8)]) }), line("r")]);
  return { file, headerless: [[12, file.length - 1]] };
}

test("two hidden clusters side by side are each withdrawn and counted once", async () => {
  const one = clusterOf(5_000, [line("one")]);
  const { file, headerless } = hiding([one, clusterOf(6_000, [line("two")])]);
  const plan = walkPlan(file);
  const progress = {};
  assert.deepEqual((await walkPass(plan, progress, file, headerless)).texts, ["one", "two"]);
  const settled = await walkPass(plan, progress, file, whole(file));
  const oneAt = file.indexOf(one);
  assert.deepEqual(settled.withdrawn, [oneAt, oneAt + one.length]);
  // The third is the start after the second, where no cluster stands.
  assert.equal(settled.stats.contradictions, 3);
});

test("a withdrawn start is not found again by the search through the bytes its chain had covered", async () => {
  const { file, tAt, uAt, vAt, lastAt } = contradictedFile();
  const plan = walkPlan(file);
  const progress = {};
  for (const from of [uAt, tAt, vAt]) {
    await walkPass(plan, progress, file, [[from, file.length - 1]]);
  }
  const headerless = [[0, lastAt - 1], [lastAt + 12, file.length - 1]];
  await walkPass(plan, progress, file, headerless);
  const again = said(await walkPass(plan, progress, file, headerless));
  assert.deepEqual([again.texts, again.withdrawn, again.covered, again.indexed], [[], [], 1, 1]);
});

/** A cluster's header, Timestamp and line, and a Void of `voidLength` bytes that runs on over what follows. */
function reaching(ticks, text, voidLength) {
  const inside = Buffer.concat([uintElement(ID.TIMESTAMP, ticks), line(text)]);
  const voidHead = Buffer.concat([idBytes(ID.VOID), Buffer.alloc(4)]);
  voidHead.writeUInt32BE(0x10000000 + voidLength, 1);
  const size = Buffer.alloc(4);
  size.writeUInt32BE(0x10000000 + inside.length + voidHead.length + voidLength, 0);
  return Buffer.concat([idBytes(ID.CLUSTER), size, inside, voidHead]);
}

test("what was chained from the contradicted is withdrawn in the order it would be met, pass by pass", async () => {
  // V and W stand in the first cluster's picture; X, T and U in the last one's. W reaches T, T reaches U, V reaches X,
  // and each is found so that T and U stand in the walk before their parent, and X after its own.
  const x = clusterOf(15_000, [line("x")]);
  const t = clusterOf(20_000, [line("t")]);
  const u = clusterOf(30_000, [line("u")]);
  const vPlace = reaching(5_000, "v", 0);
  const wPlace = reaching(10_000, "w", 0);
  const first = clusterOf(0, [
    pictureBlock({ track: 1, payload: Buffer.concat([Buffer.alloc(8), vPlace, Buffer.alloc(8), wPlace, Buffer.alloc(8)]) }),
    line("r")
  ]);
  const last = clusterOf(40_000, [pictureBlock({ track: 1, payload: Buffer.concat([Buffer.alloc(8), x, Buffer.alloc(8), t, u]) })]);
  const file = Buffer.concat([first, last]);
  const [vAt, wAt, xAt, tAt, uAt] = [file.indexOf(vPlace), file.indexOf(wPlace), file.indexOf(x), file.indexOf(t), file.indexOf(u)];
  reaching(5_000, "v", xAt - vAt - vPlace.length).copy(file, vAt);
  reaching(10_000, "w", tAt - wAt - wPlace.length).copy(file, wAt);
  const plan = walkPlan(file);
  const progress = {};
  for (const [from, texts] of [[uAt, ["u"]], [tAt, ["t"]], [wAt, ["w"]], [vAt, ["v", "x"]]]) {
    assert.deepEqual((await walkPass(plan, progress, file, [[from, file.length - 1]])).texts, texts);
  }
  const settled = await walkPass(plan, progress, file, [[0, first.length - 1], [first.length + 12, file.length - 1]]);
  assert.deepEqual(settled.withdrawn, [wAt, vAt, tAt, xAt, uAt]);
});

test("a cluster found by the search is not contradicted by one chained from another the search found", async () => {
  const hidden = clusterOf(12_000, [line("hidden")]);
  const a = clusterOf(0, [line("a")]);
  const p = clusterOf(10_000, [line("p")]);
  const c = clusterOf(11_000, [pictureBlock({ track: 1, payload: Buffer.concat([Buffer.alloc(4), hidden, Buffer.alloc(4)]) }), line("c")]);
  const file = Buffer.concat([a, p, c]);
  const plan = walkPlan(file);
  const progress = {};
  const hiddenAt = file.indexOf(hidden);
  const first = await walkPass(plan, progress, file, [[hiddenAt, file.length - 1]]);
  assert.deepEqual(first.texts, ["hidden"]);
  const second = await walkPass(plan, progress, file, [[a.length, file.length - 1]]);
  assert.deepEqual([second.texts, second.withdrawn], [["p", "c"], []]);
});

test("a cluster found by the search is not contradicted by an element that is no cluster", async () => {
  const hidden = clusterOf(12_000, [line("hidden")]);
  const a = clusterOf(0, [line("a")]);
  const file = Buffer.concat([a, element(ID.VOID, Buffer.concat([Buffer.alloc(4), hidden, Buffer.alloc(4)]))]);
  const plan = walkPlan(file);
  const progress = {};
  assert.deepEqual((await walkPass(plan, progress, file, [[file.indexOf(hidden), file.length - 1]])).texts, ["hidden"]);
  const second = await walkPass(plan, progress, file, whole(file));
  assert.deepEqual([second.texts, second.withdrawn], [["a"], []]);
});

test("a searched cluster is withdrawn where an established one begins inside it, not where one begins at its end", async () => {
  const inner = clusterOf(10_000, [line("inner")]);
  const outer = Buffer.concat([reaching(0, "outer", inner.length), inner]);
  const next = clusterOf(30_000, [line("next")]);
  const found = clusterOf(20_000, [line("found")]);
  const file = Buffer.concat([Buffer.alloc(16), outer, Buffer.alloc(16), found, next]);
  const [innerAt, nextAt] = [file.indexOf(inner), file.indexOf(next)];
  const plan = walkPlan(file, { entryPoints: [{ at: innerAt, seconds: 10 }, { at: nextAt, seconds: 30 }] });
  const progress = {};
  const result = await walkPass(plan, progress, file, whole(file));
  assert.deepEqual(result.texts.sort(), ["found", "inner", "next"]);
  assert.equal(result.stats.contradictions, 1);
});

test("a pass with nothing new over sixteen times as many searched clusters takes less than 64 times as long", async () => {
  await assertLinear(500, async (count) => {
    const file = clustersFor(count, { gapAfter: () => 16 });
    const plan = walkPlan(file);
    const held = heldOver(file, whole(file), { portionBytes: 4096 });
    const progress = {};
    await walkHeldClusters({ plan, progress, held });
    return async () => async () => {
      assert.equal((await walkHeldClusters({ plan, progress, held })).covered, count);
    };
  });
});

test("sixteen times as many starts named by the Cues are taken up in less than 64 times as long", async () => {
  await assertLinear(8000, async (count) => {
    // Nothing is downloaded: the pass only takes every named start off its queue.
    const file = Buffer.alloc(0);
    const size = count * 100;
    const entryPoints = Array.from({ length: count }, (_, place) => ({ at: place * 100, seconds: place }));
    const plan = { ...walkPlan(file, { cuesState: "complete", entryPoints }), fileSize: size, segmentEnd: size };
    return async () => {
      const progress = {};
      const held = heldOver(file, []);
      return async () => {
        await walkHeldClusters({ plan, progress, held });
        assert.equal(progress.matroska.starts.size, count);
      };
    };
  });
});

test("sixteen times as many searched and chained clusters are checked against each other in less than 64 times as long", async () => {
  await assertLinear(1000, async (count) => {
    const file = clustersFor(count, { gapAfter: (number) => (number >= count / 2 ? 16 : 0) });
    const plan = walkPlan(file);
    const held = heldOver(file, whole(file), { portionBytes: 4096 });
    const progress = {};
    await walkHeldClusters({ plan, progress, held });
    return async () => async () => {
      assert.equal((await walkHeldClusters({ plan, progress, held })).covered, count);
    };
  });
});

test("a contradicted chain sixteen times as long, met last link first, takes less than 64 times as long to withdraw", async () => {
  await assertLinear(250, async (count) => {
    // A start in the first cluster's picture reaches a chain of clusters in the last one's.
    const chain = Buffer.concat(Array.from({ length: count }, (_, place) => clusterOf(20_000 + place, [line("x")])));
    const head = reaching(10_000, "head", 0);
    const first = clusterOf(0, [pictureBlock({ track: 1, payload: Buffer.concat([Buffer.alloc(8), head, Buffer.alloc(8)]) }), line("r")]);
    const last = clusterOf(90_000, [pictureBlock({ track: 1, payload: Buffer.concat([Buffer.alloc(8), chain]) })]);
    const file = Buffer.concat([first, last]);
    const headAt = file.indexOf(head);
    reaching(10_000, "head", file.indexOf(chain) - headAt - head.length).copy(file, headAt);
    const plan = walkPlan(file);
    const options = { portionBytes: 4096 };
    return async () => {
      const progress = {};
      await walkHeldClusters({ plan, progress, held: heldOver(file, [[headAt, file.length - 1]], options) });
      // The order pieces arriving from the end of the file leave the starts in: every child before its parent.
      progress.matroska.starts = new Map([...progress.matroska.starts].reverse());
      const held = heldOver(file, [[0, first.length - 1], [first.length + 12, file.length - 1]], options);
      return async () => {
        assert.equal((await walkHeldClusters({ plan, progress, held })).withdrawn.length, count + 1);
      };
    };
  });
});

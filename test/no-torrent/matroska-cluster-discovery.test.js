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
import { assertLinear, assertLinearReads, bytesRead, seeded, shuffled } from "./helpers/matroska-growth.js";
import {
  ID,
  buildMatroska,
  clusterData,
  cueBlock,
  element,
  elementStating,
  heldOver,
  idBytes,
  invalidIntegers,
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
    blocks,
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

/** A line with its cluster and its times. */
const placed = ({ payload, source, startSeconds, endSeconds }) => `${payload} of ${source} from ${startSeconds} to ${endSeconds}`;

/**
 * The walk while the pieces arrive one by one, and then until two passes in a row say nothing new. The lines held at
 * the end are those found, less those of a withdrawn start, each as `say` puts it.
 */
async function walkArrivals(plan, file, pieces, { say = (block) => block.payload.toString(), ...options } = {}) {
  const progress = {};
  const lines = new Map();
  const held = [];
  let last;
  const run = async () => {
    last = await walkPass(plan, progress, file, joined(held), options);
    for (const at of last.withdrawn) {
      lines.delete(at);
    }
    for (const block of last.blocks) {
      lines.set(block.source, [...(lines.get(block.source) ?? []), say(block)]);
    }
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
  const clusters = [];
  let at = 0;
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
    clusters.push({ at, seconds: ticks * 0.001, text });
    parts.push(clusterOf(ticks, [pictureBlock({ track: 1, payload: Buffer.concat(picture) }), line(text)], { unknown }));
    at += parts.at(-1).length;
    if (shape.gaps && !unknown && random() < 0.4) {
      parts.push(Buffer.alloc(16));
      at += 16;
    }
  }
  return { file: Buffer.concat(parts), parts, lines: lines.sort(), clusters };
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

/** A run is one pass of a fresh walk over `ranges`, the whole file by default, which reads `clusters` clusters of it. */
function freshWalk(file, plan, clusters, ranges = whole(file)) {
  const held = heldOver(file, ranges, { portionBytes: 4096 });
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
 * a downloaded run not finished with yet, where a whole id of four bytes fits before the run's end, read up to three
 * bytes past itself but not past the run, a portion at a time, the next one overlapping by three; the last eleven bytes
 * of a run that does not end the file are left for when it grows.
 */
function searchedByByte(done, ranges, portion) {
  const reads = [];
  const finish = (from, to) => done.fill(1, from, Math.max(from, to + 1));
  for (const [from, to] of ranges) {
    const lastFinal = to < done.length - 1 ? to - 11 : to;
    let at = from;
    while (at + 3 <= to) {
      let start = at;
      while (start <= to && done[start]) {
        start += 1;
      }
      if (start + 3 > to) {
        break;
      }
      let end = start;
      while (end < to && !done[end + 1]) {
        end += 1;
      }
      const through = Math.min(to, end + 3);
      const last = Math.min(through, start + portion - 1);
      reads.push([start, last]);
      if (last < through) {
        finish(start, Math.min(last - 3, lastFinal));
        at = last - 2;
      } else {
        finish(start, Math.min(end, lastFinal));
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
  // W and V stand in the first cluster's picture; X, T and U in the last one's. W reaches T, T reaches U, V reaches X,
  // and each is found so that T and U stand in the walk before their parent, and X after its own. W, whose Void holds V
  // and X, is found last, so none of them begins among the children of one already read.
  const x = clusterOf(15_000, [line("x")]);
  const t = clusterOf(20_000, [line("t")]);
  const u = clusterOf(30_000, [line("u")]);
  const wPlace = reaching(5_000, "w", 0);
  const vPlace = reaching(10_000, "v", 0);
  const first = clusterOf(0, [
    pictureBlock({ track: 1, payload: Buffer.concat([Buffer.alloc(8), wPlace, Buffer.alloc(8), vPlace, Buffer.alloc(8)]) }),
    line("r")
  ]);
  const last = clusterOf(40_000, [pictureBlock({ track: 1, payload: Buffer.concat([Buffer.alloc(8), x, Buffer.alloc(8), t, u]) })]);
  const file = Buffer.concat([first, last]);
  const [vAt, wAt, xAt, tAt, uAt] = [file.indexOf(vPlace), file.indexOf(wPlace), file.indexOf(x), file.indexOf(t), file.indexOf(u)];
  reaching(5_000, "w", tAt - wAt - wPlace.length).copy(file, wAt);
  reaching(10_000, "v", xAt - vAt - vPlace.length).copy(file, vAt);
  const plan = walkPlan(file);
  const progress = {};
  for (const [from, texts] of [[uAt, ["u"]], [tAt, ["t"]], [vAt, ["v", "x"]], [wAt, ["w"]]]) {
    assert.deepEqual((await walkPass(plan, progress, file, [[from, file.length - 1]])).texts, texts);
  }
  const settled = await walkPass(plan, progress, file, [[0, first.length - 1], [first.length + 12, file.length - 1]]);
  assert.deepEqual(settled.withdrawn, [vAt, wAt, tAt, xAt, uAt]);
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

test("the lines of a generated file, their clusters and their times are those it was built with, with Cues and without", async () => {
  const shapes = [
    { unknown: true, junk: true, hidden: true, cues: true },
    { junk: true, hidden: true, cues: true },
    { unknown: true, junk: true, hidden: true },
    { junk: true, gaps: true },
    { unknown: true, gaps: true }
  ];
  for (let seed = 58800; seed < 58900; seed += 1) {
    const random = seeded(seed);
    const shape = shapes[seed % shapes.length];
    const { file, parts, clusters } = generatedFile(random, 1 + Math.floor(random() * 12), shape);
    const plan = walkPlan(file, shape.cues
      ? { cuesState: "complete", entryPoints: clusters.filter(() => random() < 0.6).map(({ at, seconds }) => ({ at, seconds })) }
      : {});
    const pieces = shuffled(shape.gaps ? elementPieces(parts) : piecesOf(file, 24 + Math.floor(random() * 80)), random);
    const walked = await walkArrivals(plan, file, pieces, { say: placed, portionBytes: 64 + Math.floor(random() * 192) });
    assert.deepEqual(walked, {
      texts: clusters.map(({ at, seconds, text }) =>
        placed({ payload: text, source: at, startSeconds: seconds, endSeconds: seconds + 500 * 0.001 })).sort(),
      covered: clusters.length,
      indexed: clusters.length
    }, `seed ${seed}`);
  }
});

// Fields that are no integer: past the cluster, or longer than eight bytes (torrent-tv/meta#582).

/** What `read` answers for the file `around` puts about each invalid form of an integer field, by the form's name. */
async function readEach(id, payload, around, read) {
  const answers = {};
  for (const [name, field] of Object.entries(invalidIntegers(id, payload))) {
    answers[name] = await read(around(field));
  }
  return answers;
}
const forEach = (answer) => ({ "one byte past its parent": answer, "past the bytes there are": answer, "nine bytes": answer });

/** A cluster of `children` as they are. */
const clusterHolding = (...children) => element(ID.CLUSTER, Buffer.concat(children));
const GAP = Buffer.alloc(16);

test("a cluster whose Timestamp is no integer is unreadable, and the clusters around it are read", async () => {
  const around = (field) => Buffer.concat([clusterOf(0, [line("a")]), clusterHolding(line("b"), field), clusterOf(20_000, [line("c")])]);
  assert.deepEqual(await readEach(ID.TIMESTAMP, Buffer.from([1]), around, async (file) => {
    const { texts, covered, indexed, stats } = await walkPass(walkPlan(file, { cuesState: "complete" }), {}, file, whole(file));
    return { texts, covered, indexed, unreadable: stats.unreadable };
  }), forEach({ texts: ["a", "c"], covered: 2, indexed: 3, unreadable: 1 }));
});

test("a candidate whose Timestamp is no integer is refused", async () => {
  const around = (field) => Buffer.concat([GAP, clusterHolding(line("b"), field)]);
  assert.deepEqual(await readEach(ID.TIMESTAMP, Buffer.from([1]), around, async (file) => {
    const { texts, stats } = await walkPass(walkPlan(file), {}, file, whole(file));
    return { texts, refused: stats.rejectedCandidates };
  }), forEach({ texts: [], refused: 1 }));
});

test("a cluster found by the search is not refused for the time of a neighbour whose Timestamp is no integer", async () => {
  // Whatever is read of the first one's Timestamp is later than the second one's.
  const around = (field) => Buffer.concat([clusterHolding(field), GAP, clusterOf(20_000, [line("found")])]);
  assert.deepEqual(await readEach(ID.TIMESTAMP, Buffer.from([0xff, 0xff, 0xff]), around, async (file) => {
    const { texts, stats } = await walkPass(walkPlan(file), {}, file, whole(file));
    return { texts, refused: stats.rejectedCandidates };
  }), forEach({ texts: ["found"], refused: 0 }));
});

test("a cluster whose Timestamp is no integer is not taken for the one a viewer stands in", async () => {
  const around = (field) => Buffer.concat([clusterHolding(field), clusterOf(10_000, [line("a")])]);
  assert.deepEqual(await readEach(ID.TIMESTAMP, Buffer.from([1]), around, async (file) => {
    const { texts, more } = await walkPass(walkPlan(file, { cuesState: "complete" }), {}, file, whole(file), { wantedSeconds: [5] });
    return { texts, more };
  }), forEach({ texts: ["a"], more: false }));
});

test("a line whose BlockDuration is no integer is given without an end", async () => {
  const block = element(ID.BLOCK, Buffer.concat([Buffer.from([0x82, 0, 0, 0]), Buffer.from("text")]));
  const around = (field) => clusterOf(3000, [element(ID.BLOCK_GROUP, Buffer.concat([block, field])), line("next")]);
  assert.deepEqual(await readEach(ID.BLOCK_DURATION, Buffer.from([1]), around, async (file) => {
    const { blocks } = await walkPass(walkPlan(file, { cuesState: "complete" }), {}, file, whole(file));
    return blocks.map(({ payload, startSeconds, endSeconds }) => [payload.toString(), startSeconds, endSeconds]);
  }), forEach([["text", 3, null], ["next", 3, 3.5]]));
});

test("a PrevSize that is no integer does not refuse a candidate with no known cluster right before it", async () => {
  const prevSize = invalidIntegers(0xab, Buffer.from([1]))["nine bytes"];
  const file = Buffer.concat([GAP, clusterHolding(uintElement(ID.TIMESTAMP, 1000), prevSize, line("found"))]);
  assert.deepEqual((await walkPass(walkPlan(file), {}, file, whole(file))).texts, ["found"]);
});

test("a cluster's Timestamp takes the time of the bytes it has, not of the size it states", async () => {
  await assertLinear(1, async (stated) => {
    const file = clusterHolding(elementStating(ID.TIMESTAMP, stated, Buffer.from([1])));
    return freshWalk(file, walkPlan(file, { cuesState: "complete" }), stated === 1 ? 1 : 0);
  }, { large: 2 ** 28 });
});

/**
 * `count` clusters over one another: each begins inside a Void that is a child of the one before, so what stands behind
 * the last one's header is behind every other one's too.
 *
 * @param {number} count
 * @param {(toEnd: number, place: number) => Buffer} headOf - The header of the cluster at `place`, always as long:
 *   `toEnd` is the number of bytes from behind it to the end of `tail`.
 * @param {{ own?: (place: number) => Buffer, tail: Buffer, before?: Buffer }} parts - `own`: the children between one's
 *   header and the next one's; `tail`: what stands behind the last one's; `before`: what stands before the first.
 * @returns {{ file: Buffer, starts: number[] }}
 */
function overlapping(count, headOf, { own = () => Buffer.alloc(0), tail, before = Buffer.alloc(0) }) {
  const parts = [tail];
  const fromEnd = [];
  let toEnd = tail.length;
  for (let place = count - 1; place >= 0; place -= 1) {
    const children = own(place);
    toEnd += children.length;
    const head = headOf(toEnd, place);
    toEnd += head.length;
    fromEnd.push(toEnd);
    parts.push(children, head);
    if (place > 0) {
      parts.push(Buffer.from([ID.VOID, 0x80 | head.length]));
      toEnd += 2;
    }
  }
  const file = Buffer.concat([before, ...parts.reverse()]);
  return { file, starts: fromEnd.reverse().map((distance) => file.length - distance) };
}

const NOTHING = Buffer.alloc(0);
const statedHead = (size) => elementStating(ID.CLUSTER, size, NOTHING);
const unknownHead = () => Buffer.concat([idBytes(ID.CLUSTER), Buffer.from([0xff])]);
const voidOf = (length) => element(ID.VOID, Buffer.alloc(length));
/** An element that no cluster holds. */
const STRANGER = element(0x4444, Buffer.alloc(4));

/** Clusters over one another that are none, by what is wrong with them: section 7 of the design. */
const REFUSED_SHAPES = {
  "with no Timestamp": (count) => overlapping(count, statedHead, { tail: voidOf(4), before: GAP }),
  "with a child at the end that no cluster holds": (count) =>
    overlapping(count, statedHead, { tail: Buffer.concat([uintElement(ID.TIMESTAMP, 1), STRANGER]), before: GAP }),
  "that each end beside another child": (count) => {
    const child = voidOf(1);
    return overlapping(count, (toEnd, place) => statedHead(toEnd - (count - 1 - place) * child.length - 1),
      { tail: Buffer.concat(Array.from({ length: count }, () => child)), before: GAP });
  },
  "of unknown size up to a byte that is not here": (count) =>
    ({ ...overlapping(count, unknownHead, { tail: voidOf(32), before: GAP }), missing: 32 }),
  "with a BlockGroup that holds no Block": (count) =>
    overlapping(count, (toEnd) => Buffer.concat([statedHead(toEnd + 9), elementStating(ID.BLOCK_GROUP, toEnd, NOTHING)]),
      { tail: voidOf(4), before: GAP })
};

for (const [name, shapeOf] of Object.entries(REFUSED_SHAPES)) {
  test(`sixteen times as many candidates over one another ${name} take less than 64 times as long to check`, async () => {
    await assertLinear(125, async (count) => {
      const { file, missing = 0 } = shapeOf(count);
      return freshWalk(file, walkPlan(file), 0, [[0, file.length - 1 - missing]]);
    });
  });
}

test("candidates whose next children lie further than a portion away do not have the bytes between read for each of them", async () => {
  const portionBytes = 65_536;
  for (const count of [250, 4000]) {
    const tail = Buffer.concat([uintElement(ID.TIMESTAMP, 1), STRANGER]);
    const away = Buffer.alloc(3 * portionBytes);
    const units = Array.from({ length: count }, (_, place) => {
      // A cluster's header and a Void's, twelve and nine bytes; the Void reaches the tail.
      const toTail = (count - 1 - place) * 21 + away.length;
      return Buffer.concat([statedHead(9 + toTail + tail.length), elementStating(ID.VOID, toTail, NOTHING)]);
    });
    const file = Buffer.concat([GAP, ...units, away, tail]);
    const reads = [];
    assert.equal((await walkPass(walkPlan(file), {}, file, whole(file), { portionBytes, reads })).covered, 0);
    assert.ok(bytesRead(reads) < 2 * file.length, `${count} candidates: ${bytesRead(reads)} bytes read of a file of ${file.length}`);
  }
});

test("sixteen times as many candidates over one another whose CRC-32 is wrong have less than 64 times the bytes read", async () => {
  await assertLinearReads(125, async (count) => {
    const checked = Buffer.concat([element(ID.CRC32, Buffer.alloc(4), { sizeWidth: 1 }), uintElement(ID.TIMESTAMP, 1)]);
    // The Void of each reaches the end of the file, so what its CRC-32 covers is the only thing read there.
    const length = 12 + checked.length + 9;
    const file = Buffer.concat([GAP, ...Array.from({ length: count }, (_, place) => {
      const behind = (count - 1 - place) * length;
      return Buffer.concat([statedHead(length - 12 + behind), checked, elementStating(ID.VOID, behind, NOTHING)]);
    })]);
    const reads = [];
    assert.equal((await walkPass(walkPlan(file), {}, file, whole(file), { portionBytes: 256, reads })).covered, 0);
    return bytesRead(reads);
  });
});

/** `count` candidates over one another, none of them a cluster, and a sound cluster in the bytes that each of them reads over. */
const overSound = (count) => overlapping(count, statedHead, {
  tail: Buffer.concat([element(ID.VOID, clusterOf(1000, [line("sound")])), voidOf(4)]), before: GAP
}).file;

test("a candidate behind 64 refused ones that read over it waits for the next pass and is not refused", async () => {
  const file = overSound(65);
  const plan = walkPlan(file);
  const progress = {};
  const passes = [];
  for (let number = 0; number < 3; number += 1) {
    const { texts, covered, stats } = await walkPass(plan, progress, file, whole(file));
    passes.push({ texts, covered, refused: stats.rejectedCandidates, waiting: stats.pendingCandidates });
  }
  assert.deepEqual(passes, [
    { texts: [], covered: 0, refused: 64, waiting: 2 },
    { texts: ["sound"], covered: 1, refused: 65, waiting: 0 },
    { texts: [], covered: 1, refused: 65, waiting: 0 }
  ]);
});

test("a candidate that 63 refused ones read over is read in the same pass", async () => {
  const file = overSound(63);
  const { texts, stats } = await walkPass(walkPlan(file), {}, file, whole(file));
  assert.deepEqual([texts, stats.rejectedCandidates, stats.pendingCandidates], [["sound"], 63, 0]);
});

test("refused candidates that end before another one do not make it wait", async () => {
  const pile = overlapping(64, statedHead, { tail: voidOf(4), before: GAP }).file;
  const file = Buffer.concat([pile, pile, GAP, clusterOf(1000, [line("sound")])]);
  const { texts, stats } = await walkPass(walkPlan(file), {}, file, whole(file));
  assert.deepEqual([texts, stats.rejectedCandidates, stats.pendingCandidates], [["sound"], 128, 0]);
});

test("candidates that still wait for bytes do not make a cluster before them wait", async () => {
  const sound = clusterOf(1000, [line("sound")]);
  const pile = overlapping(64, unknownHead, { tail: Buffer.concat([voidOf(16), voidOf(32)]), before: GAP }).file;
  const file = Buffer.concat([GAP, sound, pile]);
  const plan = walkPlan(file);
  const progress = {};
  const upTo = file.length - 33;
  const first = await walkPass(plan, progress, file, [[GAP.length + sound.length, upTo]]);
  assert.deepEqual([first.texts, first.stats.pendingCandidates], [[], 64]);
  const second = await walkPass(plan, progress, file, [[0, upTo]]);
  assert.deepEqual([second.texts, second.stats.pendingCandidates], [["sound"], 64]);
});

/** `count` clusters of unknown size over one another, each sound up to the end of the file: they share its one line. */
const unknownOverLine = (count) =>
  overlapping(count, unknownHead, { tail: Buffer.concat([uintElement(ID.TIMESTAMP, 1000), line("shared")]), before: GAP }).file;

test("sixteen times as many sound candidates of unknown size over one another take less than 64 times as long to check", async () => {
  await assertLinear(125, async (count) => {
    const file = unknownOverLine(count);
    return freshWalk(file, walkPlan(file), 1);
  });
});

test("a candidate behind 64 accepted ones of unknown size waits for the next pass, and their line is given once", async () => {
  const file = unknownOverLine(65);
  const plan = walkPlan(file);
  const progress = {};
  const passes = [];
  for (let number = 0; number < 2; number += 1) {
    const { texts, covered, indexed, stats } = await walkPass(plan, progress, file, whole(file));
    passes.push({ texts, covered, indexed, found: stats.fromSearch, waiting: stats.pendingCandidates });
  }
  assert.deepEqual(passes, [
    { texts: ["shared"], covered: 1, indexed: 64, found: 1, waiting: 1 },
    { texts: [], covered: 1, indexed: 64, found: 1, waiting: 0 }
  ]);
});

test("a candidate that begins where 64 accepted ones of unknown size end is read in the same pass", async () => {
  const file = Buffer.concat([unknownOverLine(64), clusterOf(2000, [line("next")])]);
  const { texts, stats } = await walkPass(walkPlan(file), {}, file, whole(file));
  assert.deepEqual([texts, stats.pendingCandidates], [["shared", "next"], 0]);
});

// Clusters named by the Cues over one another: section 8 of the design.

const sharedLine = line("shared 0");
/** The headers of `count` clusters over one another whose shared children are as many lines, by where the clusters end. */
const SHARED_SHAPES = {
  "that end together": () => statedHead,
  "that each end before the one around it": () => (toEnd, place) => statedHead(toEnd - place * sharedLine.length),
  "that each end after the one around it": (count) => (toEnd, place) => statedHead(toEnd - (count - 1 - place) * sharedLine.length),
  "of unknown size": () => unknownHead
};

/** The plan of a file whose Cues name every one of `starts`. */
const namedPlan = (file, starts) => walkPlan(file, { cuesState: "complete", entryPoints: starts.map((at) => ({ at })) });

for (const name of ["that end together", "that each end before the one around it", "of unknown size"]) {
  test(`sixteen times as many clusters over one another ${name} take less than 64 times as long to read`, async () => {
    await assertLinear(60, async (count) => {
      const { file, starts } = overlapping(count, SHARED_SHAPES[name](count), {
        own: (place) => uintElement(ID.TIMESTAMP, 1000 + place), tail: Buffer.concat(Array.from({ length: count }, () => sharedLine))
      });
      return freshWalk(file, namedPlan(file, starts), count);
    });
  });
}

for (const [name, headsFor] of Object.entries(SHARED_SHAPES)) {
  test(`clusters over one another ${name} give each line once, of the latest cluster around it`, async () => {
    const count = 5;
    const { file, starts } = overlapping(count, headsFor(count), {
      own: (place) => Buffer.concat([uintElement(ID.TIMESTAMP, 1000 * (place + 1)), line(`own ${place}`)]),
      tail: Buffer.concat(Array.from({ length: count }, (_, place) => line(`shared ${place}`)))
    });
    // In whatever order the starts come to be known.
    const { blocks, covered, indexed } = await walkPass(namedPlan(file, [...starts].reverse()), {}, file, whole(file));
    // The innermost of clusters that end one before another ends after the first shared line, and the walk of those
    // around it has ended where it begins.
    const shared = name === "that each end before the one around it" ? 1 : count;
    const last = count - 1;
    assert.deepEqual(blocks.map(({ payload, source, startSeconds }) => [payload.toString(), source, startSeconds]).sort(), [
      ...starts.map((at, place) => [`own ${place}`, at, place + 1]),
      ...Array.from({ length: shared }, (_, place) => [`shared ${place}`, starts[last], count])
    ]);
    assert.deepEqual([covered, indexed], [count, count]);
  });
}

test("a line that an inner cluster gave in one pass is not given again by the one around it in the next", async () => {
  const { file, starts } = overlapping(2, statedHead, {
    own: (place) => Buffer.concat([uintElement(ID.TIMESTAMP, 1000 * (place + 1)), line(`own ${place}`)]), tail: line("shared")
  });
  const plan = namedPlan(file, starts);
  const progress = {};
  assert.deepEqual((await walkPass(plan, progress, file, [[starts[1], file.length - 1]])).texts, ["own 1", "shared"]);
  assert.deepEqual((await walkPass(plan, progress, file, whole(file))).texts, ["own 0"]);
});

test("clusters of unknown size over one another get neither an end nor a next cluster from one that begins inside them", async () => {
  const { file, starts } = overlapping(3, unknownHead, { own: (place) => uintElement(ID.TIMESTAMP, 1000 * place), tail: line("shared") });
  const progress = {};
  const { covered, indexed } = await walkPass(namedPlan(file, starts), progress, file, whole(file));
  assert.deepEqual([covered, indexed, [...progress.matroska.starts.keys()]], [3, 3, starts]);
  assert.deepEqual(starts.map((at) => progress.matroska.starts.get(at).end), [null, null, file.length]);
});

test("a cluster that is itself a child of another is stepped over, and the lines behind it are read", async () => {
  const inner = clusterOf(5000, [line("inner")]);
  const file = clusterOf(0, [line("before"), inner, line("after")]);
  const { blocks } = await walkPass(namedPlan(file, [file.indexOf(inner)]), {}, file, whole(file));
  assert.deepEqual(blocks.map(({ payload, startSeconds }) => [payload.toString(), startSeconds]).sort(),
    [["after", 0], ["before", 0], ["inner", 5]]);
});

test("a cluster that the Cues name inside a picture leaves every line of the cluster around it", async () => {
  const inner = clusterOf(5000, [line("inner")]);
  const picture = pictureBlock({ track: 1, payload: Buffer.concat([Buffer.alloc(8), inner, Buffer.alloc(8)]) });
  const file = Buffer.concat([clusterOf(0, [line("before"), picture, line("after")]), clusterOf(10_000, [line("next")])]);
  const { texts } = await walkPass(namedPlan(file, [file.indexOf(inner)]), {}, file, whole(file));
  assert.deepEqual(texts.sort(), ["after", "before", "inner", "next"]);
});

test("a line whose block holds the start of a cluster that the Cues name is not given, and those around it are", async () => {
  const inner = clusterOf(5000, [line("inner")]);
  const heldBy = {
    SimpleBlock: element(ID.SIMPLE_BLOCK, Buffer.concat([Buffer.from([0x82, 0, 0, 0]), inner])),
    BlockGroup: element(ID.BLOCK_GROUP, element(ID.BLOCK, Buffer.concat([Buffer.from([0x82, 0, 0, 0]), inner, Buffer.alloc(8)])))
  };
  for (const [name, block] of Object.entries(heldBy)) {
    const file = clusterOf(0, [line("before"), block, line("after")]);
    const { texts } = await walkPass(namedPlan(file, [file.indexOf(inner)]), {}, file, whole(file));
    assert.deepEqual(texts.sort(), ["after", "before", "inner"], name);
  }
});

test("sixteen times as many blocks that each hold the clusters behind them have less than 64 times the bytes read", async () => {
  await assertLinearReads(60, async (count) => {
    const parts = [line("last")];
    const fromEnd = [];
    let toEnd = parts[0].length;
    for (let place = 0; place < count; place += 1) {
      const block = elementStating(ID.SIMPLE_BLOCK, toEnd + 4, Buffer.from([0x82, 0, 0, 0]));
      const children = Buffer.concat([uintElement(ID.TIMESTAMP, 1000), block]);
      const head = statedHead(children.length + toEnd);
      parts.push(children, head);
      toEnd += children.length + head.length;
      fromEnd.push(toEnd);
    }
    const file = Buffer.concat(parts.reverse());
    const reads = [];
    const { texts, covered } = await walkPass(namedPlan(file, fromEnd.map((distance) => file.length - distance)), {}, file, whole(file), { reads });
    assert.deepEqual([texts.map((text) => text.length), covered], [[line("last").length], count], "the last block holds no cluster");
    return bytesRead(reads);
  });
});

test("clusters over one another are counted as read up to where the latest one begins to have the children", async () => {
  const { file, starts } = overlapping(3, statedHead, { own: () => uintElement(ID.TIMESTAMP, 1000), tail: line("shared") });
  const { stats } = await walkPass(namedPlan(file, starts), {}, file, whole(file));
  // The Void of each earlier one holds the header of the next, which is counted with both.
  assert.equal(stats.bytesWalked, file.length + 2 * statedHead(0).length);
  assert.equal(stats.fromSearch, 0);
});

// Clusters that only the search leads to, over one another: section 8 of the design.

/**
 * `count` clusters that the search finds, each with a cluster of unknown size behind it that nothing checks. The next
 * two stand in a Void of that one, so `count` lines at the end are children of every cluster of unknown size.
 */
function searchedOverLines(count) {
  const found = clusterOf(1000, [line("found")]);
  return overlapping(count, () => Buffer.concat([found, unknownHead()]), {
    own: () => uintElement(ID.TIMESTAMP, 1000), tail: Buffer.concat(Array.from({ length: count }, () => sharedLine)), before: GAP
  });
}

test("sixteen times as many searched clusters, each among the children of the one before, take less than 64 times as long", async () => {
  await assertLinear(60, async (count) => {
    const { file } = searchedOverLines(count);
    const plan = walkPlan(file);
    const held = heldOver(file, whole(file), { portionBytes: 4096 });
    return async () => async () => {
      const progress = {};
      await walkHeldClusters({ plan, progress, held });
      const { covered, stats } = await walkHeldClusters({ plan, progress, held });
      // The first two are read, the one found and the one of unknown size that holds every other; the rest are none.
      assert.deepEqual([covered, stats.unreadable], [2, 2 * count - 1]);
    };
  });
});

test("searched clusters among the children of the one before are passed over, and each line is given once", async () => {
  const count = 5;
  const { file, starts } = searchedOverLines(count);
  const plan = walkPlan(file);
  const progress = {};
  const { sources, texts, covered, indexed, stats } = await walkPass(plan, progress, file, whole(file));
  const holder = starts[0] + clusterOf(1000, [line("found")]).length;
  assert.deepEqual(texts, ["found", ...Array.from({ length: count }, () => "shared 0")]);
  assert.deepEqual(sources, [starts[0], ...Array.from({ length: count }, () => holder)]);
  // The first cluster stands where the plan says and is none. Those passed over are not settled in this pass.
  assert.deepEqual([covered, indexed, stats.fromSearch, stats.unreadable], [2, 2 * count, 2, 1]);
  const next = await walkPass(plan, progress, file, whole(file));
  // Their walks end at once, among the children read by then.
  assert.deepEqual([next.texts, next.covered, next.stats.unreadable], [[], 2, 2 * (count - 1) + 1]);
});

test("a searched cluster passed over inside another is read once the file itself leads to it", async () => {
  const text = (name) => [line(name)];
  const second = clusterOf(10_000, text("second"));
  const third = clusterOf(20_000, text("third"));
  // In the picture of the first cluster stands one of unknown size, whose Void reaches the third.
  const last = line("first");
  const inPicture = Buffer.concat([unknownHead(), clusterData({ ticks: 5000, blocks: text("false") }),
    elementStating(ID.VOID, 8 + last.length + second.length, Buffer.alloc(8))]);
  const first = clusterOf(0, [pictureBlock({ track: 1, payload: Buffer.concat([Buffer.alloc(8), inPicture]) }), last]);
  const file = Buffer.concat([first, second, third]);
  const plan = walkPlan(file);
  const progress = {};
  const behind = [[12, file.length - 1]];
  const before = { covered: 2, indexed: 3, withdrawn: [], more: false };
  assert.deepEqual([said(await walkPass(plan, progress, file, behind)), said(await walkPass(plan, progress, file, behind))], [
    { ...before, texts: ["false", "third"], stats: { ...COUNTERS, fromSearch: 2 } },
    { ...before, texts: [], stats: { ...COUNTERS, fromSearch: 2, unreadable: 1 } }
  ]);
  const after = said(await walkPass(plan, progress, file, whole(file)));
  assert.deepEqual(after, {
    texts: ["first", "second"], covered: 3, indexed: 3, withdrawn: [file.indexOf(inPicture)], more: false,
    stats: { ...COUNTERS, fromSearch: 2, contradictions: 1 }
  });
});

test("a searched cluster inside the last child of the one before is passed over", async () => {
  const inLast = element(ID.VOID, Buffer.concat([clusterOf(3000, [line("inside")]), Buffer.alloc(8)]));
  const holder = Buffer.concat([unknownHead(), clusterData({ ticks: 2000, blocks: [line("holder")] }), inLast]);
  const file = Buffer.concat([GAP, clusterOf(1000, [line("found")]), holder]);
  const { texts, covered, indexed } = await walkPass(walkPlan(file), {}, file, whole(file));
  assert.deepEqual([texts, covered, indexed], [["found", "holder"], 2, 3]);
});

/** The headers of clusters over one another that the search accepts, by what they say of their size. */
const SEARCHED_SHAPES = { "of unknown size": unknownHead, "of a stated size": statedHead };
/** `headOf` with a Timestamp behind it, which the Void of the cluster around it holds as well. */
const timed = (headOf) => (toEnd, place) => {
  const time = uintElement(ID.TIMESTAMP, 1000 + place);
  return Buffer.concat([headOf(toEnd + time.length), time]);
};

/** What each pass gives while the clusters of `file` arrive one by one, the last one first. */
async function arrivingBackwards({ file, starts }) {
  const plan = walkPlan(file);
  const progress = {};
  const passes = [];
  for (const from of [...starts].reverse()) {
    passes.push(await walkPass(plan, progress, file, [[from, file.length - 1]]));
  }
  return { passes, progress };
}

for (const [name, headOf] of Object.entries(SEARCHED_SHAPES)) {
  test(`searched clusters ${name} around one line give it once when they arrive from the end backwards`, async () => {
    const given = {};
    for (const count of [2, 10, 40]) {
      // With one Timestamp beside the line for all of them, and with one for each.
      const shared = overlapping(count, headOf, { tail: Buffer.concat([uintElement(ID.TIMESTAMP, 1000), line("shared")]), before: GAP });
      const own = overlapping(count, timed(headOf), { tail: line("shared"), before: GAP });
      given[count] = [];
      for (const built of [shared, own]) {
        const { passes } = await arrivingBackwards(built);
        assert.deepEqual(passes.flatMap(({ withdrawn }) => withdrawn), []);
        given[count].push(passes.flatMap(({ texts }) => texts).length);
      }
    }
    assert.deepEqual(given, { 2: [1, 1], 10: [1, 1], 40: [1, 1] });
  });

  test(`a searched cluster ${name} keeps its lines before the children of one that was read before it arrived`, async () => {
    const built = overlapping(2, timed(headOf), { own: (place) => (place === 0 ? line("own") : NOTHING), tail: line("shared"), before: GAP });
    const { passes, progress } = await arrivingBackwards(built);
    assert.deepEqual(passes.map(({ texts, covered, stats }) => [texts, covered, stats.unreadable]), [[["shared"], 1, 0], [["own"], 2, 0]]);
    assert.equal(progress.matroska.starts.get(built.starts[0]).end, headOf === unknownHead ? null : built.file.length);
  });
}

test("a searched cluster already read is not counted as unreadable when one around it is found later", async () => {
  const { passes } = await arrivingBackwards(overlapping(2, timed(unknownHead), { tail: line("shared"), before: GAP }));
  assert.deepEqual(passes.map(({ covered, stats }) => [covered, stats.unreadable]), [[1, 0], [2, 0]]);
});

/**
 * A first cluster, bytes that are no element, and a sound cluster with the line `kept`. In the picture of the first
 * stands one that is none and reaches into the picture of the sound one, to `inner`: another that is none and has the
 * line too.
 *
 * @param {{ inner?: Buffer, soundOf?: (picture: Buffer) => Buffer }} [parts]
 */
function withdrawnReaderFile({ inner = timed(unknownHead)(0, 2000), soundOf = (picture) => clusterOf(2000, [picture, line("kept")]) } = {}) {
  const picture = pictureBlock({ track: 1, payload: Buffer.concat([Buffer.alloc(8), inner]) });
  const sound = soundOf(picture);
  const time = uintElement(ID.TIMESTAMP, 1000);
  const last = line("first");
  // From behind the head of the Void to the inner one: the first cluster's last line, the gap, the sound one's beginning.
  const reach = last.length + GAP.length + sound.indexOf(inner);
  const outer = Buffer.concat([statedHead(time.length + 9 + reach), time, elementStating(ID.VOID, reach, NOTHING)]);
  const first = clusterOf(0, [pictureBlock({ track: 1, payload: outer }), last]);
  const file = Buffer.concat([first, GAP, sound]);
  return { file, outerAt: file.indexOf(outer), innerAt: file.indexOf(inner), soundAt: first.length + GAP.length };
}

test("a line whose cluster is withdrawn is given by the one around it that is found after that", async () => {
  const { file, outerAt, innerAt, soundAt } = withdrawnReaderFile();
  const plan = walkPlan(file);
  const progress = {};
  const passes = [];
  for (const from of [12, 0, 0]) {
    const { texts, sources, withdrawn } = await walkPass(plan, progress, file, [[from, file.length - 1]]);
    passes.push({ texts, sources, withdrawn });
  }
  assert.deepEqual(passes, [
    { texts: ["kept"], sources: [innerAt], withdrawn: [] },
    { texts: ["first"], sources: [0], withdrawn: [outerAt, innerAt] },
    { texts: ["kept"], sources: [soundAt], withdrawn: [] }
  ]);
});

/** A sound cluster that the inner one, read first, cuts: behind a line of its own, or before its Timestamp. */
const CUT_SHAPES = {
  "after a line": { own: ["before"], parts: { soundOf: (picture) => clusterOf(2000, [line("before"), picture, line("kept")]) } },
  "before its Timestamp": { own: [], parts: {
    inner: unknownHead(), soundOf: (picture) => clusterHolding(picture, uintElement(ID.TIMESTAMP, 2000), line("kept"))
  } }
};

/** The lines held after each arrival, given as all the ranges here by then, and every cluster taken back, in the file's order. */
async function heldAfterArrivals(file, arrivals) {
  const plan = walkPlan(file);
  const progress = {};
  const withdrawn = [];
  const after = [];
  let held = [];
  for (const ranges of arrivals) {
    const pass = await walkPass(plan, progress, file, ranges);
    withdrawn.push(...pass.withdrawn);
    held = [...held.filter(({ source }) => !pass.withdrawn.includes(source)), ...pass.blocks];
    after.push(held.map(({ payload, source }) => `${payload} of ${source}`).sort());
  }
  return { after, withdrawn: withdrawn.sort((left, right) => left - right) };
}

/** The same for the bytes from each of `places` on. */
const heldAfterEach = (file, places) => heldAfterArrivals(file, places.map((from) => [[from, file.length - 1]]));

/** Fails where a line is held twice after any arrival. */
function assertHeldOnce(after) {
  for (const held of after) {
    const texts = held.map((one) => one.split(" ")[0]);
    assert.deepEqual(texts, [...new Set(texts)], "no line is held twice at any time");
  }
}

for (const [name, { own, parts }] of Object.entries(CUT_SHAPES)) {
  test(`a sound cluster cut ${name} by one read before it gives its lines once that one is withdrawn`, async () => {
    const { file, outerAt, innerAt, soundAt } = withdrawnReaderFile(parts);
    // The inner one arrives first, then the sound one, the one that leads to the inner one, and the first cluster.
    const { after, withdrawn } = await heldAfterEach(file, [innerAt, soundAt, outerAt, 0, 0, 0]);
    const ownLines = own.map((text) => `${text} of ${soundAt}`);
    const settled = [...ownLines, "first of 0", `kept of ${soundAt}`];
    assert.deepEqual([after[0], after[1], after[2], after.at(-2), after.at(-1)], [
      [`kept of ${innerAt}`], [...ownLines, `kept of ${innerAt}`], [...ownLines, `kept of ${innerAt}`], settled, settled
    ]);
    // One that was unreadable gave nothing to take back.
    assert.deepEqual(withdrawn, [outerAt, ...(own.length > 0 ? [soundAt] : []), innerAt]);
  });
}

/** A picture whose payload ends with `bytes`. */
const pictureHolding = (...bytes) => pictureBlock({ track: 1, payload: Buffer.concat([Buffer.alloc(8), ...bytes]) });
/** The header of a cluster of unknown size at `ticks`, its Timestamp included. */
const headAt = (ticks) => timed(unknownHead)(0, ticks - 1000);

/**
 * A cluster of a stated size whose size field ends with the header of a Void that holds its Timestamp, so that another
 * cluster can have a child that begins inside this one's header: `childAt` bytes from its beginning.
 */
const VOID_IN_HEADER = (() => {
  const time = uintElement(ID.TIMESTAMP, 5000);
  const size = (ID.VOID << 8) | 0x80 | time.length;
  const head = Buffer.concat([idBytes(ID.CLUSTER), Buffer.from([0x20, ID.VOID, 0x80 | time.length]), time]);
  return { head, childAt: 5, filledAfter: (text) => Buffer.concat([line(text), voidOf(size - time.length - line(text).length - 5)]) };
})();
/** `bytes`, which end with `inner`, behind the header of a Void that reaches the child in the header of `inner`. */
const voidUpToChild = (bytes, inner) =>
  Buffer.concat([elementStating(ID.VOID, bytes.length - inner.length + VOID_IN_HEADER.childAt, NOTHING), bytes]);

/**
 * Files in which a cluster is withdrawn that is one of several over one another. `other` is the one beside the withdrawn
 * and the sound one, `arrive` the order in which they do, `settled` the cluster each line is of in the end, and `back`
 * those that are taken back beside the withdrawn two.
 */
const REOPENED_SHAPES = {
  "the one cut by a cluster that is read again is read again too": (() => {
    const other = headAt(4000);
    return { other, inner: headAt(5000), arrive: ["inner", "other", "sound"], back: ["sound", "other"],
      soundOf: (picture) => clusterOf(2000, [line("a"), pictureHolding(other), line("b"), picture, line("kept")]),
      settled: { a: "sound", b: "sound", kept: "sound" } };
  })(),
  "two cut at one place are both read again": (() => {
    // The line of the other one stands in a picture of the sound one: with that one read again, it is none.
    const other = headAt(4000);
    return { other, inner: headAt(5000), arrive: ["inner", "other", "sound"], back: ["sound", "other"],
      soundOf: (picture) => clusterOf(2000, [line("a"), pictureHolding(other, line("b"), picture), line("kept")]),
      settled: { a: "sound", kept: "sound" } };
  })(),
  "one cut where the withdrawn one ends, by another that stays, is left as it is": (() => {
    const other = headAt(6000);
    return { other, inner: clusterOf(5000, [line("gone"), pictureHolding(other)]), arrive: ["other", "inner", "sound"], back: [],
      soundOf: (picture) => clusterOf(2000, [line("a"), picture, line("kept")]),
      settled: { a: "sound", kept: "other" } };
  })(),
  "one cut only by a cluster that is read again is read again too": (() => {
    const other = headAt(4000);
    const inner = VOID_IN_HEADER.head;
    return { other, inner, arrive: ["inner", "other", "sound"], back: ["sound", "other"],
      soundOf: (picture) => clusterOf(2000, [line("a"), voidUpToChild(Buffer.concat([other, line("b"), picture]), inner), VOID_IN_HEADER.filledAfter("kept")]),
      settled: { a: "sound", kept: "sound" } };
  })(),
  "one cut in its header, by another that stays, is left as it is": (() => {
    const other = headAt(4000);
    const { head } = VOID_IN_HEADER;
    const inner = Buffer.concat([head, VOID_IN_HEADER.filledAfter("gone")]);
    return { other, inner, arrive: ["inner", "other", "sound"], back: [],
      soundOf: (picture) => clusterOf(2000, [line("a"), voidUpToChild(Buffer.concat([other, line("b"), picture]), inner), line("kept")]),
      settled: { a: "sound", b: "other", kept: "other" } };
  })(),
  "of two cut at two places only the one cut inside it is read again": (() => {
    // The other one lies in the picture that the walk of the sound one is cut behind. That hides nothing, so the lines
    // of the other one are given again.
    const stays = headAt(6000);
    const other = headAt(4000);
    const inner = headAt(5000);
    const stated = (rest) => Buffer.concat([statedHead(inner.length - 5 + rest.length), inner.subarray(5), rest]);
    const rest = Buffer.concat([line("gone"), pictureHolding(stays)]);
    const whole = stated(rest);
    return { stays, other, inner: whole.subarray(0, whole.length - rest.length), arrive: ["stays", "inner", "other", "sound"], back: ["other"],
      soundOf: (picture) => clusterOf(2000, [line("a"), pictureHolding(other, line("m"), picture, rest), line("kept")]),
      settled: { a: "sound", gone: "other", m: "other", kept: "stays" } };
  })(),
  "a sound one is read again beside clusters unreadable for another reason": (() => {
    // They are led to by a cluster of their own, behind bytes that are no element, so they are not withdrawn as well.
    const damaged = Array.from({ length: 20 }, () => clusterHolding(uintElement(ID.TIMESTAMP, 9000), Buffer.alloc(8)));
    const other = clusterOf(8000, [line("z")]);
    const kept = line("kept");
    return { other, inner: timed(statedHead)(kept.length, 4000), arrive: ["inner", "sound"], back: ["sound"],
      soundOf: (picture) => Buffer.concat([clusterOf(2000, [line("a"), picture, kept]), GAP, other, ...damaged]),
      settled: { a: "sound", kept: "sound", z: "other" } };
  })()
};

for (const [name, { other, stays, inner, soundOf, arrive, back, settled }] of Object.entries(REOPENED_SHAPES)) {
  test(`when a searched cluster is withdrawn, ${name}`, async () => {
    const { file, outerAt, innerAt, soundAt } = withdrawnReaderFile({ inner, soundOf });
    const places = { inner: innerAt, sound: soundAt, other: file.indexOf(other), stays: stays && file.indexOf(stays) };
    const { after, withdrawn } = await heldAfterEach(file, [...arrive.map((one) => places[one]), outerAt, 0, 0, 0]);
    const lines = [...Object.entries(settled).map(([text, one]) => `${text} of ${places[one]}`), "first of 0"].sort();
    assert.deepEqual([after.at(-2), after.at(-1)], [lines, lines]);
    assertHeldOnce(after);
    assert.deepEqual(withdrawn, [outerAt, innerAt, ...back.map((one) => places[one])].sort((left, right) => left - right));
  });
}

test("a searched cluster gives its lines behind the end of one inside it that was read before it arrived", async () => {
  const inner = clusterOf(2000, [line("inner")]);
  const file = Buffer.concat([GAP, clusterOf(1000, [line("before"), pictureHolding(inner), line("after")])]);
  const { after, withdrawn } = await heldAfterEach(file, [file.indexOf(inner), GAP.length]);
  const innerAt = file.indexOf(inner);
  assert.deepEqual(after, [[`inner of ${innerAt}`], [`after of ${GAP.length}`, `before of ${GAP.length}`, `inner of ${innerAt}`]]);
  assert.deepEqual(withdrawn, []);
});

/**
 * A cluster of unknown size and one inside it that is read before it in one pass, by what the outer one holds: its own
 * line is not here when the pass begins, so its time is not known, and it is read after those whose time is.
 */
const SAME_PASS_SHAPES = {
  "gives a line they share once": { inside: "shared", texts: ["own", "shared"],
    children: [pictureHolding(headAt(3000)), line("shared")] },
  "gives its lines behind the end of the other": { inside: "inner", texts: ["after", "inner", "own"],
    children: [pictureHolding(clusterOf(3000, [line("inner")])), line("after")] }
};

for (const [name, { inside, texts, children }] of Object.entries(SAME_PASS_SHAPES)) {
  test(`a searched cluster whose bytes arrive while a pass reads one inside it ${name}`, async () => {
    const found = clusterOf(1000, [line("found")]);
    const file = Buffer.concat([GAP, found, unknownHead(), uintElement(ID.TIMESTAMP, 2000), line("own"), ...children]);
    const ownAt = file.indexOf(line("own"));
    const missing = [ownAt, ownAt + line("own").length - 1];
    const held = heldOver(file, [[0, missing[0] - 1], [missing[1] + 1, file.length - 1]], { wantedSeconds: [0] });
    const all = heldOver(file, whole(file));
    const { read, isHeld } = held;
    let arrived = false;
    held.isHeld = (start, end) => (arrived ? all : { isHeld }).isHeld(start, end);
    held.read = async (start, end) => {
      const bytes = await (arrived ? all : { read }).read(start, end);
      // They arrive once the line of the inner one is read: the data behind its element's header, five bytes.
      arrived ||= start === file.indexOf(line(inside)) + 5 && end - start + 1 === line(inside).length - 5;
      return bytes;
    };
    const plan = walkPlan(file);
    const progress = {};
    const given = [];
    for (let number = 0; number < 3; number += 1) {
      const { found: blocks } = await walkHeldClusters({ plan, progress, held });
      given.push([...blocks.values()].flat().map(({ payload }) => payload.toString()));
    }
    assert.deepEqual(given.flat().sort(), ["found", ...texts].sort(), JSON.stringify(given));
    assert.ok(given[0].includes("own"), "the outer one is read in the pass its bytes arrive in");
  });
}

/** Sound clusters, each with a line and a picture of zeros, where no element begins. */
const SOUND = Object.fromEntries(["before", "first", "second", "third"].map((name, place) =>
  [name, clusterOf(1000 * (place + 1), [line(name), pictureHolding(Buffer.alloc(32))])]));
/** Where each of them stands in a file, and the lines held once all are read. */
function soundIn(file) {
  const places = Object.fromEntries(Object.entries(SOUND).map(([name, bytes]) => [name, file.indexOf(bytes)]));
  return { places, lines: Object.entries(places).map(([name, at]) => `${name} of ${at}`).sort() };
}
const soundOnly = (held) => held.filter((one) => !one.startsWith("damaged"));

/**
 * Files with a damaged cluster that the first sound one leads to, by what is wrong with it. Behind its first children
 * stands a sound cluster that is not a part of it.
 */
const DAMAGED_SHAPES = {
  "whose block reaches into a later one": [
    unknownHead(), clusterData({ ticks: 1500, blocks: [line("damaged")] }),
    elementStating(ID.SIMPLE_BLOCK, SOUND.first.length + SOUND.second.length - 16, NOTHING), SOUND.first
  ],
  "that has no Timestamp": [unknownHead(), element(ID.VOID, SOUND.first)]
};
const damagedFile = (name) => Buffer.concat([GAP, SOUND.before, ...DAMAGED_SHAPES[name], SOUND.second, SOUND.third]);

for (const name of Object.keys(DAMAGED_SHAPES)) {
  test(`a searched cluster ${name} hides no sound one in the same pass`, async () => {
    const file = damagedFile(name);
    const { after, withdrawn } = await heldAfterArrivals(file, [whole(file), whole(file)]);
    const { lines } = soundIn(file);
    assert.deepEqual([after, withdrawn], [[lines, lines], []]);
  });
}

/** How the damaged cluster arrives beside the sound ones: the ranges here after each arrival. */
const DAMAGED_ARRIVALS = {
  first: { arrivals: ({ first, second, third }, end) => [[[0, first - 1]], [[0, second - 1]], [[0, third - 1]], [[0, end]]] },
  "in parts": { arrivals: ({ first, second }, end) => [[[0, first + 20]], [[0, second + 20]], [[0, end]]] },
  last: { arrivals: ({ before, first }, end) =>
    [[[0, before + SOUND.before.length - 1], [first, end]], [[0, end]]] }
};

for (const [when, { arrivals }] of Object.entries(DAMAGED_ARRIVALS)) {
  test(`a searched cluster whose block reaches into a later one hides no sound one when it arrives ${when}`, async () => {
    const file = damagedFile("whose block reaches into a later one");
    const { places, lines } = soundIn(file);
    const { after, withdrawn } = await heldAfterArrivals(file, [...arrivals(places, file.length - 1), whole(file), whole(file)]);
    assert.deepEqual(after.slice(-3).map(soundOnly), [lines, lines, lines]);
    assertHeldOnce(after);
    assert.deepEqual(withdrawn, []);
  });
}

/** Every way in which `parts` can arrive, one or more at a time. */
function* arrivalsOf(parts) {
  if (parts.length === 0) {
    yield [];
  }
  for (let chosen = 1; chosen < 2 ** parts.length; chosen += 1) {
    const batch = parts.filter((_, place) => chosen & (1 << place));
    for (const rest of arrivalsOf(parts.filter((part) => !batch.includes(part)))) {
      yield [batch, ...rest];
    }
  }
}

test("a searched cluster whose block reaches into a later one hides no sound one in whatever order they arrive", async () => {
  const file = damagedFile("whose block reaches into a later one");
  const { places, lines } = soundIn(file);
  const damagedAt = places.before + SOUND.before.length;
  const edges = [0, damagedAt, places.first, places.second, places.third, file.length];
  const parts = edges.slice(1).map((edge, place) => [edges[place], edge - 1]);
  for (const order of arrivalsOf(parts)) {
    const arrivals = order.map((_, place) => joined(order.slice(0, place + 1).flat()));
    const { after } = await heldAfterArrivals(file, [...arrivals, whole(file), whole(file)]);
    // In the pass of the last arrival already.
    assert.deepEqual(after.slice(-3).map(soundOnly), [lines, lines, lines], JSON.stringify(order));
    assertHeldOnce(after);
  }
});

/**
 * `count` clusters that the search finds, each with a damaged one of unknown size behind it that holds all that follow,
 * and a sound cluster with the line `sound` inside the last child of every damaged one, with `behind` after it.
 */
function damagedOverSound(count, behind = NOTHING) {
  const found = clusterOf(1000, [line("found")]);
  return overlapping(count, () => Buffer.concat([found, unknownHead()]), {
    own: () => uintElement(ID.TIMESTAMP, 1000), before: GAP,
    tail: Buffer.concat([element(ID.VOID, Buffer.concat([clusterOf(2000, [line("sound")]), behind])), GAP])
  }).file;
}
const found = (count) => Array.from({ length: count }, () => "found");

test("a searched cluster under 63 damaged ones is read in the same pass", async () => {
  const file = damagedOverSound(63);
  assert.deepEqual((await walkPass(walkPlan(file), {}, file, whole(file))).texts, [...found(63), "sound"]);
});

test("a searched cluster under 64 damaged ones is passed over, and read in the next pass", async () => {
  const file = damagedOverSound(65);
  const plan = walkPlan(file);
  const progress = {};
  const passes = [];
  for (let number = 0; number < 3; number += 1) {
    const { texts, covered, stats } = await walkPass(plan, progress, file, whole(file));
    passes.push([texts, covered, stats.unreadable]);
  }
  // Beside the damaged ones, no element begins where the plan says the first cluster does, nor behind the sound one.
  assert.deepEqual(passes, [[found(64), 64, 64 + 2], [["found", "sound"], 66, 65 + 2], [[], 66, 65 + 2]]);
});

/** What of a file is not here yet, for clusters whose last child is a Void that ends `GAP.length` bytes before its end. */
const NOT_HERE = {
  "what follows their last child is not here": (file) => heldOver(file, [[0, file.length - GAP.length - 1]]),
  "their last child is not all here": (file) => heldOver(file, [[0, file.length - GAP.length - 2]]),
  "what follows their last child is dropped when it is read": (file) => {
    const { read, ...held } = heldOver(file, whole(file));
    const end = file.length - GAP.length;
    return { ...held, read: (start, last) => (start === end ? heldOver(file, [[0, end - 1]]).read(start, last) : read(start, last)) };
  }
};

for (const [name, heldOf] of Object.entries(NOT_HERE)) {
  test(`a searched cluster under 64 others is passed over while ${name}`, async () => {
    const file = damagedOverSound(65, GAP);
    const plan = walkPlan(file);
    const progress = {};
    const given = [];
    for (const held of [heldOf(file), heldOf(file), heldOver(file, whole(file)), heldOver(file, whole(file))]) {
      const blocks = [...(await walkHeldClusters({ plan, progress, held })).found.values()].flat();
      given.push(blocks.map(({ payload }) => payload.toString()));
    }
    // Nothing is known of what their last child holds, so the sound one in it is read at once.
    assert.deepEqual(given, [[...found(64), "sound"], [], [], ["found"]]);
  });
}

test("a searched cluster that begins where 64 damaged ones end is read in the same pass", async () => {
  const damaged = overlapping(64, () => Buffer.concat([clusterOf(1000, [line("found")]), unknownHead()]), { tail: voidOf(4), before: GAP }).file;
  const file = Buffer.concat([damaged, clusterOf(2000, [line("sound")])]);
  assert.deepEqual((await walkPass(walkPlan(file), {}, file, whole(file))).texts, [...found(64), "sound"]);
});

/**
 * What is given of 64 clusters of a stated size over one another once the first `hereTo` bytes of `tail` are here, and in
 * the pass after that. Each is led to by a cluster with the line `found` and ends `endAt` bytes into `tail`. They arrive
 * from the innermost out, behind the cluster that leads to `sound`, while `tail` is here only up to the head of `sound`.
 */
async function underStated({ tail, sound, endAt, hereTo }) {
  const { file, starts } = overlapping(64, (toEnd) => Buffer.concat([clusterOf(1000, [line("found")]), statedHead(toEnd - tail.length + endAt)]),
    { own: () => uintElement(ID.TIMESTAMP, 1000), tail, before: GAP });
  const cut = file.indexOf(sound) + 16;
  const last = [[starts[0], file.length - tail.length + hereTo - 1]];
  const plan = walkPlan(file);
  const progress = {};
  const given = [];
  for (const ranges of [...[...starts, file.indexOf(LEADING)].reverse().map((from) => [[from, cut]]), last, last]) {
    given.push((await walkPass(plan, progress, file, ranges)).texts);
  }
  assert.deepEqual(given.slice(0, 65).flat(), ["led", ...found(64)]);
  return given.slice(65);
}
const LEADING = clusterOf(1500, [line("led")]);

test("a searched cluster inside 64 of a stated size that are not all here is read", async () => {
  const sound = clusterOf(2000, [line("sound")]);
  const holder = element(ID.VOID, Buffer.concat([LEADING, sound]));
  const tail = Buffer.concat([holder, GAP]);
  assert.deepEqual(await underStated({ tail, sound, endAt: tail.length, hereTo: holder.length }), [["sound"], []]);
});

test("a searched cluster that is the last child of 64 it runs past is passed over, and read in the next pass", async () => {
  const sound = clusterOf(2000, [line("sound")]);
  const holder = element(ID.VOID, LEADING);
  const tail = Buffer.concat([holder, sound]);
  assert.deepEqual(await underStated({ tail, sound, endAt: holder.length + 20, hereTo: tail.length }), [[], ["sound"]]);
});

test("a searched cluster that is the last child of one cut behind it is passed over, and read in the next pass", async () => {
  const read = clusterOf(4000, [line("read")]);
  const children = Buffer.concat([uintElement(ID.TIMESTAMP, 3000), line("child")]);
  // It ends behind the head of the one read before, so the walk of the cluster around it is cut there.
  const reach = GAP.length + read.indexOf(line("read"));
  const child = Buffer.concat([statedHead(children.length + 9 + reach), children, elementStating(ID.VOID, reach, NOTHING)]);
  const inside = Buffer.concat([uintElement(ID.TIMESTAMP, 2000), line("own"), element(ID.VOID, LEADING), child, GAP, read]);
  const file = Buffer.concat([GAP, clusterOf(1000, [line("found")]), element(ID.CLUSTER, inside)]);
  const end = file.length - 1;
  const [ledAt, readAt, missing] = [file.indexOf(LEADING), file.indexOf(read), file.indexOf(line("child")) + 8];
  const plan = walkPlan(file);
  const progress = {};
  const given = [];
  for (const ranges of [[[readAt, end]], ...[ledAt, 0].map((from) => [[from, missing - 1], [missing + 1, end]]), [[0, end]], [[0, end]]]) {
    given.push((await walkPass(plan, progress, file, ranges)).texts);
  }
  assert.deepEqual(given, [["read"], ["led"], ["found"], ["own"], ["child"]]);
});

test("a searched cluster known before the one around it, and not all here then, is passed over as well", async () => {
  const inside = Buffer.concat([clusterOf(2500, [line("inside")]), headAt(3000)]);
  const outer = Buffer.concat([headAt(2000), pictureHolding(inside), line("shared")]);
  const file = Buffer.concat([GAP, clusterOf(1000, [line("found")]), outer]);
  const plan = walkPlan(file);
  const progress = {};
  assert.deepEqual((await walkPass(plan, progress, file, [[file.indexOf(inside), file.length - 2]])).texts, ["inside"]);
  const { blocks, stats } = await walkPass(plan, progress, file, whole(file));
  assert.deepEqual(blocks.map(({ payload, source }) => [payload.toString(), source]), [["found", GAP.length], ["shared", file.indexOf(outer)]]);
  assert.equal(stats.unreadable, 1, "only the first cluster, which begins at no element");
});

test("sixteen times as many damaged clusters over one another take less than 64 times as long to read", async () => {
  await assertLinear(125, async (count) => {
    const file = damagedOverSound(count);
    return freshWalk(file, walkPlan(file), 64);
  });
});

test("a file without damage that arrives from the end backwards loses no line", async () => {
  const shapes = [{ unknown: true, gaps: true }, { junk: true, gaps: true }, { unknown: true, junk: true }];
  for (let seed = 58900; seed < 58960; seed += 1) {
    const random = seeded(seed);
    const shape = shapes[seed % shapes.length];
    const count = 1 + Math.floor(random() * 12);
    const { file, parts, lines } = generatedFile(random, count, shape);
    const pieces = shape.gaps ? elementPieces(parts) : piecesOf(file, 24 + Math.floor(random() * 80));
    assert.deepEqual(await walkArrivals(walkPlan(file), file, pieces.reverse()), { texts: lines, covered: count, indexed: count }, `seed ${seed}`);
  }
});

test("a searched cluster is read while the one around it is not all here", async () => {
  const inner = clusterOf(2000, [line("inner")]);
  const found = clusterOf(1000, [line("found")]);
  const around = clusterOf(1500, [element(ID.VOID, Buffer.concat([Buffer.alloc(8), inner, Buffer.alloc(64)]))]);
  const file = Buffer.concat([GAP, found, around, clusterOf(10_000, [line("before")]), clusterOf(20_000, [line("viewer")])]);
  const plan = walkPlan(file);
  const progress = {};
  const innerAt = file.indexOf(inner);
  const innerEnd = innerAt + inner.length - 1;
  const late = [GAP.length + found.length + around.length, file.length - 1];
  // The pass ends with the clusters at the viewer, and leaves the inner one to the next.
  const first = await walkPass(plan, progress, file, [[innerAt, innerEnd], late], { wantedSeconds: [20] });
  assert.deepEqual([first.texts.sort(), first.more], [["before", "viewer"], true]);
  const second = await walkPass(plan, progress, file, [[GAP.length, innerEnd], late]);
  assert.deepEqual([second.texts.sort(), second.stats.unreadable], [["found", "inner"], 0]);
});

test("a cluster that the search finds inside the first one, of unknown size, takes none of its lines", async () => {
  const inner = Buffer.concat([unknownHead(), clusterData({ ticks: 5000, blocks: [line("inner")] })]);
  const first = clusterOf(0, [line("before"), element(ID.VOID, inner), line("after")], { unknown: true });
  const file = Buffer.concat([first, clusterOf(10_000, [line("next")])]);
  assert.deepEqual(await walkArrivals(walkPlan(file), file, whole(file)), { texts: ["after", "before", "next"], covered: 2, indexed: 2 });
});

// The bytes the search reads: section 9 of the design.

for (const [name, fileOf] of Object.entries({
  "with bytes that are no element between them": (count) => clustersFor(count, { gapAfter: () => 16 }),
  "of unknown size": (count) => Buffer.concat(Array.from({ length: count }, (_, place) => clusterOf(place, [line("x")], { unknown: true })))
})) {
  test(`the search for sixteen times as many clusters ${name} reads less than 64 times the bytes`, async () => {
    await assertLinearReads(250, async (count) => {
      const file = fileOf(count);
      const reads = [];
      await walkPass(walkPlan(file), {}, file, whole(file), { portionBytes: 4 * 1024 * 1024, reads });
      return bytesRead(reads);
    });
  });
}

// Clusters on the edges of what has arrived (torrent-tv/meta#582, AC6).

/**
 * Clusters "a", "b" and "d" with bytes that are no element before "b" and, where "b" states its size, after it: a cluster
 * of unknown size ends only where an element begins.
 */
function threeApart({ unknown = false, lastUnknown = false } = {}) {
  const a = clusterOf(0, [line("a")]);
  const b = clusterOf(10_000, [line("b")], { unknown });
  const d = clusterOf(20_000, [line("d")], { unknown: lastUnknown });
  const file = Buffer.concat([a, GAP, b, ...(unknown ? [] : [GAP]), d]);
  return { file, aEnd: a.length, bAt: a.length + GAP.length };
}

const sizeNamed = (unknown) => (unknown ? "of unknown size" : "of a stated size");

for (const cut of [1, 2, 3]) {
  for (const unknown of [false, true]) {
    test(`a cluster ${sizeNamed(unknown)} with ${cut} of its id's bytes before the downloaded run is found once they arrive`, async () => {
      const { file, bAt } = threeApart({ unknown });
      const plan = walkPlan(file);
      const progress = {};
      const first = await walkPass(plan, progress, file, [[bAt + cut, file.length - 1]]);
      const second = await walkPass(plan, progress, file, whole(file));
      const third = await walkPass(plan, progress, file, whole(file));
      assert.deepEqual([first.texts, second.texts.sort(), third.texts], [["d"], ["a", "b"], []]);
    });
  }
}

test("an id cut by the beginning of a run is found where the largest read ends in the bytes behind the unsearched stretch", async () => {
  const { file, aEnd, bAt } = threeApart();
  const plan = walkPlan(file);
  for (const cut of [1, 2, 3]) {
    // The unsearched stretch of the second pass runs from the end of "a" to the last byte that was not held.
    for (const past of [0, 1, 2]) {
      const options = { portionBytes: bAt + cut - aEnd + past };
      const progress = {};
      await walkPass(plan, progress, file, [[bAt + cut, file.length - 1]], options);
      const second = await walkPass(plan, progress, file, whole(file), options);
      assert.deepEqual(second.texts.sort(), ["a", "b"], `${cut} bytes of the id before the run, reads of ${options.portionBytes} bytes`);
    }
  }
});

for (const short of [1, 2, 3]) {
  for (const unknown of [false, true]) {
    test(`an unsearched stretch of ${short} before a cluster does not keep the search from a later cluster ${sizeNamed(unknown)}`, async () => {
      const { file, bAt } = threeApart({ lastUnknown: unknown });
      const plan = walkPlan(file);
      const progress = {};
      // The run ends so that its last eleven bytes, which are searched again, begin `short` bytes before "b".
      const first = await walkPass(plan, progress, file, [[0, bAt + 10 - short]]);
      const second = await walkPass(plan, progress, file, whole(file));
      const third = await walkPass(plan, progress, file, whole(file));
      assert.deepEqual([first.texts, second.texts.sort(), third.texts], [["a"], ["b", "d"], []]);
    });
  }
}

for (const unknown of [false, true]) {
  test(`a cluster ${sizeNamed(unknown)} whose header the end of a downloaded run cuts is read once the run grows`, async () => {
    const { file, bAt } = threeApart({ unknown });
    const plan = walkPlan(file);
    // The id has four bytes; the size has four where it is stated, and one where it is unknown.
    const headerBytes = unknown ? 5 : 8;
    for (let here = 4; here < headerBytes; here += 1) {
      const progress = {};
      const first = await walkPass(plan, progress, file, [[0, bAt + here - 1]]);
      const second = await walkPass(plan, progress, file, whole(file));
      assert.deepEqual([first.texts, second.texts.sort()], [["a"], ["b", "d"]], `${here} bytes of the header`);
    }
  });
}

test("the last eleven bytes of a run are left to be searched again where the unsearched stretch ends before the run does", async () => {
  const known = clusterOf(10_000, [line("c")]);
  const file = Buffer.concat([Buffer.alloc(64), known, Buffer.alloc(32)]);
  const knownAt = 64;
  const plan = walkPlan(file);
  const progress = {};
  assert.deepEqual((await walkPass(plan, progress, file, [[knownAt, file.length - 1]])).texts, ["c"]);
  // The bytes of the cluster behind its id are no longer held, and the ones before it have arrived.
  const runTo = knownAt + 3;
  await walkPass(plan, progress, file, [[0, runTo]]);
  assert.deepEqual([...progress.matroska.scanned], [[0, runTo - 11], [knownAt + known.length, file.length - 1]]);
});

/** Chosen: sizes of pieces from four ids to about three clusters; the change measured 300 clusters in pieces of 256 bytes. */
const PIECE_SIZES = [256, 64, 40, 16];

for (const [sizes, shape] of [["of stated sizes", { junk: true, gaps: true }], ["of stated and unknown sizes", { junk: true, gaps: true, unknown: true }]]) {
  for (const [order, arrange] of [
    ["ascending", (pieces) => pieces],
    ["descending", (pieces) => [...pieces].reverse()],
    ["shuffled", shuffled]
  ]) {
    test(`clusters ${sizes} with bytes between them are all found, and each line given once, from pieces in ${order} order`, async () => {
      const random = seeded(59100);
      const { file, lines } = generatedFile(random, 300, shape);
      for (const size of PIECE_SIZES) {
        const given = await walkArrivals(walkPlan(file), file, arrange(piecesOf(file, size), random));
        assert.deepEqual(given, { texts: lines, covered: 300, indexed: 300 }, `pieces of ${size} bytes`);
      }
    });
  }
}

test("sixteen times as many unsearched stretches of one to three bytes make the walk read less than 64 times the bytes", async () => {
  await assertLinearReads(250, async (count) => {
    const parts = [];
    const entryPoints = [];
    let at = 0;
    // Each cluster is named by the file, so what lies between two of them is a stretch of its own.
    for (let number = 0; number < count; number += 1) {
      const cluster = clusterOf(number * 100, [line("x")]);
      const between = Buffer.alloc(1 + (number % 3));
      entryPoints.push({ at, seconds: number * 0.1 });
      parts.push(cluster, between);
      at += cluster.length + between.length;
    }
    const file = Buffer.concat(parts);
    const reads = [];
    const { covered } = await walkPass(walkPlan(file, { entryPoints }), {}, file, whole(file), { portionBytes: 4 * 1024 * 1024, reads });
    assert.equal(covered, count);
    return bytesRead(reads);
  });
});

test("a stretch where no whole id fits before the end of the file is not searched", async () => {
  const known = clusterOf(0, [line("a")]);
  for (const after of [1, 2, 3]) {
    const file = Buffer.concat([known, Buffer.alloc(after)]);
    const progress = {};
    await walkPass(walkPlan(file), progress, file, whole(file));
    assert.deepEqual([...progress.matroska.scanned], [], `${after} bytes after the cluster`);
  }
});

test("the bytes of a known cluster read with the stretch before it are not marked as searched", async () => {
  const known = clusterOf(10_000, [line("c")]);
  const file = Buffer.concat([Buffer.alloc(64), known, Buffer.alloc(32)]);
  const progress = {};
  await walkPass(walkPlan(file, { entryPoints: [{ at: 64, seconds: 10 }] }), progress, file, whole(file));
  assert.deepEqual([...progress.matroska.scanned], [[0, 63], [64 + known.length, file.length - 1]]);
});

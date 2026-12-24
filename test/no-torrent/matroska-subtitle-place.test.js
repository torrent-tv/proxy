/**
 * @file The packets of an embedded subtitle are read from the clusters of the
 * lines shown in the asked stretch, where the Cues state every line of the
 * track with its duration, and from the first cluster on where they do not
 * (torrent-tv/meta#261).
 */

import assert from "node:assert/strict";
import test from "node:test";
import { ContainerOrchestrator } from "../../services/media/ContainerOrchestrator.js";
import { SubtitleOrchestrator } from "../../services/media/SubtitleOrchestrator.js";
import { MatroskaContainer } from "../../services/media/container/MatroskaContainer.js";
import { logger } from "../../utils/logger.js";
import { ID, buildMatroska, clusterData, cueBlock, element, trackEntry, uint32Element, uintElement, unknownSizeElement } from "./helpers/matroska-file.js";

const CUE_DURATION = 0xb2, DEFAULT_DURATION = 0x23e383;
const PICTURE = 1, SOUND = 2, SUBTITLE = 3, OTHER_SUBTITLE = 4;
// Ten-second clusters, each with a picture and a sound frame every five seconds.
const CLUSTERS = 40, CLUSTER = 10, FRAME = 5;
// A read no longer than this ends inside the cluster it began in or the next one, of about 850 bytes each. Without it
// a read is as long as the container lets it be.
const PORTION = 512;
// The identifier and the size of a Cluster, as `element` writes them.
const CLUSTER_HEADER = 8;
const VOID = element(ID.VOID, Buffer.alloc(100));

/**
 * A film with these lines, each in the cluster of its time unless it names
 * another. Its Cues have an entry for every cluster's picture and for every
 * line, with the line's duration; `index` changes that list, and with null for
 * it the film has no Cues. An entry with `placeIn` names the byte it answers
 * instead of its cluster; one that is `cut` ends inside its duration; one
 * `without` a "time", a "place" or a "track" does not carry it; one that is
 * `padded` is longer than a portion; one that is `raw` is these bytes; `also`
 * is the data of a second CueTrackPositions beside its own, and `holding` is
 * more elements at the end of its own. A line whose block
 * is `endless` has no BlockDuration there. `voidBefore` is the cluster a Void
 * element lies before; `cuesAs` changes the bytes the SeekHead names as the
 * Cues.
 */
function film(lines, { index = entries => entries, ticksPerSecond = 1000, voidBefore = null, cuesAs = bytes => bytes } = {}) {
  const ticks = seconds => Math.round(seconds * ticksPerSecond);
  const placed = lines.map(line => ({ track: SUBTITLE, cluster: Math.floor(line.at / CLUSTER), ...line }));
  const clusters = Array.from({ length: CLUSTERS }, (_, cluster) => {
    const start = cluster * CLUSTER;
    const frames = [0, FRAME].flatMap(relative => [PICTURE, SOUND].map(track => {
      const header = Buffer.from([0x80 | track, 0, 0, 0x80]);
      header.writeInt16BE(ticks(relative), 1);
      return element(ID.SIMPLE_BLOCK, Buffer.concat([header, Buffer.alloc(200, track)]));
    }));
    const texts = placed.filter(line => line.cluster === cluster).map(line => {
      const durationTicks = ticks(line.lasts);
      const group = cueBlock({ track: line.track, relativeTicks: ticks(line.at) - ticks(start), durationTicks, text: line.text });
      return line.endless ? element(ID.BLOCK_GROUP, group.subarray(5, -uintElement(ID.BLOCK_DURATION, durationTicks).length)) : group;
    });
    return { ticks: ticks(start), data: clusterData({ ticks: ticks(start), blocks: [...frames, ...texts] }) };
  });
  const entries = index === null ? null : index([
    ...clusters.map((_, cluster) => ({ track: PICTURE, at: cluster * CLUSTER, cluster, lasts: null })),
    ...placed
  ].sort((left, right) => left.at - right.at));
  const cuesOver = placeOf => element(ID.CUES, Buffer.concat(entries.map(entry => entry.raw ?? element(ID.CUE_POINT, Buffer.concat([
    ...(entry.without === "time" ? [] : [uint32Element(ID.CUE_TIME, ticks(entry.at))]),
    element(ID.CUE_TRACK_POSITIONS, Buffer.concat([...(entry.without === "track" ? [] : [uintElement(ID.CUE_TRACK, entry.track)]),
      ...(entry.without === "place" ? [] : [uint32Element(ID.CUE_CLUSTER_POSITION, placeOf(entry))]),
      ...(entry.lasts === null ? [] : [uint32Element(CUE_DURATION, ticks(entry.lasts)).subarray(0, entry.cut ? -2 : undefined)]),
      ...(entry.holding ? [entry.holding] : [])])),
    ...(entry.also ? [element(ID.CUE_TRACK_POSITIONS, entry.also)] : []),
    ...(entry.padded ? [element(ID.VOID, Buffer.alloc(PORTION))] : [])
  ])))));
  const framed = (number, type, codecId) => element(ID.TRACK_ENTRY, Buffer.concat([
    trackEntry({ number, type, codecId }).subarray(5), uintElement(DEFAULT_DURATION, FRAME * 1e9)]));
  const isVoidAt = position => position === voidBefore;
  const elements = clusters.flatMap((cluster, position) => isVoidAt(position) ? [{ raw: VOID }, cluster] : [cluster]);
  const build = placeOf => buildMatroska({ clusters: elements, cues: null, durationTicks: ticks(CLUSTERS * CLUSTER),
    timestampScaleNs: 1e9 / ticksPerSecond,
    tracks: [framed(PICTURE, 1, "V_VP8"), framed(SOUND, 2, "A_AC3"),
      ...[SUBTITLE, OTHER_SUBTITLE].map(number => trackEntry({ number, type: 17, codecId: "S_TEXT/UTF8" }))],
    trailingElements: entries ? [{ id: ID.CUES, bytes: cuesAs(cuesOver(placeOf)) }] : [] });
  // The entries are of a fixed width, so the clusters lie where they lay without their positions.
  const { file: draft, clusterAt: elementAt, segmentDataOffset } = build(() => 0);
  const clusterAt = elementAt.filter((_, position) => !isVoidAt(position));
  const laid = { file: draft, clusterAt };
  const { file } = build(entry => (entry.placeIn?.(laid) ?? clusterAt[entry.cluster]) - segmentDataOffset);
  const ends = clusterAt.map((at, cluster) => at + CLUSTER_HEADER + clusters[cluster].data.length);
  return {
    file, clusterAt, ends,
    /** The first and the last cluster these reads asked a byte of, or null. */
    spanOf(reads) {
      const touched = clusterAt.map((_, cluster) => cluster)
        .filter(cluster => reads.some(([from, to]) => from < ends[cluster] && to >= clusterAt[cluster]));
      return touched.length ? [touched[0], touched.at(-1)] : null;
    },
    /** The packets the lines with these texts are, as the film was built with them. */
    packets: (...texts) => texts.map(text => {
      const { at, lasts } = placed.find(line => line.text === text);
      const start = file.indexOf(text);
      return { time: at, duration: lasts, ranges: [[start, start + text.length - 1]] };
    })
  };
}

const packetsOf = input => input.packets.map(packet => ({ time: Number(packet.pts.toFixed(3)),
  duration: Number(packet.duration.toFixed(3)), ranges: packet.ranges }));

/** The film's container with its declarations and Cues read; `ask` reads a stretch and says what it asked for. */
async function open(source, { portionBytes, packetMemory } = {}) {
  const reads = [];
  const container = new MatroskaContainer({ fileSize: source.file.length, portionBytes, packetMemory, readRange: async (from, to) => {
    reads.push([from, to]);
    return source.file.subarray(from, to + 1);
  } });
  // The synthetic picture has no reordered frames.
  (await container.readTracks()).find(track => track.type === "video").reorderDepth = 0;
  await container.readMediaInfo();
  await container.readCues();
  return async (from, to, { trackIds = [SUBTITLE], trackId = trackIds[0], shown = { from, to }, isCurrent, account } = {}) => {
    reads.length = 0;
    const index = await container.readPacketIndex({ from, to, trackIds }, { isCurrent: isCurrent && (() => isCurrent(reads)), account });
    if (index === null) return null;
    const asked = [...reads];
    const input = index.inputFor({ trackId, ...shown });
    assert.equal(input.kind, "result");
    return { index, packets: packetsOf(input), asked, span: source.spanOf(asked) };
  };
}

// The first stretch is read as far as "Soon", so what a stretch ahead of it asks for is its own.
const SEEK = [{ at: 2, lasts: 2, text: "Near" }, { at: 12, lasts: 2, text: "Soon" }, { at: 122, lasts: 3, text: "Between" },
  { at: 232, lasts: 3, text: "Far" }, { at: 252, lasts: 2, text: "After" }];

test("a stretch far ahead of what was read asks for the cluster of its line and none between", async () => {
  const source = film(SEEK);
  const ask = await open(source, { portionBytes: PORTION });
  assert.deepEqual((await ask(0, 10)).packets, source.packets("Near"));
  const far = await ask(230, 240);
  assert.deepEqual(far.packets, source.packets("Far"));
  assert.deepEqual(far.span, [23, 23]);
});

test("a line that began several clusters before the stretch and ends inside it is read from its cluster on", async () => {
  const source = film([{ at: 122, lasts: 3, text: "Before" }, { at: 205, lasts: 28, text: "Still shown" }, { at: 234, lasts: 2, text: "Inside" }]);
  const { packets, span } = await (await open(source))(230, 240);
  assert.deepEqual(packets, source.packets("Still shown", "Inside"));
  assert.deepEqual(span, [20, 23]);
});

test("a line that ends exactly at the start of the stretch is not read for", async () => {
  const source = film([{ at: 205, lasts: 25, text: "Ended" }, { at: 221, lasts: 12, text: "Still shown" }, { at: 236, lasts: 2, text: "Inside" }]);
  const { packets, span } = await (await open(source))(230, 240);
  assert.deepEqual(packets, source.packets("Still shown", "Inside"));
  assert.deepEqual(span, [22, 23]);
});

test("a line that ends one tick after the start of the stretch is read", async () => {
  const source = film([{ at: 122, lasts: 3, text: "Before" }, { at: 205, lasts: 25.001, text: "Last tick" }]);
  const { packets, span } = await (await open(source))(230, 240);
  assert.deepEqual(packets, source.packets("Last tick"));
  assert.deepEqual(span, [20, 20]);
});

test("a line that begins exactly at the end of the stretch is not read for, one that begins a tick before it is", async () => {
  const source = film([{ at: 232, lasts: 2, text: "Inside" }, { at: 249.999, lasts: 2, text: "Last tick" }, { at: 250, lasts: 2, text: "Next" }]);
  const { packets, span } = await (await open(source))(230, 250);
  assert.deepEqual(packets, source.packets("Inside", "Last tick"));
  assert.deepEqual(span, [23, 24]);
});

test("a stretch before a long silence asks for no cluster after its last line", async () => {
  const source = film([{ at: 2, lasts: 2, text: "Last before the silence" }, { at: 385, lasts: 2, text: "After it" }]);
  const { packets, span } = await (await open(source))(0, 20);
  assert.deepEqual(packets, source.packets("Last before the silence"));
  assert.deepEqual(span, [0, 0]);
});

test("a line in the film's last cluster is read from that cluster alone", async () => {
  const source = film([{ at: 2, lasts: 2, text: "First" }, { at: 395, lasts: 5, text: "Last" }]);
  const { packets, span } = await (await open(source))(390, 400);
  assert.deepEqual(packets, source.packets("Last"));
  assert.deepEqual(span, [39, 39]);
});

for (const [place, from, to] of [["before the first line", 0, 10], ["between two lines", 150, 160], ["after the last line", 300, 310]]) {
  test(`a stretch with no line, ${place}, has no packets and asks for no cluster`, async () => {
    const source = film([{ at: 122, lasts: 3, text: "One" }, { at: 232, lasts: 3, text: "Two" }]);
    const { packets, span } = await (await open(source))(from, to);
    assert.deepEqual(packets, []);
    assert.equal(span, null);
  });
}

test("a stretch between two read before is read from its place, and the far one asks for no byte again", async () => {
  const source = film([{ at: 2, lasts: 2, text: "Near" }, { at: 122, lasts: 3, text: "Between" }, { at: 232, lasts: 3, text: "Far" }]);
  const ask = await open(source);
  await ask(0, 10);
  await ask(230, 240);
  const between = await ask(120, 130);
  assert.deepEqual(between.packets, source.packets("Between"));
  assert.deepEqual(between.span, [12, 12]);
  const again = await ask(230, 240);
  assert.deepEqual(again.packets, source.packets("Far"));
  assert.deepEqual(again.asked, []);
});

test("a stretch over two read apart holds the lines of both and of what lies between, each once", async () => {
  const source = film([{ at: 2, lasts: 2, text: "Near" }, { at: 122, lasts: 3, text: "Between" }, { at: 232, lasts: 3, text: "Far" }]);
  const ask = await open(source);
  await ask(0, 10);
  await ask(230, 240);
  assert.deepEqual((await ask(0, 240)).packets, source.packets("Near", "Between", "Far"));
});

test("two lines of one cluster asked for one after the other are each given once", async () => {
  const source = film([{ at: 122, lasts: 3, text: "Before" }, { at: 231, lasts: 1, text: "First" }, { at: 237, lasts: 1, text: "Second" },
    { at: 252, lasts: 1, text: "After" }]);
  const ask = await open(source);
  const first = await ask(230, 235);
  assert.deepEqual(first.packets, source.packets("First"));
  assert.deepEqual(first.span, [23, 23]);
  const second = await ask(235, 240);
  assert.deepEqual(second.packets, source.packets("Second"));
  assert.ok(second.span === null || second.span.every(cluster => cluster === 23), `clusters ${second.span}`);
  assert.deepEqual((await ask(230, 240)).packets, source.packets("First", "Second"));
});

test("entries out of time order name the same lines", async () => {
  const source = film([{ at: 122, lasts: 3, text: "Before" }, { at: 205, lasts: 28, text: "Still shown" }, { at: 234, lasts: 2, text: "Inside" },
    { at: 252, lasts: 2, text: "After" }], { index: entries => entries.toReversed() });
  const { packets, span } = await (await open(source))(230, 240);
  assert.deepEqual(packets, source.packets("Still shown", "Inside"));
  assert.deepEqual(span, [20, 23]);
});

test("an earlier line that lies in a later cluster is read with the later line before it", async () => {
  const source = film([{ at: 122, lasts: 3, text: "Before" }, { at: 232, lasts: 2, text: "Earlier", cluster: 25 }, { at: 236, lasts: 2, text: "Later" },
    { at: 272, lasts: 2, text: "After" }]);
  const { packets, span } = await (await open(source))(230, 240);
  assert.deepEqual(packets.toSorted((left, right) => left.time - right.time), source.packets("Earlier", "Later"));
  assert.deepEqual(span, [23, 25]);
});

test("the duration of an entry is counted in the ticks of the file", async () => {
  const source = film([{ at: 122, lasts: 3, text: "Before" }, { at: 205, lasts: 28, text: "Still shown" }], { ticksPerSecond: 500 });
  const { packets, span } = await (await open(source))(230, 240);
  assert.deepEqual(packets, source.packets("Still shown"));
  assert.deepEqual(span, [20, 20]);
});

test("two subtitle tracks asked for together are read from the earliest of their lines", async () => {
  const source = film([{ at: 122, lasts: 3, text: "Before" }, { at: 205, lasts: 28, text: "Other", track: OTHER_SUBTITLE },
    { at: 234, lasts: 2, text: "Inside" }, { at: 252, lasts: 2, text: "After" }]);
  const ask = await open(source);
  const both = await ask(230, 240, { trackIds: [SUBTITLE, OTHER_SUBTITLE] });
  assert.deepEqual(both.packets, source.packets("Inside"));
  assert.deepEqual(packetsOf(both.index.inputFor({ trackId: OTHER_SUBTITLE, from: 230, to: 240 })), source.packets("Other"));
  assert.deepEqual(both.span, [20, 23]);
});

test("a track asked for alone is read from its own lines, not from those of another track", async () => {
  const source = film([{ at: 122, lasts: 110, text: "Other", track: OTHER_SUBTITLE }, { at: 234, lasts: 2, text: "Inside" }]);
  const { packets, span } = await (await open(source))(230, 240);
  assert.deepEqual(packets, source.packets("Inside"));
  assert.deepEqual(span, [23, 23]);
});

test("a track with no line in the stretch does not move the start of the one asked for with it", async () => {
  const source = film([{ at: 122, lasts: 3, text: "Other", track: OTHER_SUBTITLE }, { at: 234, lasts: 2, text: "Inside" }]);
  const both = await (await open(source))(230, 240, { trackIds: [SUBTITLE, OTHER_SUBTITLE] });
  assert.deepEqual(both.packets, source.packets("Inside"));
  assert.deepEqual(packetsOf(both.index.inputFor({ trackId: OTHER_SUBTITLE, from: 230, to: 240 })), []);
  assert.deepEqual(both.span, [23, 23]);
});

test("the stretch after one already read is read on from its end", async () => {
  const source = film([{ at: 222, lasts: 2, text: "First" }, { at: 232, lasts: 2, text: "Second" }]);
  const ask = await open(source);
  assert.deepEqual((await ask(220, 230)).span, [22, 22]);
  const { packets, span } = await ask(230, 240);
  assert.deepEqual(packets, source.packets("Second"));
  assert.deepEqual(span, [23, 23]);
});

test("a line in a later cluster than a later line is given when their clusters were read apart", async () => {
  const source = film([{ at: 232, lasts: 2, text: "Earlier", cluster: 25 }, { at: 236, lasts: 2, text: "Later" }, { at: 241, lasts: 2, text: "Next" }]);
  const ask = await open(source);
  assert.deepEqual((await ask(230, 235)).span, [25, 25]);
  assert.deepEqual((await ask(235, 245)).span, [23, 24]);
  const { packets, asked } = await ask(230, 240);
  const times = packets.map(packet => packet.time);
  assert.ok([232, 236].every(time => times.includes(time)), `lines at ${times}`);
  assert.deepEqual(asked, []);
});

test("an element between the clusters of the lines is passed", async () => {
  const source = film([{ at: 205, lasts: 28, text: "Still shown" }, { at: 234, lasts: 2, text: "Inside" }], { voidBefore: 22 });
  const { packets, span } = await (await open(source))(230, 240);
  assert.deepEqual(packets, source.packets("Still shown", "Inside"));
  assert.deepEqual(span, [20, 23]);
});

test("the clusters before the last line's are read in one portion, not a read per cluster", async () => {
  const source = film([{ at: 122, lasts: 110, text: "Still shown" }, { at: 234, lasts: 2, text: "Inside" }]);
  const { asked, span } = await (await open(source))(230, 240);
  assert.deepEqual(span, [12, 23]);
  // The portion up to the last cluster, that cluster's header in at most three reads, and its contents.
  assert.ok(asked.length <= 5, `${asked.length} reads`);
});

// The next tests are of what the change keeps.

const SHOWN = [{ at: 122, lasts: 3, text: "Before" }, { at: 205, lasts: 28, text: "Still shown" }, { at: 252, lasts: 2, text: "After" }];
const without = text => entries => entries.map(entry => entry.text === text ? { ...entry, lasts: null } : entry);
const displaced = (text, placeIn) => entries => entries.map(entry => entry.text === text ? { ...entry, placeIn } : entry);
for (const [name, index] of [
  ["no Cues", null],
  ["no entry of the track", entries => entries.filter(entry => entry.track === PICTURE)],
  ["an entry of the line still shown without a duration", without("Still shown")],
  ["an entry of another line without a duration", without("After")],
  ["an entry of another line whose duration is cut short by its end", entries => entries.map(entry =>
    entry.text === "After" ? { ...entry, cut: true } : entry)],
  ["an entry of another line a byte before the first cluster", displaced("After", ({ clusterAt }) => clusterAt[0] - 1)],
  // The Segment ends with the file.
  ["an entry of the line still shown a byte before the first cluster", displaced("Still shown", ({ clusterAt }) => clusterAt[0] - 1)],
  ["an entry of the line still shown at the end of the Segment", displaced("Still shown", ({ file }) => file.length)],
  ["an entry of the line still shown past the end of the Segment", displaced("Still shown", ({ file }) => file.length + 1000)],
  ["an entry of another line past the end of the Segment", displaced("After", ({ file }) => file.length + 1000)]
]) {
  test(`a file with ${name} is read from the first cluster on`, async () => {
    const source = film(SHOWN, { index });
    const { packets, span } = await (await open(source))(230, 240);
    assert.deepEqual(packets, source.packets("Still shown"));
    assert.equal(span[0], 0);
  });
}

for (const [name, from, to] of [["beginning", undefined, 240], ["end", 230, Infinity]]) {
  test(`a stretch with no ${name} is read from the first cluster on`, async () => {
    // The picture's entries would refuse such a stretch before the subtitle's are looked at.
    const source = film(SHOWN, { index: entries => entries.filter(entry => entry.track !== PICTURE) });
    const { packets, span } = await (await open(source))(from, to, { shown: { from: 230, to: 240 } });
    assert.deepEqual(packets, source.packets("Still shown"));
    assert.equal(span[0], 0);
  });
}

test("a track the index does not state makes the tracks asked for with it start at the first cluster", async () => {
  const source = film([...SHOWN, { at: 206, lasts: 28, text: "Other", track: OTHER_SUBTITLE }], { index: without("Other") });
  const ask = await open(source);
  const both = await ask(230, 240, { trackIds: [SUBTITLE, OTHER_SUBTITLE] });
  assert.deepEqual(both.packets, source.packets("Still shown"));
  assert.deepEqual(packetsOf(both.index.inputFor({ trackId: OTHER_SUBTITLE, from: 230, to: 240 })), source.packets("Other"));
  assert.equal(both.span[0], 0);
});

for (const [name, trackId, clusters] of [["picture", PICTURE, [21, 24]], ["sound", SOUND, [22, 24]]]) {
  test(`the ${name} is read from a cue before its stretch to a frame past it, whatever durations its own entries state`, async () => {
    const source = film(SHOWN, { index: entries => entries.flatMap(entry => entry.track !== PICTURE ? [entry]
      : [PICTURE, SOUND].map(track => ({ ...entry, track, lasts: 1 }))) });
    const ask = await open(source, { portionBytes: PORTION });
    const { packets, span } = await ask(230, 240, { trackIds: [trackId] });
    const times = packets.map(packet => packet.time);
    assert.ok([230, 235].every(time => times.includes(time)), `frames at ${times}`);
    assert.deepEqual(span, clusters);
    const again = await ask(230, 240, { trackIds: [trackId] });
    assert.deepEqual([again.packets, again.asked], [packets, []]);
  });
}

test("the sound is read from where the picture's entry says, a Void element before a cluster too", async () => {
  const source = film(SHOWN, { voidBefore: 22, index: entries => entries.map(entry => entry.track === PICTURE && entry.cluster === 22
    ? { ...entry, placeIn: ({ clusterAt }) => clusterAt[22] - VOID.length } : entry) });
  const { packets, span } = await (await open(source, { portionBytes: PORTION }))(230, 240, { trackIds: [SOUND] });
  const times = packets.map(packet => packet.time);
  assert.ok([230, 235].every(time => times.includes(time)), `frames at ${times}`);
  assert.deepEqual(span, [22, 24]);
});

const MISPLACED = [{ at: 2, lasts: 2, text: "Near" }, { at: 122, lasts: 3, text: "Before" }, { at: 205, lasts: 28, text: "Still shown" },
  { at: 234, lasts: 2, text: "Inside" }, { at: 252, lasts: 2, text: "After" }];
/** The first block of a cluster, after the cluster's Timestamp. */
const firstBlockOf = (file, at) => file.indexOf(Buffer.from([ID.SIMPLE_BLOCK]), at + CLUSTER_HEADER);
const STATED_AT = {
  block: { index: displaced("Still shown", ({ file, clusterAt }) => firstBlockOf(file, clusterAt[20])) },
  frame: { index: displaced("Still shown", ({ file, clusterAt }) => firstBlockOf(file, clusterAt[20]) + 50) },
  void: { voidBefore: 20, index: displaced("Still shown", ({ clusterAt }) => clusterAt[20] - VOID.length) }
};

for (const [name, options] of [
  ["a block inside its cluster", STATED_AT.block],
  ["the bytes of a frame inside its cluster", STATED_AT.frame],
  ["a Void element before its cluster", STATED_AT.void]
]) {
  test(`a stretch whose first line is stated at ${name} is read from the first cluster on`, async () => {
    const source = film(MISPLACED, options);
    const { packets, span } = await (await open(source))(230, 240);
    assert.deepEqual(packets, source.packets("Still shown", "Inside"));
    assert.equal(span[0], 0);
  });
}

/** The stretch with the misplaced line and others of the film, asked for twice, and then all of it at once. */
async function assertEveryStretchHasItsLines(options) {
  const source = film(MISPLACED, options);
  const ask = await open(source, { portionBytes: PORTION });
  // One stretch on either side was read from its own place before.
  assert.deepEqual((await ask(0, 10)).packets, source.packets("Near"));
  assert.deepEqual((await ask(250, 260)).packets, source.packets("After"));
  for (let time = 0; time < 2; time++) {
    assert.deepEqual((await ask(230, 240)).packets, source.packets("Still shown", "Inside"));
    assert.deepEqual((await ask(120, 130)).packets, source.packets("Before"));
    assert.deepEqual((await ask(250, 260)).packets, source.packets("After"));
  }
  assert.deepEqual((await ask(0, 260)).packets, source.packets("Near", "Before", "Still shown", "Inside", "After"));
}

test("every stretch has its lines, each once, after a line stated at a block inside its cluster was asked for",
  () => assertEveryStretchHasItsLines(STATED_AT.block));

test("every stretch has its lines, each once, after a line stated at a frame inside its cluster was asked for",
  () => assertEveryStretchHasItsLines(STATED_AT.frame));

test("every stretch has its lines, each once, after a line stated at a Void element was asked for",
  () => assertEveryStretchHasItsLines(STATED_AT.void));

test("a last line stated at a block inside its cluster is read with the lines before it", async () => {
  const source = film(MISPLACED, { index: displaced("Inside", ({ file, clusterAt }) => firstBlockOf(file, clusterAt[23])) });
  const { packets, span } = await (await open(source))(230, 240);
  assert.deepEqual(packets, source.packets("Still shown", "Inside"));
  assert.deepEqual(span, [20, 23]);
});

for (const [name, isCurrentFor] of [["before the place was looked at", 0], ["on the way from the first cluster", 5]]) {
  test(`a request for a misplaced line withdrawn ${name} answers nothing and spoils no later one`, { timeout: 5000 }, async () => {
    const source = film(MISPLACED, STATED_AT.block);
    const ask = await open(source);
    let asked = 0;
    assert.equal(await ask(230, 240, { isCurrent: () => asked++ < isCurrentFor }), null);
    assert.deepEqual((await ask(0, 260)).packets, source.packets("Near", "Before", "Still shown", "Inside", "After"));
    assert.deepEqual((await ask(230, 240)).packets, source.packets("Still shown", "Inside"));
  });
}

test("a read begun at a misplaced line leaves no table of packets behind", async () => {
  let kept = 0;
  const packetMemory = { forRecord: (_, kind = "packets") => {
    if (kind !== "packets") return {};
    kept++;
    return { dispose: () => { kept--; } };
  } };
  const ask = await open(film(MISPLACED, STATED_AT.block), { packetMemory });
  await ask(230, 240);
  assert.equal(kept, 1, "the table of the read from the first cluster");
});

const statedInside = (text, cluster) => displaced(text, ({ file, clusterAt }) => firstBlockOf(file, clusterAt[cluster]));
for (const [name, cluster, from, to] of [["the first stretch", 1, 0, 20], ["a stretch read from its own place", 12, 120, 130]]) {
  test(`a line stated inside a cluster of ${name}, already read, is among the packets of its stretch`, async () => {
    const source = film(SEEK, { index: statedInside("Far", cluster) });
    const ask = await open(source);
    await ask(from, to);
    assert.deepEqual((await ask(230, 240)).packets, source.packets("Far"));
  });
}

test("a line stated in its place, inside a stretch already read, asks for no byte", async () => {
  const source = film([{ at: 205, lasts: 2, text: "First" }, { at: 221, lasts: 2, text: "Middle" }, { at: 236, lasts: 2, text: "Last" }]);
  const ask = await open(source);
  await ask(200, 240);
  for (const [from, to, text] of [[220, 230, "Middle"], [230, 240, "Last"], [200, 210, "First"]]) {
    const { packets, asked } = await ask(from, to);
    assert.deepEqual(packets, source.packets(text));
    assert.deepEqual(asked, []);
  }
});

/** The film behind the orchestrators, of which only the clusters in `held` are here, without the bytes `isMissing` names. */
function overOrchestrators(source, held, isMissing = () => false) {
  const reads = [], published = [];
  const containers = new ContainerOrchestrator();
  const subtitles = new SubtitleOrchestrator(containers, { publish: entry => published.push(entry) });
  const params = (from, to) => ({ sourceKey: "source", fileIndex: 0, label: "film.mkv", portionBytes: PORTION, subtitleTrackIndex: 0,
    fileSize: source.file.length, packetInterval: { from, to, trackIds: [SUBTITLE] },
    readRange: async (start, end) => {
      reads.push([start, end]);
      const missing = source.clusterAt.some((at, cluster) => !held.has(cluster) && start < source.ends[cluster] && end >= at);
      return missing || isMissing(start, end) ? null : source.file.subarray(start, end + 1);
    } });
  return { containers, subtitles, params, reads, published };
}

test("bytes missing at the asked place leave what was read before, and nothing at a misplaced line", async () => {
  const source = film(MISPLACED, STATED_AT.block);
  const held = new Set([0, 1, 2, 12, 25]);
  const { containers, params, reads } = overOrchestrators(source, held);
  const ask = async (from, to) => {
    reads.length = 0;
    const answer = await containers.inspect(params(from, to), "packets");
    return answer.kind === "result" ? packetsOf(answer.value.inputFor({ trackId: SUBTITLE, from, to })) : answer.kind;
  };
  await ask(120, 130);
  await ask(250, 260);
  assert.equal(await ask(230, 240), "needs-ranges");
  for (const [from, to, text] of [[120, 130, "Before"], [250, 260, "After"]]) {
    assert.deepEqual(await ask(from, to), source.packets(text));
    assert.deepEqual(reads, []);
  }
  for (const cluster of source.clusterAt.keys()) held.add(cluster);
  assert.deepEqual(await ask(0, 260), source.packets("Near", "Before", "Still shown", "Inside", "After"));
  assert.deepEqual(await ask(230, 240), source.packets("Still shown", "Inside"));
});

/** A stretch of clusters 20 to 22 whose read stopped 600 bytes into the last one, whose rest is here from then on. */
async function stoppedInside(lines, options) {
  const source = film(lines, options);
  let arrived = false;
  const { containers, params, reads } = overOrchestrators(source, new Set(source.clusterAt.keys()),
    (start, end) => !arrived && start < source.ends[22] && end >= source.clusterAt[22] + 600);
  const ask = async (from, to) => {
    reads.length = 0;
    const answer = await containers.inspect(params(from, to), "packets");
    return answer.kind === "result" ? packetsOf(answer.value.inputFor({ trackId: SUBTITLE, from, to })) : answer.kind;
  };
  assert.equal(await ask(200, 230), "needs-ranges");
  arrived = true;
  return { source, ask, reads };
}
const STOPPED = [{ at: 205, lasts: 2, text: "First" }, { at: 221, lasts: 2, text: "Second" }, { at: 302, lasts: 2, text: "Later" }];

for (const [name, cluster] of [["a cluster it had passed", 21], ["the cluster it stopped in", 22]]) {
  test(`a line stated inside ${name} by a read that missed bytes is among the packets of its stretch`, async () => {
    const { source, ask } = await stoppedInside(STOPPED, { index: statedInside("Later", cluster) });
    assert.deepEqual(await ask(300, 310), source.packets("Later"));
    assert.deepEqual(await ask(200, 230), source.packets("First", "Second"));
  });
}

test("a line stated at the very block a read that missed bytes stopped at is among the packets of its stretch", async () => {
  // One portion holds the headers of three of the cluster's blocks, so the read stands at the fourth.
  const fourth = ({ file, clusterAt }) => {
    const blocks = [firstBlockOf(file, clusterAt[22])];
    while (blocks.length < 4) blocks.push(blocks.at(-1) + element(ID.SIMPLE_BLOCK, Buffer.alloc(204)).length);
    return blocks.at(-1);
  };
  const { source, ask } = await stoppedInside(STOPPED, { index: displaced("Later", fourth) });
  assert.equal(source.file[fourth(source)], ID.SIMPLE_BLOCK);
  assert.deepEqual(await ask(300, 310), source.packets("Later"));
  assert.deepEqual(await ask(200, 230), source.packets("First", "Second"));
});

test("a line stated in its place, in the cluster a read that missed bytes stopped in, is read on from there", async () => {
  const { source, ask, reads } = await stoppedInside(STOPPED);
  assert.deepEqual(await ask(220, 230), source.packets("Second"));
  assert.deepEqual(source.spanOf(reads), [22, 22]);
  assert.ok(reads.every(([from]) => from > source.clusterAt[22]), "what was read of the cluster is not read again");
});

test("after a seek the bytes a packet read needs are those of the asked place, and it answers once they are here", async () => {
  const source = film(SEEK);
  const held = new Set([0, 1, 2]);
  const { containers, params } = overOrchestrators(source, held);
  assert.equal((await containers.inspect(params(0, 10), "packets")).kind, "result");
  const waiting = await containers.inspect(params(230, 240), "packets");
  assert.equal(waiting.kind, "needs-ranges");
  assert.deepEqual(source.spanOf(waiting.ranges), [23, 23]);
  held.add(23);
  const answered = await containers.inspect(params(230, 240), "packets");
  assert.equal(answered.kind, "result");
  assert.deepEqual(packetsOf(answered.value.inputFor({ trackId: SUBTITLE, from: 230, to: 240 })), source.packets("Far"));
});

test("the cue of the place a viewer seeked to is published without a byte of the clusters before it", async () => {
  const source = film(SEEK);
  const { subtitles, params, reads, published } = overOrchestrators(source, new Set([0, 1, 2, 23]));
  assert.equal((await subtitles.inspectPackets(params(0, 10))).kind, "result");
  published.length = 0;
  reads.length = 0;
  await subtitles.inspectPackets(params(230, 240));
  assert.deepEqual(published.map(entry => entry.cues.map(cue => [cue.startSeconds, cue.endSeconds, cue.text])), [[[232, 235, "Far"]]]);
  assert.deepEqual(source.spanOf(reads), [23, 23]);
});

// An index that is not whole: what it leaves out is unknown, so the file is read as if it stated no line.

const replaced = (text, change) => entries => entries.map(entry => entry.text === text ? { ...entry, ...change } : entry);
const cueTime = seconds => uint32Element(ID.CUE_TIME, seconds * 1000);
/** The picture's entry of cluster 22 with a second position beside its own. */
const besidePicture = also => entries => entries.map(entry => entry.track === PICTURE && entry.cluster === 22 ? { ...entry, also } : entry);
const NO_TRACK = uint32Element(ID.CUE_CLUSTER_POSITION, 0), NO_PLACE = uintElement(ID.CUE_TRACK, SUBTITLE);
/** Damage at the entry of "Still shown", which leaves it, and what follows it, unread. */
const DAMAGED = {
  "an unreadable CuePoint header": entries => entries.flatMap(entry => entry.text === "Still shown" ? [{ raw: Buffer.alloc(2) }, entry] : [entry]),
  "a CuePoint unreadable after its time": replaced("Still shown", { raw: element(ID.CUE_POINT, Buffer.concat([cueTime(205), Buffer.alloc(8)])) }),
  "a CuePoint cut short by the end of the Cues": entries => [
    ...entries.slice(0, entries.findIndex(entry => entry.text === "Still shown")),
    { raw: element(ID.CUE_POINT, Buffer.concat([cueTime(205), Buffer.alloc(20)])).subarray(0, -20) }]
};

for (const [name, index] of Object.entries(DAMAGED)) {
  test(`a line stated after ${name} is read from the first cluster on`, async () => {
    const source = film(SHOWN, { index });
    const { packets, span } = await (await open(source))(230, 240);
    assert.deepEqual(packets, source.packets("Still shown"));
    assert.equal(span[0], 0);
  });

  test(`a line stated before ${name} is read from the first cluster on, and later stretches have their lines`, async () => {
    const source = film(SHOWN, { index });
    const ask = await open(source, { portionBytes: PORTION });
    const { packets, span } = await ask(120, 130);
    assert.deepEqual(packets, source.packets("Before"));
    assert.equal(span[0], 0);
    assert.deepEqual((await ask(230, 240)).packets, source.packets("Still shown"));
    assert.deepEqual((await ask(250, 260)).packets, source.packets("After"));
  });
}

for (const missing of ["time", "place"]) {
  test(`a line whose entry has no ${missing} is read from the first cluster on`, async () => {
    const source = film(SHOWN, { index: replaced("Still shown", { without: missing }) });
    const { packets, span } = await (await open(source))(230, 240);
    assert.deepEqual(packets, source.packets("Still shown"));
    assert.equal(span[0], 0);
  });
}

test("Cues with a checksum and a Void element among their entries are whole", async () => {
  const source = film(SEEK, { index: entries => [{ raw: element(ID.CRC32, Buffer.alloc(4)) }, ...entries.slice(0, 5), { raw: VOID }, ...entries.slice(5)] });
  const { packets, span } = await (await open(source))(230, 240);
  assert.deepEqual(packets, source.packets("Far"));
  assert.deepEqual(span, [23, 23]);
});

/** A line of 205 s with no end of its own, shown until the next one begins at 252 s. */
const UNENDED = {
  "an entry and a block of duration 0": { lasts: 0 },
  "a block without a duration under an entry with its true one": { lasts: 47, endless: true },
  "a block without a duration under an entry with a shorter one": { lasts: 2, endless: true }
};
const unended = (line, options) => film([{ at: 122, lasts: 3, text: "Before" }, { at: 205, text: "Open", ...line },
  { at: 252, lasts: 2, text: "Next" }], options);
const openLine = source => ({ ...source.packets("Open")[0], duration: 47 });
const CONSECUTIVE = [200, 210, 220, 230, 240, 250];

const BOTH_SIDES = [[120, 130], [250, 260]];

async function assertShownUntilTheNext(line, before) {
  const source = unended(line);
  const ask = await open(source);
  for (const [from, to] of before) await ask(from, to);
  assert.deepEqual((await ask(230, 240)).packets, [openLine(source)]);
}

for (const name of ["an entry and a block of duration 0", "a block without a duration under an entry with its true one"]) {
  test(`a line with ${name} is shown until the next one in a stretch between them asked for first`,
    () => assertShownUntilTheNext(UNENDED[name], []));
}

test("a line with an entry and a block of duration 0 is shown until the next one, the stretches on both sides read before",
  () => assertShownUntilTheNext(UNENDED["an entry and a block of duration 0"], BOTH_SIDES));

test("a line with a block without a duration is shown until the next one, the stretches on both sides read before",
  () => assertShownUntilTheNext(UNENDED["a block without a duration under an entry with its true one"], BOTH_SIDES));

async function assertShownInConsecutiveStretches(source) {
  const ask = await open(source);
  for (const from of CONSECUTIVE) {
    assert.deepEqual((await ask(from, from + 10)).packets, [openLine(source), ...(from === 250 ? source.packets("Next") : [])], `from ${from} s`);
  }
}

async function assertPublishedOnce(source) {
  const { subtitles, params, published } = overOrchestrators(source, new Set(source.clusterAt.keys()));
  for (const from of CONSECUTIVE) assert.equal((await subtitles.inspectPackets(params(from, from + 10))).kind, "result");
  assert.deepEqual(published.flatMap(entry => entry.cues.map(cue => [cue.startSeconds, cue.endSeconds, cue.text])),
    [[205, 252, "Open"], [252, 254, "Next"]]);
  assert.deepEqual(published.flatMap(entry => entry.withdrawn), []);
}

for (const [name, line] of Object.entries(UNENDED)) {
  test(`a line with ${name} is shown until the next one in each of consecutive stretches`,
    () => assertShownInConsecutiveStretches(unended(line)));

  test(`a line with ${name} is published once, with its end`, () => assertPublishedOnce(unended(line)));
}

test("a line without a duration in a file without Cues is shown until the next one, and published once", async () => {
  await assertShownInConsecutiveStretches(unended(UNENDED["an entry and a block of duration 0"], { index: null }));
  await assertPublishedOnce(unended(UNENDED["an entry and a block of duration 0"], { index: null }));
});

/** The lines the log has of the file's index after these stretches were asked for, twice each. */
async function indexLines(t, source, { label = "film.mkv", trackIds = [SUBTITLE], stretches = [[200, 210], [230, 240], [250, 260]] } = {}) {
  const lines = [];
  for (const level of ["info", "success", "warn", "error"]) t.mock.method(logger, level, line => { lines.push(String(line)); });
  const { containers, params } = overOrchestrators(source, new Set(source.clusterAt.keys()));
  for (const [from, to] of [...stretches, ...stretches]) {
    const asked = { ...params(from, to), packetInterval: { from, to, trackIds }, label, requestId: "request" };
    assert.equal((await containers.inspect(asked, "packets")).kind, "result");
  }
  return lines.filter(line => !line.startsWith("container: ") && !line.startsWith("media request="));
}

const REFUSED = [
  ["Cues damaged part of the way", /Cues/i, () => film(SHOWN, { index: DAMAGED["an unreadable CuePoint header"] })],
  ["no entry of the track", /entry|entries/i, () => film(SHOWN, { index: entries => entries.filter(entry => entry.track === PICTURE) })],
  ["an entry without a time", /time/i, () => film(SHOWN, { index: replaced("Still shown", { without: "time" }) })],
  ["an entry without a place", /place|position|cluster/i, () => film(SHOWN, { index: replaced("Still shown", { without: "place" }) })],
  ["an entry without a duration", /duration/i, () => film(SHOWN, { index: without("Still shown") })],
  ["an entry with a duration of 0", /duration/i, () => unended({ lasts: 0 })],
  ["an entry that names a place outside the clusters", /place|position|cluster/i,
    () => film(SHOWN, { index: displaced("Still shown", ({ file }) => file.length) })],
  ["an entry that names a place where no cluster starts", /place|position|cluster/i, () => film(MISPLACED, STATED_AT.block)],
  ["a block without a duration", /duration/i, () => unended({ lasts: 47, endless: true })]
];
for (const [name, reason, build] of REFUSED) {
  test(`the log says once that the index of a track is not used: ${name}`, async t => {
    const lines = await indexLines(t, build());
    assert.equal(lines.length, 1, lines.join("\n"));
    assert.match(lines[0], /"film\.mkv"/);
    assert.match(lines[0], /\b3\b/);
    assert.match(lines[0], reason);
  });
}

test("the log tells the reasons an index is not used apart", async t => {
  const said = [];
  for (const [, , build] of REFUSED) said.push(...await indexLines(t, build()));
  assert.equal(new Set(said).size, REFUSED.length, said.join("\n"));
});

test("the log names each track whose index is not used, once", async t => {
  const source = film([...SHOWN, { at: 206, lasts: 28, text: "Other", track: OTHER_SUBTITLE }],
    { index: entries => without("Other")(without("Still shown")(entries)) });
  const lines = await indexLines(t, source, { trackIds: [SUBTITLE, OTHER_SUBTITLE] });
  assert.equal(lines.length, 2, lines.join("\n"));
  for (const track of [SUBTITLE, OTHER_SUBTITLE]) assert.equal(lines.filter(line => new RegExp(`\\b${track}\\b`).test(line)).length, 1);
});

test("a file name with a newline, a quote and a backslash is written escaped in the line of the index", async t => {
  // A torrent's file name is untrusted: raw, it would forge a second line of the log.
  const label = 'a\nb"c\\d.mkv';
  const lines = await indexLines(t, film(SHOWN, { index: without("Still shown") }), { label });
  assert.equal(lines.length, 1, lines.join("\n"));
  assert.equal(lines[0].includes("\n"), false, "no raw newline");
  assert.ok(lines[0].includes(JSON.stringify(label)), lines[0]);
});

for (const [name, build] of [["a file without Cues", () => film(SHOWN, { index: null })], ["an index that states every line", () => film(SHOWN)]]) {
  test(`the log says nothing of ${name}`, async t => {
    assert.deepEqual(await indexLines(t, build(), { stretches: [[200, 210], [230, 240], [300, 310]] }), []);
  });
}

for (const missing of ["time", "place"]) {
  test(`an entry of the picture without a ${missing} leaves the index of the subtitle in use`, async t => {
    const source = film(SEEK, { index: entries => entries.map(entry =>
      entry.track === PICTURE && entry.cluster === 5 ? { ...entry, without: missing } : entry) });
    const { packets, span } = await (await open(source))(230, 240);
    assert.deepEqual(packets, source.packets("Far"));
    assert.deepEqual(span, [23, 23]);
    assert.deepEqual(await indexLines(t, source), []);
  });
}

/** Cues that may leave out a line of any track, with the reason `docs/logs.md` gives for each. */
const NOT_WHOLE = [
  ["a CuePoint header that cannot be read", "they could not be read to their end", { index: DAMAGED["an unreadable CuePoint header"] }],
  ["a last CuePoint cut short", "their last element is cut short", { index: DAMAGED["a CuePoint cut short by the end of the Cues"] }],
  ["a CuePoint unreadable after its time", "an entry could not be read whole", { index: DAMAGED["a CuePoint unreadable after its time"] }],
  ["a CuePoint longer than a portion", "an entry is larger than one read", { index: replaced("Still shown", { padded: true }) }],
  ["another element among the entries", "they hold an element that is no entry",
    { index: replaced("Still shown", { raw: element(ID.SEEK, Buffer.alloc(4)) }) }],
  ["an entry that names no track", "an entry names no track", { index: replaced("Still shown", { without: "track" }) }],
  ["a CuePoint with a time alone", "an entry names no track", { index: replaced("Still shown", { raw: element(ID.CUE_POINT, cueTime(205)) }) }],
  ["an empty CuePoint", "an entry names no track", { index: replaced("Still shown", { raw: element(ID.CUE_POINT, Buffer.alloc(0)) }) }],
  ["a position without a track beside the picture's", "an entry names no track", { index: besidePicture(NO_TRACK) }],
  ["a CuePoint whose duration is cut short", "an entry could not be read whole", { index: replaced("Still shown", { cut: true }) }],
  ["a CuePoint without a stated size", "they could not be read to their end",
    { index: replaced("Still shown", { raw: unknownSizeElement(ID.CUE_POINT, cueTime(205)) }) }]
];
for (const [name, reason, options] of NOT_WHOLE) {
  test(`Cues with ${name} are not used, and the log says why`, async t => {
    const source = film(SHOWN, options);
    const { packets, span } = await (await open(source, { portionBytes: PORTION }))(230, 240);
    assert.deepEqual(packets, source.packets("Still shown"));
    assert.equal(span[0], 0);
    const lines = await indexLines(t, source);
    assert.equal(lines.length, 1, lines.join("\n"));
    assert.ok(lines[0].includes(`track 3: ${reason};`), lines[0]);
  });
}

/** Cues the file is said to have and that cannot be read, with the reason `docs/logs.md` gives. */
const UNREADABLE = {
  "Cues without a stated size": { reason: "they have no stated size", cuesAs: bytes => unknownSizeElement(ID.CUES, bytes.subarray(8)) },
  "a SeekHead that names another element as the Cues": { reason: "the SeekHead names a place that holds none", cuesAs: bytes => element(ID.VOID, bytes) },
  "a SeekHead that names the end of the file as the Cues": { reason: "the SeekHead names a place that holds none", cuesAs: () => Buffer.alloc(0) }
};
for (const [name, { reason, ...options }] of Object.entries(UNREADABLE)) {
  test(`a file with ${name} is read from the first cluster on`, async () => {
    const source = film(SHOWN, options);
    const { packets, span } = await (await open(source))(230, 240);
    assert.deepEqual(packets, source.packets("Still shown"));
    assert.equal(span[0], 0);
  });

  test(`the log says once per track why the index is not used in a file with ${name}`, async t => {
    // Each track has a line after these stretches, so no read of them goes on to the Cues themselves.
    const source = film([...SHOWN, { at: 206, lasts: 28, text: "Other", track: OTHER_SUBTITLE },
      { at: 262, lasts: 2, text: "Other after", track: OTHER_SUBTITLE }], options);
    const lines = await indexLines(t, source, { trackIds: [SUBTITLE, OTHER_SUBTITLE], stretches: [[200, 210], [230, 240]] });
    assert.equal(lines.length, 2, lines.join("\n"));
    for (const track of [SUBTITLE, OTHER_SUBTITLE]) {
      assert.equal(lines.filter(line => line.includes(`"film.mkv": Cues not used for subtitle track ${track}: ${reason};`)).length, 1, lines.join("\n"));
    }
  });
}

test("the log names each of two tracks whose entries name one misplaced block, asked for one after the other", async t => {
  const block = ({ file, clusterAt }) => firstBlockOf(file, clusterAt[20]);
  const source = film([...MISPLACED, { at: 206, lasts: 28, text: "Other", track: OTHER_SUBTITLE }],
    { index: entries => displaced("Other", block)(displaced("Still shown", block)(entries)) });
  const lines = [];
  for (const level of ["info", "success", "warn", "error"]) t.mock.method(logger, level, line => { lines.push(String(line)); });
  const { containers, params } = overOrchestrators(source, new Set(source.clusterAt.keys()));
  for (const track of [SUBTITLE, OTHER_SUBTITLE]) {
    const answer = await containers.inspect({ ...params(230, 240), packetInterval: { from: 230, to: 240, trackIds: [track] } }, "packets");
    assert.equal(answer.kind, "result");
    assert.equal(lines.filter(line => line.includes(`track ${track}: an entry names a place where no cluster starts;`)).length, 1, `track ${track}`);
  }
});

for (const [name, reason, here, build] of [
  ["an entry without a duration", "an entry has no CueDuration", [0], () => film(SHOWN, { index: without("Still shown") })],
  ["a misplaced entry", "an entry names a place where no cluster starts", [0, 20], () => film(MISPLACED, STATED_AT.block)],
  ["a block without a duration", "a block has no duration", [0, 20], () => unended({ lasts: 47, endless: true })]
]) {
  test(`the log says why the index is not used while the read still waits for bytes: ${name}`, async t => {
    const lines = [];
    for (const level of ["info", "success", "warn", "error"]) t.mock.method(logger, level, line => { lines.push(String(line)); });
    const { containers, params } = overOrchestrators(build(), new Set(here));
    assert.equal((await containers.inspect(params(230, 240), "packets")).kind, "needs-ranges");
    assert.equal(lines.filter(line => line.includes(`track 3: ${reason};`)).length, 1, lines.join("\n"));
  });
}

// What a refused index leaves as it is.

for (const [name, options, clusters] of [
  // The entries after the unreadable header are not known: the last known cue of the picture is that of cluster 20.
  ["Cues that cannot be read after their middle", { index: DAMAGED["an unreadable CuePoint header"] }, [20, 24]],
  ["an entry that cannot be read whole", { index: DAMAGED["a CuePoint unreadable after its time"] }, [22, 24]],
  ["another element among the entries", { index: replaced("Still shown", { raw: element(ID.SEEK, Buffer.alloc(4)) }) }, [22, 24]],
  ["an entry of the subtitle without a place", { index: replaced("Still shown", { without: "place" }) }, [22, 24]],
  ["an entry that names no track", { index: replaced("Still shown", { without: "track" }) }, [22, 24]],
  ["a position without a track beside the picture's", { index: besidePicture(NO_TRACK) }, [22, 24]],
  ["a position of the subtitle without a place beside the picture's", { index: besidePicture(NO_PLACE) }, [22, 24]]
]) {
  test(`the sound is read from the picture's cue in a file with ${name}`, async () => {
    const { packets, span } = await (await open(film(SHOWN, options), { portionBytes: PORTION }))(230, 240, { trackIds: [SOUND] });
    const times = packets.map(packet => packet.time);
    assert.ok([230, 235].every(time => times.includes(time)), `frames at ${times}`);
    assert.deepEqual(span, clusters);
  });
}

const WITH_LATER = [...MISPLACED, { at: 302, lasts: 2, text: "Later" }, { at: 352, lasts: 2, text: "Last" }];

test("a misplaced entry refuses the index for its stretch alone", async () => {
  const source = film(WITH_LATER, STATED_AT.block);
  const ask = await open(source);
  assert.equal((await ask(230, 240)).span[0], 0);
  const { packets, span } = await ask(300, 310);
  assert.deepEqual(packets, source.packets("Later"));
  assert.deepEqual(span, [30, 30]);
});

test("a block without a duration refuses the index for every later stretch of its track, and for no other track", async t => {
  const lines = [{ at: 122, lasts: 3, text: "Before" }, { at: 205, lasts: 47, endless: true, text: "Open" }, { at: 252, lasts: 2, text: "Next" },
    { at: 302, lasts: 2, text: "Later" }, { at: 322, lasts: 2, text: "Last" }, { at: 303, lasts: 2, text: "Other", track: OTHER_SUBTITLE }];
  const source = film(lines);
  const ask = await open(source);
  await ask(300, 310);
  await ask(230, 240);
  const { packets, span } = await ask(320, 330);
  assert.deepEqual(packets, source.packets("Last"));
  // Read on from where the read from the first cluster stands, not from the line's own cluster.
  assert.ok(span[0] < 32, `clusters ${span}`);
  const other = await ask(300, 310, { trackIds: [OTHER_SUBTITLE] });
  assert.deepEqual(other.packets, source.packets("Other"));
  assert.deepEqual(other.span, [30, 30]);
  const logged = await indexLines(t, source, { stretches: [[230, 240], [320, 330]], trackIds: [OTHER_SUBTITLE] });
  assert.deepEqual(logged, []);
});

test("the log does not name a track read with the one whose entry is misplaced, whose own entry is right", async t => {
  const source = film([...MISPLACED, { at: 236, lasts: 2, text: "Other", track: OTHER_SUBTITLE }], STATED_AT.block);
  const logged = await indexLines(t, source, { trackIds: [SUBTITLE, OTHER_SUBTITLE], stretches: [[230, 240]] });
  assert.equal(logged.length, 1);
  assert.match(logged[0], new RegExp(`\\btrack ${SUBTITLE}\\b`));
});

test("the log gives the first of two reasons a track's index is refused for", async t => {
  const missing = { Between: "time", Far: "place" };
  const source = film(SEEK, { index: entries => entries.map(entry => ({ ...entry, without: missing[entry.text] })) });
  const logged = await indexLines(t, source);
  assert.equal(logged.length, 1, logged.join("\n"));
  assert.ok(logged[0].includes("track 3: an entry has no CueTime;"), logged[0]);
});

test("the packets of a file of another format are answered, and the log says nothing of an index", async t => {
  const lines = [];
  for (const level of ["info", "success", "warn", "error"]) t.mock.method(logger, level, line => { lines.push(String(line)); });
  const { containers, params } = overOrchestrators(film(SHOWN), new Set());
  // It refuses no index: only Matroska has Cues.
  const index = {};
  t.mock.method(containers, "containerFor", async () => ({ formatName: "mp4", label: "film.mp4", readPacketIndex: async () => index }));
  const answer = await containers.inspect(params(230, 240), "packets");
  assert.equal(answer.kind, "result");
  assert.equal(answer.value, index);
  assert.deepEqual(lines.filter(line => line.includes("Cues")), []);
});

for (const [name, build] of [
  ["a misplaced entry", () => film(MISPLACED, STATED_AT.block)],
  ["a block without a duration", () => unended({ lasts: 47, endless: true })]
]) {
  test(`the account of a request read again after ${name} holds every read of a cluster`, async () => {
    const account = { reads: 0, bytes: 0, lockMs: 0 };
    const source = build();
    const { asked, span } = await (await open(source, { portionBytes: PORTION }))(230, 240, { account });
    assert.equal(span[0], 0);
    // The header after the last cluster is read to plan the walk, outside the account.
    assert.equal(account.reads, asked.filter(read => source.spanOf([read])).length);
  });

  test(`a request withdrawn while it is read again after ${name} answers nothing`, async () => {
    const source = build();
    const fromTheFirst = reads => source.spanOf(reads)?.[0] === 0;
    const ask = await open(source, { portionBytes: PORTION });
    assert.equal(await ask(230, 240, { isCurrent: reads => !fromTheFirst(reads) }), null);
  });
}

// An entry whose size was changed covers the entries after it (`design.md`, item 2).

// `element` writes these identifiers in one byte and every size in four, the last of which are the size itself.
const ELEMENT_HEADER = 5;
const elementEnd = (bytes, at) => at + ELEMENT_HEADER + (bytes.readUInt32BE(at + 1) & 0x0fffffff);
/** The Cues with the elements that start at these places made longer by so many bytes, none of them moved. */
const grown = (bytes, places, length) => {
  const changed = Buffer.from(bytes);
  for (const at of places) changed.writeUInt32BE(changed.readUInt32BE(at + 1) + length, at + 1);
  return changed;
};
const pointAt = (bytes, seconds) => bytes.indexOf(cueTime(seconds)) - ELEMENT_HEADER;
const positionsIn = point => point + ELEMENT_HEADER + cueTime(0).length;
/** The first CuePoint of this time, or it and its CueTrackPositions, over the CuePoint after it but its last `spared` bytes. */
const overTheNextPoint = (seconds, { positionsToo = false, spared = 0 } = {}) => bytes => {
  const point = pointAt(bytes, seconds), next = elementEnd(bytes, point);
  return grown(bytes, positionsToo ? [point, positionsIn(point)] : [point], elementEnd(bytes, next) - next - spared);
};
/** The two CuePoints of this time as one with the CueTrackPositions of both. */
const joined = seconds => bytes => {
  const point = pointAt(bytes, seconds), next = elementEnd(bytes, point), end = elementEnd(bytes, next);
  const both = element(ID.CUE_POINT, Buffer.concat([bytes.subarray(point + ELEMENT_HEADER, next), bytes.subarray(positionsIn(next), end)]));
  return element(ID.CUES, Buffer.concat([bytes.subarray(CLUSTER_HEADER, point), both, bytes.subarray(end)]));
};
const overTheNextPositions = (seconds, { spared = 0 } = {}) => bytes => {
  const cues = joined(seconds)(bytes);
  const first = positionsIn(pointAt(cues, seconds)), second = elementEnd(cues, first);
  return grown(cues, [first], elementEnd(cues, second) - second - spared);
};
const AT_THE_PICTURE = [{ at: 122, lasts: 3, text: "Before" }, { at: 200, lasts: 33, text: "Still shown" }, { at: 252, lasts: 2, text: "After" }];
const TWO_LINES = [{ at: 122, lasts: 3, text: "Before" }, { at: 203, lasts: 1, text: "Short" }, { at: 205, lasts: 28, text: "Still shown" },
  { at: 252, lasts: 2, text: "After" }];

for (const [name, lines, cuesAs] of [
  ["the picture's CuePoint over the subtitle's", SHOWN, overTheNextPoint(200)],
  ["a CuePoint of the subtitle over its next", TWO_LINES, overTheNextPoint(203)],
  ["a CueTrackPositions over the next of its CuePoint", AT_THE_PICTURE, overTheNextPositions(200)],
  ["a CueTrackPositions over the CuePoint after its own", SHOWN, overTheNextPoint(200, { positionsToo: true })]
]) {
  test(`the line of an entry covered by a grown one is read from the first cluster on: ${name}`, async () => {
    const source = film(lines, { cuesAs });
    const { packets, span } = await (await open(source, { portionBytes: PORTION }))(230, 240);
    assert.deepEqual(packets, source.packets("Still shown"));
    assert.equal(span[0], 0);
  });

  test(`the log says once why Cues with a grown entry are not used: ${name}`, async t => {
    const logged = await indexLines(t, film(lines, { cuesAs }));
    assert.equal(logged.length, 1, logged.join("\n"));
    assert.ok(logged[0].includes('"film.mkv": Cues not used for subtitle track 3: an entry holds another entry;'), logged[0]);
  });

  test(`the sound is read from the picture's cue at 200 s, where a grown entry is: ${name}`, async () => {
    const { packets, span } = await (await open(film(lines, { cuesAs }), { portionBytes: PORTION }))(210, 220, { trackIds: [SOUND] });
    const times = packets.map(packet => packet.time);
    assert.ok([210, 215].every(time => times.includes(time)), `frames at ${times}`);
    assert.deepEqual(span, [20, 22]);
  });
}

for (const [name, lines, cuesAs] of [
  ["CuePoint", SHOWN, overTheNextPoint(200, { spared: 2 })],
  ["CueTrackPositions", AT_THE_PICTURE, overTheNextPositions(200, { spared: 2 })]
]) {
  test(`a ${name} grown over a part of the next one is an entry that could not be read whole`, async t => {
    const source = film(lines, { cuesAs });
    assert.deepEqual((await (await open(source, { portionBytes: PORTION }))(230, 240)).packets, source.packets("Still shown"));
    const logged = await indexLines(t, source);
    assert.equal(logged.length, 1, logged.join("\n"));
    assert.ok(logged[0].includes("track 3: an entry could not be read whole;"), logged[0]);
  });
}

test("a CuePoint with the positions of the picture and of the subtitle leaves the index in use", async t => {
  const source = film(AT_THE_PICTURE, { cuesAs: joined(200) });
  const { packets, span } = await (await open(source, { portionBytes: PORTION }))(230, 240);
  assert.deepEqual(packets, source.packets("Still shown"));
  assert.deepEqual(span, [20, 20]);
  assert.deepEqual(await indexLines(t, source), []);
});

// RFC 9559, section 5.1.5: the children of CueTrackPositions the reading makes no use of.
for (const [name, holding] of [
  ["CueRelativePosition", uintElement(0xf0, 12)],
  ["CueBlockNumber", uintElement(0x5378, 1)],
  ["CueCodecState", uintElement(0xea, 0)],
  ["CueReference", element(0xdb, uintElement(0x96, 200000))]
]) {
  test(`entries that hold a ${name} leave the index in use`, async t => {
    const source = film(SEEK, { index: entries => entries.map(entry => ({ ...entry, holding })) });
    const { packets, span } = await (await open(source, { portionBytes: PORTION }))(230, 240);
    assert.deepEqual(packets, source.packets("Far"));
    assert.deepEqual(span, [23, 23]);
    assert.deepEqual(await indexLines(t, source), []);
  });
}

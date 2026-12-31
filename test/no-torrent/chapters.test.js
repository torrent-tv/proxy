import test from "node:test";
import assert from "node:assert/strict";
import { MatroskaContainer } from "../../services/media/container/MatroskaContainer.js";
import { Mp4Container } from "../../services/media/container/Mp4Container.js";
import { ContainerOrchestrator } from "../../services/media/ContainerOrchestrator.js";
import { ChapterOrchestrator } from "../../services/media/ChapterOrchestrator.js";
import { MediaReadRequests } from "../../services/media/MediaReadRequests.js";
import { IndexMemory } from "../../services/storage/IndexMemory.js";
import { ChapterBytes, chapterResult, navigationSections } from "../../services/media/container/chapters.js";
import { BytesUnavailable } from "../../services/media/container/unavailable.js";
import { runEndFrom } from "../../utils/byte-ranges.js";
import { logger } from "../../utils/logger.js";
import { isStated } from "../../utils/own-words.js";
import { box, u32 } from "./helpers/mp4-file.js";
import { element } from "./helpers/matroska-file.js";
import { settle, until } from "./helpers/wait.js";
import { assertLinear, seeded } from "./helpers/matroska-growth.js";

const u64 = (value) => { const b = Buffer.alloc(8); b.writeBigUInt64BE(BigInt(value)); return b; };
const u16 = (value) => { const b = Buffer.alloc(2); b.writeUInt16BE(value); return b; };
const minimalElement = (id, ...parts) => element(id, Buffer.concat(parts.map((part) => typeof part === "string" ? Buffer.from(part) : part)), { sizeWidth: "minimal" });
const atom = (uid, start, title, ...more) => minimalElement(0xb6, minimalElement(0x73c4, u64(uid)), minimalElement(0x91, u64(start)),
  minimalElement(0x80, minimalElement(0x85, title)), ...more);
const edition = (...atoms) => minimalElement(0x45b9, ...atoms);
const mkv = (...fields) => Buffer.concat([minimalElement(0x1a45dfa3), minimalElement(0x18538067, ...fields)]);
const table = (type, width, entries) => box(type, Buffer.alloc(4), u32(entries.length / width), ...entries.map((value) => u32(value)));
const movie = (duration = 5000) => box("mvhd", Buffer.alloc(12), u32(1000), u32(duration));
const nero = (...items) => box("chpl", Buffer.alloc(4), Buffer.from([items.length]), ...items.map(([time, title]) => {
  const bytes = Buffer.from(title); return Buffer.concat([u64(time), Buffer.from([bytes.length]), bytes]);
}));
const mp4 = (...fields) => Buffer.concat([box("ftyp", Buffer.from("isom"), u32(0)), box("moov", ...fields)]);
function heldFile(bytes, ContainerClass, ranges = [[0, bytes.length - 1]]) {
  let reads = 0;
  const held = { ranges, read: async (start, end) => { reads++; return ranges.some(([a, b]) => start >= a && end <= b) ? bytes.subarray(start, end + 1) : null; } };
  const container = new ContainerClass({ fileSize: bytes.length, readRange: () => { throw new Error("Fetching reader called"); } });
  return { held, container, reads: () => reads };
}

test("Matroska chapter times are nanoseconds, UID strings preserve all bits", async () => {
  const bytes = mkv(minimalElement(0x1549a966, minimalElement(0x2ad7b1, u64(5000000))), minimalElement(0x1043a770,
    edition(atom(18446744073709551615n, 90000000000n, "OP"), atom(2, 180000000000n, "Story"))));
  const { held, container } = heldFile(bytes, MatroskaContainer);
  const result = await container.readChapters(held);
  assert.equal(result.state, "available");
  assert.equal(result.sections[0].uid, "18446744073709551615");
  assert.equal(result.sections[0].startSeconds, 90);
  assert.equal(result.sections[0].displayEndSeconds, 180);
  assert.equal(result.sections[0].endSeconds, null);
  assert.equal(result.sections[0].automaticSkipAllowed, false);
  assert.equal(result.tailContent, "unknown");
});

test("Matroska chapter header bytes are not read twice", async () => {
  const bytes = mkv(minimalElement(0x1043a770, edition(atom(1, 0, "Opening"))));
  const reads = [];
  const held = { ranges: [[0, bytes.length - 1]], read: async (start, end) => {
    reads.push([start, end]);
    return bytes.subarray(start, end + 1);
  } };
  const container = new MatroskaContainer({ fileSize: bytes.length, readRange: async () => null });
  assert.equal((await container.readChapters(held)).state, "available");
  const count = new Uint8Array(bytes.length);
  for (const [start, end] of reads) for (let at = start; at <= end; at++) count[at]++;
  assert.equal([...count].some((times) => times > 1), false);
});

test("chapter scans do not delay playback packet preparation for the same file", async () => {
  let finishChapters;
  let chapterStarted;
  const started = new Promise((resolve) => { chapterStarted = resolve; });
  const delayedChapters = new Promise((resolve) => { finishChapters = resolve; });
  const container = {
    readChapters: async () => { chapterStarted(); await delayedChapters; return { state: "absent", complete: true }; },
    readPacketIndex: async () => ({})
  };
  const orchestrator = new ContainerOrchestrator();
  orchestrator.containerFor = async () => container;
  const params = { sourceKey: "source", fileIndex: 0 };
  const chapters = orchestrator.inspect(params, "chapters");
  await started;
  let packetsFinished = false;
  const packets = orchestrator.inspect(params, "packets").then((result) => { packetsFinished = true; return result; });
  await settle();
  assert.equal(packetsFinished, true);
  finishChapters();
  assert.equal((await packets).kind, "result");
  assert.equal((await chapters).kind, "result");
});

test("nested Matroska chapters retain their declared parent identifiers", async () => {
  const bytes = mkv(minimalElement(0x1043a770, edition(atom(1, 0, "Part", atom(2, 1000000000, "Scene")))));
  const { held, container } = heldFile(bytes, MatroskaContainer);
  const result = await container.readChapters(held);

  assert.deepEqual(result.sections.map(({ id, parentId, titles }) => [id, parentId, titles[0].text]), [
    [result.editions[0].chapters[0].id, null, "Part"],
    [result.editions[0].chapters[0].children[0].id, result.editions[0].chapters[0].id, "Scene"]
  ]);
});

test("hidden parent does not hide a visible child; BCP47 replaces legacy language/country", async () => {
  const display = minimalElement(0x80, minimalElement(0x85, "Начало"), minimalElement(0x437c, "eng"), minimalElement(0x437d, "ru-RU"), minimalElement(0x437e, "us"));
  const bytes = mkv(minimalElement(0x1043a770, edition(atom(1, 0, "Parent", minimalElement(0x98, Buffer.from([1])),
    atom(2, 1000000000, "Child", display)))));
  const { held, container } = heldFile(bytes, MatroskaContainer);
  const result = await container.readChapters(held);
  assert.equal(result.sections.length, 1);
  assert.deepEqual(result.sections[0].titles[1].languages, ["ru-RU"]);
  assert.deepEqual(result.sections[0].titles[1].countries, []);
});

test("default ordered edition is retained but never flattened or silently replaced", async () => {
  const bytes = mkv(minimalElement(0x1043a770, edition(atom(1, 0, "Linear")),
    edition(minimalElement(0x45db, Buffer.from([1])), minimalElement(0x45dd, Buffer.from([1])), atom(2, 0, "Ordered", minimalElement(0x92, u64(1000000000))))));
  const { held, container } = heldFile(bytes, MatroskaContainer);
  const result = await container.readChapters(held);
  assert.equal(result.reason, "ordered-edition-playback");
  assert.equal(result.editions.length, 2);
  assert.equal(result.sections.length, 0);
});

test("ordered-only fields in ordinary chapters do not reject navigation", async () => {
  const bytes = mkv(minimalElement(0x1043a770, edition(atom(1, 0, "Part", minimalElement(0x6e67, Buffer.alloc(16)), minimalElement(0x6944, minimalElement(0x6955, Buffer.from([1])))))));
  const { held, container } = heldFile(bytes, MatroskaContainer);
  assert.equal((await container.readChapters(held)).state, "available");
});

test("chapters after a Cluster without SeekHead are found from headers", async () => {
  const bytes = mkv(minimalElement(0x1f43b675, Buffer.alloc(131072)), minimalElement(0x1043a770, edition(atom(1, 0, "Credits"))));
  const marker = bytes.indexOf(Buffer.from("1043a770", "hex"));
  const { held, container } = heldFile(bytes, MatroskaContainer, [[0, 31], [marker, bytes.length - 1]]);
  assert.equal((await container.readChapters(held)).sections[0].type, "credits");
});

test("SeekHead reaches chapters after media without reading Cluster bytes", async () => {
  const seek = (position) => minimalElement(0x114d9b74, minimalElement(0x4dbb,
    minimalElement(0x53ab, Buffer.from("1043a770", "hex")), minimalElement(0x53ac, u64(position))));
  const cluster = minimalElement(0x1f43b675, Buffer.alloc(131072));
  const bytes = mkv(seek(seek(0).length + cluster.length), cluster, minimalElement(0x1043a770, edition(atom(1, 0, "Scene"))));
  const marker = bytes.indexOf(Buffer.from("1043a770", "hex"), 64);
  const { held, container } = heldFile(bytes, MatroskaContainer, [[0, 63], [marker, bytes.length - 1]]);
  assert.equal((await container.readChapters(held)).sections[0].titles[0].text, "Scene");
});

test("walking available Cluster headers does not read video payloads", async () => {
  const bytes = mkv(...Array.from({ length: 150 }, () => minimalElement(0x1f43b675, Buffer.alloc(65536))),
    minimalElement(0x1043a770, edition(atom(1, 0, "Credits"))));
  const { held, container } = heldFile(bytes, MatroskaContainer);
  let requested = 0;
  held.read = async (start, end) => { requested += end - start + 1; return bytes.subarray(start, end + 1); };
  assert.equal((await container.readChapters(held)).state, "available");
  assert.ok(requested < 8192, `Read ${requested} bytes for header traversal`);
});

test("unknown-sized Cluster ends at next Segment-level chapter element", async () => {
  const bytes = Buffer.concat([minimalElement(0x1a45dfa3), Buffer.from("18538067ff1f43b675ff", "hex"), minimalElement(0xe7, Buffer.from([0])), minimalElement(0x1043a770, edition(atom(1, 0, "Scene")))]);
  const { held, container } = heldFile(bytes, MatroskaContainer);
  assert.equal((await container.readChapters(held)).state, "available");
});

test("missing traversal headers beyond media stay passive without a chapter location", async () => {
  const bytes = mkv(minimalElement(0x1f43b675, Buffer.alloc(131072)), minimalElement(0x1043a770, edition(atom(1, 0, "Scene"))));
  const { held, container } = heldFile(bytes, MatroskaContainer, [[0, 31]]);
  await assert.rejects(container.readChapters(held), (error) => error instanceof BytesUnavailable && error.passive === true);
});

test("missing chapter bytes are retryable, never absent", async () => {
  const bytes = mkv(minimalElement(0x1043a770, edition(atom(1, 0, "Scene"))));
  const { held, container } = heldFile(bytes, MatroskaContainer, [[0, 15]]);
  await assert.rejects(container.readChapters(held), BytesUnavailable);
  held.ranges = [[0, bytes.length - 1]];
  // The fake reader and range snapshot now both see the new bytes.
  held.read = async (start, end) => bytes.subarray(start, end + 1);
  assert.equal((await container.readChapters(held)).state, "available");
});

test("bad ranges and duplicate chapter identifiers reject malformed metadata", async () => {
  for (const fields of [edition(atom(1, 1000, "Scene", minimalElement(0x92, u64(999)))), edition(atom(1, 0, "Scene"), atom(1, 1000, "Other"))]) {
    const { held, container } = heldFile(mkv(minimalElement(0x1043a770, fields)), MatroskaContainer);
    await assert.rejects(container.readChapters(held));
  }
});

test("zero-length chapter marks and unnamed chapters survive", async () => {
  const { held, container } = heldFile(mkv(minimalElement(0x1043a770, edition(atom(1, 0, "", minimalElement(0x92, u64(0)))))), MatroskaContainer);
  const result = await container.readChapters(held);
  assert.equal(result.sections[0].endSeconds, 0);
  assert.equal(result.sections[0].type, "chapter");
});

test("MP4 chpl units differ from movie time scale and infer only navigation ends", async () => {
  const bytes = mp4(movie(), box("udta", nero([0, "OP"], [30000000, "Story"])));
  const { held, container } = heldFile(bytes, Mp4Container);
  const result = await container.readChapters(held);
  assert.equal(result.sections[1].startSeconds, 3);
  assert.equal(result.sections[1].displayEndSeconds, 5);
  assert.equal(result.sections[0].endSeconds, null);
});

test("moov at head does not require headers or bytes after moov", async () => {
  const prefix = mp4(movie(), box("udta", nero([0, "Scene"])));
  const bytes = Buffer.concat([prefix, box("mdat", Buffer.alloc(200000))]);
  const { held, container } = heldFile(bytes, Mp4Container, [[0, prefix.length - 1]]);
  assert.equal((await container.readChapters(held)).state, "available");
});

function qtFile({ edits = null, co64 = false, title = "Opening", nameBytes = null, language = 0, format = "text", external = false, fragmentedTrack = null, mediaBoxes = [] } = {}) {
  const name = nameBytes ?? Buffer.from(title), sample = Buffer.concat([u16(name.length), name]);
  const build = (offset) => {
    const tkhd = (id, enabled) => box("tkhd", Buffer.from([0, 0, 0, enabled ? 1 : 0]), Buffer.alloc(8), u32(id));
    const owner = box("trak", tkhd(1, true), box("tref", box("chap", u32(2))));
    const stsd = box("stsd", Buffer.alloc(4), u32(1), box(format, Buffer.alloc(6), u16(1)));
    const stbl = box("stbl", stsd, box("stsz", Buffer.alloc(4), u32(sample.length), u32(1)),
      table("stts", 2, [1, 1000]), table("stsc", 3, [1, 1, 1]), co64 ? box("co64", Buffer.alloc(4), u32(1), u64(offset)) : table("stco", 1, [offset]));
    const minf = box("minf", box("dinf", box("dref", Buffer.alloc(4), u32(1), box("url ", Buffer.from([0, 0, 0, external ? 0 : 1])))), stbl);
    const mdhd = box("mdhd", Buffer.alloc(12), u32(1000), u32(1000), u16(language));
    const track = box("trak", tkhd(2, false), ...(edits ? [box("edts", box("elst", Buffer.alloc(4), u32(edits.length), ...edits.map(([duration, media]) => Buffer.concat([u32(duration), u32(media < 0 ? 0xffffffff : media), u16(1), u16(0)]))))] : []), box("mdia", mdhd, ...mediaBoxes, minf));
    return mp4(movie(), owner, track, ...(fragmentedTrack === null ? [] : [box("mvex", box("trex", Buffer.alloc(4), u32(fragmentedTrack), Buffer.alloc(16)))]));
  };
  const prefix = build(0);
  return Buffer.concat([build(prefix.length + 8), box("mdat", sample)]);
}

test("QuickTime chapter track is read by reference even when that track is disabled", async () => {
  const { held, container } = heldFile(qtFile({ co64: true }), Mp4Container);
  const result = await container.readChapters(held);
  assert.equal(result.sections[0].titles[0].text, "Opening");
  assert.equal(result.sections[0].startSeconds, 0);
  assert.equal(result.sections[0].endSeconds, 1);
});

test("fragmented chapter samples are refused without claiming absence or completeness", async () => {
  const { held, container } = heldFile(qtFile({ fragmentedTrack: 2 }), Mp4Container);
  await assert.rejects(container.readChapters(held), /chapter-fragmented-track/);
});

test("fragmented video does not reject an ordinary chapter track", async () => {
  const { held, container } = heldFile(qtFile({ fragmentedTrack: 1 }), Mp4Container);
  assert.equal((await container.readChapters(held)).state, "available");
});

test("QuickTime legacy English uses Macintosh encoding while tx3g uses Unicode", async () => {
  for (const [format, nameBytes] of [["text", Buffer.from([0x43, 0x61, 0x66, 0x8e])], ["tx3g", Buffer.from("Café")]]) {
    const { held, container } = heldFile(qtFile({ format, nameBytes }), Mp4Container);
    assert.equal((await container.readChapters(held)).sections[0].titles[0].text, "Café");
  }
});

test("QuickTime text refuses an unsupported Macintosh encoding explicitly", async () => {
  const { held, container } = heldFile(qtFile({ language: 11 }), Mp4Container);
  await assert.rejects(container.readChapters(held), /chapter-text-encoding:11/);
});

test("QuickTime empty edit and repeated edits map chapter samples into movie time", async () => {
  const { held, container } = heldFile(qtFile({ edits: [[2000, -1], [1000, 0], [1000, 0]] }), Mp4Container);
  const result = await container.readChapters(held);
  assert.deepEqual(result.sections.map((item) => [item.startSeconds, item.endSeconds]), [[2, 3], [3, 4]]);
});

test("QuickTime edits retain the chapter active at a trimmed media start", async () => {
  const { held, container } = heldFile(qtFile({ edits: [[500, 500]] }), Mp4Container);
  const result = await container.readChapters(held);
  assert.deepEqual(result.sections.map((item) => [item.startSeconds, item.endSeconds]), [[0, 0.5]]);
});

test("external chapter data is refused rather than fetched", async () => {
  const { held, container } = heldFile(qtFile({ external: true }), Mp4Container);
  await assert.rejects(container.readChapters(held), /external-chapter-data-reference/);
});

test("ordinary navigation end does not prove a later scene is absent", () => {
  const section = navigationSections({ chapters: [{ id: "1", startSeconds: 0, endSeconds: null, enabled: true, hidden: false, titles: [{ text: "Credits" }], children: [] }] }, 100)[0];
  assert.equal(section.endSource, "navigation");
  assert.equal(section.automaticSkipAllowed, false);
  assert.equal(section.confidence, "unconfirmed");
});

test("an ordinary chapter stays unclassified with declared confidence", () => {
  const section = navigationSections({ chapters: [{ id: "2", startSeconds: 4, endSeconds: null,
    enabled: true, hidden: false, titles: [{ text: "Scene 2" }], children: [] }] })[0];
  assert.equal(section.type, "chapter");
  assert.equal(section.classification, "unclassified");
  assert.equal(section.confidence, "declared");
});

// When a file's chapters are read, and what is said of them (torrent-tv/meta#574, AC 4.1, OpenSpec change `chapters-store`).

const SOURCE = "0123456789abcdef";
const SCENE = mkv(minimalElement(0x1043a770, edition(atom(1, 0, "Scene"))));

/**
 * The reading of a file's chapters over bytes that the check lets arrive, by the real container and the real requests.
 *
 * @param {import("node:test").TestContext} t
 * @param {object} [params] - More of what the reader is given of a file.
 */
function readingScene(t, params = {}) {
  const lines = [];
  for (const level of ["info", "warn"]) t.mock.method(logger, level, (line) => { lines.push(String(line)); });
  let ranges = [[0, 15]];
  const containers = new ContainerOrchestrator();
  const requests = new MediaReadRequests({ read: (given, statement) => containers.inspect(given, statement) });
  const inspect = t.mock.method(containers, "inspect");
  const results = [], withdrawn = [];
  const readHeld = async (start, end) => (ranges.some(([a, b]) => start >= a && end <= b) ? SCENE.subarray(start, end + 1) : null);
  const chapters = new ChapterOrchestrator({
    containers,
    subscribe: (source, file, listener) => requests.subscribe(source, file, listener),
    withdraw: (sourceKey, fileIndex) => {
      withdrawn.push([sourceKey, fileIndex]);
      requests.retain(sourceKey, fileIndex, (_params, statement) => statement !== "chapters");
    },
    onChanged: (event) => { results.push(event); },
    log: (line) => { lines.push(line); },
    fileFor: async (sourceKey, fileIndex) => {
      const given = { sourceKey, fileIndex, fileSize: SCENE.length, readRange: readHeld, heldRanges: async () => ranges, readHeld,
        onReadResult: (statement, result) => requests.record(given, statement, result), ...params };
      return given;
    }
  });
  t.after(() => chapters.forget(SOURCE));
  return {
    chapters, requests, results, withdrawn,
    /** How often the container was asked for chapters. */
    reads: () => inspect.mock.calls.filter(({ arguments: [, statement] }) => statement === "chapters").length,
    /** The lines of the readings that wait. */
    waits: () => lines.filter((line) => /^\[material\] (?:waits|forgotten) /.test(line)),
    says: (state, count = 1) => until(() => results.filter(({ result }) => result.state === state).length >= count, `the state ${state}`),
    /** The rest of the file is here. */
    arrive(fileIndex = 0) {
      ranges = [[0, SCENE.length - 1]];
      requests.bytesChanged(SOURCE, fileIndex);
    }
  };
}

test("a file's chapters are read once however often they are asked for, go on when bytes arrive, and are read no more when they are complete (AC 4.1)", { timeout: 10_000 }, async (t) => {
  const { chapters, results, reads, says, arrive, withdrawn } = readingScene(t);
  chapters.read(SOURCE, 0);
  chapters.read(SOURCE, 0);
  await says("pending");
  chapters.read(SOURCE, 0);
  await settle(3);
  assert.equal(reads(), 1, "bytes that have not come are not asked of the container again");
  arrive();
  await says("available");
  const last = results.at(-1);
  assert.deepEqual([last.sourceKey, last.fileIndex, last.result.complete, last.result.sections.map(({ titles }) => titles[0].text)], [SOURCE, 0, true, ["Scene"]]);
  const before = [reads(), results.length];
  chapters.read(SOURCE, 0);
  arrive();
  await settle(3);
  assert.deepEqual([reads(), results.length], before);
  assert.deepEqual(withdrawn, []);
});

test("each file of a source has a reading of its own (AC 4.1)", { timeout: 10_000 }, async () => {
  const reads = [], results = [];
  const chapters = new ChapterOrchestrator({
    containers: { inspect: async (params) => {
      reads.push(params.fileIndex);
      const value = chapterResult("available", { sections: [{ id: `file:${params.fileIndex}`, startSeconds: params.fileIndex + 10 }] });
      params.acceptChapterResult(value);
      await params.onReadResult("chapters", { kind: "result", value });
    } },
    fileFor: async (sourceKey, fileIndex) => ({ sourceKey, fileIndex }),
    onChanged: (event) => { results.push(event); }
  });
  for (const fileIndex of [0, 0, 1]) chapters.read("source", fileIndex);
  await until(() => results.length >= 2, "both files to be read");
  await settle(3);
  assert.deepEqual(reads.sort(), [0, 1]);
  assert.deepEqual(results.map(({ sourceKey, fileIndex, result }) => [sourceKey, fileIndex, result.sections[0].startSeconds]).sort(([, one], [, other]) => one - other),
    [["source", 0, 10], ["source", 1, 11]]);
});

test("a reading that waits for bytes is given up with its demand when nobody wants the file, and the next request begins again (AC 4.1)", { timeout: 10_000 }, async (t) => {
  const { chapters, results, reads, says, arrive, withdrawn } = readingScene(t);
  chapters.read(SOURCE, 0);
  await says("pending");
  const asked = [];
  chapters.releaseUnwanted((...file) => { asked.push(file); return true; });
  assert.deepEqual([asked, withdrawn], [[[SOURCE, 0]], []], "a file that is wanted goes on");
  chapters.releaseUnwanted(() => false);
  assert.deepEqual(withdrawn, [[SOURCE, 0]]);
  const { length } = results;
  arrive();
  await settle(5);
  assert.deepEqual([reads(), results.length], [1, length], "bytes that arrive afterwards read nothing");
  chapters.read(SOURCE, 0);
  await says("available");
});

test("a complete result stays when nobody wants the file, and is not read again (AC 4.1)", { timeout: 10_000 }, async (t) => {
  const { chapters, reads, says, arrive, withdrawn } = readingScene(t);
  arrive();
  chapters.read(SOURCE, 0);
  await says("available");
  chapters.releaseUnwanted(() => false);
  assert.deepEqual(withdrawn, []);
  chapters.read(SOURCE, 0);
  await settle(3);
  assert.equal(reads(), 1);
});

for (const [what, giveUp] of [
  ["forgotten with its source", (chapters) => chapters.forget("source")],
  ["given up as nobody wants the file", (chapters) => chapters.releaseUnwanted(() => false)]
]) {
  test(`a reading ${what} before its first result says nothing afterwards (AC 4.1)`, { timeout: 10_000 }, async () => {
    const results = [];
    let finish, inspected = 0;
    const chapters = new ChapterOrchestrator({ containers: { inspect: async () => { inspected += 1; } },
      fileFor: () => new Promise((resolve) => { finish = resolve; }), onChanged: (event) => { results.push(event); } });
    chapters.read("source", 0);
    await settle();
    giveUp(chapters);
    finish({ sourceKey: "source", fileIndex: 0 });
    await settle(3);
    assert.deepEqual([inspected, results], [0, []]);
  });
}

test("a reading waits for its room, holds the size of its result, and gives it back when the source is forgotten (AC 4.1)", { timeout: 10_000 }, async (t) => {
  let requests;
  const memory = new IndexMemory({ reviseBudget: () => {}, changed: () => requests?.memoryChanged() });
  const scene = readingScene(t, { packetMemory: memory.forFile(SOURCE, 0) });
  ({ requests } = scene);
  scene.arrive();
  scene.chapters.read(SOURCE, 0);
  await scene.says("pending");
  assert.equal(scene.results.at(-1).result.resource, "memory");
  assert.equal(memory.held(), 0);
  memory.allow(memory.wanted());
  await scene.says("available");
  const { result } = scene.results.at(-1);
  assert.equal(memory.held(), Buffer.byteLength(JSON.stringify(result)));
  scene.chapters.forget(SOURCE);
  assert.equal(memory.held(), 0);
});

test("a reading whose bytes are not here says once what it waits for, and that it is forgotten when it is given up (AC 4.1)", { timeout: 10_000 }, async (t) => {
  const { chapters, says, waits } = readingScene(t);
  chapters.read(SOURCE, 0);
  await says("pending");
  chapters.read(SOURCE, 0);
  await settle(3);
  assert.deepEqual(waits(), ["[material] waits file=01234567:0 for=chapters"]);
  chapters.releaseUnwanted(() => false);
  assert.deepEqual(waits().slice(1), ["[material] forgotten file=01234567:0 for=chapters"]);
});

test("a reading whose bytes are here says no wait (AC 4.1)", { timeout: 10_000 }, async (t) => {
  const { chapters, says, arrive, waits } = readingScene(t);
  arrive();
  chapters.read(SOURCE, 0);
  await says("available");
  assert.deepEqual(waits(), []);
});

/**
 * The reading over containers that answer when the check says: each read they are asked for is in `reads`, with the file's
 * `onReadResult` to answer it.
 *
 * @param {object} [parts] - `fileFor` and `inspect` of the check.
 */
function answeredScene({ fileFor = async (sourceKey, fileIndex) => ({ sourceKey, fileIndex }), inspect = async () => {} } = {}) {
  const reads = [], results = [], lines = [], withdrawn = [], listeners = new Map();
  const chapters = new ChapterOrchestrator({
    containers: { inspect: async (params) => { reads.push(params); await inspect(reads.length); } },
    subscribe: (_source, fileIndex, listener) => { listeners.set(fileIndex, listener); return () => listeners.delete(fileIndex); },
    withdraw: (_source, fileIndex) => { withdrawn.push(fileIndex); },
    fileFor,
    onChanged: (event) => { results.push(event); },
    log: (line) => { lines.push(line); }
  });
  return { chapters, reads, results, lines, withdrawn,
    bytesArrive: (fileIndex = 0) => listeners.get(fileIndex)({ kind: "bytes-changed" }),
    answer: (result, read = 0) => reads[read].onReadResult("chapters", result) };
}
const missing = { kind: "needs-ranges", ranges: [[16, 31]] };
const whole = () => ({ kind: "result", value: chapterResult("available", { sections: [{ id: "1", startSeconds: 0 }] }) });

test("a file that the proxy does not know at the first request is read after the next one (AC 4.1)", { timeout: 10_000 }, async () => {
  let known = false;
  const { chapters, reads } = answeredScene({ fileFor: async (sourceKey, fileIndex) => (known ? { sourceKey, fileIndex } : null) });
  chapters.read("source", 0);
  await settle(3);
  assert.equal(reads.length, 0);
  known = true;
  chapters.read("source", 0);
  await until(() => reads.length === 1, "the file to be read");
});

test("a reading that failed is not begun again by a request, and is by bytes that arrive (AC 4.1)", { timeout: 10_000 }, async () => {
  const { chapters, reads, results, bytesArrive } = answeredScene({ inspect: async (count) => { if (count === 1) throw new Error("no head"); } });
  chapters.read("source", 0);
  await until(() => results.length === 1, "the failure");
  assert.equal(results[0].result.state, "error");
  await settle(3);
  chapters.read("source", 0);
  await settle(3);
  assert.equal(reads.length, 1);
  bytesArrive();
  await until(() => reads.length === 2, "the file to be read again");
});

test("a reading forgotten while the containers read is current no more and says nothing when it ends (AC 4.1)", { timeout: 10_000 }, async () => {
  const { chapters, reads, results, answer } = answeredScene();
  chapters.read("source", 0);
  await until(() => reads.length === 1, "the file to be read");
  assert.equal(reads[0].isCurrent(), true);
  chapters.forget("source");
  assert.equal(reads[0].isCurrent(), false);
  await answer(whole());
  assert.deepEqual(results, []);
});

test("a wait is said once however often the containers find bytes missing, and ends with a complete result (AC 4.1)", { timeout: 10_000 }, async () => {
  const { chapters, reads, lines, answer } = answeredScene();
  chapters.read("source", 0);
  await until(() => reads.length === 1, "the file to be read");
  await answer(missing);
  await answer(missing);
  assert.deepEqual(lines, ["[material] waits file=source:0 for=chapters"]);
  await answer(whole());
  chapters.forget("source");
  assert.equal(lines.length, 1, "nothing waited when the source was forgotten");
});

test("giving up the reading of one file leaves that of another file of the source (AC 4.1)", { timeout: 10_000 }, async () => {
  const { chapters, reads, results, withdrawn, answer } = answeredScene();
  chapters.read("source", 0);
  chapters.read("source", 1);
  await until(() => reads.length === 2, "both files to be read");
  chapters.releaseUnwanted((_source, fileIndex) => fileIndex === 1);
  assert.deepEqual(withdrawn, [0]);
  await answer(whole(), reads.findIndex(({ fileIndex }) => fileIndex === 1));
  assert.deepEqual(results.map(({ fileIndex }) => fileIndex), [1]);
});

test("withdrawn chapter read cannot reserve memory after its last byte arrives", async () => {
  let finish, current = true, accepted = false;
  const containers = new ContainerOrchestrator();
  containers.cache.set("source:0", { readChapters: () => new Promise((resolve) => { finish = resolve; }) });
  const work = containers.inspect({ sourceKey: "source", fileIndex: 0, isCurrent: () => current,
    acceptChapterResult: () => { accepted = true; } }, "chapters");
  await settle();
  current = false;
  finish({ version: 1, state: "available", complete: true });
  assert.equal((await work).reason, "request-obsolete");
  assert.equal(accepted, false);
});

test("container forget prevents stale detection from repopulating its cache", async () => {
  const containers = new ContainerOrchestrator();
  let finish;
  const work = containers.containerFor({ sourceKey: "source", fileIndex: 0, fileSize: 16, readRange: () => new Promise((resolve) => { finish = resolve; }) });
  await settle();
  containers.forget("source", 0);
  finish(Buffer.alloc(16)); await assert.rejects(work, /withdrawn/);
  assert.equal(containers.known("source", 0), undefined);
});

// The chapter reader over many held runs (torrent-tv/meta#582).

test("sixteen times as many Clusters in as many held runs take less than 64 times as long to pass for the chapters", async () => {
  await assertLinear(1000, async (count) => {
    const cluster = minimalElement(0x1f43b675, Buffer.alloc(16));
    const chapters = minimalElement(0x1043a770, edition(atom(1, 0, "Credits")));
    const bytes = mkv(...Array.from({ length: count }, () => cluster), chapters);
    const first = bytes.indexOf(cluster);
    // Of each Cluster all but its last byte has arrived; the file's head is in the first run, the chapters in the last.
    const ranges = Array.from({ length: count }, (_, place) =>
      [place === 0 ? 0 : first + place * cluster.length, first + (place + 1) * cluster.length - 2]);
    ranges.push([bytes.length - chapters.length, bytes.length - 1]);
    const container = new MatroskaContainer({ fileSize: bytes.length, readRange: async () => null });
    const held = { ranges, read: async (start, end) => bytes.subarray(start, end + 1) };
    return async () => async () => {
      assert.equal((await container.readChapters(held)).state, "available");
    };
  });
});

test("chapter bytes are read exactly when one held run has all of them, at the edges of the runs too", async () => {
  const file = Buffer.from(Array.from({ length: 48 }, (_, at) => at));
  for (let seed = 0; seed < 200; seed += 1) {
    const random = seeded(58900 + seed);
    // Sorted runs that do not overlap, some touching, and none at all for some seeds.
    const ranges = [];
    for (let at = Math.floor(random() * 3); at < file.length && seed % 20 !== 0;) {
      const last = Math.min(file.length - 1, at + Math.floor(random() * 8));
      ranges.push([at, last]);
      at = last + 1 + (random() < 0.4 ? 0 : 1 + Math.floor(random() * 3));
    }
    // An MP4 file's `moov` is added behind the held runs, out of order and over them (`readMp4Chapters`).
    if (seed % 2 === 1) {
      const from = Math.floor(random() * 40);
      ranges.push([from, from + Math.floor(random() * 8)]);
    }
    for (let start = 0; start < file.length; start += 1) {
      for (let length = 1; length <= 10 && start + length <= file.length; length += 1) {
        const expected = ranges.some(([from, to]) => from <= start && to >= start + length - 1);
        const reader = new ChapterBytes({ ranges, read: async (first, last) => file.subarray(first, last + 1) }, file.length);
        const where = `seed ${58900 + seed}, ${length} bytes at ${start}`;
        if (expected) {
          assert.deepEqual(await reader.bytes(start, length), file.subarray(start, start + length), where);
        } else {
          await assert.rejects(reader.bytes(start, length), BytesUnavailable, where);
        }
      }
    }
  }
});

test("a held run reaches to one past its last byte, and no further than the position asked from where none holds it", () => {
  const ranges = [[2, 4], [8, 9]];
  assert.deepEqual([0, 2, 4, 5, 7, 8, 10, 12].map((at) => runEndFrom(ranges, at)), [0, 5, 5, 5, 7, 10, 10, 12]);
});

// A title that is not valid in its encoding is damage of the file (torrent-tv/meta#574, AC 6, OpenSpec change
// `chapter-title-encoding`).

/** Each decoder of a title: bytes that are not valid in its encoding, and a valid title with what it reads as. */
const TITLES = [
  ["UTF-8 title of an MP4 chapter list", (title) => [mp4(movie(), box("udta", nero([0, title]))), Mp4Container],
    [0x43, 0xc3, 0x28], [...Buffer.from("Café")], "Café"],
  ["UTF-16BE title of an MP4 chapter list", (title) => [mp4(movie(), box("udta", nero([0, title]))), Mp4Container],
    [0xfe, 0xff, 0xd8, 0x00], [0xfe, 0xff, 0x04, 0x1f], "П"],
  ["UTF-16LE title of an MP4 chapter list", (title) => [mp4(movie(), box("udta", nero([0, title]))), Mp4Container],
    [0xff, 0xfe, 0x41], [0xff, 0xfe, 0x1f, 0x04], "П"],
  ["UTF-8 title of a QuickTime tx3g chapter track", (title) => [qtFile({ format: "tx3g", nameBytes: title }), Mp4Container],
    [0x43, 0xc3, 0x28], [...Buffer.from("Café")], "Café"],
  ["title of a Matroska chapter", (title) => [mkv(minimalElement(0x1043a770, edition(atom(1, 0, title)))), MatroskaContainer],
    [0x43, 0xc3, 0x28], [...Buffer.from("Начало")], "Начало"]
];

for (const [what, file, invalid, valid, title] of TITLES) {
  test(`a valid ${what} is read`, async () => {
    const { held, container } = heldFile(...file(Buffer.from(valid)));
    assert.equal((await container.readChapters(held)).sections[0].titles[0].text, title);
  });

  test(`a ${what} that is not valid in its encoding is refused with the reader's statement`, async () => {
    const { held, container } = heldFile(...file(Buffer.from(invalid)));
    await assert.rejects(container.readChapters(held), (error) => isStated(error));
  });

  test(`a ${what} that is not valid ends the chapter read with the reader's words and no unexpected fault`,
    async (t) => {
      t.mock.method(logger, "warn", () => {});
      const { held, container } = heldFile(...file(Buffer.from(invalid)));
      const orchestrator = new ContainerOrchestrator();
      orchestrator.containerFor = async () => container;
      const answer = await orchestrator.inspect({ sourceKey: "source", fileIndex: 0, readHeld: held.read,
        heldRanges: async () => held.ranges }, "chapters");
      assert.deepEqual([answer.kind, answer.reason, answer.isUnexpected, typeof answer.message],
        ["terminal", "media-read-failed", undefined, "string"]);
    });
}

test("a language of an MP4 chapter track that is not valid UTF-8 is refused with the reader's statement",
  async () => {
    const elng = box("elng", Buffer.alloc(4), Buffer.from([0x65, 0xc3, 0x28]));
    const { held, container } = heldFile(qtFile({ mediaBoxes: [elng] }), Mp4Container);
    await assert.rejects(container.readChapters(held), (error) => isStated(error));
  });

test("every byte of a Macintosh title is a character, so such a title is always read", async () => {
  // 0x8e is "é" in Mac OS Roman, language 0, and "О" in Mac OS Cyrillic, language 32.
  for (const [language, expected] of [[0, "é"], [32, "О"]]) {
    for (let byte = 1; byte < 256; byte++) {
      const { held, container } = heldFile(qtFile({ language, nameBytes: Buffer.from([0x41, byte]) }), Mp4Container);
      const text = (await container.readChapters(held)).sections[0].titles[0].text;
      assert.equal(text.length, 2, `language ${language}, byte ${byte}`);
      if (byte === 0x8e) assert.equal(text, `A${expected}`);
    }
  }
});


import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import ffmpegBin from "ffmpeg-static";
import { AviContainer } from "../../services/media/container/AviContainer.js";
import { IndexMemory } from "../../services/storage/IndexMemory.js";
import { IndexMemoryUnavailable } from "../../services/media/container/memory-unavailable.js";
import { ContainerOrchestrator } from "../../services/media/ContainerOrchestrator.js";
import { directSegmentInput } from "../../services/media/direct-segment-input.js";
import { MediaReadRequests } from "../../services/media/MediaReadRequests.js";
import { MediaReadParams } from "../../services/server/MediaReadParams.js";
import { MachineBudget } from "../../services/storage/MachineBudget.js";
import { DownloadMaps } from "../../services/viewer/DownloadMaps.js";
import { recordingLogger } from "./helpers/logger.js";
import { minuteOfFilm, readerOf, waveFormat } from "./helpers/open-dml-avi.js";
import { settle } from "./helpers/wait.js";

// A generated local file only; no torrent.
//
// The soundtrack of an indexed AVI is stated from its index into memory the
// shared budget grants. Field 2026-10-10 (torrent-tv/meta#166): the table asked
// for that memory block by block, was discarded at each refusal and built
// again, and a two-hour film's soundtrack was refused 3485 times without an
// encoder ever starting. The index says how many packets there are, so the
// first refusal names the whole table, and one grant is enough.
test("an indexed AVI's soundtrack asks the budget for its whole packet table at once", async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "ttv166-avi-memory-"));
  try {
    const file = path.join(directory, "source.avi");
    const made = spawnSync(ffmpegBin, ["-v", "error", "-f", "lavfi", "-i", "testsrc2=size=64x64:rate=5",
      "-f", "lavfi", "-i", "sine=sample_rate=48000", "-t", "120", "-c:v", "mpeg4", "-vtag", "XVID",
      "-c:a", "libmp3lame", "-b:a", "32k", "-f", "avi", file], { windowsHide: true, encoding: "utf8" });
    assert.equal(made.status, 0, made.stderr);
    const bytes = await fs.readFile(file);
    const memory = new IndexMemory({});
    const container = new AviContainer({ fileSize: bytes.length, readRange: async (start, end) => bytes.subarray(start, end + 1),
      packetMemory: memory.forFile("local", 0) });
    /** Reads until the budget stops refusing, granting what it is told each time; the number of refusals. */
    const refusalsOf = async read => {
      for (let refusals = 0; ; refusals++) {
        try {
          await read();
          return refusals;
        } catch (error) {
          if (!(error instanceof IndexMemoryUnavailable)) throw error;
          assert.ok(refusals < 50, `still refused after ${refusals} grants; the budget is told ${memory.wanted()} bytes`);
          memory.allow(memory.wanted());
        }
      }
    };
    // The declarations and the AVI index first, which the soundtrack table is stated from.
    await refusalsOf(() => container.supportsOriginalSourceRanges());
    const audio = (await container.readTracks()).find(track => track.type === "audio");
    const refusals = await refusalsOf(() => container.readPacketIndex());
    assert.equal(refusals, 1, "the soundtrack table is refused once and names all it needs");
    const index = await container.readPacketIndex();
    assert.ok(index.boundsOf(audio.trackNumber).end > 119, "the table holds the whole soundtrack");
  } finally {
    const absolute = path.resolve(directory);
    assert.ok(path.basename(absolute).startsWith("ttv166-avi-memory-"));
    await fs.rm(absolute, { recursive: true, force: true });
  }
});

// torrent-tv/meta#178: a refused table is not counted and reserved again by
// every reader while the memory's owner says it still would not fit — and the
// refusal ends as soon as it would, including when bytes are released under an
// unchanged allowance, which raises no memory event.
test("an indexed AVI's refused soundtrack table is asked for again only when it would fit", async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "ttv178-avi-refusal-"));
  try {
    const file = path.join(directory, "source.avi");
    const made = spawnSync(ffmpegBin, ["-v", "error", "-f", "lavfi", "-i", "testsrc2=size=64x64:rate=5",
      "-f", "lavfi", "-i", "sine=sample_rate=48000", "-t", "60", "-c:v", "mpeg4", "-vtag", "XVID",
      "-c:a", "libmp3lame", "-b:a", "32k", "-f", "avi", file], { windowsHide: true, encoding: "utf8" });
    assert.equal(made.status, 0, made.stderr);
    const bytes = await fs.readFile(file);
    const memory = new IndexMemory({});
    const owner = memory.forFile("local", 0);
    let packetReservations = 0;
    const counted = { fits: owner.fits, forRecord: (record, kind = "packets") => {
      const allocation = owner.forRecord(record, kind);
      return { ...allocation, reserve: size => { if (kind === "packets") packetReservations++; return allocation.reserve(size); } };
    } };
    const container = new AviContainer({ fileSize: bytes.length, readRange: async (start, end) => bytes.subarray(start, end + 1),
      packetMemory: counted });
    for (let attempt = 0; ; attempt++) {
      try { await container.supportsOriginalSourceRanges(); break; } catch (error) {
        if (!(error instanceof IndexMemoryUnavailable) || attempt > 50) throw error;
        memory.allow(memory.wanted());
      }
    }
    const refusal = async () => {
      try { await container.readPacketIndex(); } catch (error) { if (error instanceof IndexMemoryUnavailable) return error.bytes; throw error; }
      return null;
    };
    const before = packetReservations;
    const table = await refusal();
    assert.ok(table > 0, "the table does not fit under the allowance the index left");
    for (let read = 0; read < 99; read++) assert.equal(await refusal(), table);
    assert.equal(packetReservations - before, 1, "one reservation was attempted for a hundred readers");

    // The table would fit, but another holder takes the room: still refused, and still not reserved again.
    memory.allow(memory.held() + table);
    const other = owner.forRecord({}, "index");
    assert.equal(other.reserve(table), true);
    assert.equal(await refusal(), table);
    assert.equal(packetReservations - before, 1);
    // The other holder lets go; the allowance is unchanged, so no event comes. The next reader builds it.
    other.release(table);
    other.dispose();
    assert.equal(await refusal(), null, "released memory ends the refusal without a new allowance");
    const audio = (await container.readTracks()).find(track => track.type === "audio");
    assert.ok((await container.readPacketIndex()).boundsOf(audio.trackNumber).end > 59);
  } finally {
    const absolute = path.resolve(directory);
    assert.ok(path.basename(absolute).startsWith("ttv178-avi-refusal-"));
    await fs.rm(absolute, { recursive: true, force: true });
  }
});

// torrent-tv/meta#178: a two-hour soundtrack is some 300 000 packets, and its
// table built in one stretch held the main thread 5-7 s with the map's first
// pass. It gives the thread back at each portion of the file it reaches, and
// is the same table.
test("an indexed AVI's soundtrack table gives the thread back at each portion of the file", async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "ttv178-avi-portions-"));
  try {
    const file = path.join(directory, "source.avi");
    const made = spawnSync(ffmpegBin, ["-v", "error", "-f", "lavfi", "-i", "testsrc2=size=64x64:rate=5",
      "-f", "lavfi", "-i", "sine=sample_rate=48000", "-t", "60", "-c:v", "mpeg4", "-vtag", "XVID",
      "-c:a", "libmp3lame", "-b:a", "32k", "-f", "avi", file], { windowsHide: true, encoding: "utf8" });
    assert.equal(made.status, 0, made.stderr);
    const bytes = await fs.readFile(file);
    const tableOf = async (portionBytes) => {
      const memory = new IndexMemory({});
      memory.allow(Number.MAX_SAFE_INTEGER);
      const container = new AviContainer({ fileSize: bytes.length, portionBytes,
        readRange: async (start, end) => bytes.subarray(start, end + 1), packetMemory: memory.forFile("local", 0) });
      await container.supportsOriginalSourceRanges();
      const audio = (await container.readTracks()).find(track => track.type === "audio");
      let turns = 0;
      let counting = true;
      const count = () => { if (counting) { turns++; setImmediate(count); } };
      setImmediate(count);
      const index = await container.readPacketIndex();
      counting = false;
      return { turns, bounds: index.boundsOf(audio.trackNumber) };
    };
    const whole = await tableOf(undefined);
    const portions = await tableOf(16 * 1024);
    assert.ok(portions.turns > whole.turns + 5, `${portions.turns} turns of the loop against ${whole.turns}`);
    assert.deepEqual(portions.bounds, whole.bounds, "the same table");
  } finally {
    const absolute = path.resolve(directory);
    assert.ok(path.basename(absolute).startsWith("ttv178-avi-portions-"));
    await fs.rm(absolute, { recursive: true, force: true });
  }
});

// torrent-tv/meta#503: the sound table's growth is refused, and index parts admitted afterwards use up the need it stated.

/** BACKSTOP: only a regression that never answers reaches it. */
const LIMIT = { timeout: 30_000 };
const PICTURE = 0, MP3 = 1;
/** One block of a packet table (`PacketRecords`), which is what the sound table grows by between 4 s and 34 s of this film. */
const BLOCK = 65_536;
/** Turns of the event loop that let every queued retry, and a table built in portions, finish. */
const TURNS = 500;

/** A minute of film with one more sound, whose index has four parts of 63 KB: the rest of the index is more than a block. */
const filmWithLongIndex = () => minuteOfFilm({ change: streams => [...streams, { kind: "auds", scale: 1, rate: 200, sampleSize: 4,
  unitsOf: length => length / 4, format: waveFormat({ tag: 1, rate: 200, bytesPerSecond: 800, blockAlign: 4, bits: 16 }),
  packets: Array.from({ length: 12_000 }, (_, at) => at ? "again" : { data: Buffer.alloc(4, 9) }), parts: [3000, 3000, 3000, 3000] }] });

/**
 * The media reads of one file as the server wires them: containers, parameters, waiting reads and the download map over the real
 * memory of indexes. The test is the budget: what the memory says reaches the waiting reads only while `isDelivering`.
 */
function proxyOf(film, { reader = readerOf(film) } = {}) {
  const containers = new ContainerOrchestrator();
  const state = { isDelivering: false, budget: null, revisions: 0, reservations: 0, answered: [] };
  let reads = null;
  const memory = new IndexMemory({
    reviseBudget: () => { state.revisions++; void state.budget?.revise(); },
    changed: () => { if (state.isDelivering) reads.memoryChanged(); }
  });
  // The real memory of the file, its packet reservations counted on the way.
  const counted = (sourceKey, fileIndex) => {
    const owner = memory.forFile(sourceKey, fileIndex);
    return { ...owner, forRecord: (record, kind = "packets") => {
      const allocation = owner.forRecord(record, kind);
      return { ...allocation, reserve: size => { if (kind === "packets") state.reservations++; return allocation.reserve(size); } };
    } };
  };
  reads = new MediaReadRequests({ read: (params, statement) => containers.inspect(params, statement),
    failed: (_params, _statement, error) => { throw error; } });
  /* test-double: {"collaborator":"the torrent thread that is told the map","reason":"unsafe-external","evidence":"the real thread runs a torrent client, which never runs on this machine (AGENTS.md, critical safety requirement)","preserves":"a map is acknowledged as applied, as the thread answers"} */
  const maps = new DownloadMaps({ publish: () => ({ appliedMs: 0 }) });
  const params = new MediaReadParams({
    /* test-double: {"collaborator":"the torrent store: heldFile and the probes that read through it","reason":"unsafe-external","evidence":"the real store joins a swarm, which never runs on this machine (AGENTS.md, critical safety requirement)","preserves":"held bytes are answered with the file's bytes"} */
    heldFile: () => ({ length: film.bytes.length, name: "film.avi", offset: 0, portionBytes: 64 * 1024, noteVideo() {},
      readHeld: reader.readRange }),
    packetMemory: counted, readProbe: async () => null, probePackets: async () => null, baseUrl: () => "http://127.0.0.1:9", observeWait() {},
    reads, maps, learnKeyframes() {}, formatOf: () => "avi", logger: recordingLogger()
  });
  reads.subscribe("film", 0, result => { if (result.requestId === "sound-30" && result.kind === "result") state.answered.push(result); });
  const ask = async (statement, from, to, trackId, requestId) => containers.inspect(await params.paramsFor({ sourceKey: "film", fileIndex: 0,
    requestId, packetInterval: { from, to, trackIds: [trackId], modes: { [trackId]: "transcode" } } }), statement);
  const ranges = (from, to) => ask("source-ranges", from, to, PICTURE, `ranges-${from}`);
  const sound = (from, to) => ask("packets", from, to, MP3, `sound-${from}`);
  /** The sound table begun over the first parts, and the parts of 30-34 s held. */
  const begin = async () => {
    memory.allow(Number.MAX_SAFE_INTEGER);
    assert.equal((await ranges(0, 4)).kind, "result");
    assert.equal((await sound(0, 4)).kind, "result");
    assert.equal((await ranges(30, 34)).kind, "result");
  };
  /**
   * The growth of the sound table refused, and the rest of the index admitted before the sound is asked again: as the parts were in
   * the field, they use up the total the refusal stated. Another file holds `blocks` blocks. With `isHeard`, what the memory says
   * reaches the waiting reads from the moment its allowance is exactly what is held.
   */
  const refusedThenWholeIndex = async ({ blocks = 1, isHeard = false } = {}) => {
    await begin();
    const other = memory.forFile("other", 0).forRecord({ dispose() {} }, "index");
    assert.equal(other.reserve(blocks * BLOCK), true);
    memory.allow(memory.held());
    const refusal = await sound(30, 34);
    assert.deepEqual([refusal.kind, refusal.bytes], ["needs-memory", BLOCK]);
    const held = memory.held();
    memory.allow(Number.MAX_SAFE_INTEGER);
    assert.equal((await ranges(54, 58)).kind, "result");
    assert.ok(memory.held() - held >= BLOCK, "the rest of the index took more than the sound stated");
    state.isDelivering = isHeard;
    memory.allow(memory.held());
    assert.equal(memory.wanted(), memory.held(), "the budget is told of no more than is held");
    return other;
  };
  /** A budget with this allowance, for which the memory's claimant is the only one. */
  const budgetOf = bytes => {
    const budget = new MachineBudget({ policy: { kind: "fixed", bytes } });
    budget.defineResource({ name: "memory", readFree: async () => bytes });
    budget.register({ name: "media metadata", resource: "memory", held: () => memory.held(), wanted: () => memory.wanted(),
      required: () => memory.required(), allow: allowed => memory.allow(allowed) });
    return budget;
  };
  return { reader, containers, memory, state, sound, begin, refusedThenWholeIndex, budgetOf };
}

/** Whether an answered packet read states the sound from 30 to 34 s. */
const statesSound = answer => answer.value.inputFor({ trackId: MP3, from: 30, to: 34, mode: "transcode" }).kind === "result";

test("the sound refused before the rest of the index came is asked of the budget again and answered", { ...LIMIT }, async () => {
  const one = proxyOf(filmWithLongIndex());
  await one.refusedThenWholeIndex();
  const budget = one.budgetOf(Number.MAX_SAFE_INTEGER);
  let answer = await one.sound(30, 34);
  assert.equal(answer.kind, "needs-memory");
  assert.equal(one.memory.wanted(), one.memory.held() + answer.bytes);
  // One ask states the refused growth, one the growth of all the parts now held, and the next is answered.
  for (let ask = 1; ask < 3 && answer.kind !== "result"; ask++) {
    await budget.revise();
    answer = await one.sound(30, 34);
  }
  assert.equal(answer.kind, "result");
  assert.ok(statesSound(answer));
});

test("a hundred asks of the refused sound make one request of the budget, reserve nothing and read nothing", { ...LIMIT }, async () => {
  const one = proxyOf(filmWithLongIndex());
  await one.refusedThenWholeIndex();
  await settle();
  const before = { revisions: one.state.revisions, reservations: one.state.reservations, reads: one.reader.reads.length };
  for (let ask = 0; ask < 100; ask++) {
    const answer = await one.sound(30, 34);
    assert.deepEqual([answer.kind, answer.bytes], ["needs-memory", BLOCK]);
  }
  assert.deepEqual({ revisions: one.state.revisions - before.revisions, reservations: one.state.reservations - before.reservations,
    reads: one.reader.reads.length - before.reads, wanted: one.memory.wanted() },
  { revisions: 1, reservations: 0, reads: 0, wanted: one.memory.held() + BLOCK });
});

test("a waiting sound whose need the index used up is answered by itself once memory is freed", { ...LIMIT }, async () => {
  const one = proxyOf(filmWithLongIndex());
  // More than the sound can need, so that what the other file frees is room for all of it under the same allowance.
  const other = await one.refusedThenWholeIndex({ blocks: 8, isHeard: true });
  await settle(TURNS);
  assert.deepEqual(one.state.answered, []);
  other.release(8 * BLOCK);
  await settle(TURNS);
  assert.deepEqual(one.state.answered.map(answer => answer.requestId), ["sound-30"]);
  assert.ok(statesSound(one.state.answered[0]));
});

test("a waiting sound is answered when another file releases enough under an unchanged allowance", { ...LIMIT }, async () => {
  const one = proxyOf(filmWithLongIndex());
  await one.begin();
  const other = one.memory.forFile("other", 0).forRecord({ dispose() {} }, "index");
  assert.equal(other.reserve(BLOCK), true);
  const allowance = one.memory.held();
  one.memory.allow(allowance);
  one.state.budget = one.budgetOf(allowance);
  one.state.isDelivering = true;
  assert.equal((await one.sound(30, 34)).kind, "needs-memory");
  await settle(TURNS);
  assert.deepEqual(one.state.answered, []);
  // Exactly what the sound lacks: the total asked of the budget, and so the allowance, stays as it was.
  other.release(BLOCK);
  await settle(TURNS);
  assert.deepEqual(one.state.answered.map(answer => answer.requestId), ["sound-30"]);
  assert.ok(statesSound(one.state.answered[0]));
});

test("the sound refused while the download map's read of the same file holds parts of the index is given once that read ends",
  { ...LIMIT }, async () => {
    const film = filmWithLongIndex();
    const held = readerOf(film);
    /** The tables of the index parts, which follow the part's header of 32 bytes. */
    const tables = new Set(film.streams.flatMap(stream => stream.parts ?? []).map(part => part.start + 32));
    let lost = null, asked = () => {};
    const tableAsked = new Promise(resolve => { asked = resolve; });
    /* test-double: {"collaborator":"the moment the torrent store answers a read of an index table, and its failure","reason":"uncontrolled-nondeterminism","evidence":"no real interface keeps one read unanswered while another is asked, and the real store joins a swarm, which never runs on this machine (AGENTS.md, critical safety requirement)","preserves":"every other range is answered by the reader over the file's bytes"} */
    const readRange = async (start, end) => {
      if (lost && tables.has(start)) {
        asked();
        await lost;
        throw new Error("the table did not arrive");
      }
      return held.readRange(start, end);
    };
    const one = proxyOf(film, { reader: { ...held, readRange } });
    await one.begin();
    const before = one.memory.held();
    let lose = () => {};
    lost = new Promise(resolve => { lose = resolve; });
    const mapRead = directSegmentInput(one.containers.known("film", 0), { interval: { from: 54, to: 58, trackIds: [PICTURE] }, tracks: [],
      mode: () => "copy" }, () => {}).catch(error => error);
    await tableAsked;
    assert.ok(one.memory.held() > before, "the map's read holds memory for the parts it reads");
    const allowance = one.memory.held() + BLOCK - 1;
    one.memory.allow(allowance);
    one.state.isDelivering = true;
    const refusal = await one.sound(30, 34);
    assert.deepEqual([refusal.kind, refusal.bytes], ["needs-memory", BLOCK]);
    await settle(TURNS);
    assert.deepEqual(one.state.answered, []);
    lose();
    await mapRead;
    await settle(TURNS);
    assert.ok(one.memory.held() < allowance, "the map's read gave its memory back");
    assert.deepEqual(one.state.answered.map(answer => answer.requestId), ["sound-30"]);
    assert.ok(statesSound(one.state.answered[0]));
  });

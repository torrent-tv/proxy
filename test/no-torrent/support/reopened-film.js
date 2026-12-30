/**
 * @file A film played, left and opened again (torrent-tv/meta#574, AC 5.9).
 * The manager, the store, the plan, the encoder inputs and the start forecast
 * are the real ones, joined as the proxy joins them. The check states what the
 * container answers of an interval, the source's bytes and what the page holds;
 * the encoder is `fakeProcess`, which makes the pieces its run was given when
 * the check tells it to. Nothing here reaches a torrent and no program starts.
 */

import childProcess from "node:child_process";
import { Writable } from "node:stream";
import { syncBuiltinESMExports } from "node:module";
import { existsSync, truncateSync, writeFileSync } from "node:fs";
import path from "node:path";
import { performance } from "node:perf_hooks";
import { Timeline } from "../../../services/encode/output/Timeline.js";
import { SourceFile } from "../../../services/media/SourceFile.js";
import { fmp4Format } from "../../../services/encode/segment-formats/fmp4.js";
import { SegmentStore } from "../../../services/storage/segment-store/SegmentStore.js";
import { logger } from "../../../utils/logger.js";
import { fakeProcess } from "../helpers/encode-run.js";
import { asView } from "../helpers/packet-views.js";
import { managerWithOwnStore, WHOLE_MACHINE } from "../helpers/manager.js";
import { outputOn } from "../helpers/output.js";
import { outputSpec } from "../helpers/output-spec.js";
import { captureOf, linkSampleOf, reportOf } from "../helpers/viewer-reports.js";
import { SEEK_A, withSeek } from "../helpers/viewer-seeks.js";
import { settle, turnsUntil } from "../helpers/wait.js";

const SOURCE_KEY = "torrent:abc";
const NOW = 1_800_000_000_000;
const OUTPUT_KEY = "reopened:fmt=fmp4:grid=kf@0:video-only:v=0/copy";

/** 300 pieces of 10 s and 1 MB, as a copied picture is cut at its keyframes; the first 200 are made before the viewer leaves. */
const PIECES = 300;
export const MADE = 200;
const PIECE_SECONDS = 10;
const PIECE_BYTES = 1_000_000;
export const FILE_LENGTH = PIECES * PIECE_BYTES;
/** The container's head and index, which every start shares. */
const LAYOUT = [[0, 999], [FILE_LENGTH - 1000, FILE_LENGTH - 1]];
/** A second film, which another viewer watches, and the soundtrack of the first one as an output of its own. */
const OTHER_KEY = "torrent:def";
const OTHER_OUTPUT = "another:fmt=fmp4:grid=kf@0:video-only:v=0/copy";
const SOUND_OUTPUT = "reopened:fmt=fmp4:grid=kf@0:audio-only:a=0/0/aac";
/** What the host measured at startup of re-encoding the film's soundtrack, whose codec it is. */
const SOUND_READING = { codec: "ac3", operation: "aac", speed: 60, startupSeconds: 0.5, bytes: 480_000, durationSeconds: 10 };
/** The bytes of a piece's packet: the pieces of a check hold no media. */
const PACKET_BYTES = 1000;
/** The bytes a piece's sound has in a file of its own. */
const SOUND_PIECE_BYTES = 100_000;
/** The most time a check gives its encoders at once, in slices of `SLICE_MS`. */
const MAX_WORK_MS = 600_000;
const SLICE_MS = 100;
/** What the page held in the field when the film did not start, seconds. */
export const BUFFERED_SECONDS = 125;
/** A format that judges no piece: a check's pieces hold no media, and are published as they are named. */
const PLAIN_PIECES = { ...fmp4Format, id: "unjudged", mediaRangeSteps: undefined, needsSegmentRewrite: false };
/** Room for any input of this film, stated so that no answer depends on the machine's memory. */
const ROOM = 1024 ** 3;

/** The container states every interval as its original file. */
const intervalOf = (from, to, type = "video", sourceKey = SOURCE_KEY) => ({ kind: "result", sources: [{ sourceKey, fileIndex: 0, timeShiftSeconds: 0,
  input: { original: true, demuxer: "matroska", from: from * PIECE_SECONDS, to: (to + 1) * PIECE_SECONDS, fileLength: FILE_LENGTH,
    ranges: [[from * PIECE_BYTES, (to + 1) * PIECE_BYTES - 1], LAYOUT[1]], commonRanges: LAYOUT,
    selections: [{ track: { type }, index: 0 }] } }] });
/** The container states the interval's packets, which the proxy writes to the encoder itself: one key frame a piece. */
const packetsOf = (from, type = "video", sourceKey = SOURCE_KEY) => {
  const ranges = [[from * PIECE_BYTES, from * PIECE_BYTES + PACKET_BYTES - 1]];
  const picture = type === "video";
  return { kind: "result", sources: [{ sourceKey, fileIndex: 0, timeShiftSeconds: 0, input: { ranges, tracks: [{
    track: picture ? { type, codecId: "vp8", width: 1920, height: 1080 } : { type, codecId: "opus", sampleRate: 48_000, channels: 2 },
    packets: asView([{ pts: from * PIECE_SECONDS, duration: PIECE_SECONDS, keyframe: true, ranges }]) }] } }] };
};
/** The same, with the sound read from the torrent's second file. */
const intervalWithSoundFile = (from, to) => {
  const interval = intervalOf(from, to);
  const [{ input, ...source }] = interval.sources;
  const fileLength = PIECES * SOUND_PIECE_BYTES;
  return { ...interval, sources: [...interval.sources, { ...source, fileIndex: 1, input: { ...input, fileLength,
    ranges: [[from * SOUND_PIECE_BYTES, (to + 1) * SOUND_PIECE_BYTES - 1], [fileLength - 1000, fileLength - 1]],
    commonRanges: [[0, 999], [fileLength - 1000, fileLength - 1]], selections: [{ track: { type: "audio" }, index: 0 }] } }] };
};

/**
 * @param {import("node:test").TestContext} t
 * @param {object} [options]
 * @param {boolean} [options.wholeFile] - Whether the film is whole on the proxy's disk; otherwise an encoder reads a copy of it.
 * @param {number | null} [options.copySpeedX] - What the host measured of copying before any viewer came; null where it could not.
 * @param {number[]} [options.boundaries] - Where the output's pieces begin and end, where they are not all of 10 s.
 * @param {object} [options.spec] - What of the output differs from a copied picture alone, as `outputSpec` takes it.
 * @param {{ firstByteWaitSec: number, killCostSec: number } | null} [options.startStopCost] - What the host measured of starting and
 *   stopping an encoder before any viewer came; null where it could not.
 * @param {Map<number, number> | null} [options.contentionPenalties] - How much dearer an encoder is beside so many others.
 * @param {boolean} [options.readsThroughCache] - Whether a read through FFmpeg's cache has worked on this host.
 * @param {boolean} [options.soundFile] - The sound lies in a second file, which is never whole on the disk.
 * @param {boolean} [options.packets] - The film's container has no interval of its original file to give: the proxy writes
 *   its packets to the encoder, which reads a piece's packets before it can close the piece before.
 * @returns {Promise<object>}
 */
export async function filmOf(t, { wholeFile = true, copySpeedX = 154.22, spec = {}, startStopCost = { firstByteWaitSec: 6.89, killCostSec: 0.32 },
  contentionPenalties = null, readsThroughCache = false, soundFile = false, packets = false,
  boundaries = Array.from({ length: PIECES + 1 }, (_, index) => index * PIECE_SECONDS) } = {}) {
  /** Every encoder started, with what its command names. @type {{ process: object, args: string[], from: number, next: number, prefix: string, over: boolean }[]} */
  const encoders = [];
  let told = 0;
  t.mock.method(childProcess, "spawn", (_bin, args) => {
    const pattern = args.map(String).find(arg => arg.includes("making-"));
    const process = fakeProcess();
    if (pattern === undefined) {
      throw new Error("no program may be started");
    }
    const [, prefix, from] = /(making-(\d+)r\d+-)/.exec(pattern);
    const encoder = { process, args: args.map(String), from: Number(from), next: Number(from), prefix, over: false, unread: [] };
    // An encoder fed packet by packet takes what is written to it when it reads on, not as fast as it is written.
    if (packets) process.stdin = new Writable({ write(_chunk, _encoding, callback) { encoder.unread.push(callback); } });
    encoders.push(encoder);
    return process;
  });
  syncBuiltinESMExports();
  t.mock.timers.enable({ apis: ["Date", "setTimeout", "setInterval"], now: NOW });
  const lines = [];
  for (const level of ["info", "warn", "error"]) t.mock.method(logger, level, line => { lines.push(line); });
  let copied = 0;
  const processes = [];
  t.after(async () => {
    t.mock.timers.reset();
    t.mock.restoreAll();
    syncBuiltinESMExports();
    for (const { manager, cleanup } of processes.reverse()) {
      await manager.lifecycle.disposeAll();
      cleanup();
    }
  });
  let manager; let store; let session; let viewer; let sound = null;
  // A picture written packet by packet is not judged by its samples either.
  const segmentFormat = packets ? { ...PLAIN_PIECES, pictureSampleSteps: undefined } : PLAIN_PIECES;

  /** A proxy process: a manager of its own over the store at `segmentStore`, or over a new one. */
  const startProcess = async (segmentStore, speed) => {
    const saidOfCache = () => lines.filter(line => line.startsWith("encoder input: read ")).length;
    const before = saidOfCache();
    const made = managerWithOwnStore({ availability: WHOLE_MACHINE, encodeInputs: null,
      ...(segmentStore ? { segmentStore } : {}),
      // Both measured before any viewer comes, on the host of the field's log.
      startStopCost, copySpeedX: speed, contentionPenalties, audioCalibration: [SOUND_READING],
      ffmpegBin: "/nonexistent/ttv-574/no-encoder",
      encodeInputResolution: { resolve: async (output, from, to) => packets ? packetsOf(from, output.spec.carries === "audio-only" ? "audio" : "video", output.file.sourceKey) : soundFile ? intervalWithSoundFile(from, to) : intervalOf(from, to, output.spec.carries === "audio-only" ? "audio" : "video", output.file.sourceKey), stretchCopied() {} },
      readEncodeRanges: async (_source, ranges) => ranges.map(([start, end]) => {
        copied += end - start + 1;
        t.mock.timers.setTime(Date.now() + Math.ceil((end - start + 1) / 100_000));
        return Buffer.alloc(end - start + 1);
      }),
      readEncodeHeldRanges: async () => [[0, FILE_LENGTH - 1]],
      openEncodeWholeFile: async ({ fileIndex }) => wholeFile && fileIndex === 0 ? { length: FILE_LENGTH, release: async () => {}, stream: () => null } : null
    });
    processes.push(made);
    ({ manager, store } = made);
    const { encodeInputs: inputs } = manager;
    manager.machineBudget.revise = async () => { inputs.allow(ROOM); };
    manager.machineBudget.capacityOf = () => ROOM;
    manager.machineBudget.grantableFor = () => ROOM;
    manager.machineBudget.storageBytes = () => ROOM;
    manager.sourceInputsFor = (output, index) => [{ sourceId: `${output.file.sourceKey}:0`,
      ranges: [{ start: index * PIECE_BYTES, end: (index + 1) * PIECE_BYTES }] }];
    manager.getSourceStats = async () => {
      const at = performance.now();
      const capture = { owner: "torrent-worker", clock: "performance", clockEpoch: performance.timeOrigin,
        startedAt: at, completedAt: at, revision: 1, validity: "valid", unknownReason: null };
      return { fileAvailable: true, downloadSpeed: 0, fileOffset: 0, fileLength: FILE_LENGTH, pieceLength: PIECE_BYTES,
        sourceCapture: capture, residence: [{ start: 0, end: FILE_LENGTH, location: "disk" }],
        downloadForecast: { measuredAt: Date.now(), ranges: [], capture } };
    };
    manager.lookaheadSeconds = 120;
    // Wiring asks once, by a program, whether FFmpeg's cache works, and says what it answered; the check states
    // its own answer after that, and what a check counts starts after it.
    await turnsUntil(() => saidOfCache() > before, "the answer whether FFmpeg's cache works");
    manager.inputCacheAvailable = readsThroughCache;
  };
  await startProcess(null, copySpeedX);

  /** The page says it holds the first `buffered` seconds of the film and waits for the piece after them. */
  const holds = buffered => {
    const at = performance.timeOrigin + performance.now();
    viewer.linkSample(linkSampleOf(1000, { startedAt: at, completedAt: at }));
    const next = Math.floor(buffered / PIECE_SECONDS);
    const held = buffered > 0 ? [{ start: 0, end: buffered }] : [];
    const loading = { state: "FRAG_LOADING", sn: next, releasedAgeMs: 100 };
    const asked = `/transcode/${session.id}/segment-${String(next).padStart(5, "0")}.mp4`;
    viewer.report({ ...reportOf(SEEK_A, 0), ...captureOf({ startedAt: at }), sessionId: session.id,
      bufferedAheadSec: buffered, bufferLimitSeconds: buffered,
      bufferedRanges: { media: held, video: held, ...(sound ? { audio: held } : {}) },
      requestDemand: { available: true, snapshotAt: at, forwardLimitSeconds: buffered,
        streams: { video: loading, audio: sound ? loading : null },
        open: [{ id: `GET ${asked} #1`, path: asked, method: "GET", link: "media", attempt: 1, releasedAgeMs: 100, receivedBytes: 0 }],
        closed: [], cut: { open: 0, closed: 0 } } });
  };

  /** The viewer opens the film from its start: a new output object at the same address. */
  const open = async ({ buffered }) => {
    const file = new SourceFile({ sourceKey: SOURCE_KEY, fileIndex: 0, name: "film.mkv", length: FILE_LENGTH })
      .learn({ width: 1920, height: 1080, durationSeconds: PIECES * PIECE_SECONDS, bitrateKbps: 800 });
    session = outputOn(manager, { id: "aaaaaaaabbbbcccc", key: OUTPUT_KEY, file, audioOnly: spec.audioOnly === true, height: spec.height ?? 0,
      spec: outputSpec({ transcodeVideo: false, cutGrid: "keyframe", ...spec }),
      timeline: new Timeline({ boundaries, cutGrid: "keyframe" }),
      segmentFormat, segmentCount: PIECES, lastAloneSpeed: undefined });
    store.keepInit(OUTPUT_KEY, Buffer.alloc(100, 1));
    viewer = manager.viewers.selectsFile("viewer", SOURCE_KEY, 0);
    manager.viewers.of(session, "viewer");
    viewer.moveTo(0, Date.now());
    withSeek(viewer);
    holds(buffered);
    await settle(20);
  };

  /** Another output of `file`, made beside the film: a copied picture alone, or, `audioOnly`, a re-encoded soundtrack. */
  const outputBeside = (id, key, file, audioOnly) => {
    const other = outputOn(manager, { id, key, file, audioOnly,
      spec: outputSpec({ transcodeVideo: false, cutGrid: "keyframe", audioOnly, audioSeparate: !audioOnly }),
      timeline: new Timeline({ boundaries: Array.from({ length: PIECES + 1 }, (_, index) => index * PIECE_SECONDS), cutGrid: "keyframe" }),
      segmentFormat, segmentCount: PIECES, lastAloneSpeed: undefined });
    store.keepInit(key, Buffer.alloc(100, 1));
    return other;
  };
  /** The film's soundtrack is an output of its own, and the viewer waits for both. */
  const withSound = async () => {
    session.file.learn({ audioCodec: "ac3" });
    sound = outputBeside("ccccccccdddddddd", SOUND_OUTPUT, session.file, true);
    manager.viewers.of(sound, "viewer");
    holds(0);
    await settle(20);
  };
  /** Another viewer waits for another film. */
  const withAnotherFilm = async () => {
    const file = new SourceFile({ sourceKey: OTHER_KEY, fileIndex: 0, name: "other.mkv", length: FILE_LENGTH })
      .learn({ width: 1920, height: 1080, durationSeconds: PIECES * PIECE_SECONDS, bitrateKbps: 800 });
    const other = outputBeside("eeeeeeeeffffffff", OTHER_OUTPUT, file, false);
    const second = manager.viewers.selectsFile("another viewer", OTHER_KEY, 0);
    manager.viewers.of(other, "another viewer");
    second.moveTo(0, Date.now());
    await settle(20);
  };

  /** The plan is made, and what it asked for is given its turns. */
  const plan = async () => {
    manager.encodeRuns.planEncodersNow();
    await settle(20);
    t.mock.timers.tick(1000);
    await settle(20);
  };
  const madeHere = index => existsSync(path.join(store.directoryFor(OUTPUT_KEY), fmp4Format.segmentFileName(index)));
  const madePieces = () => Array.from({ length: PIECES }, (_, index) => index).filter(madeHere).length;
  const running = () => manager.encodeOrchestrator.runsOn(OUTPUT_KEY).filter(run => run.isAlive);

  /** Every encoder at work, of every output: the run, and what has been made by it. */
  const working = () => [OUTPUT_KEY, SOUND_OUTPUT, OTHER_OUTPUT].flatMap(key => manager.encodeOrchestrator.runsOn(key)
    .filter(run => run.isAlive).map(run => ({ key, run, encoder: encoders.find(({ process }) => process === run.process) })));

  return {
    open, plan, holds, running, lines, withSound, withAnotherFilm,
    /** Tell the film's output what a run's open was measured to be, or the most it can have been. */
    /** What the film's output knows of its open: the measured one, else the most it can have been; null where neither. */
    openKnown: () => {
      const open = manager.encodeOrchestrator.openOf(OUTPUT_KEY);
      return open?.measured ? open.seconds : manager.encodeOrchestrator.openAtMostOf(OUTPUT_KEY);
    },
    noteOpen: seconds => manager.encodeOrchestrator.noteOpen(OUTPUT_KEY, seconds),
    noteOpenAtMost: seconds => manager.encodeOrchestrator.noteOpenAtMost(OUTPUT_KEY, seconds),
    forgetOpens: () => manager.encodeOrchestrator.forgetOpens(OUTPUT_KEY),
    /** The addresses the last started encoder reads its inputs at. */
    inputs: () => encoders.at(-1).args.filter((_, at, args) => args[at - 1] === "-i"),
    /** Bytes the disk budget is told FFmpeg's caches hold. */
    cachedBytes: () => manager.encodeRuns.inputCacheBytes(),
    /** The encoders at work beside the film's own. */
    beside: () => working().filter(({ key }) => key !== OUTPUT_KEY).map(({ key }) => key),
    /**
     * Time passes, and every encoder at work makes pieces in it, until the film has `count` more: an encoder's first
     * piece is named `openMs` and `pieceMs` after its start, each next one `pieceMs` after the one before. `pieceMs` is
     * the time of an encoder alone; beside others it is as much longer as `contentionPenalties` states.
     */
    async work(count, { openMs, pieceMs }) {
      const wanted = madePieces() + count;
      for (let spent = 0; madePieces() < wanted; spent += SLICE_MS) {
        if (spent > MAX_WORK_MS) throw new Error(`${count} pieces were not made in ${MAX_WORK_MS} ms:\n${lines.slice(-20).join("\n")}`);
        t.mock.timers.tick(SLICE_MS);
        const now = working().filter(({ run }) => !run.isSuspended);
        const eachMs = pieceMs * (contentionPenalties?.get(now.length - 1) ?? 1);
        for (const { key, run, encoder } of now) {
          encoder.workedMs = (encoder.workedMs ?? -openMs) + SLICE_MS;
          if (encoder.workedMs < eachMs) continue;
          encoder.workedMs -= eachMs;
          // It closes a piece on reading what comes after it.
          encoder.unread.shift()?.();
          await settle(8);
          const name = `${encoder.prefix}${String(encoder.next).padStart(5, "0")}.mp4`;
          const file = path.join(store.directoryFor(key), name);
          writeFileSync(file, "x");
          truncateSync(file, PIECE_BYTES);
          encoder.process.stdio[3].write(`${name}\n`);
          encoder.next += 1;
          if (encoder.next > run.to) encoder.process.exit(0);
          await settle(8);
        }
        await settle(2);
      }
    },
    /** How many pieces of the film exist. */
    made: () => madePieces(),
    /** Another viewer watches the same output at `seconds`. */
    joinedAt(seconds) {
      const other = manager.viewers.selectsFile("other", SOURCE_KEY, 0);
      manager.viewers.of(session, "other");
      other.moveTo(seconds, Date.now());
    },
    /** Bytes copied of the source for an encoder's input. */
    copiedBytes: () => copied,
    /** What is not made of the first `count` pieces. */
    missing: count => Array.from({ length: count }, (_, index) => index).filter(index => !madeHere(index)),
    /** Where the encoders started since the last question begin. */
    started: () => {
      const since = encoders.slice(told).map(({ from }) => from);
      told = encoders.length;
      return since;
    },
    /**
     * The plan and the encoders work until the first `count` pieces of the film exist. The viewer watches, never more
     * than the page's stock behind what is made, and the last encoder ends there; or, `waiting`, the viewer stays where
     * they are, and an encoder short of its road's end goes on when asked for more.
     */
    async makeUpTo(count, { waiting = false } = {}) {
      for (let pass = 0; pass < count; pass += 1) {
        const next = Array.from({ length: count }, (_, index) => index).find(index => !madeHere(index)) ?? count;
        if (!waiting) viewer.moveTo(Math.max(0, next * PIECE_SECONDS - BUFFERED_SECONDS), Date.now());
        await plan();
        for (const encoder of encoders.filter(({ over }) => !over)) {
          const run = running().find(run => run.process === encoder.process);
          // One that was stopped makes nothing more; one still short of its road's end goes on when asked for more.
          if (!run) { encoder.over = true; continue; }
          const to = waiting ? run.to : Math.min(run.to, count - 1);
          while (encoder.next <= to && !madeHere(count - 1)) {
            t.mock.timers.tick(65);
            const name = `${encoder.prefix}${String(encoder.next).padStart(5, "0")}.mp4`;
            const file = path.join(store.directoryFor(OUTPUT_KEY), name);
            writeFileSync(file, "x");
            truncateSync(file, PIECE_BYTES);
            encoder.process.stdio[3].write(`${name}\n`);
            encoder.next += 1;
            await settle(2);
          }
          if (encoder.next > to) {
            encoder.over = true;
            t.mock.timers.tick(65);
            encoder.process.exit(0);
          }
          await settle(20);
        }
        if (madeHere(count - 1)) return;
      }
      throw new Error(`the first ${count} pieces were not made:\n${lines.slice(-20).join("\n")}`);
    },
    /** What a waiting viewer is told now; what the poll asked for is then given its turns. */
    async poll() {
      const progress = await manager.viewerRequests.getSessionProgress(session.id, "viewer");
      await settle(20);
      return progress.playbackReadiness;
    },
    /** The viewer left and the output went with its session. */
    async leave() {
      await manager.lifecycle.disposeSession(session.id);
      await settle(20);
    },
    /**
     * The process is killed while an encoder is making a piece: nothing of it
     * but the store's files is left, and a new process adopts them.
     *
     * @param {{ copySpeedX?: number | null }} [options] - What the new process measured of copying; the same as the first one unless stated.
     * @returns {Promise<{ adopted: number, dropped: number, unprovenRemoved: number }>}
     */
    async killed({ copySpeedX: speed = copySpeedX } = {}) {
      manager.encodeRuns.planEncodersNow = () => {};
      manager.encodeRuns.planEncodersSoon = () => {};
      writeFileSync(path.join(store.directoryFor(OUTPUT_KEY), `${encoders.at(-1).prefix}${String(MADE).padStart(5, "0")}.mp4`), "x");
      copied = 0;
      await startProcess(new SegmentStore({ root: store.root }), speed);
      return manager.lifecycle.adoptSegmentsLeftBehind();
    }
  };
}

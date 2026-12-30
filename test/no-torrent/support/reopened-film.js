/**
 * @file A film played, left and opened again (torrent-tv/meta#574, AC 5.9).
 * The manager, the store, the plan, the encoder inputs and the start forecast
 * are the real ones, joined as the proxy joins them. The check states what the
 * container answers of an interval, the source's bytes and what the page holds;
 * the encoder is `fakeProcess`, which makes the pieces its run was given when
 * the check tells it to. Nothing here reaches a torrent and no program starts.
 */

import childProcess from "node:child_process";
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
const FILE_LENGTH = PIECES * PIECE_BYTES;
/** The container's head and index, which every start shares. */
const LAYOUT = [[0, 999], [FILE_LENGTH - 1000, FILE_LENGTH - 1]];
/** What the page held in the field when the film did not start, seconds. */
export const BUFFERED_SECONDS = 125;
/** A format that judges no piece: a check's pieces hold no media, and are published as they are named. */
const PLAIN_PIECES = { ...fmp4Format, id: "unjudged", mediaRangeSteps: undefined, needsSegmentRewrite: false };
/** Room for any input of this film, stated so that no answer depends on the machine's memory. */
const ROOM = 1024 ** 3;

/** The container states every interval as its original file. */
const intervalOf = (from, to) => ({ kind: "result", sources: [{ sourceKey: SOURCE_KEY, fileIndex: 0, timeShiftSeconds: 0,
  input: { original: true, demuxer: "matroska", from: from * PIECE_SECONDS, to: (to + 1) * PIECE_SECONDS, fileLength: FILE_LENGTH,
    ranges: [[from * PIECE_BYTES, (to + 1) * PIECE_BYTES - 1], LAYOUT[1]], commonRanges: LAYOUT,
    selections: [{ track: { type: "video" }, index: 0 }] } }] });

/**
 * @param {import("node:test").TestContext} t
 * @param {object} [options]
 * @param {boolean} [options.wholeFile] - Whether the film is whole on the proxy's disk; otherwise an encoder reads a copy of it.
 * @returns {Promise<object>}
 */
export async function filmOf(t, { wholeFile = true } = {}) {
  /** Every encoder started, with what its command names. @type {{ process: object, from: number, prefix: string, over: boolean }[]} */
  const encoders = [];
  let programs = 0;
  let told = 0;
  t.mock.method(childProcess, "spawn", (_bin, args) => {
    const pattern = args.map(String).find(arg => arg.includes("making-"));
    const process = fakeProcess();
    if (pattern === undefined) {
      programs += 1;
      throw new Error("no program may be started");
    }
    const [, prefix, from] = /(making-(\d+)r\d+-)/.exec(pattern);
    encoders.push({ process, from: Number(from), prefix, over: false });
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
  let manager; let store; let session; let viewer;

  /** A proxy process: a manager of its own over the store at `segmentStore`, or over a new one. */
  const startProcess = async segmentStore => {
    const before = programs;
    const made = managerWithOwnStore({ availability: WHOLE_MACHINE, encodeInputs: null,
      ...(segmentStore ? { segmentStore } : {}),
      // Both measured before any viewer comes, on the host of the field's log.
      startStopCost: { firstByteWaitSec: 6.89, killCostSec: 0.32 }, copySpeedX: 154.22,
      ffmpegBin: "/nonexistent/ttv-574/no-encoder",
      encodeInputResolution: { resolve: async (_output, from, to) => intervalOf(from, to), stretchCopied() {} },
      readEncodeRanges: async (_source, ranges) => ranges.map(([start, end]) => {
        copied += end - start + 1;
        t.mock.timers.setTime(Date.now() + Math.ceil((end - start + 1) / 100_000));
        return Buffer.alloc(end - start + 1);
      }),
      readEncodeHeldRanges: async () => [[0, FILE_LENGTH - 1]],
      openEncodeWholeFile: async () => wholeFile ? { length: FILE_LENGTH, release: async () => {}, stream: () => null } : null
    });
    processes.push(made);
    ({ manager, store } = made);
    const { encodeInputs: inputs } = manager;
    manager.machineBudget.revise = async () => { inputs.allow(ROOM); };
    manager.machineBudget.capacityOf = () => ROOM;
    manager.machineBudget.grantableFor = () => ROOM;
    manager.machineBudget.storageBytes = () => ROOM;
    manager.sourceInputsFor = (_output, index) => [{ sourceId: `${SOURCE_KEY}:0`,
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
    // Wiring asks once, by a program, whether FFmpeg's cache works; what a check counts starts after it.
    await turnsUntil(() => programs > before, "the question whether FFmpeg's cache works");
  };
  await startProcess(null);

  /** The viewer opens the film from its start: a new output object at the same address. */
  const open = async ({ buffered }) => {
    const file = new SourceFile({ sourceKey: SOURCE_KEY, fileIndex: 0, name: "film.mkv", length: FILE_LENGTH })
      .learn({ width: 1920, height: 1080, durationSeconds: PIECES * PIECE_SECONDS, bitrateKbps: 800 });
    session = outputOn(manager, { id: "aaaaaaaabbbbcccc", key: OUTPUT_KEY, file,
      spec: outputSpec({ transcodeVideo: false, cutGrid: "keyframe" }),
      timeline: new Timeline({ boundaries: Array.from({ length: PIECES + 1 }, (_, index) => index * PIECE_SECONDS), cutGrid: "keyframe" }),
      segmentFormat: PLAIN_PIECES, segmentCount: PIECES, lastAloneSpeed: undefined });
    store.keepInit(OUTPUT_KEY, Buffer.alloc(100, 1));
    viewer = manager.viewers.selectsFile("viewer", SOURCE_KEY, 0);
    manager.viewers.of(session, "viewer");
    viewer.moveTo(0, Date.now());
    withSeek(viewer);
    const at = performance.timeOrigin + performance.now();
    viewer.linkSample(linkSampleOf(1000, { startedAt: at, completedAt: at }));
    const next = Math.floor(buffered / PIECE_SECONDS);
    const asked = `/transcode/${session.id}/segment-${String(next).padStart(5, "0")}.mp4`;
    viewer.report({ ...reportOf(SEEK_A, 0), ...captureOf({ startedAt: at }), sessionId: session.id,
      bufferedAheadSec: buffered, bufferLimitSeconds: buffered,
      bufferedRanges: { media: buffered > 0 ? [{ start: 0, end: buffered }] : [], video: buffered > 0 ? [{ start: 0, end: buffered }] : [] },
      requestDemand: { available: true, snapshotAt: at, forwardLimitSeconds: buffered,
        streams: { video: { state: "FRAG_LOADING", sn: next, releasedAgeMs: 100 }, audio: null },
        open: [{ id: `GET ${asked} #1`, path: asked, method: "GET", link: "media", attempt: 1, releasedAgeMs: 100, receivedBytes: 0 }],
        closed: [], cut: { open: 0, closed: 0 } } });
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
  const running = () => manager.encodeOrchestrator.runsOn(OUTPUT_KEY).filter(run => run.isAlive);

  return {
    open, plan, running, lines,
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
    /** The viewer watches, never more than the page's stock behind what is made, until the first `count` pieces exist. */
    async makeUpTo(count) {
      for (let pass = 0; pass < count; pass += 1) {
        const next = Array.from({ length: count }, (_, index) => index).find(index => !madeHere(index)) ?? count;
        viewer.moveTo(Math.max(0, next * PIECE_SECONDS - BUFFERED_SECONDS), Date.now());
        await plan();
        for (const encoder of encoders.filter(({ over }) => !over)) {
          encoder.over = true;
          const { to } = running().find(run => run.process === encoder.process) ?? { to: encoder.from - 1 };
          for (let index = encoder.from; index <= Math.min(to, count - 1); index += 1) {
            t.mock.timers.tick(65);
            const name = `${encoder.prefix}${String(index).padStart(5, "0")}.mp4`;
            const file = path.join(store.directoryFor(OUTPUT_KEY), name);
            writeFileSync(file, "x");
            truncateSync(file, PIECE_BYTES);
            encoder.process.stdio[3].write(`${name}\n`);
          }
          t.mock.timers.tick(65);
          encoder.process.exit(0);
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
     * @returns {Promise<{ adopted: number, dropped: number, unprovenRemoved: number }>}
     */
    async killed() {
      manager.encodeRuns.planEncodersNow = () => {};
      manager.encodeRuns.planEncodersSoon = () => {};
      writeFileSync(path.join(store.directoryFor(OUTPUT_KEY), `${encoders.at(-1).prefix}${String(MADE).padStart(5, "0")}.mp4`), "x");
      copied = 0;
      await startProcess(new SegmentStore({ root: store.root }));
      return manager.lifecycle.adoptSegmentsLeftBehind();
    }
  };
}

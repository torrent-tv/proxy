/**
 * @file The start forecast as a waiting viewer gets it: the real manager asks
 * the real forecast, with the encoder runs, the output's input, the source's
 * bytes and the encoder's readings stated by the check. Nothing here reaches a
 * torrent: the source, the runs and the input are plain values.
 */

import { performance } from "node:perf_hooks";
import os from "node:os";
import path from "node:path";
import { SourceFile } from "../../../services/media/SourceFile.js";
import { Timeline } from "../../../services/encode/output/Timeline.js";
import { fmp4Format } from "../../../services/encode/segment-formats/fmp4.js";
import { Output } from "../../../services/encode/output/Output.js";
import { RunClock } from "../../../services/encode/RunClock.js";
import { logger } from "../../../utils/logger.js";
import { outputSpec } from "../helpers/output-spec.js";
import { managerWithOwnStore } from "../helpers/manager.js";
import { outputOn } from "../helpers/output.js";
import { fixtureClaimOf, unboundedMemory } from "./memory-facts.js";
import { packetRunFacts } from "./run-facts.js";

/** The wall clock of every forecast made here, in milliseconds. */
export const NOW = 1_800_000_000_000;
export const SESSION_ID = "aaaaaaaabbbbcccc";
const AUDIO_SESSION_ID = "ddddddddeeeeffff";
export const AUDIO_KEY = "forecast:fmt=fmp4:grid=kf@0:audio-only:a=0/copy";
export const OUTPUT_KEY = "forecast:fmt=fmp4:grid=kf@0:video-only:v=0/copy";

/**
 * Price the manager's outputs by their stubbed projection: an output with no
 * cost of its own costs, alone, what gives the speed `projectedSpeedOf` states
 * (`1 / speed`). A fixture that stubs the projection and no reading meant that
 * speed whatever else ran, and the forecast now reads a cost where it reads no
 * rate measured in its scope (torrent-tv/meta#257).
 *
 * @param {object} manager
 */
export function priceByProjection(manager) {
  const own = manager.encodeCost.loadOfOutput.bind(manager.encodeCost);
  manager.encodeCost.loadOfOutput = address => {
    const priced = own(address);
    if (priced?.costSec > 0) return priced;
    const session = manager.outputs?.outputsOn?.(address)?.[0];
    const speed = session ? manager.encodeCost.projectedSpeedOf(session) : null;
    return speed > 0 ? { costSec: 1 / speed, fileKey: "", fileCostSec: 0 } : priced;
  };
}

/**
 * A live run of the output, as `EncodeRuns.liveRunsOf` lists it.
 *
 * @param {object} params
 * @param {number} params.from - First segment.
 * @param {number} params.to - Last segment.
 * @param {number} [params.startedAgoMs] - How long ago the process was spawned.
 * @param {number} [params.stoppedMs] - Of that, how long it was stopped (and is not now).
 * @param {number} [params.waitedMs] - Of that, how long its reads waited for the stretch being copied.
 * @param {number} [params.processedSeconds] - Media made, on the output's clock.
 * @param {number} [params.startPositionSeconds]
 * @param {string} [params.state] - `STARTING`, `PRODUCING` or `SUSPENDED`.
 * @param {boolean} [params.captured] - Whether its progress carries a valid capture.
 * @param {string} [params.hold] - The hold of its original input in the memory ledger; none when absent.
 * @param {Array<{ piece: number, hold: string }>} [params.heldInputs] - A packets run's inputs, each by its piece and hold; none (unknown) when absent.
 * @returns {object}
 */
export function liveRun({ from, to, startedAgoMs = 0, stoppedMs = 0, waitedMs = 0, processedSeconds = 0,
  startPositionSeconds = 0, state = "STARTING", captured = true, hold = undefined, heldInputs = undefined }) {
  let at = NOW - startedAgoMs;
  const clock = new RunClock({ now: () => at });
  if (stoppedMs > 0) {
    at += 1;
    clock.stopped();
    at += stoppedMs;
    clock.continued();
  }
  at = NOW;
  return { from, to, state, isAlive: true, startedAt: NOW - startedAgoMs, clock,
    originalInput: { waitedBefore: () => waitedMs, ...(hold === undefined ? {} : { hold }) },
    ...(heldInputs === undefined ? {} : { heldInputs: () => heldInputs }),
    progress: { processedSeconds, startPositionSeconds, clockEpoch: captured ? performance.timeOrigin : null, updatedAtMonotonic: captured ? 1 : null } };
}

/**
 * What `admissionOf` answers for an output whose film is made from the packets
 * of its file, or from a copy; the fields a check does not name are unknown.
 *
 * @param {object} [fields]
 * @returns {object}
 */
export function admission(fields = {}) {
  return { ...packetRunFacts().input, ...fields };
}

/**
 * One poll of a waiting viewer.
 *
 * @param {object} t - The test context.
 * @param {object} [facts]
 * @param {number} [facts.segments] - Pieces of the film, one second of media each.
 * @param {number | null} [facts.open] - Measured open in seconds; null is none measured.
 * @param {number | null} [facts.startup] - The host's first-byte wait, the open's fallback.
 * @param {number} [facts.segmentBytes] - Bytes each piece reads from the source.
 * @param {number} [facts.fileLength] - The source's length; every piece's bytes by default.
 * @param {number} [facts.pieceLength] - The source's torrent piece length; `segmentBytes` by default.
 * @param {(index: number) => object[]} [facts.sourceInputs] - What each piece's source inputs name; one range of `segmentBytes` by default.
 * @param {number | null} [facts.storageBytes] - What the proxy may keep of downloaded pieces on disk; null leaves the machine budget's own answer, which depends on the machine.
 * @param {number} [facts.position] - The piece the viewer is at (its first second) and the page asks for; 0 by default.
 * @param {number} [facts.arrival] - Seconds from now at which each piece's source bytes arrive; 0 is held now.
 * @param {object[]} [facts.runs] - Live runs of the output.
 * @param {object} [facts.input] - What `admissionOf` answers.
 * @param {boolean} [facts.measured] - Whether the encoder has a measured reading (1x).
 * @param {string[]} [facts.scope] - The outputs running when that reading was taken; the output alone by default.
 * @param {number} [facts.readingSpeed] - The speed of the encoder's measured reading; 1x by default.
 * @param {string[] | null} [facts.running] - The outputs the orchestrator says run now, one entry per run; its own answer when null.
 * @param {number | null} [facts.projected] - The speed the encoder cost projects for the output, alone; its cost is `1 / projected`, none when null.
 * @param {{ ledger: object, admit: Function, release: Function } | null} [facts.memory] - What `memoryOf()` states: the ledger and its rule; room without bound and nothing held by default.
 * @param {{ runs?: object[], input?: object, readings?: object[] } | null} [facts.audio] - A second output, the soundtrack served apart, with its live runs and what `admissionOf` answers for it; none when null.
 * @param {{ speed: number, scope: string[] | null }[] | null} [facts.readings] - The picture's measured readings, oldest first, each with its scope (null: none); two of `readingSpeed` in `scope` by default.
 * @param {{ share: number, forEncoders?: number, known: boolean } | null} [facts.availability] - What the host's load reading says of the machine; the whole machine, known, by default.
 * @param {Map<number, number> | null} [facts.penalties] - The measured contention penalty for each count of other jobs; none measured by default.
 * @param {Record<string, number>} [facts.prices] - The cost of outputs that are no track's, by output key.
 * @param {Array<{ address: string, index: number | null } | null>} [facts.waits] - Receives the wait each forecast tells the encode orchestrator (`noteViewerWaiting`).
 * @param {number[]} [facts.penaltyCalls] - Receives the count of other jobs of each contention penalty the manager asks for.
 * @param {{ video?: number[], audio?: number[] } | null} [facts.made] - The pieces each output has made, by its index; none made when null.
 * @param {number | null} [facts.audioOpen] - The soundtrack's calibrated start-up in seconds, as the audio calibration states it; none when null.
 * @param {number} [facts.pieceSeconds] - Seconds of media in each piece; 1 by default. The near window is the output geometry's own 120 s, so a film whose
 *   tail starts after two pieces has pieces of 60 s. The reserve the viewer keeps is one piece when this is stated, the host's own 4 s otherwise.
 * @param {object[]} [facts.events] - Receives each `observeWait` call.
 * @param {string[]} [facts.lines] - Receives each log line.
 * @param {number} [facts.polls] - How many times the viewer asks.
 * @param {object} [facts.wiring] - Options of the manager over the ones stated here: the host's audio readings, its audio tracks, its
 *   encoder program, the process runner and clock of a measurement.
 * @param {((parts: { manager: object, session: object, soundtrack: object | null }) => Promise<void>) | null} [facts.beforePolls] - Run
 *   once the outputs are built and before the first poll.
 * @returns {Promise<object>} The forecast of the last poll.
 */
export async function pollForecast(t, { audioOnly = false, segments = 1, segmentBytes = 1_000_000, open = 5, startup = null, arrival = 0, runs = [],
  input = admission(), measured = true, scope = [OUTPUT_KEY], projected = 1, memory = unboundedMemory(), readingSpeed = 1, running = null,
  audio = null, events = [], lines = [], polls = 1, fileLength = segments * segmentBytes,
  pieceLength = segmentBytes, sourceInputs = null, position = 0, storageBytes = null,
  readings = null, availability = { share: 1, forEncoders: 1, known: true }, penalties = null, prices = {},
  penaltyCalls = [], waits = [], made = null, pieceSeconds = 1, audioOpen = null, wiring = {}, beforePolls = null } = {}) {
  const previousNow = Date.now;
  const previousInfo = logger.info;
  Date.now = () => NOW;
  logger.info = message => lines.push(message);
  const calibrated = operation => ({ codec: "", operation, bytes: 1000, durationSeconds: 1, speed: 1, channels: 2, samplingFrequency: 48_000,
    startupSeconds: audioOpen });
  const { manager, store, cleanup } = managerWithOwnStore({ planless: true, startStopCost: startup === null ? null : { firstByteWaitSec: startup },
    audioCalibration: audioOpen === null ? [] : [calibrated("aac"), calibrated("copy")],
    observeWait: (...values) => events.push(values), ...wiring });
  t.after(() => { Date.now = previousNow; logger.info = previousInfo; cleanup(); });
  const file = new SourceFile({ sourceKey: "torrent:abc", fileIndex: 0, name: "video.mkv", length: fileLength })
    .learn({ width: 1920, height: 1080, durationSeconds: segments * pieceSeconds, bitrateKbps: 20_000 });
  const sessionOf = (id, key, only) => outputOn(manager, {
    id,
    key,
    spec: outputSpec({ cutGrid: "keyframe", audioSeparate: false, audioOnly: only }),
    dirPath: path.join(os.tmpdir(), "run-admission-forecast-unused"),
    file,
    timeline: new Timeline({ boundaries: Array.from({ length: segments + 1 }, (_, index) => index * pieceSeconds), cutGrid: "keyframe" }),
    segmentFormat: fmp4Format,
    output: new Output({ encodeWidth: 0, encodeHeight: 0, outputFps: 24, softwarePreset: null, applyTonemap: false }),
    transcodeVideo: false,
    transcodeAudio: true,
    audioTrackIndex: 0,
    audioSourceTrackIndex: 0,
    segmentCount: segments,
    progress: { state: "running", processedSeconds: 0, startPositionSeconds: 0 }
  });
  const session = sessionOf(SESSION_ID, OUTPUT_KEY, audioOnly);
  // The output's init is retained with its size, as the forecast needs it (torrent-tv/meta#259).
  store.keepInit(session.outputKey, Buffer.alloc(100, 1));
  const soundtrack = audio ? sessionOf(AUDIO_SESSION_ID, AUDIO_KEY, true) : null;
  if (soundtrack) {
    store.keepInit(soundtrack.outputKey, Buffer.alloc(100, 1));
    manager.renditions.servesAudioSeparately = () => true;
    manager.renditions.playbackAudioOutputFor = () => soundtrack;
    manager.renditions.soundtrackOf = () => ({ trackIndex: 0 });
  }
  const viewer = manager.viewers.selectsFile("viewer", "torrent:abc", 0);
  manager.viewers.of(session, "viewer");
  const captureAt = performance.timeOrigin + performance.now();
  viewer.report({ linkMbps: 1_000_000, linkSampleMbps: 1_000_000, linkSampleAt: captureAt,
    linkSampleAgeMs: 0, linkSampleStartedAtBrowser: captureAt, linkSampleCompletedAtBrowser: captureAt,
    linkSampleActionId: session.id, linkSampleGeneration: 0, linkSampleClockEpoch: performance.timeOrigin,
    linkSampleRevision: 1, captureClockEpoch: performance.timeOrigin, captureEpoch: String(performance.timeOrigin),
    captureEpochStartedAtBrowser: performance.timeOrigin, captureRevision: 1,
    captureStartedAtBrowser: captureAt, captureCompletedAtBrowser: captureAt, generation: 0,
    appendSessionId: session.id, positionSeconds: position, bufferedAheadSec: 0, bufferLimitSeconds: 30,
    waiting: true, playing: false,
    // The page's request demand: the request for fragment 0 is open, released 1 s before the snapshot.
    appendEpoch: String(performance.timeOrigin),
    requestDemand: { available: true, epoch: String(performance.timeOrigin), snapshotAt: captureAt,
      forwardLimitSeconds: 30, streams: { video: { state: "FRAG_LOADING", sn: position, releasedAgeMs: 1000 },
        audio: audio ? { state: "FRAG_LOADING", sn: position, releasedAgeMs: 1000 } : null },
      open: [`/transcode/${session.id}/segment-${String(position).padStart(5, "0")}.mp4`,
        ...(audio ? [`/transcode/${session.id}/a/0/segment-${String(position).padStart(5, "0")}.mp4`] : [])]
        .map(path => ({ id: `GET ${path} #1`, path, method: "GET", link: "media", attempt: 1,
          releasedAgeMs: 1000, receivedBytes: 0 })), closed: [], cut: { open: 0, closed: 0, identity: false } } });
  manager.lookaheadSeconds = 120;
  if (pieceSeconds !== 1) manager.segmentDurationSec = pieceSeconds;
  manager.encodeCost.projectedSpeedOf = () => projected;
  priceByProjection(manager);
  const priced = manager.encodeCost.loadOfOutput.bind(manager.encodeCost);
  manager.encodeCost.loadOfOutput = address => address in prices ? { costSec: prices[address], fileKey: "", fileCostSec: 0 } : priced(address);
  manager.processor.availability = () => availability;
  if (penalties !== null) manager.processor.penalties = penalties;
  const penaltyFor = manager.processor.penaltyFor.bind(manager.processor);
  manager.processor.penaltyFor = others => { penaltyCalls.push(others); return penaltyFor(others); };
  const told = manager.encodeOrchestrator.noteViewerWaiting.bind(manager.encodeOrchestrator);
  manager.encodeOrchestrator.noteViewerWaiting = (viewer, wait) => { waits.push(wait); return told(viewer, wait); };
  manager.encodeInputs.memoryOf = () => memory;
  manager.encodeOrchestrator.openOf = () => open === null ? null : { measured: true, seconds: open };
  if (made !== null) {
    const sizes = (indexes = []) => new Map(indexes.map(index => [index, 100]));
    const sizesOf = store.sizesOf.bind(store);
    store.sizesOf = key => key === OUTPUT_KEY ? sizes(made.video) : key === AUDIO_KEY ? sizes(made.audio) : sizesOf(key);
  }
  if (storageBytes !== null) manager.machineBudget.storageBytes = () => storageBytes;
  if (running !== null) manager.encodeOrchestrator.runningOutputs = () => running;
  // What `admissionOf` claims for a stretch: stated by the check, else from the input's own split.
  const claiming = stated => ({ ...stated, claimOf: stated.claimOf ?? fixtureClaimOf(stated) });
  manager.encodeInputs.admissionOf = output => claiming(soundtrack && output === soundtrack ? (audio.input ?? admission()) : input);
  manager.encodeRuns.liveRunsOf = output => soundtrack && output === soundtrack ? (audio.runs ?? []) : runs;
  const readingOf = ({ speed, scope: scopeOf }, at) => ({ speed, at, scopeOutputs: scopeOf,
    captureOwner: "proxy-encoder", captureClock: "performance", captureClockEpoch: performance.timeOrigin,
    captureStartedAtMonotonic: 1, captureCompletedAtMonotonic: 2 });
  const readingsOf = stated => stated.map((reading, place) => readingOf(reading, NOW - 1000 * (stated.length - 1 - place)));
  manager.encodeRuns.speedReadingsOf = output => {
    const own = soundtrack && output === soundtrack ? audio.readings ?? null : readings;
    if (own) return readingsOf(own);
    return measured ? readingsOf([{ speed: readingSpeed, scope }, { speed: readingSpeed, scope }]) : [];
  };
  manager.sourceInputsFor = (_output, index) => sourceInputs?.(index) ?? [{ sourceId: "torrent:abc:0",
    ranges: [{ start: index * segmentBytes, end: (index + 1) * segmentBytes }] }];
  manager.getSourceStats = async () => {
    const startedAt = performance.now();
    const capture = { owner: "torrent-worker", clock: "performance", clockEpoch: performance.timeOrigin,
      startedAt, completedAt: performance.now(), revision: 1, validity: "valid", unknownReason: null };
    return { fileAvailable: false, downloadSpeed: 50_000_000, fileOffset: 0, fileLength,
      pieceLength, sourceCapture: capture,
      residence: arrival > 0 ? [] : [{ start: 0, end: fileLength, location: "memory" }],
      downloadForecast: { measuredAt: NOW, ranges: arrival > 0
        ? [{ start: 0, end: fileLength, availableAt: NOW + arrival * 1000 }] : [], capture } };
  };
  await beforePolls?.({ manager, session, soundtrack });
  let progress;
  for (let poll = 0; poll < polls; poll++) {
    await manager.viewerRequests.getSessionProgress(session.id, "viewer").then(value => { progress = value; });
  }
  return progress.playbackReadiness;
}

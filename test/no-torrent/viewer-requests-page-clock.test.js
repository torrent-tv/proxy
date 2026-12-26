/**
 * @file The clock of the page from its report to the forecast and to the readiness line (torrent-tv/meta#263, spec
 * `media-clock`): the pieces lie in the store as files with their boxes, the init is the one the page was served, and
 * the page states its ranges and its offset.
 *
 * A manager of its own store and outputs registered by hand; the source is plain values, and nothing here reaches a
 * torrent (as `viewer-requests-request-demand.test.js`).
 */

import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { performance } from "node:perf_hooks";

import { Timeline } from "../../services/encode/output/Timeline.js";
import { fmp4Format } from "../../services/encode/segment-formats/fmp4.js";
import { SourceFile } from "../../services/media/SourceFile.js";
import { logger } from "../../utils/logger.js";
import { managerWithOwnStore, WHOLE_MACHINE } from "./helpers/manager.js";
import { outputOn } from "./helpers/output.js";
import { outputSpec } from "./helpers/output-spec.js";
import { CUTS, FILM_SECONDS, PAGE_HOLDS, PAGE_HOLDS_SOUND, PICTURE_PIECE_BYTES, pieceBytes, SEGMENT_COUNT, sharedInitOf,
  SOUND_PIECE_BYTES, soundOf } from "./support/page-clock-scene.js";
import { demandReport, stream } from "./support/request-demand.js";
import { priceByProjection } from "./support/viewer-forecast.js";

const PICTURE_ID = "aaaaaaaabbbbcccc";
const PICTURE_KEY = "clock:fmt=fmp4:grid=kf@0:video-only:v=0/copy";
const SOUND_ID = "ddddddddeeeeffff";
const SOUND_KEY = "clock:fmt=fmp4:grid=kf@0:audio-only:a=0/aac";
const NOW = 1_800_000_000_000;
const PIECES = Object.keys(CUTS).map(Number);

/** The film's cuts; those between the first piece and #478 only have to rise. */
const BOUNDARIES = Array.from({ length: SEGMENT_COUNT + 1 }, (_, index) => {
  if (index === SEGMENT_COUNT) return FILM_SECONDS;
  return CUTS[index]?.[0] ?? CUTS[0][1] + (index - 1) * (CUTS[478][0] - CUTS[0][1]) / 477;
});

/** An output of the film whose pieces near the viewer are files in the manager's store. */
function madeOutput({ manager, store }, { id, key, file, audioOnly = false, audioSeparate = false, bytesOf,
  keepsInit = true }) {
  const output = outputOn(manager, { id, key, file, audioOnly, segmentFormat: fmp4Format, segmentCount: SEGMENT_COUNT,
    spec: outputSpec({ cutGrid: "keyframe", audioSeparate, audioOnly }),
    timeline: new Timeline({ boundaries: BOUNDARIES, cutGrid: "keyframe" }),
    progress: { state: "running", processedSeconds: 0, startPositionSeconds: 0 } });
  for (const index of PIECES) {
    writeFileSync(path.join(store.directoryFor(key), fmp4Format.segmentFileName(index)), bytesOf(CUTS[index]));
  }
  if (keepsInit) store.keepInit(key, sharedInitOf(bytesOf(CUTS[0])));
  return output;
}

/** What the page states of itself: its position, and the ranges and offsets it reports, each absent when null. */
function pageReport({ positionSeconds, bufferedRanges, timestampOffsets, withSound, appendSessionId }) {
  const at = performance.timeOrigin + performance.now();
  const epoch = String(performance.timeOrigin);
  return { linkMbps: 20, linkSampleMbps: 20, linkSampleAt: at, linkSampleAgeMs: 0, linkSampleStartedAtBrowser: at,
    linkSampleCompletedAtBrowser: at, linkSampleActionId: PICTURE_ID, linkSampleGeneration: 0,
    linkSampleClockEpoch: performance.timeOrigin, linkSampleRevision: 1, captureClockEpoch: performance.timeOrigin,
    captureEpoch: epoch, captureEpochStartedAtBrowser: performance.timeOrigin, captureRevision: 1,
    captureStartedAtBrowser: at, captureCompletedAtBrowser: at, generation: 0, appendSessionId,
    positionSeconds, bufferedAheadSec: 0, bufferLimitSeconds: 30, waiting: true, playing: false,
    ...(bufferedRanges ? { bufferedRanges } : {}), ...(timestampOffsets ? { timestampOffsets } : {}),
    requestDemand: demandReport({ epoch,
      streams: { video: stream("IDLE"), audio: withSound ? stream("IDLE") : null } }) };
}

/**
 * One poll of a viewer at 5000 s whose page holds the piece before it.
 *
 * @returns {Promise<{ answer: object, clocks: Record<string, object> }>} The answer to the page, and the `clock` of
 *   each track in the readiness line.
 */
async function pollOf(t, { positionSeconds = 5000, bufferedRanges = { video: PAGE_HOLDS }, timestampOffsets = { video: 0 },
  withSound = false, keepsInit = true, appendSessionId = PICTURE_ID } = {}) {
  const previousNow = Date.now;
  const previousInfo = logger.info;
  const lines = [];
  Date.now = () => NOW;
  logger.info = message => lines.push(String(message));
  const own = managerWithOwnStore({ planless: true, startStopCost: { firstByteWaitSec: 0 }, availability: WHOLE_MACHINE });
  const { manager, store } = own;
  t.after(() => { Date.now = previousNow; logger.info = previousInfo; own.cleanup(); });
  manager.lookaheadSeconds = 120;
  const file = new SourceFile({ sourceKey: "torrent:abc", fileIndex: 0, name: "video.mkv", length: 100_000_000 })
    .learn({ width: 1920, height: 1080, durationSeconds: FILM_SECONDS, bitrateKbps: 6000 });
  const picture = madeOutput(own, { id: PICTURE_ID, key: PICTURE_KEY, file, audioSeparate: withSound, keepsInit,
    bytesOf: cut => pieceBytes({ picture: cut }) });
  if (withSound) {
    const sound = madeOutput(own, { id: SOUND_ID, key: SOUND_KEY, file, audioOnly: true,
      bytesOf: cut => pieceBytes({ sound: soundOf(cut) }) });
    manager.renditions.servesAudioSeparately = () => true;
    manager.renditions.playbackAudioOutputFor = () => sound;
    manager.renditions.soundtrackOf = () => ({ trackIndex: 0 });
  }
  // The files hold the boxes without their media, so their sizes are stated here.
  const sizesOf = store.sizesOf.bind(store);
  store.sizesOf = key => new Map([...sizesOf(key).keys()]
    .map(index => [index, key === SOUND_KEY ? SOUND_PIECE_BYTES : PICTURE_PIECE_BYTES]));
  manager.encodeCost.projectedSpeedOf = () => 10;
  priceByProjection(manager);
  manager.getSourceStats = async () => {
    const at = performance.now();
    const capture = { owner: "torrent-worker", clock: "performance", clockEpoch: performance.timeOrigin,
      startedAt: at, completedAt: at, revision: 1, validity: "valid", unknownReason: null };
    return { fileAvailable: true, downloadSpeed: 0, fileOffset: 0, fileLength: 100_000_000, pieceLength: 1 << 20,
      sourceCapture: capture, downloadForecast: { ranges: [], capture } };
  };
  const viewer = manager.viewers.selectsFile("viewer", "torrent:abc", 0);
  manager.viewers.of(picture, "viewer");
  viewer.report(pageReport({ positionSeconds, bufferedRanges, timestampOffsets, withSound, appendSessionId }));
  const { playbackReadiness: answer } = await manager.viewerRequests.getSessionProgress(picture.id, "viewer");
  const line = lines.find(text => text.startsWith(`playback readiness ${PICTURE_ID} `));
  const { tracks } = JSON.parse(line.slice(line.indexOf("{")));
  return { answer, clocks: Object.fromEntries(tracks.map(({ id, clock }) => [id, clock])) };
}

const waitOf = ({ reason, delaySeconds }) => ({ reason,
  delaySeconds: delaySeconds === null ? null : Number(delaySeconds.toFixed(6)) });

test("a page that seeks to a cut is told to wait for the next piece, not that the film has a hole", async t => {
  const { answer } = await pollOf(t);

  assert.deepEqual(waitOf(answer), { reason: "minimum-safe-delay", delaySeconds: 3.079997 });
});

test("a page that moved its clock is told the same wait", async t => {
  const { answer } = await pollOf(t, { positionSeconds: 4999.5, timestampOffsets: { video: -0.5 },
    bufferedRanges: { video: [{ start: 4989.083, end: 4999.5 }] } });

  assert.deepEqual(waitOf(answer), { reason: "minimum-safe-delay", delaySeconds: 3.079997 });
});

test("a page that has not stated its offset has its pieces placed as if it were 0", async t => {
  const { answer } = await pollOf(t, { timestampOffsets: null });

  assert.deepEqual(waitOf(answer), { reason: "minimum-safe-delay", delaySeconds: 3.079997 });
});

test("the page's offset places the pieces while the store holds no init to serve", async t => {
  // The page holds its film to the end, which is 5030.75 s on its clock, so it has no init left to ask for.
  const { answer } = await pollOf(t, { keepsInit: false, positionSeconds: 4999.5, timestampOffsets: { video: -0.5 },
    bufferedRanges: { video: [{ start: 4989.083, end: 5030.75 }] } });

  assert.deepEqual(waitOf(answer), { reason: "client-buffer-covers-end", delaySeconds: 0 });
});

test("the offset of a report that measured another session is not used", async t => {
  const { clocks } = await pollOf(t, { appendSessionId: SOUND_ID, timestampOffsets: { video: -0.5 } });

  assert.deepEqual(clocks[PICTURE_KEY],
    { playerOffsetSeconds: null, segment: null, placedEndSeconds: null, pageEndSeconds: null });
});

test("the readiness line states where the proxy and the page place the end of the same piece", async t => {
  const { clocks } = await pollOf(t);

  assert.deepEqual(clocks[PICTURE_KEY],
    { playerOffsetSeconds: 0, segment: 479, placedEndSeconds: 5000, pageEndSeconds: 5000 });
});

test("the readiness line states each track's own offset and ends", async t => {
  const moved = PAGE_HOLDS_SOUND.map(({ start, end }) => ({ start: start - 0.5, end: end - 0.5 }));

  const { clocks } = await pollOf(t, { withSound: true, bufferedRanges: { video: PAGE_HOLDS, audio: moved },
    timestampOffsets: { video: 0, audio: -0.5 } });

  assert.deepEqual(clocks, {
    [PICTURE_KEY]: { playerOffsetSeconds: 0, segment: 479, placedEndSeconds: 5000, pageEndSeconds: 5000 },
    [SOUND_KEY]: { playerOffsetSeconds: -0.5, segment: 479, placedEndSeconds: 4999.478667, pageEndSeconds: 4999.478666 }
  });
});

test("the readiness line does not state an offset the page has not stated", async t => {
  const { clocks } = await pollOf(t, { timestampOffsets: null });

  assert.deepEqual(clocks[PICTURE_KEY],
    { playerOffsetSeconds: null, segment: 479, placedEndSeconds: 5000, pageEndSeconds: 5000 });
});

test("the readiness line's clock is unknown while the page has stated nothing", async t => {
  const { clocks } = await pollOf(t, { bufferedRanges: null, timestampOffsets: null });

  assert.deepEqual(clocks[PICTURE_KEY],
    { playerOffsetSeconds: null, segment: null, placedEndSeconds: null, pageEndSeconds: null });
});

test("the answer to the page carries no clock", async t => {
  const { answer } = await pollOf(t);

  assert.doesNotMatch(JSON.stringify(answer), /playerOffsetSeconds|placedEndSeconds|pageEndSeconds/);
});

/**
 * @file Another file ends what was prepared in the file before (torrent-tv/meta#574, AC 3.8, OpenSpec change
 * `another-file-ends-preparations`): a soundtrack, a quality step and a move to another bitrate limit or speed setting.
 *
 * Three scenes, each on the real records of the viewers. The soundtrack and the step: the real data channel handler,
 * `ViewerStores`, intents, `ViewerRequests`, `Renditions` and routes (`support/viewer-intents-scene.js`). The move: the
 * real `ViewerRequests` and `Renditions` over a host like that of `same-height-switch.test.js`. What the quality budget
 * does with a refused move: the real `QualityController` of a wired manager. No check states a soundtrack in the page's
 * store. No torrent, no worker, no encoder.
 */

import assert from "node:assert/strict";
import { mkdir, rm } from "node:fs/promises";
import test from "node:test";

import { handleTranscodeAudioWarmGet } from "../../routes/transcode/audio-warm/get.js";
import { handleTranscodeVariantWarmGet } from "../../routes/transcode/variant-warm/get.js";
import { softwareRateControlFor } from "../../services/encode/args.js";
import { maxrateKbpsFor, nominalKbpsFor } from "../../services/encode/hwaccel.js";
import { Output } from "../../services/encode/output/Output.js";
import { OutputCatalog } from "../../services/encode/output/OutputCatalog.js";
import { OUTPUT_UNAVAILABLE, pictureKeyOf } from "../../services/encode/output/index.js";
import { Timeline } from "../../services/encode/output/Timeline.js";
import { qualityStateOf } from "../../services/encode/quality/OutputQualityState.js";
import { Renditions } from "../../services/encode/Renditions.js";
import { fmp4Format } from "../../services/encode/segment-formats/fmp4.js";
import { mpegtsFormat } from "../../services/encode/segment-formats/mpegts.js";
import { SourceFile } from "../../services/media/SourceFile.js";
import { ViewerRequests } from "../../services/server/ViewerRequests.js";
import { activeOutputFor } from "../../services/viewer/active-output.js";
import {
  chooseAudioTrack,
  chooseOutput,
  noteGivenOutput,
  outputsBeingPrepared,
  placeOn,
  sameHeightSwitchOf
} from "../../services/viewer/choices.js";
import { ViewerPlaybackState } from "../../services/viewer/ViewerPlaybackState.js";
import { Viewers } from "../../services/viewer/Viewers.js";
import { fakeProcess as fakeEncoder, measureSpeed, startRunOn } from "./helpers/encode-run.js";
import { managerWithOwnStore } from "./helpers/manager.js";
import { outputOn } from "./helpers/output.js";
import { outputSpec } from "./helpers/output-spec.js";
import { renditionsHost } from "./helpers/renditions.js";
import { linkSampleOf, reportOf } from "./helpers/viewer-reports.js";
import { adoptSeek, SEEK_A, SEEK_B, SEEK_C } from "./helpers/viewer-seeks.js";
import { settle, until } from "./helpers/wait.js";
import { FILE, intentsScene } from "./support/viewer-intents-scene.js";

/** A backstop only: a check that never gets its event ends here. */
const BOUND = 60_000;
const ANOTHER_FILE = "the viewer opened another file";
/** Another torrent, whose file has the index of the first file here. */
const OTHER_SOURCE = "source-of-another-torrent";

// The soundtrack and the step.

/** Segments of 10 s: 105 s is in #10. */
const SECONDS = 10;
const SEGMENTS = 200;
const COPY = (trackIndex) => ({ trackIndex, transcode: false });
const AAC = (trackIndex) => ({ trackIndex, transcode: true });

/**
 * Two files of one source, each with a picture that leaves its two soundtracks to outputs of their own, and a step of
 * the first. A port that opens an output can be held: `holds()`.
 */
async function filmScene(t) {
  const scene = await intentsScene(t, { routes: {
    "/transcode/:sessionId/v/:height/warm": handleTranscodeVariantWarmGet,
    "/transcode/:sessionId/a/:track/warm": handleTranscodeAudioWarmGet
  } });
  const { manager } = scene;
  manager.getCachedAudioTracks = ({ fileIndex }) => [0, 1].map((index) => ({ index, language: index === 0 ? "rus" : "eng",
    title: "", isDefault: index === 0, fileIndex, sourceTrackIndex: index, bitrateKbps: 192 }));
  const files = [0, 1].map((fileIndex) => new SourceFile({ ...FILE, fileIndex, name: `video-${fileIndex}.mkv` })
    .learn({ durationSeconds: SEGMENTS * SECONDS }));
  const outputOf = (id, spec, over = {}) => scene.output({ id, key: spec.toKey(), spec, segmentCount: SEGMENTS,
    timeline: new Timeline({ boundaries: Array.from({ length: SEGMENTS + 1 }, (_, index) => index * SECONDS), cutGrid: "uniform" }), ...over });
  const [base, next] = [["2222222233334444", 0], ["5555555566667777", 1]].map(([id, fileIndex]) =>
    outputOf(id, outputSpec({ fileIndex, transcodeVideo: false, audioSeparate: true }), { file: files[fileIndex] }));
  const step = outputOf("6666666677778888", outputSpec({ transcodeVideo: true, width: 960, height: 540, audioSeparate: true }), { file: files[0] });

  const nextStep = outputOf("7777777788889999",
    outputSpec({ fileIndex: 1, transcodeVideo: true, width: 960, height: 540, audioSeparate: true }), { file: files[1] });

  /** What the next opening waits for, when it is held. */
  let gate = null;
  const opened = async () => {
    const held = gate;
    if (!held) return;
    gate = null;
    held.isReached = true;
    await held.released;
  };
  const made = [];
  manager.viewerRequests.createOrGetSession = async (params) => {
    await opened();
    const spec = outputSpec({ fileIndex: params.fileIndex, audioOnly: true, transcodeAudio: params.transcodeAudio,
      audioSourceTrackIndex: params.audioTrackIndex });
    const known = made.find((one) => one.output.id === spec.toName());
    if (known) return known.output;
    const output = outputOf(spec.toName(), spec, { audioOnly: true, file: files[params.fileIndex] });
    made.push({ mode: { trackIndex: params.audioTrackIndex, transcode: params.transcodeAudio }, output });
    return output;
  };
  manager.qualityOffer.offeredHeightsFor = () => [540];
  manager.renditions.resolveVariantSession = async (baseSessionId) => {
    await opened();
    return baseSessionId === next.id ? nextStep : step;
  };
  manager.admission.admitsPreparation = () => ({ admitted: true, reason: "", speedX: 1 });

  const looks = [];
  const look = manager.serving.getFileStream.bind(manager.serving);
  manager.serving.getFileStream = (sessionId, fileName, options) => {
    looks.push({ sessionId, fileName });
    return look(sessionId, fileName, options);
  };

  return {
    scene, base, next, step, nextStep, made,
    /** The next opening waits until `release` is called; `isReached` when one does. */
    holds() {
      let release;
      gate = { isReached: false, released: new Promise((resolve) => { release = resolve; }) };
      const held = gate;
      return { reached: () => until(() => held.isReached, "an output to be asked for"), release };
    },
    /** A page that watches the first file at 105 s. */
    async watching(viewerId) {
      const page = scene.page(viewerId);
      page.say({ file: FILE, seek: { id: SEEK_A, positionSeconds: 105 }, report: reportOf(SEEK_A, 105, { sessionId: base.id }) });
      const channel = scene.join(page);
      await scene.quiet();
      return { page, channel };
    },
    /** The page seeks in a file and reports there. */
    async opens({ page }, fileIndex, seekId) {
      const picture = fileIndex === 0 ? base : next;
      page.say({ file: { ...FILE, fileIndex }, seek: { id: seekId, positionSeconds: 105 },
        report: reportOf(seekId, 105, { sessionId: picture.id }) });
      await scene.quiet();
      assert.deepEqual(page.read.seekAnswer, { id: seekId, adopted: true });
    },
    warms({ page, channel }, address) {
      return scene.asks(page, channel, `/transcode/${base.id}/${address}/warm`,
        `consumer=${encodeURIComponent(page.viewerId)}&position=105&transcode=1`);
    },
    /** Asks a segment of a soundtrack, makes it where it was looked for and reads it: the soundtrack it came from. */
    async segmentFrom({ page, channel }, picture, trackIndex, segment) {
      const before = looks.length, fileName = fmp4Format.segmentFileName(segment);
      const request = scene.asks(page, channel, `/transcode/${picture.id}/a/${trackIndex}/${fileName}`);
      let found;
      await until(() => (found = looks.slice(before).find((one) => one.fileName === fileName)), `${fileName} to be looked for`);
      const from = made.find((one) => one.output.id === found.sessionId);
      await scene.makes(from.output, segment);
      assert.equal((await scene.answer(channel, request)).status, 200);
      return from.mode;
    }
  };
}

test("a soundtrack prepared in the file before decides nothing in the next, with the record as a session start leaves it (AC 3.8)", { timeout: BOUND }, async (t) => {
  const film = await filmScene(t);
  const { manager } = film.scene;
  const who = await film.watching();
  const { viewerId } = who.page;
  await manager.renditions.prepareAudioTrack(film.base.id, 1, 105, viewerId, true);
  assert.deepEqual(await film.segmentFrom(who, film.base, 1, 10), COPY(1));

  await film.opens(who, 1, SEEK_B);
  // What `ViewerRequests` does for a start with this track: the record, then the soundtrack's output.
  chooseAudioTrack(manager.viewers, film.next, viewerId, AAC(1));
  await manager.renditions.openSoundtrack(film.next, viewerId, 105);

  assert.deepEqual(await film.segmentFrom(who, film.next, 1, 11), AAC(1));
  assert.deepEqual(manager.viewers.get(viewerId).audio, AAC(1));
});

test("a step prepared in the file before is no longer prepared for the viewer once another file is open, and its place is free (AC 3.8)", { timeout: BOUND }, async (t) => {
  const film = await filmScene(t);
  const { viewers } = film.scene.manager;
  const who = await film.watching();
  const request = film.warms(who, "v/540");
  await film.scene.held(who.channel, film.step, request);
  assert.deepEqual([...viewers.outputsBeingPrepared()], [film.step.id]);

  await film.opens(who, 1, SEEK_B);

  assert.deepEqual([...viewers.outputsBeingPrepared()], [], "it holds no place on the machine");
  assert.equal(viewers.get(who.page.viewerId).warmingVariantId, null);
});

// An output still being opened when the file changes.

/** A name whose line break must not end a line of the log. */
const FORGING = "viewer-a\nforged line";
const PREPARATIONS = [
  { what: "soundtrack", address: "a/1", record: "warmingAudioId", outputOf: (film) => film.made[0]?.output,
    said: (film, name) => `transcode ${film.base.id} soundtrack 1 for ${name} not prepared: ${ANOTHER_FILE}` },
  { what: "step", address: "v/540", record: "warmingVariantId", outputOf: (film) => film.step,
    said: (film, name) => `transcode ${film.base.id} warming 540p for ${name} not prepared: ${ANOTHER_FILE}` }
];

for (const { what, address, record, outputOf, said } of PREPARATIONS) {
  test(`a ${what} whose output is open only after another file was opened is not recorded: the request is answered 404 and one line says why (AC 3.8)`, { timeout: BOUND }, async (t) => {
    const film = await filmScene(t);
    const { viewers } = film.scene.manager;
    const who = await film.watching(FORGING);
    const opening = film.holds();
    const request = film.warms(who, address);
    await opening.reached();
    await film.opens(who, 1, SEEK_B);
    opening.release();

    const viewer = viewers.get(FORGING);
    await until(() => film.scene.isOver(request) || viewer[record], "the preparation to be refused or recorded");
    assert.equal(viewer[record] ?? null, null, "nothing of the file before is recorded");
    await until(() => film.scene.isOver(request), "the route to be done with the preparation");
    assert.equal((await film.scene.answer(who.channel, request)).status, 404);
    assert.equal(viewers.getForOutput(outputOf(film), FORGING), null, "they are not put on the output");
    assert.deepEqual([...viewers.outputsBeingPrepared()], []);
    assert.deepEqual(film.scene.lines.filter((line) => line.includes("not prepared:")), [said(film, "viewer-a\\nforged line")]);
  });

  test(`a ${what} whose output is open after the viewer is back in the first file is recorded (AC 3.8)`, { timeout: BOUND }, async (t) => {
    const film = await filmScene(t);
    const { viewers } = film.scene.manager;
    const who = await film.watching();
    const { viewerId } = who.page;
    const opening = film.holds();
    film.warms(who, address);
    await opening.reached();
    await film.opens(who, 1, SEEK_B);
    await film.opens(who, 0, SEEK_C);
    opening.release();

    await until(() => outputOf(film) && viewers.get(viewerId)[record] === outputOf(film).id, "the preparation to be recorded");
    assert.ok(viewers.getForOutput(outputOf(film), viewerId), "they are on the output");
  });
}

const LATE = [
  { what: "soundtrack", address: "a/1", record: "warmingAudioId",
    inNext: async (film, viewerId) => {
      await film.scene.manager.renditions.prepareAudioTrack(film.next.id, 1, 105, viewerId, true);
      return film.made[0].output;
    } },
  { what: "step", address: "v/540", record: "warmingVariantId",
    inNext: async (film, viewerId) => {
      await film.scene.manager.renditions.prepareVariant(film.next.id, 540, 105, viewerId);
      return film.nextStep;
    } }
];

for (const { what, address, record, inNext } of LATE) {
  test(`a ${what} of the file before that is open late lets go of nothing that is being prepared in the file now (AC 3.8)`, { timeout: BOUND }, async (t) => {
    const film = await filmScene(t);
    const { viewers } = film.scene.manager;
    const who = await film.watching();
    const { viewerId } = who.page;
    const opening = film.holds();
    const request = film.warms(who, address);
    await opening.reached();
    await film.opens(who, 1, SEEK_B);
    const prepared = await inNext(film, viewerId);
    assert.equal(viewers.get(viewerId)[record], prepared.id);
    opening.release();
    await until(() => film.scene.isOver(request), "the route to be done with the preparation");

    assert.equal(viewers.get(viewerId)[record], prepared.id, "it is still what is prepared for them");
    assert.ok(viewers.getForOutput(prepared, viewerId), "and they are still on it");
  });

  test(`a ${what} whose output is open after a file of the same index in another torrent was opened is not recorded (AC 3.8)`, { timeout: BOUND }, async (t) => {
    const film = await filmScene(t);
    const { manager } = film.scene;
    const who = await film.watching();
    const { viewerId } = who.page;
    const opening = film.holds();
    const request = film.warms(who, address);
    await opening.reached();
    adoptSeek(manager, viewerId, { id: SEEK_B, positionSeconds: 105, sourceKey: OTHER_SOURCE, fileIndex: 0 });
    opening.release();

    await until(() => film.scene.isOver(request) || manager.viewers.get(viewerId)[record], "the preparation to be refused or recorded");
    assert.equal(manager.viewers.get(viewerId)[record] ?? null, null);
    await until(() => film.scene.isOver(request), "the route to be done with the preparation");
    assert.equal((await film.scene.answer(who.channel, request)).status, 404);
  });
}

// The move.

const HEIGHT = 720;
const MOVE_SEGMENT_SECONDS = 4;
const MOVE_SEGMENTS = 150;
const SOURCE = { width: 1920, height: 1080, pictureKbps: 6300 };
const NOMINAL = nominalKbpsFor({ width: 1280, height: HEIGHT }, SOURCE);
const LIMITS = [NOMINAL, Math.round(NOMINAL * 0.6), Math.round(NOMINAL * 0.35)];
const LADDER = ["fast", "faster", "veryfast", "superfast", "ultrafast"];
const VIEWER = "viewer-a";
/** A link that admits this limit with a re-encoded soundtrack, and nothing above it. */
const linkJustFor = (limit) => maxrateKbpsFor(limit) / 1000 + 0.128 + 0.01;

/** One output of a file's picture: 720p at a limit and a speed setting. */
function outputAt({ id, file, limit, preset, format }) {
  const spec = outputSpec({ sourceKey: file.sourceKey, fileIndex: file.fileIndex, transcodeVideo: true, width: 1280,
    height: HEIGHT, preset, rateControl: softwareRateControlFor({ width: 1280, height: HEIGHT, fps: 24, source: SOURCE, capKbps: limit }) });
  return { id, file, spec, outputKey: spec.toKey(), timeline: { cutGrid: "uniform", segmentCount: MOVE_SEGMENTS },
    segmentFormat: format, output: { encodeHeight: HEIGHT } };
}

/**
 * One viewer, two files of one source, each with a picture at the nominal limit. `preset` makes them outputs that another
 * speed setting can be moved to.
 */
function twoPictures({ preset = null } = {}) {
  const format = preset ? mpegtsFormat : fmp4Format;
  const files = [0, 1].map((fileIndex) => new SourceFile({ sourceKey: "source-1", fileIndex, name: `video-${fileIndex}.mkv` })
    .learn({ durationSeconds: MOVE_SEGMENTS * MOVE_SEGMENT_SECONDS, height: 1080, width: 1920, bitrateKbps: 4200, audioTracks: [] }));
  const pictures = files.map((file) => outputAt({ id: `111111112222333${file.fileIndex}`, file, limit: NOMINAL, preset, format }));
  const outputs = new OutputCatalog();
  for (const picture of pictures) outputs.set(picture.id, picture);
  const viewers = new Viewers();
  const lines = [], closed = new Set();
  let made = 0, gate = null;
  /** What a check changes while an opening is held, and how many places on the machine were asked for. */
  const machine = { isPictureEnded: false, hasEncodingFailed: false, opens: null, places: 0, isFull: false, lettingGo: null };
  const renditions = new Renditions(renditionsHost(viewers, {
    outputs,
    viewers,
    activeOutputFor: (args) => activeOutputFor({ ...args, viewers }),
    viewerPositionOf: (_id, consumerId) => viewers.get(consumerId)?.positionSeconds() ?? 0,
    placeViewerOn: (output, consumerId, seconds) => placeOn(viewers, output, consumerId, seconds),
    outputTimes: {
      segmentStartTime: (_output, index) => index * MOVE_SEGMENT_SECONDS,
      segmentIndexForTime: (_output, seconds) => Math.floor(seconds / MOVE_SEGMENT_SECONDS)
    },
    encodeRuns: { isLive: () => !machine.isPictureEnded, hasFailed: () => machine.hasEncodingFailed },
    limitsFor: () => LIMITS,
    presetLadder: () => (preset ? LADDER : []),
    presetSpeedOf: () => ({ processing: 1.81, effective: 1.81 }),
    processingSpeedOf: () => null,
    requiredSpeedOf: () => 1,
    segmentClosed: (key, index) => closed.has(`${key}#${index}`),
    minimumBufferSecondsFor: () => null,
    headersCompatible: () => ({ compatible: true, differences: [] }),
    admitsPreparation: () => {
      machine.places += 1;
      return { admitted: !machine.isFull, reason: machine.isFull ? "no place" : "", speedX: null };
    },
    getCachedAudioTracks: () => [],
    createOrGetSession: async (request) => {
      if (gate) await gate;
      if (machine.opens) return machine.opens();
      const file = files[request.fileIndex];
      const limit = request.capKbps ?? NOMINAL, setting = request.preset ?? preset;
      const key = outputAt({ id: "probe", file, limit, preset: setting, format }).outputKey;
      const existing = [...outputs.values()].find((output) => output.outputKey === key);
      if (existing) return existing;
      made += 1;
      const output = outputAt({ id: `${String(made).padStart(8, "9")}00000000`, file, limit, preset: setting, format });
      outputs.set(output.id, output);
      return output;
    },
    disposeSession: async (id) => {
      if (machine.lettingGo) await machine.lettingGo();
      outputs.delete(id);
    },
    planEncodersSoon: () => {},
    viewerLeaves: (output, consumerId) => viewers.leaves(output, consumerId),
    invalidateWaits: () => {},
    secondsUntilClosed: () => null,
    logger: { info: (line) => { lines.push(String(line)); }, warn: () => {}, error: () => {} }
  }));
  const viewerRequests = new ViewerRequests({ viewers, outputs, renditions, viewerPlaybackState: new ViewerPlaybackState(),
    planEncodersSoon: () => {}, invalidateWaits: () => {} });

  /** The page seeks at 40 s in a file, and watches its picture there, at 720p, with `segment` asked for and not closed. */
  function opens(fileIndex, seekId) {
    const picture = pictures[fileIndex];
    adoptSeek({ viewerRequests }, VIEWER, { id: seekId, positionSeconds: 40, sourceKey: "source-1", fileIndex });
    const viewer = viewers.of(picture, VIEWER);
    viewer.qualityMode = "auto";
    viewer.audio = { trackIndex: 0, transcode: true };
    viewer.moveTo(40);
    chooseOutput(viewers, VIEWER, HEIGHT, picture.outputKey);
    viewer.linkSample(linkSampleOf(linkJustFor(NOMINAL) * 2));
    viewer.report({ bufferedAheadSec: 20, positionSeconds: 40, playing: true });
    for (let index = 0; index <= 10; index += 1) {
      noteGivenOutput(viewers, VIEWER, pictureKeyOf(picture.spec), HEIGHT, index, picture.outputKey);
      // The last one is still waited for where it is, save for a move to another speed setting, which is judged by the next.
      if (index < 10 || preset) closed.add(`${picture.outputKey}#${index}`);
    }
  }
  /** The link carries only a lower limit, and they say so. */
  const thins = () => {
    viewers.get(VIEWER).linkSample(linkSampleOf(linkJustFor(LIMITS[1])));
    viewers.get(VIEWER).report({ bufferedAheadSec: 4, positionSeconds: 40, playing: true });
  };
  /** A move of the kind asked, from the picture of a file. */
  const moves = (fileIndex) => {
    if (preset) return renditions.preparePresetSwitch(pictures[fileIndex], VIEWER, "up", "room");
    thins();
    return renditions.prepareSameHeightSwitch(pictures[fileIndex], VIEWER, "down", "thin");
  };
  return {
    viewers, outputs, pictures, lines, renditions, viewerRequests, opens, moves, thins, machine,
    prepared: () => outputs.get(sameHeightSwitchOf(viewers, VIEWER).outputId),
    /** A segment closed on an output, and the store telling of it. */
    close(output, index) {
      closed.add(`${output.outputKey}#${index}`);
      renditions.noteSegmentPublished(output.outputKey, index);
    },
    holds() {
      let release;
      gate = new Promise((resolve) => { release = resolve; });
      return () => release();
    }
  };
}

test("a move begun in the file before is cancelled with one line, the viewer leaves its output, its place is free and a move in the new file begins (AC 3.8)", async () => {
  const film = twoPictures();
  film.opens(0, SEEK_A);
  assert.equal((await film.moves(0)).started, true);
  const prepared = film.prepared();

  film.opens(1, SEEK_B);

  assert.equal(sameHeightSwitchOf(film.viewers, VIEWER), null);
  assert.equal(film.viewers.getForOutput(prepared, VIEWER), null, "they are not on its output");
  assert.deepEqual([...outputsBeingPrepared(film.viewers)], []);
  assert.deepEqual(film.lines.filter((line) => line.includes("cancelled:")),
    [`transcode ${film.pictures[0].id} ${VIEWER}'s move to ${prepared.outputKey} cancelled: ${ANOTHER_FILE}`]);
  const move = await film.moves(1);
  assert.equal(move.started, true, move.reason);
});

test("a seek in the same file leaves the move as it is (AC 3.8)", async () => {
  const film = twoPictures();
  film.opens(0, SEEK_A);
  await film.moves(0);
  const prepared = film.prepared();

  adoptSeek({ viewerRequests: film.viewerRequests }, VIEWER, { id: SEEK_B, positionSeconds: 40, sourceKey: "source-1" });

  assert.equal(sameHeightSwitchOf(film.viewers, VIEWER)?.outputId, prepared.id);
  assert.ok(film.viewers.getForOutput(prepared, VIEWER));
});

for (const { kind, preset, waits, wakes } of [
  { kind: "bitrate limit", preset: null, waits: "the move waits for it there", wakes: () => {} },
  { kind: "speed setting", preset: "veryfast", waits: "proves its preset at",
    wakes: (film) => film.close(film.prepared(), 11) }
]) {
  test(`a move to another ${kind} whose output is already gone is ended too: the move in the new file says again what it waits for (AC 3.8)`, async () => {
    const film = twoPictures({ preset });
    const said = (picture) => film.lines.filter((line) => line.startsWith(`transcode ${picture.id} `) && line.includes(waits)).length;
    film.opens(0, SEEK_A);
    assert.equal((await film.moves(0)).started, true);
    wakes(film);
    assert.equal(said(film.pictures[0]), 1);
    film.outputs.delete(film.prepared().id);

    film.opens(1, SEEK_B);

    assert.equal(sameHeightSwitchOf(film.viewers, VIEWER), null);
    const move = await film.moves(1);
    assert.equal(move.started, true, move.reason);
    wakes(film);
    assert.equal(said(film.pictures[1]), 1, "the line said for the move before silences nothing");
  });
}

test("a move whose output is open only after another file was opened is not recorded, the viewer is not on it, and the refusal says the file changed (AC 3.8)", async () => {
  const film = twoPictures();
  film.opens(0, SEEK_A);
  const release = film.holds();
  const pending = film.moves(0);
  await settle(3);
  film.opens(1, SEEK_B);
  // The link stays thin, so nothing but the other file refuses the move.
  film.thins();
  release();

  const move = await pending;

  assert.equal(move.started, false);
  assert.equal(move.isInAnotherFile, true);
  assert.equal(sameHeightSwitchOf(film.viewers, VIEWER), null);
  assert.deepEqual([...outputsBeingPrepared(film.viewers)], []);
  for (const output of film.outputs.values()) {
    if (output !== film.pictures[0] && output !== film.pictures[1]) {
      assert.equal(film.viewers.getForOutput(output, VIEWER), null, "they are not on the opened output");
    }
  }
});

for (const { refusal, arranges } of [
  { refusal: "the picture has ended", arranges: (film) => { film.machine.isPictureEnded = true; } },
  { refusal: "no output was opened", arranges: (film) => { film.machine.opens = () => null; } },
  { refusal: "what was opened is not what was asked", arranges: (film) => { film.machine.opens = () => film.pictures[0]; } },
  { refusal: "its encoding has failed", arranges: (film) => { film.machine.hasEncodingFailed = true; } },
  { refusal: "the output does not suit them", arranges: (film) => {
    film.machine.opens = () => { throw Object.assign(new Error("unsuitable"), { code: OUTPUT_UNAVAILABLE }); };
  } }
]) {
  test(`a move of the file before that is refused because ${refusal} says the file changed too (AC 3.8)`, async () => {
    const film = twoPictures();
    film.opens(0, SEEK_A);
    const release = film.holds();
    const pending = film.moves(0);
    await settle(3);
    film.opens(1, SEEK_B);
    film.thins();
    arranges(film);
    release();

    const move = await pending;

    assert.equal(move.started, false);
    assert.equal(move.isInAnotherFile, true, move.reason);
    assert.equal(sameHeightSwitchOf(film.viewers, VIEWER), null);
  });
}

test("a move of the file before asks for no place on the machine (AC 3.8)", async () => {
  const film = twoPictures();
  film.opens(0, SEEK_A);
  const release = film.holds();
  const pending = film.moves(0);
  await settle(3);
  film.opens(1, SEEK_B);
  film.thins();
  release();

  assert.equal((await pending).isInAnotherFile, true);
  assert.equal(film.machine.places, 0);
});

test("a file opened while an output that got no place is let go ends the move as one of the file before (AC 3.8)", async () => {
  const film = twoPictures();
  film.opens(0, SEEK_A);
  film.machine.isFull = true;
  let release, isLettingGo = false;
  const released = new Promise((resolve) => { release = resolve; });
  film.machine.lettingGo = () => {
    isLettingGo = true;
    return released;
  };

  const pending = film.moves(0);
  await until(() => isLettingGo, "the refused output to be let go");
  film.opens(1, SEEK_B);
  release();
  const move = await pending;

  assert.equal(move.started, false);
  assert.equal(move.isInAnotherFile, true, move.reason);
  assert.notEqual(move.noPlace, true);
});

test("a move refused in the same file is not one of a file left (AC 3.8)", async () => {
  const film = twoPictures();
  film.opens(0, SEEK_A);
  film.machine.opens = () => { throw Object.assign(new Error("unsuitable"), { code: OUTPUT_UNAVAILABLE }); };

  const move = await film.moves(0);

  assert.equal(move.started, false);
  assert.notEqual(move.isInAnotherFile, true, move.reason);
});

test("a move whose output is open after a file of the same index in another torrent was opened is refused (AC 3.8)", async () => {
  const film = twoPictures();
  film.opens(0, SEEK_A);
  const release = film.holds();
  const pending = film.moves(0);
  await settle(3);
  adoptSeek({ viewerRequests: film.viewerRequests }, VIEWER, { id: SEEK_B, positionSeconds: 40, sourceKey: OTHER_SOURCE, fileIndex: 0 });
  film.thins();
  release();

  const move = await pending;

  assert.equal(move.started, false);
  assert.equal(move.isInAnotherFile, true, move.reason);
  assert.equal(sameHeightSwitchOf(film.viewers, VIEWER), null);
});

test("a move begun is cancelled when a file of the same index in another torrent is opened (AC 3.8)", async () => {
  const film = twoPictures();
  film.opens(0, SEEK_A);
  assert.equal((await film.moves(0)).started, true);
  const prepared = film.prepared();

  adoptSeek({ viewerRequests: film.viewerRequests }, VIEWER, { id: SEEK_B, positionSeconds: 40, sourceKey: OTHER_SOURCE, fileIndex: 0 });

  assert.equal(sameHeightSwitchOf(film.viewers, VIEWER), null);
  assert.equal(film.viewers.getForOutput(prepared, VIEWER), null, "they are not on its output");
});

test("a move whose output is open after the viewer is back in the first file is begun (AC 3.8)", async () => {
  const film = twoPictures();
  film.opens(0, SEEK_A);
  const release = film.holds();
  const pending = film.moves(0);
  await settle(3);
  film.opens(1, SEEK_B);
  film.opens(0, SEEK_C);
  film.thins();
  release();

  const move = await pending;

  assert.equal(move.started, true, move.reason);
  assert.ok(film.viewers.getForOutput(film.prepared(), VIEWER));
});

// What the quality budget does with that refusal.

const BASE_ID = "aaaaaaaabbbbcccc";
const SEGMENT_SECONDS = 4;

function fakeSession(manager, { id = BASE_ID, key, transcodeVideo = true, cutGrid = transcodeVideo ? "uniform" : "keyframe", ...fields }) {
  return outputOn(manager, {
    id,
    key,
    spec: outputSpec({ transcodeVideo, cutGrid }),
    // The grid travels in here and nowhere else: a copy can only be cut where
    // the source already has a keyframe, so this is what decides whether the
    // stream publishes variants at all, and `#publishesVariants` reads it off
    // the table. The default is what production builds: a keyframe grid only
    // where one was read, which is the copy.
    timeline: new Timeline({
      boundaries: Array.from({ length: 101 }, (_, index) => index * SEGMENT_SECONDS),
      cutGrid
    }),
    file: new SourceFile({ sourceKey: "source-1", fileIndex: 0, name: "video.mkv" }).learn({ width: 1920, height: 1080, durationSeconds: 400 }),
    runState: "running",
    runSerial: 1,
    segmentFormat: fmp4Format,
    transcodeVideo,
    transcodeAudio: true,
    audioTrackIndex: 0,
    // The shape this output is encoded AS, decided once for the output.
    output: new Output({
      encodeWidth: transcodeVideo ? 1280 : 0,
      encodeHeight: transcodeVideo ? 720 : 0,
      outputFps: 24,
      softwarePreset: null,
      applyTonemap: false
    }),
    encodeRunGeneration: 0,
    usesExplicitCuts: false,
    progress: { state: "running", processedSeconds: 40, startPositionSeconds: 0 },
    ...fields
  });
}

async function managerWithSession({ transcodeVideo = true, cutGrid, softwarePresetBenchmark } = {}) {
  // Its own store root — see `helpers/manager.js` for what sharing one cost.
  const { manager } = managerWithOwnStore({ softwarePresetBenchmark });
  // ADDRESSED THE WAY PRODUCTION ADDRESSES IT: a session's segments live in the
  // store's directory for its OUTPUT, and what it has produced is asked of the
  // store by that same key. A fixture with a directory of its own and no key
  // describes a proxy that no longer exists — the observed bitrate the link
  // budget reads would then be taken from files nothing can find.
  const outputKey = `auto-quality:fmt=fmp4:grid=${transcodeVideo ? "uniform" : "kf@0"}:video-only:v=0/${transcodeVideo ? "enc/libx264/1280x720@24/-/none/vbv=-" : "copy"}`;
  const dirPath = manager.segmentStore.directoryFor(outputKey, fmp4Format);
  // A software host: the budget's own precondition.
  // A fully-downloaded file, so nothing here is ever read as download-bound —
  // the distinction is tested elsewhere and would only obscure these.
  manager.getSourceStats = async () => ({
    downloadSpeed: 10e6,
    fileProgress: 1,
    fileLength: 4e9
  });
  const session = fakeSession(manager, { key: outputKey, transcodeVideo, cutGrid });
  manager.viewers.of(session, "viewer").qualityMode = "auto";
  // A run that states its speed, as every real one does from its first
  // seconds, and covers the whole film to its last segment, as the plan gives a
  // run: without a speed the plan cannot tell arrangements apart and takes the
  // encoder away, and with an open end it moves the run to a bounded one —
  // which starts a real ffmpeg in the output's directory, and on Windows that
  // directory then cannot be removed while the process lives.
  const run = startRunOn(session, { process: fakeEncoder(), speedX: 1, to: session.timeline.segmentCount - 1, producing: false });
  manager.encodeOrchestrator.adopt(outputKey, run);
  return { manager, session, dirPath };
}

/**
 * This viewer's page reports a buffer that falls a second per second over two
 * segments' time, on the link named: what, on its trend, runs dry before
 * another output could have the piece they need (roadmap item 98).
 *
 * @param {object} viewer
 * @param {number} linkMbps
 * @returns {void}
 */
function drainingReports(viewer, linkMbps) {
  const now = Date.now();
  if (linkMbps !== null) viewer.linkSample(linkSampleOf(linkMbps), now - 8_000);
  for (const [ago, held] of [[8_000, 9], [4_000, 5], [0, 1.5]]) {
    viewer.report({ bufferedAheadSec: held, positionSeconds: 40, playing: true }, now - ago);
  }
}

/**
 * This viewer's page reports a buffer that grows, on the link named.
 *
 * @param {object} viewer
 * @param {number | null} linkMbps - Null when the page has not measured it.
 * @returns {void}
 */
function fillingReports(viewer, linkMbps) {
  const now = Date.now();
  if (linkMbps !== null) viewer.linkSample(linkSampleOf(linkMbps), now - 8_000);
  for (const [ago, held] of [[8_000, 40], [4_000, 50], [0, 60]]) {
    viewer.report({ bufferedAheadSec: held, positionSeconds: 40, playing: true }, now - ago);
  }
}

async function produceSegments(manager, session, bytesEach) {
  const store = manager.segmentStore;
  // Where the run in force writes.
  await mkdir(session.dirPath, { recursive: true });
  // Published the way the encoder's closing of a piece publishes it: the store
  // is told of each piece by `publish`, not left to learn of a file by the
  // platform's directory watch, which on macOS reports a write some
  // milliseconds after it.
  for (let index = 0; index < 4; index += 1) {
    const served = store.publish(session.outputKey, `making-0-${String(index).padStart(5, "0")}.mp4`, fmp4Format,
      { bytes: Buffer.alloc(bytesEach) });
    assert.equal(served, fmp4Format.segmentFileName(index), "the store published the piece");
  }
  // What the decision reads is what the store holds: all four pieces, each of
  // the size written.
  assert.deepEqual([...store.sizesOf(session.outputKey)], Array.from({ length: 4 }, (_, index) => [index, bytesEach]),
    "the store holds all four pieces before anything is decided");
}

const REFUSED_FOR_THE_FILE = { started: false, reason: ANOTHER_FILE, isInAnotherFile: true };

/** A wired manager whose two moves answer as named, and which of them were asked. */
async function budgetScene(t, answers) {
  const { manager, session, dirPath } = await managerWithSession();
  t.after(async () => {
    await manager.lifecycle.disposeAll();
    await new Promise((resolve) => setImmediate(resolve));
    await rm(dirPath, { recursive: true, force: true });
  });
  const asked = [];
  manager.renditions.prepareSameHeightSwitch = async (_output, _consumerId, direction) => {
    asked.push(`limit:${direction}`);
    return answers.limit ?? { started: false, reason: "none here" };
  };
  manager.renditions.preparePresetSwitch = async (_output, _consumerId, direction) => {
    asked.push(`preset:${direction}`);
    return answers.preset ?? { started: false, reason: "none here" };
  };
  return { manager, session, asked, viewer: manager.viewers.get("viewer") };
}

/** Room for a step up: a 480p step on screen, made at more than realtime, the buffer filling. */
function roomToStepUp({ manager, session, viewer }) {
  Object.assign(session, { variantHeight: 480, encodeWidth: 854, encodeHeight: 480 });
  measureSpeed([...session.runs][0], 2.4);
  qualityStateOf(session).lastAloneSpeed = 2.4;
  manager.encodeOrchestrator.noteStartupCosts({ firstByteWaitSec: 8.4, killCostSec: 0 });
  viewer.noteVisiblePicture({ width: 1920, height: 1080 });
  fillingReports(viewer, null);
}

for (const [what, answers, arranges, expected] of [
  ["a move up to another limit", { limit: REFUSED_FOR_THE_FILE }, roomToStepUp, ["limit:up"]],
  ["a move up to another speed setting", { preset: REFUSED_FOR_THE_FILE }, roomToStepUp, ["limit:up", "preset:up"]],
  ["a move down to another limit", { limit: REFUSED_FOR_THE_FILE }, async ({ manager, session, viewer }) => {
    await produceSegments(manager, session, 2_000_000);
    measureSpeed([...session.runs][0], 0.7);
    drainingReports(viewer, 1.0);
  }, ["limit:down"]],
  ["a move down to another speed setting", { preset: REFUSED_FOR_THE_FILE }, ({ session, viewer }) => {
    measureSpeed([...session.runs][0], 0.7);
    drainingReports(viewer, 80);
  }, ["preset:down"]]
]) {
  test(`${what} refused because another file is open ends the judgement: no other move and no other height is asked for (AC 3.8)`, async (t) => {
    const scene = await budgetScene(t, answers);
    await arranges(scene);

    await scene.manager.quality.noteViewerReported(scene.session.id, "viewer");

    assert.deepEqual(scene.asked, expected);
    assert.equal(scene.viewer.qualityAsk ?? null, null, "no other height is asked for");
  });
}

for (const [what, linkMbps] of [["to another limit", 1.0], ["to another speed setting", 80]]) {
  test(`a file opened while the judgement of a move down ${what} reads the stream ends it: nothing is asked of the viewer (AC 3.8)`, async (t) => {
    const { manager, session, dirPath } = await managerWithSession();
    t.after(async () => {
      await manager.lifecycle.disposeAll();
      await new Promise((resolve) => setImmediate(resolve));
      await rm(dirPath, { recursive: true, force: true });
    });
    // No move opens anything: the port answers with the output on the screen.
    manager.viewerRequests.createOrGetSession = async () => session;
    manager.viewers.selectsFile("viewer", "source-1", 0);
    const viewer = manager.viewers.get("viewer");
    await produceSegments(manager, session, 2_000_000);
    measureSpeed([...session.runs][0], 0.7);
    drainingReports(viewer, linkMbps);
    // A smaller picture than they are given, with a step of its size ready: a judgement that goes on would ask for it.
    viewer.noteVisiblePicture({ width: 640, height: 360 });
    manager.renditions.heightReadyFor = () => true;
    let release, isReading = false;
    const released = new Promise((resolve) => { release = resolve; });
    const read = manager.quality.observedStreamMbps.bind(manager.quality);
    manager.quality.observedStreamMbps = async (output) => {
      isReading = true;
      await released;
      return read(output);
    };

    const judged = manager.quality.noteViewerReported(session.id, "viewer");
    await until(() => isReading, "the stream to be read");
    adoptSeek(manager, "viewer", { id: SEEK_B, positionSeconds: 40, sourceKey: "source-1", fileIndex: 1 });
    release();
    await judged;

    assert.equal(viewer.qualityAsk ?? null, null, "no other height is asked for");
    assert.equal(viewer.sameHeightSwitch ?? null, null, "no move is begun");
  });
}

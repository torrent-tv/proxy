/**
 * @file The soundtrack a page states in its store, and what the proxy sends that viewer of it (torrent-tv/meta#574,
 * AC 3.6, OpenSpec change `soundtrack-fact`).
 *
 * The real data channel handler, `ViewerStores`, intents, registry, `Renditions` and file routes
 * (`support/viewer-intents-scene.js`). Fakes: the data channels, the inventory of soundtracks, and the port that makes a
 * soundtrack's output, so no encoder is behind it. No torrent, no worker.
 */

import assert from "node:assert/strict";
import test from "node:test";

import { qualityStateOf } from "../../services/encode/quality/OutputQualityState.js";
import { fmp4Format } from "../../services/encode/segment-formats/fmp4.js";
import { SourceFile } from "../../services/media/SourceFile.js";
import { Viewers } from "../../services/viewer/Viewers.js";
import { outputSpec } from "./helpers/output-spec.js";
import { linkSampleOf, reportOf } from "./helpers/viewer-reports.js";
import { SEEK_A, SEEK_B } from "./helpers/viewer-seeks.js";
import { settle, until } from "./helpers/wait.js";
import { FILE, intentsScene, SEGMENT_SECONDS } from "./support/viewer-intents-scene.js";

/** A backstop only: a check that never gets its event ends here. */
const BOUND = 60_000;
const NEXT_FILE = { ...FILE, fileIndex: 1 };
const PICTURE_OF_NEXT = "5555555566667777";

/** One entry of the inventory, with a stated rate unless `over` takes it away. */
const track = (index, over = {}) => ({ index, language: index === 0 ? "rus" : "eng", title: "", isDefault: index === 0,
  fileIndex: 0, sourceTrackIndex: index, bitrateKbps: 192, ...over });

const COPY = (trackIndex) => ({ trackIndex, transcode: false });
const AAC = (trackIndex) => ({ trackIndex, transcode: true });
const sentLine = (trackIndex, sent, viewerId) => `[viewing] soundtrack track=${trackIndex} sent=${sent} from=wish viewer=${viewerId}`;
const notServedLine = (trackIndex, reason, viewerId) => `[viewing] soundtrack track=${trackIndex} not served reason=${reason} viewer=${viewerId}`;

/**
 * A film with two soundtracks and the picture's output of it, which leaves the sound to outputs of its own unless
 * `muxed`. The second file of the same source has a picture of its own.
 */
async function filmScene(t, { tracks = [track(0), track(1)], muxed = false } = {}) {
  const scene = await intentsScene(t);
  const { manager } = scene;
  const inventory = new Map([[0, tracks], [1, [track(0, { fileIndex: 1 }), track(1, { fileIndex: 1, bitrateKbps: undefined })]]]);
  manager.getCachedAudioTracks = ({ fileIndex }) => inventory.get(fileIndex) ?? [];
  const files = [FILE, NEXT_FILE].map((file) => new SourceFile({ ...file, name: `video-${file.fileIndex}.mkv` })
    .learn({ durationSeconds: 40 * SEGMENT_SECONDS }));

  const pictureOf = (fileIndex, id) => {
    const spec = outputSpec({ fileIndex, transcodeVideo: false, audioSeparate: !muxed });
    return scene.output({ ...(id ? { id } : {}), key: spec.toKey(), spec, file: files[fileIndex] });
  };
  const base = pictureOf(0);
  const next = pictureOf(1, PICTURE_OF_NEXT);

  /** Each soundtrack output the proxy asked to be made. */
  const made = [];
  manager.viewerRequests.createOrGetSession = async (params) => {
    assert.equal(params.audioOnly, true, "only a soundtrack is opened here");
    const spec = outputSpec({ fileIndex: params.fileIndex, audioOnly: true, transcodeAudio: params.transcodeAudio,
      audioSourceTrackIndex: params.audioTrackIndex });
    const known = made.find((one) => one.output.id === spec.toName());
    if (known && manager.outputs.get(spec.toName())) return known.output;
    const output = scene.output({ id: spec.toName(), key: spec.toKey(), spec, audioOnly: true, file: files[params.fileIndex] });
    made.push({ trackIndex: params.audioTrackIndex, transcode: params.transcodeAudio, fileIndex: params.fileIndex, output });
    return output;
  };

  /** Each file the routes looked for, and on which output. */
  const looks = [];
  const look = manager.serving.getFileStream.bind(manager.serving);
  manager.serving.getFileStream = (sessionId, fileName, options) => {
    looks.push({ sessionId, fileName });
    return look(sessionId, fileName, options);
  };

  const modeOf = ({ trackIndex, transcode }) => ({ trackIndex, transcode });

  return {
    scene, base, next, made, inventory,
    /** The soundtracks the outputs made are of, each once. */
    modesMade: () => [...new Map(made.map((one) => [JSON.stringify(modeOf(one)), modeOf(one)])).values()],
    said: () => scene.said("[viewing] soundtrack "),
    record: (viewerId) => manager.viewers.get(viewerId).audio,
    /** A page that states its wish, seeks and reports, on a connection, answered. */
    async viewer({ wish, viewerId, sessionId } = {}) {
      const page = scene.page(viewerId);
      page.say({ file: FILE, seek: { id: SEEK_A, positionSeconds: 100 }, ...(wish ? { soundtrack: wish } : {}),
        report: reportOf(SEEK_A, 100, sessionId ? { sessionId } : {}) });
      const channel = scene.join(page);
      await scene.quiet();
      assert.deepEqual(page.read.seekAnswer, { id: SEEK_A, adopted: true });
      return { page, channel };
    },
    /** Asks a file of a soundtrack; answers once the proxy has looked for it, with the soundtrack output it looked on. */
    async asks({ page, channel }, trackIndex, fileName, picture = base) {
      const before = looks.length;
      const request = scene.asks(page, channel, `/transcode/${picture.id}/a/${trackIndex}/${fileName}`,
        `consumer=${encodeURIComponent(page.viewerId)}`);
      let found;
      await until(() => (found = looks.slice(before).find((one) => one.fileName === fileName)), `${fileName} of track ${trackIndex} to be looked for`);
      const from = made.find((one) => one.output.id === found.sessionId);
      assert.ok(from, `${fileName} of track ${trackIndex} was looked for on ${found.sessionId}, which is no soundtrack output`);
      return { request, from };
    },
    /** Asks a segment of a soundtrack, makes it where it was looked for and reads it: the soundtrack it came from. */
    async segmentFrom(who, trackIndex, segment, picture = base) {
      const { request, from } = await this.asks(who, trackIndex, fmp4Format.segmentFileName(segment), picture);
      await scene.makes(from.output, segment);
      const answer = await scene.answer(who.channel, request);
      assert.equal(answer.status, 200);
      assert.deepEqual(answer.body, Buffer.alloc(256, segment));
      return modeOf(from);
    },
    /** Asks the init of a soundtrack, which stays held: the soundtrack it is held on. */
    async initFrom(who, trackIndex, picture = base) {
      const { from } = await this.asks(who, trackIndex, fmp4Format.initFileName, picture);
      return modeOf(from);
    }
  };
}

// The first request of a viewer the proxy does not know.

for (const isGone of [false, true]) {
  for (const browserPlays of [true, false]) {
    for (const first of ["a segment", "the init"]) {
      const who = isGone ? "a viewer whose last connection closed while the output stayed" : "a viewer this process never held";
      const sent = browserPlays ? "copied" : "in AAC";
      test(`${who}, whose browser ${browserPlays ? "plays" : "cannot play"} track 1: ${first} asked first, and every later one, comes from track 1 ${sent} (AC 3.6)`, { timeout: BOUND }, async (t) => {
        const film = await filmScene(t);
        const mode = browserPlays ? COPY(1) : AAC(1);
        // Another viewer watches the picture, so it is not ended with this one.
        film.scene.manager.viewers.of(film.base, "another-viewer");
        let asking = await film.viewer({ wish: { trackIndex: 1, browserPlays } });
        const { page } = asking;
        let before = 0;
        if (isGone) {
          assert.deepEqual(await film.segmentFrom(asking, 1, 1), mode);
          asking.channel.close();
          await until(() => film.scene.gone.includes(page.viewerId), "the proxy to let the viewer go");
          await film.scene.quiet();
          assert.ok(!film.scene.manager.viewers.get(page.viewerId), "the viewer is let go of");
          assert.ok(film.scene.manager.outputs.get(film.base.id), "the picture's output stayed");
          before = film.said().length;
          asking = { page, channel: film.scene.join(page) };
          await film.scene.quiet();
        }
        assert.deepEqual(first === "the init" ? await film.initFrom(asking, 1) : await film.segmentFrom(asking, 1, 2), mode);
        assert.deepEqual(await film.segmentFrom(asking, 1, 3), mode);
        assert.deepEqual(film.modesMade(), [mode], "no soundtrack of another kind was opened");
        assert.deepEqual(film.record(page.viewerId), mode);
        assert.deepEqual(film.said().slice(before), [sentLine(1, browserPlays ? "copy" : "aac", page.viewerId)]);
      });
    }
  }
}

test("a track nothing states a rate for is sent as AAC to a browser that plays it, and the record says so (AC 3.6)", { timeout: BOUND }, async (t) => {
  const film = await filmScene(t, { tracks: [track(0), track(1, { bitrateKbps: undefined })] });
  const who = await film.viewer({ wish: { trackIndex: 1, browserPlays: true } });
  assert.deepEqual(await film.segmentFrom(who, 1, 1), AAC(1));
  assert.deepEqual(film.record(who.page.viewerId), AAC(1));
  assert.deepEqual(film.said(), [sentLine(1, "aac", who.page.viewerId)]);
});

test("the choice made from the wish stays when a rate is stated afterwards, from the init on (AC 3.6)", { timeout: BOUND }, async (t) => {
  const film = await filmScene(t, { tracks: [track(0), track(1, { bitrateKbps: undefined })] });
  const who = await film.viewer({ wish: { trackIndex: 1, browserPlays: true } });
  assert.deepEqual(await film.initFrom(who, 1), AAC(1));
  film.inventory.set(0, [track(0), track(1)]);
  assert.deepEqual(await film.segmentFrom(who, 1, 1), AAC(1));
  assert.deepEqual(film.modesMade(), [AAC(1)]);
  assert.deepEqual(film.said(), [sentLine(1, "aac", who.page.viewerId)]);
});

test("a second connection beside the first keeps the record, and the next segment comes from the output of before (AC 3.6)", { timeout: BOUND }, async (t) => {
  const film = await filmScene(t, { tracks: [track(0), track(1, { bitrateKbps: undefined })] });
  const who = await film.viewer({ wish: { trackIndex: 1, browserPlays: true } });
  assert.deepEqual(await film.segmentFrom(who, 1, 1), AAC(1));
  // Decided now, the same wish would give a copy.
  film.inventory.set(0, [track(0), track(1)]);
  const second = { page: who.page, channel: film.scene.join(who.page) };
  await film.scene.quiet();
  assert.deepEqual(await film.segmentFrom(second, 1, 2), AAC(1));
  assert.deepEqual(film.record(who.page.viewerId), AAC(1));
  assert.deepEqual(film.modesMade(), [AAC(1)]);
  assert.deepEqual(film.said(), [sentLine(1, "aac", who.page.viewerId)]);
});

test("a viewer with a record keeps it when the wish changes, and the first segment of another track changes it (AC 3.6)", { timeout: BOUND }, async (t) => {
  const film = await filmScene(t);
  const who = await film.viewer({ wish: { trackIndex: 1, browserPlays: false } });
  assert.deepEqual(await film.segmentFrom(who, 1, 1), AAC(1));
  for (const [segment, wish] of [[2, { trackIndex: 1, browserPlays: true }], [3, { trackIndex: 0, browserPlays: true }]]) {
    who.page.say({ soundtrack: wish });
    await film.scene.quiet();
    assert.deepEqual(await film.segmentFrom(who, 1, segment), AAC(1), JSON.stringify(wish));
    assert.deepEqual(film.record(who.page.viewerId), AAC(1), JSON.stringify(wish));
  }
  assert.deepEqual(film.said(), [sentLine(1, "aac", who.page.viewerId)]);
  const mode = await film.segmentFrom(who, 0, 4);
  assert.equal(mode.trackIndex, 0);
  assert.deepEqual(film.record(who.page.viewerId), mode);
});

// Another file.

test("a seek in another file of the same store makes the record anew from the wish, for that file (AC 3.6)", { timeout: BOUND }, async (t) => {
  const film = await filmScene(t);
  const who = await film.viewer({ wish: { trackIndex: 1, browserPlays: true } });
  assert.deepEqual(await film.segmentFrom(who, 1, 1), COPY(1));
  who.page.say({ file: NEXT_FILE, seek: { id: SEEK_B, positionSeconds: 100 }, report: reportOf(SEEK_B, 100, { sessionId: film.next.id }) });
  await film.scene.quiet();
  // Track 1 of this file states no rate.
  assert.deepEqual(await film.segmentFrom(who, 1, 2, film.next), AAC(1));
  assert.deepEqual(film.said(), [sentLine(1, "copy", who.page.viewerId), sentLine(1, "aac", who.page.viewerId)]);
});

test("a page that opens another file in a store without a soundtrack gets that output's own one (AC 3.6)", { timeout: BOUND }, async (t) => {
  const film = await filmScene(t);
  film.inventory.set(1, [track(0, { fileIndex: 1 }), track(1, { fileIndex: 1 })]);
  const who = await film.viewer({ wish: { trackIndex: 1, browserPlays: false } });
  assert.deepEqual(await film.segmentFrom(who, 1, 1), AAC(1));
  who.page.begins();
  who.page.say({ file: NEXT_FILE, seek: { id: SEEK_B, positionSeconds: 100 }, report: reportOf(SEEK_B, 100, { sessionId: film.next.id }) });
  await film.scene.quiet();
  assert.deepEqual(await film.segmentFrom(who, 1, 2, film.next), COPY(1), "neither the record nor the wish of the file before");
  assert.deepEqual(film.said(), [sentLine(1, "aac", who.page.viewerId)]);
});

test("the wish applies to an output of the viewer's file, and not to one of another file (AC 3.6)", { timeout: BOUND }, async (t) => {
  const film = await filmScene(t);
  film.inventory.set(1, [track(0, { fileIndex: 1 }), track(1, { fileIndex: 1 })]);
  const who = await film.viewer({ wish: { trackIndex: 1, browserPlays: false } });
  assert.deepEqual(await film.initFrom(who, 1, film.next), COPY(1), "the viewer is in the first file");
  assert.deepEqual(film.said(), []);
  assert.deepEqual(await film.segmentFrom(who, 1, 1), AAC(1));
  assert.deepEqual(film.said(), [sentLine(1, "aac", who.page.viewerId)]);
});

test("the wish applies to no output of another source, also at the same file number (AC 3.6)", { timeout: BOUND }, async (t) => {
  const film = await filmScene(t);
  const who = await film.viewer({ wish: { trackIndex: 1, browserPlays: false } });
  const { viewerId } = who.page;
  const { renditions } = film.scene.manager;
  const spec = outputSpec({ fileIndex: 0, transcodeVideo: false, audioSeparate: true });
  const file = new SourceFile({ sourceKey: "torrent:def", fileIndex: 0, name: "video.mkv" }).learn({ durationSeconds: 40 * SEGMENT_SECONDS });
  const other = film.scene.output({ id: "7777777788889999", key: "another-source", spec, file });

  renditions.soundtrackOf(other, viewerId);
  assert.equal(film.record(viewerId), null, "the viewer is in the first source");
  assert.deepEqual(film.said(), []);
  assert.deepEqual(renditions.soundtrackOf(film.base, viewerId), AAC(1));
  assert.deepEqual(film.said(), [sentLine(1, "aac", viewerId)]);
});

test("another file or another source clears the wish and the record, the same file keeps them (AC 3.6)", () => {
  const viewers = new Viewers();
  const viewer = viewers.selectsFile("one", "source", 0);
  const wish = { trackIndex: 1, browserPlays: true }, record = { trackIndex: 1, transcode: true };
  const state = () => [viewer.soundtrackWish ?? null, viewer.audio];
  Object.assign(viewer, { soundtrackWish: wish, audio: record });
  viewers.selectsFile("one", "source", 0, Date.now(), { positionSeconds: 30 });
  assert.deepEqual(state(), [wish, record]);
  for (const [sourceKey, fileIndex] of [["source", 1], ["other", 1]]) {
    Object.assign(viewer, { soundtrackWish: wish, audio: record });
    viewers.selectsFile("one", sourceKey, fileIndex);
    assert.deepEqual(state(), [null, null], `${sourceKey} ${fileIndex}`);
  }
});

// A soundtrack prepared in the file before.

test("a soundtrack prepared in the file before does not decide the mode in the next one, with the record made from the wish (AC 3.6)", { timeout: BOUND }, async (t) => {
  const film = await filmScene(t);
  film.inventory.set(1, [track(0, { fileIndex: 1 }), track(1, { fileIndex: 1 })]);
  const { manager } = film.scene;
  const who = await film.viewer({ wish: { trackIndex: 0, browserPlays: true } });
  const { viewerId } = who.page;
  assert.deepEqual(await film.segmentFrom(who, 0, 1), COPY(0));

  // The viewer changes the soundtrack in place.
  who.page.say({ soundtrack: { trackIndex: 1, browserPlays: true } });
  await film.scene.quiet();
  await manager.renditions.prepareAudioTrack(film.base.id, 1, 100, viewerId, true);
  assert.deepEqual(await film.segmentFrom(who, 1, 2), COPY(1));

  // The next file, where their browser does not play track 1.
  who.page.say({ file: NEXT_FILE, seek: { id: SEEK_B, positionSeconds: 100 }, soundtrack: { trackIndex: 1, browserPlays: false },
    report: reportOf(SEEK_B, 100, { sessionId: film.next.id }) });
  await film.scene.quiet();
  assert.deepEqual(await film.segmentFrom(who, 1, 3, film.next), AAC(1));
  assert.deepEqual(film.record(viewerId), AAC(1));
});

// A wish that cannot be served.

test("a wish for a track the file does not have has no effect: the output's own soundtrack, no record, one line for each such wish (AC 3.6)", { timeout: BOUND }, async (t) => {
  const film = await filmScene(t);
  const who = await film.viewer({ wish: { trackIndex: 2, browserPlays: false } });
  const { viewerId } = who.page;
  assert.deepEqual(await film.segmentFrom(who, 0, 1), COPY(0));
  assert.deepEqual(await film.segmentFrom(who, 0, 2), COPY(0));
  assert.equal(film.record(viewerId), null);
  assert.deepEqual(film.said(), [notServedLine(2, "no-track", viewerId)]);

  const request = film.scene.asks(who.page, who.channel, `/transcode/${film.base.id}/a/2/${fmp4Format.segmentFileName(3)}`);
  assert.equal((await film.scene.answer(who.channel, request)).status, 404, "a file of a missing track");

  who.page.say({ soundtrack: { trackIndex: 9, browserPlays: true } });
  await film.scene.quiet();
  assert.deepEqual(await film.segmentFrom(who, 0, 4), COPY(0));
  assert.deepEqual(film.said(), [notServedLine(2, "no-track", viewerId), notServedLine(9, "no-track", viewerId)]);

  // Nothing was recorded, so a wish that can be served is taken.
  who.page.say({ soundtrack: { trackIndex: 1, browserPlays: false } });
  await film.scene.quiet();
  assert.deepEqual(await film.segmentFrom(who, 1, 5), AAC(1));
  assert.equal(film.said().at(-1), sentLine(1, "aac", viewerId));
  assert.equal(film.said().length, 3);
});

test("a wish for a track the browser cannot play, where nothing is re-encoded, has no effect and says so once (AC 3.6)", { timeout: BOUND }, async (t) => {
  const film = await filmScene(t);
  film.scene.manager.enabled = false;
  const who = await film.viewer({ wish: { trackIndex: 1, browserPlays: false } });
  assert.deepEqual(await film.segmentFrom(who, 0, 1), COPY(0));
  assert.deepEqual(await film.segmentFrom(who, 0, 2), COPY(0));
  assert.equal(film.record(who.page.viewerId), null);
  assert.deepEqual(film.said(), [notServedLine(1, "unplayable", who.page.viewerId)]);
});

test("a wish for an output with its sound muxed in has no effect and writes no line: the output's own soundtrack, no record (AC 3.6)", { timeout: BOUND }, async (t) => {
  const film = await filmScene(t, { muxed: true });
  const who = await film.viewer({ wish: { trackIndex: 1, browserPlays: false }, sessionId: "2222222233334444" });
  const { viewerId } = who.page;
  assert.equal(film.base.id, "2222222233334444");
  const picture = film.scene.asksSegment(who.page, who.channel, film.base, 1);
  await film.scene.makes(film.base, 1);
  assert.equal((await film.scene.answer(who.channel, picture)).status, 200);
  const sound = film.scene.asks(who.page, who.channel, `/transcode/${film.base.id}/a/1/${fmp4Format.segmentFileName(1)}`);
  assert.equal((await film.scene.answer(who.channel, sound)).status, 404);
  assert.deepEqual(film.scene.manager.renditions.soundtrackOf(film.base, viewerId), AAC(0), "what the picture carries");
  assert.deepEqual(film.scene.manager.renditions.soundtrackOf(film.base, viewerId), AAC(0));
  assert.equal(film.record(viewerId), null);
  assert.deepEqual(film.said(), []);
});

test("while the file's soundtracks are not known, no record is made and no line written, and the read after they are known makes it (AC 3.6)", { timeout: BOUND }, async (t) => {
  const film = await filmScene(t, { tracks: [] });
  const who = await film.viewer({ wish: { trackIndex: 1, browserPlays: false } });
  const { viewerId } = who.page;
  const { renditions } = film.scene.manager;

  renditions.viewerAudioLoadOf(film.base, viewerId);
  renditions.soundtrackOf(film.base, viewerId);
  assert.equal(film.record(viewerId), null);
  assert.deepEqual(film.said(), []);

  film.inventory.set(0, [track(0), track(1)]);
  assert.deepEqual(renditions.soundtrackOf(film.base, viewerId), AAC(1));
  assert.deepEqual(film.record(viewerId), AAC(1));
  assert.deepEqual(film.said(), [sentLine(1, "aac", viewerId)]);
});

test("reports judged before any soundtrack is asked for weigh the link with the stated track in AAC, and the record says so (AC 3.6)", { timeout: BOUND }, async (t) => {
  // The picture's own track, copied, is 32 kbit/s; track 1 in AAC is heavier.
  const film = await filmScene(t, { tracks: [track(0, { bitrateKbps: 32 }), track(1)] });
  const { manager } = film.scene;
  film.base.file.learn({ width: 1920, height: 1080 });
  const spec = outputSpec({ transcodeVideo: true, width: 854, height: 480, audioSeparate: true });
  const picture = film.scene.output({ id: "9999999900001111", key: spec.toKey(), spec, file: film.base.file, variantHeight: 480 });
  // A step up is open to both viewers: 720p, whose picture is 2 Mbit/s, on a machine that carries what it makes.
  manager.qualityOffer.offeredHeightsFor = () => [480, 720];
  manager.qualityOffer.videoLoadFor = () => ({ mbps: 2, peakClass: "estimated" });
  manager.encodeCost.latestSpeedReadingOf = () => ({ speed: 2 });
  qualityStateOf(picture).lastAloneSpeed = 2;
  manager.encodeOrchestrator.noteStartupCosts({ firstByteWaitSec: 1, killCostSec: 0 });
  manager.renditions.prepareSameHeightSwitch = async () => ({ started: false, noPlace: false, reason: "none here" });
  manager.renditions.preparePresetSwitch = async () => ({ started: false, noPlace: false, reason: "none here" });

  /** A viewer of the picture whose buffer grows on a link of 2.08 Mbit/s, judged; what they are asked to move to. */
  const judged = async (wish) => {
    const who = await film.viewer({ wish, sessionId: picture.id });
    await settle(3);
    const viewer = manager.viewers.get(who.page.viewerId);
    viewer.qualityMode = "auto";
    const now = Date.now();
    viewer.linkSample(linkSampleOf(2.08), now - 8_000);
    for (const [ago, held] of [[8_000, 40], [4_000, 50], [0, 60]]) {
      viewer.report({ bufferedAheadSec: held, positionSeconds: 100, playing: true }, now - ago);
    }
    await manager.quality.noteViewerReported(picture.id, who.page.viewerId);
    return { viewerId: who.page.viewerId, asked: viewer.qualityAsk?.height ?? null };
  };

  assert.equal((await judged(undefined)).asked, 720, "with the picture's own soundtrack the link carries the step");
  const stated = await judged({ trackIndex: 1, browserPlays: false });
  assert.equal(stated.asked, null, "with track 1 in AAC it does not");
  assert.deepEqual(film.record(stated.viewerId), AAC(1));
  assert.deepEqual(film.said(), [sentLine(1, "aac", stated.viewerId)]);
  assert.deepEqual(manager.renditions.viewerAudioLoadOf(picture, stated.viewerId), { mbps: 0.128, peakClass: "estimated" });
  assert.deepEqual(film.made, [], "no soundtrack was asked for");
});

test("a viewer's name with a line break is written escaped in both lines of the soundtrack (AC 3.6)", { timeout: BOUND }, async (t) => {
  const film = await filmScene(t);
  const viewerId = "viewer-a\nforged line\u0007";
  const written = JSON.stringify(viewerId).slice(1, -1);
  const who = await film.viewer({ wish: { trackIndex: 2, browserPlays: true }, viewerId });
  await film.segmentFrom(who, 0, 1);
  who.page.say({ soundtrack: { trackIndex: 1, browserPlays: false } });
  await film.scene.quiet();
  await film.segmentFrom(who, 1, 2);
  assert.deepEqual(film.said(), [notServedLine(2, "no-track", written), sentLine(1, "aac", written)]);
});

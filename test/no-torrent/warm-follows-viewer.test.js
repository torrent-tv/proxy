/**
 * @file A preparation of a soundtrack or of a step (`.../warm?position=`) waits for the segment of the viewer's present
 * place (torrent-tv/meta#574, AC 3.6, OpenSpec change `soundtrack-fact`).
 *
 * The real data channel handler, `ViewerStores`, intents, registry, `Renditions`, `SegmentServing` and the two warm
 * routes (`support/viewer-intents-scene.js`). Fakes: the data channels, the choice of the output that answers a step,
 * the admission of a preparation and the encoder, whose segments the check writes itself. No torrent, no worker.
 */

import assert from "node:assert/strict";
import test from "node:test";

import { handleTranscodeAudioWarmGet } from "../../routes/transcode/audio-warm/get.js";
import { handleTranscodeVariantWarmGet } from "../../routes/transcode/variant-warm/get.js";
import { Timeline } from "../../services/encode/output/Timeline.js";
import { fmp4Format } from "../../services/encode/segment-formats/fmp4.js";
import { outputSpec } from "./helpers/output-spec.js";
import { codeOf, sourceOf } from "./helpers/source-text.js";
import { reportOf } from "./helpers/viewer-reports.js";
import { SEEK_A, SEEK_B } from "./helpers/viewer-seeks.js";
import { settle, until } from "./helpers/wait.js";
import { FILE, intentsScene } from "./support/viewer-intents-scene.js";

/** A backstop only: a check that never gets its event ends here. */
const BOUND = 60_000;
/** Segments of 10 s: 105 s is in #10, 125 s in #12, 905 s in #90. */
const SECONDS = 10;
const SEGMENTS = 200;

async function warmScene(t) {
  const scene = await intentsScene(t, { routes: {
    "/transcode/:sessionId/v/:height/warm": handleTranscodeVariantWarmGet,
    "/transcode/:sessionId/a/:track/warm": handleTranscodeAudioWarmGet
  } });
  const { manager } = scene;
  manager.getCachedAudioTracks = () => [0, 1].map((index) => ({ index, language: index === 0 ? "rus" : "eng", title: "",
    isDefault: index === 0, fileIndex: 0, sourceTrackIndex: index, bitrateKbps: 192 }));
  const outputOf = (id, spec, over = {}) => scene.output({ id, key: spec.toKey(), spec, segmentCount: SEGMENTS,
    timeline: new Timeline({ boundaries: Array.from({ length: SEGMENTS + 1 }, (_, index) => index * SECONDS), cutGrid: "uniform" }), ...over });
  const base = outputOf("2222222233334444", outputSpec({ transcodeVideo: false, audioSeparate: true }));
  const step = outputOf("6666666677778888", outputSpec({ transcodeVideo: true, width: 960, height: 540, audioSeparate: true }));
  const sound = outputSpec({ audioOnly: true, transcodeAudio: true, audioSourceTrackIndex: 1 });
  const soundtrack = outputOf(sound.toName(), sound, { audioOnly: true });

  manager.qualityOffer.offeredHeightsFor = () => [540];
  manager.renditions.resolveVariantSession = async () => step;
  manager.admission.admitsPreparation = () => ({ admitted: true, reason: "", speedX: 1 });

  /** Each file looked for, and on which output. */
  const looks = [];
  const look = manager.serving.getFileStream.bind(manager.serving);
  manager.serving.getFileStream = (sessionId, fileName, options) => {
    looks.push({ sessionId, fileName });
    return look(sessionId, fileName, options);
  };

  return {
    scene, base, step, soundtrack,
    looks: (output) => looks.filter((one) => one.sessionId === output.id).map((one) => one.fileName),
    looked(output, segment, what) {
      return until(() => looks.some((one) => one.sessionId === output.id && one.fileName === fmp4Format.segmentFileName(segment)), what);
    },
    /** A page that watches the picture at 105 s. */
    async watching() {
      const page = scene.page();
      page.say({ file: FILE, seek: { id: SEEK_A, positionSeconds: 105 }, report: reportOf(SEEK_A, 105, { sessionId: base.id }) });
      const channel = scene.join(page);
      await scene.quiet();
      return { page, channel };
    },
    async reports({ page }, seconds, seekId = SEEK_A) {
      page.say({ report: reportOf(seekId, seconds, { sessionId: base.id }) });
      await scene.quiet();
    },
    warms({ page, channel }, address) {
      return scene.asks(page, channel, `/transcode/${base.id}/${address}/warm`, `consumer=${page.viewerId}&position=105&transcode=1`);
    },
    /**
     * No publication wakes a held request from here on, a late report of the file system about an earlier one included:
     * what answers it then was woken by something else.
     */
    publicationsFallSilent() {
      manager.segmentStore.subscribeChanges = () => () => {};
    },
    async status(who, request) {
      return (await scene.answer(who.channel, request)).status;
    }
  };
}

test("a step prepared while the picture plays on waits for the segment at the viewer's new place, and a request of the player keeps its own (AC 3.6)", { timeout: BOUND }, async (t) => {
  const warm = await warmScene(t);
  const who = await warm.watching();
  const player = warm.scene.asksSegment(who.page, who.channel, warm.step, 10);
  await warm.scene.held(who.channel, warm.step, player);
  const request = warm.warms(who, "v/540");
  await warm.scene.held(who.channel, warm.step, request, 2);
  await warm.reports(who, 125);
  await warm.looked(warm.step, 12, "the preparation to look for the segment at the new place");

  await warm.scene.makes(warm.step, 10);
  assert.equal(await warm.status(who, player), 200, "the player's request is answered by the segment it named");
  await settle(3);
  assert.equal(warm.scene.isOver(request), false, "the segment of the place they left says nothing");

  await warm.scene.makes(warm.step, 12);
  assert.equal(await warm.status(who, request), 204);
});

test("a segment of the step that already stands at the new place answers the preparation at the report (AC 3.6)", { timeout: BOUND }, async (t) => {
  const warm = await warmScene(t);
  const who = await warm.watching();
  await warm.scene.makes(warm.step, 12);
  warm.publicationsFallSilent();
  const request = warm.warms(who, "v/540");
  await warm.looked(warm.step, 10, "the preparation to look for the segment at its place");
  await warm.reports(who, 125);
  assert.equal(await warm.status(who, request), 204);
});

test("a seek while a soundtrack is prepared: the report of that seek answers it by the segment that stands there (AC 3.6)", { timeout: BOUND }, async (t) => {
  const warm = await warmScene(t);
  const who = await warm.watching();
  await warm.scene.makes(warm.soundtrack, 90);
  warm.publicationsFallSilent();
  const request = warm.warms(who, "a/1");
  await warm.looked(warm.soundtrack, 10, "the preparation to look for the segment at its place");
  who.page.say({ seek: { id: SEEK_B, positionSeconds: 905 } });
  await warm.scene.quiet();
  await warm.reports(who, 905, SEEK_B);
  assert.equal(await warm.status(who, request), 204);
});

test("a preparation waits for the place of the viewer who asked, not of another on the same output (AC 3.6)", { timeout: BOUND }, async (t) => {
  const warm = await warmScene(t);
  const one = await warm.watching(), other = await warm.watching();
  const request = warm.warms(one, "v/540");
  await warm.scene.held(one.channel, warm.step, request);
  await warm.reports(other, 905);
  const before = warm.looks(warm.step).length;
  await warm.scene.makes(warm.step, 90);
  await until(() => warm.looks(warm.step).length > before, "the preparation to look again");
  assert.deepEqual([...new Set(warm.looks(warm.step))], [fmp4Format.segmentFileName(10)]);
  assert.equal(warm.scene.isOver(request), false);

  await warm.reports(one, 125);
  await warm.looked(warm.step, 12, "the preparation to look for the segment at its viewer's new place");
  await warm.scene.makes(warm.step, 12);
  assert.equal(await warm.status(one, request), 204);
});

test("a held preparation of a step ends, and holds nothing more, when the viewer's last connection closes (AC 3.6)", { timeout: BOUND }, async (t) => {
  const warm = await warmScene(t);
  const who = await warm.watching();
  const request = warm.warms(who, "v/540");
  await warm.scene.held(who.channel, warm.step, request);

  who.channel.close();

  await until(() => warm.scene.isOver(request), "the route to be done with the preparation");
  assert.equal(warm.scene.manager.segmentStore.waitingFor(warm.step.outputKey), 0);
});

test("a held preparation of a step is answered 404 when the prepared output is disposed of (AC 3.6)", { timeout: BOUND }, async (t) => {
  const warm = await warmScene(t);
  const who = await warm.watching();
  const request = warm.warms(who, "v/540");
  await warm.scene.held(who.channel, warm.step, request);

  await warm.scene.manager.lifecycle.disposeSession(warm.step.id);

  assert.equal(await warm.status(who, request), 404);
});

test("a preparation whose viewer is not on the prepared output keeps the segment it waited for last (AC 3.6)", { timeout: BOUND }, async (t) => {
  const warm = await warmScene(t);
  const who = await warm.watching();
  const request = warm.warms(who, "v/540");
  await warm.scene.held(who.channel, warm.step, request);
  await warm.reports(who, 125);
  await warm.looked(warm.step, 12, "the preparation to look for the segment at the new place");

  warm.scene.manager.viewers.leaves(warm.step, who.page.viewerId);
  const before = warm.looks(warm.step).length;
  await warm.scene.makes(warm.step, 90);
  await until(() => warm.looks(warm.step).length > before, "the preparation to look again");
  // Every look since they left: a look for a segment puts them on the output again, so a later one says nothing.
  assert.deepEqual([...new Set(warm.looks(warm.step).slice(before))], [fmp4Format.segmentFileName(12)]);

  await warm.scene.makes(warm.step, 12);
  assert.equal(await warm.status(who, request), 204);
});

test("the line of a held preparation names the segment it waits for now, also after the viewer moved (AC 3.6)", { timeout: BOUND }, async (t) => {
  const warm = await warmScene(t);
  const who = await warm.watching();
  const request = warm.warms(who, "v/540");
  await warm.scene.held(who.channel, warm.step, request);
  await warm.reports(who, 125);
  await warm.looked(warm.step, 12, "the preparation to look for the segment at the new place");
  await settle(3);
  const before = warm.scene.lines.length;

  // Another reason, so a line is written: an encoder now runs, and not over that place.
  const { encodeRuns } = warm.scene.manager;
  encodeRuns.liveRunsOf = () => [{ from: 0 }];
  encodeRuns.liveRunCovering = () => null;
  await warm.scene.makes(warm.step, 90);
  const said = () => warm.scene.lines.slice(before).filter((line) => line.startsWith("[hold] "));
  await until(() => said().length > 0, "the line of the new reason");
  assert.deepEqual(said(), [`[hold] ${fmp4Format.segmentFileName(12)} of ${warm.step.id} for ${who.page.viewerId} waits: the segment is not made yet and no running encoder covers it`]);

  await warm.scene.makes(warm.step, 12);
  assert.equal(await warm.status(who, request), 204);
});

test("a held preparation writes one line for each segment it waits for, also when the reason stays, and repeats none (AC 3.6)", { timeout: BOUND }, async (t) => {
  const warm = await warmScene(t);
  const who = await warm.watching();
  const said = () => warm.scene.lines.filter((line) => line.startsWith("[hold] "));
  const waits = (segment) => `[hold] ${fmp4Format.segmentFileName(segment)} of ${warm.step.id} for ${who.page.viewerId} waits: the segment is not made yet and no encoder is running for this output`;
  /** A segment nobody waits for is published: the held request looks again and nothing it waits for has changed. */
  const looksAgain = async (published) => {
    const before = warm.looks(warm.step).length;
    await warm.scene.makes(warm.step, published);
    await until(() => warm.looks(warm.step).length > before, "the preparation to look again");
    await settle(3);
  };

  const request = warm.warms(who, "v/540");
  await warm.scene.held(who.channel, warm.step, request);
  await looksAgain(90);
  assert.deepEqual(said(), [waits(10)]);

  await warm.reports(who, 125);
  await warm.looked(warm.step, 12, "the preparation to look for the segment at the new place");
  await looksAgain(91);
  assert.deepEqual(said(), [waits(10), waits(12)]);

  await warm.scene.makes(warm.step, 12);
  assert.equal(await warm.status(who, request), 204);
});

test("the server hands the intents what wakes a held request", () => {
  const server = codeOf(sourceOf("server.js"));
  const call = server.slice(server.indexOf("createViewerIntents({"), server.indexOf("createViewerStores({"));
  assert.match(call, /\binvalidateWaits\b/);
});

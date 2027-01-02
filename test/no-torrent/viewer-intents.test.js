/**
 * @file What the facts a page states of itself do to its viewer's record, and what is told of them (torrent-tv/meta#574,
 * AC 3.2, OpenSpec change `viewer-intents`, "The report is read from the viewer's store" and the three after it).
 *
 * The real `createViewerIntents` over the real registry of viewers; the outputs are plain values, and the plan, the
 * renditions and the quality budget are recorded. From the page to the record: `viewer-store-facts.test.js`.
 */

import assert from "node:assert/strict";
import test from "node:test";

import { Viewers } from "../../services/viewer/Viewers.js";
import { fullReport, linkSampleOf, reportOf } from "./helpers/viewer-reports.js";
import { SEEK_A, withSeek } from "./helpers/viewer-seeks.js";

const PICTURE = "picture", STEP = "step";
const AT = 1_800_000_000_000;

/**
 * The intents, and in `told` what was asked of the plan, the renditions and the quality budget, each with where the
 * viewer stood at that moment.
 */
async function intentsOf(t, { pieceOf = (seconds) => Math.floor(seconds / 4) } = {}) {
  t.mock.method(Date, "now", () => AT);
  const { createViewerIntents } = await import("../../services/server/viewer-intents.js");
  const outputs = new Map([PICTURE, STEP].map((id) => [id, { id }]));
  const viewers = new Viewers();
  const told = [];
  /** The files whose chapters were asked for. */
  const read = [];
  const tell = (what) => (sessionId, viewerId) => { told.push([what, sessionId, viewerId, viewers.get(viewerId)?.position?.seconds]); };
  const intents = createViewerIntents({
    outputs, viewers,
    renditions: {
      viewerPlays: (sessionId, viewerId, height) => { told.push(["plays", sessionId, viewerId, height]); return true; },
      noteViewerReported: tell("renditions")
    },
    quality: { noteViewerReported: async (...args) => tell("quality")(...args) },
    viewerRequests: {},
    planSoon: () => { told.push(["plan"]); },
    invalidateWaits: (output) => { told.push(["wake", output]); },
    readsChapters: (sourceKey, fileIndex) => { read.push([sourceKey, fileIndex]); },
    segmentAt: (output, seconds) => { assert.equal(output, outputs.get(PICTURE)); return pieceOf(seconds); }
  });
  /** A viewer on the picture, who stands at 8 s and plays, as their last report said. */
  const watching = (id = "one") => {
    const viewer = withSeek(viewers.of(outputs.get(PICTURE), id), SEEK_A);
    intents.report(id, sessionReport(8, { playing: true, waiting: false }), AT);
    told.length = 0;
    return viewer;
  };
  return { intents, viewers, outputs, told, read, watching };
}

const sessionReport = (positionSeconds, over = {}) => reportOf(SEEK_A, positionSeconds, { sessionId: PICTURE, ...over });
const stateOf = (viewer) => structuredClone({ position: viewer.position, playing: viewer.playing, waiting: viewer.waiting, pausedAt: viewer.pausedAt,
  buffered: viewer.bufferedSeconds, subtitle: viewer.subtitle, mode: viewer.qualityMode, visible: viewer.visiblePicture ?? null, net: viewer.netReport,
  onScreen: viewer.onScreen, inPictureInPicture: viewer.inPictureInPicture, outputs: [...viewer.outputs] });

// Reports.

test("a report with a session: place, phase, buffer and demand are those of the report, then the plan, the renditions and the quality budget are told (AC 3.2)", async (t) => {
  const { intents, told, watching } = await intentsOf(t);
  const viewer = watching();
  const report = { ...fullReport(SEEK_A), sessionId: PICTURE, positionSeconds: 40, onScreen: false, inPictureInPicture: true };
  intents.report("one", report, AT);
  assert.equal(viewer.position.seconds, 40);
  assert.deepEqual([viewer.playing, viewer.waiting, viewer.onScreen, viewer.inPictureInPicture], [false, true, false, true]);
  assert.equal(viewer.bufferedSeconds, 12.5);
  const reading = viewer.linkReading();
  assert.equal(reading.bufferCapture.validity, "valid");
  assert.equal(reading.bufferCapture.actionId, PICTURE);
  assert.equal(reading.bufferedAheadSec, 12.5);
  assert.equal(reading.bufferLimitSeconds, 30);
  assert.deepEqual(reading.bufferedRanges, { video: [{ start: 0, end: 1.5 }], audio: [{ start: 0, end: 1.5 }], media: [{ start: 0, end: 1.5 }] });
  assert.deepEqual(reading.timestampOffsets, { video: -0.083, audio: 0 });
  assert.equal(reading.requestDemand.open.length, 1);
  assert.equal(reading.appendService.video.media.bytes, 200);
  assert.equal(reading.fragmentService.audio.media.samples[0].parseElapsedMs, 5);
  assert.deepEqual(told, [["plan"], ["renditions", PICTURE, "one", 40], ["quality", PICTURE, "one", 40]]);
});

for (const [what, over, plans, before] of [
  ["within the same piece", { positionSeconds: 11.9 }, 0],
  ["from another piece", { positionSeconds: 12 }, 1],
  ["from the piece before", { positionSeconds: 7.9 }, 1],
  ["by a viewer who begins to wait", { playing: false, waiting: true }, 1],
  ["by a viewer who pauses", { playing: false }, 1],
  ["by a paused viewer who begins to wait", { playing: false, waiting: true }, 1, { playing: false }]
]) {
  test(`a report ${what} ${plans ? "plans the encoders again" : "leaves the plan"} (AC 3.2)`, async (t) => {
    const { intents, told, watching } = await intentsOf(t);
    watching();
    if (before) intents.report("one", sessionReport(8, { waiting: false, ...before }), AT);
    told.length = 0;
    intents.report("one", sessionReport(8, { playing: true, waiting: false, ...over }), AT);
    assert.equal(told.filter(([name]) => name === "plan").length, plans);
    assert.deepEqual(told.slice(-2).map(([name]) => name), ["renditions", "quality"], "both judge every report");
  });
}

for (const [what, sessionId] of [["without a session", undefined], ["whose session has gone", "gone"]]) {
  test(`a report ${what}, of a viewer on no output: place, phase and buffer in the source are those of the report (AC 3.2)`, async (t) => {
    const { intents, viewers, told } = await intentsOf(t);
    const viewer = withSeek(viewers.selectsFile("one", "source", 2), SEEK_A);
    const { sessionId: _session, ...report } = sessionReport(123, { waiting: false, bufferedAheadSec: 8 });
    intents.report("one", sessionId ? { ...report, sessionId } : report, null);
    assert.equal(viewer.position.seconds, 123);
    assert.deepEqual([viewer.playing, viewer.waiting, viewer.pausedAt], [false, false, AT]);
    assert.equal(viewer.bufferedSeconds, 8);
    assert.equal(viewer.linkReading().bufferCaptureReceivedAt, null);
    assert.deepEqual(told, [], "there is no output to judge");
  });
}

test("the capture of a report is paired with the time the report arrived, and with none when that is not known (AC 3.2)", async (t) => {
  const { intents, watching } = await intentsOf(t);
  const viewer = watching();
  for (const receivedAt of [null, AT - 5, null]) {
    intents.report("one", { ...fullReport(SEEK_A), sessionId: PICTURE }, receivedAt);
    assert.equal(viewer.linkReading().bufferCaptureReceivedAt, receivedAt);
  }
});

test("the chapters of the viewer's own file are asked for by a report that says they play, on an output or without one, and by no other (AC 4.1)", async (t) => {
  const { intents, viewers, outputs, read } = await intentsOf(t);
  withSeek(viewers.selectsFile("one", "source", 2), SEEK_A);
  withSeek(viewers.selectsFile("other", "source", 3), SEEK_A);
  viewers.of(outputs.get(PICTURE), "one");
  const { sessionId: _session, ...withoutOutput } = sessionReport(123, { playing: true, waiting: false });
  for (const over of [{ playing: false, waiting: true }, { playing: false, waiting: false }]) {
    intents.report("one", sessionReport(8, over), AT);
    intents.report("other", { ...withoutOutput, ...over }, AT);
  }
  assert.deepEqual(read, []);
  intents.report("nobody", withoutOutput, AT);
  assert.deepEqual(read, []);
  intents.report("one", sessionReport(8, { playing: true, waiting: false }), AT);
  intents.report("other", withoutOutput, AT);
  assert.deepEqual(read, [["source", 2], ["source", 3]]);
});

test("a seek that makes another file the selected one says so once the viewer is in it, and no other seek does (AC 4.1)", async () => {
  const { createViewerIntents } = await import("../../services/server/viewer-intents.js");
  const viewers = new Viewers();
  const selected = [];
  const intents = createViewerIntents({ outputs: new Map(), viewers, renditions: {}, quality: {},
    viewerRequests: { adoptSeek(viewerId, { file }) {
      if (file.sourceKey === "refused") return { adopted: false, reason: "failed" };
      viewers.selectsFile(viewerId, file.sourceKey, file.fileIndex);
      return { adopted: true };
    } },
    fileSelected: (sourceKey, fileIndex) => {
      selected.push([sourceKey, fileIndex, viewers.forSource(sourceKey).filter(({ source }) => source.selectedFileIndex === fileIndex).length]);
    } });
  const seeks = async (viewerId, sourceKey, fileIndex) => intents.adoptSeek(viewerId, { file: { sourceKey, fileIndex }, seek: { id: SEEK_A, positionSeconds: 1 } }, AT);
  for (const [viewerId, sourceKey, fileIndex, expected] of [
    ["one", "source", 2, [["source", 2, 1]]],
    ["one", "source", 2, []],
    ["one", "source", 3, [["source", 3, 1]]],
    ["one", "refused", 0, []],
    ["one", "source", 3, []],
    ["one", "other", 3, [["other", 3, 1]]],
    ["two", "other", 3, [["other", 3, 2]]]
  ]) {
    await seeks(viewerId, sourceKey, fileIndex);
    assert.deepEqual(selected.splice(0), expected, `${viewerId} in ${sourceKey}:${fileIndex}`);
  }
  // Whether the choice of a subtitle is there or not changes nothing of it.
  intents.subtitles("one", { fileIndex: 3, trackIndex: 1 });
  intents.subtitles("one", { off: true });
  assert.deepEqual(selected, []);
});

test("a report that puts a waiting viewer over a cut inside one second plans again (torrent-tv/meta#634, AC-F2.6)", async (t) => {
  const { intents, told, watching } = await intentsOf(t, { pieceOf: (seconds) => (seconds < 10.385 ? 0 : 1) });
  watching();
  const waitsAt = (seconds) => intents.report("one", sessionReport(seconds, { playing: false, waiting: true }), AT);
  waitsAt(10.2);
  told.length = 0;
  waitsAt(10.4);
  assert.equal(told.filter(([name]) => name === "plan").length, 1);
});

test("the first report of a viewer who has no place yet plans the encoders (AC 3.2)", async (t) => {
  const { intents, viewers, outputs, told } = await intentsOf(t);
  const viewer = withSeek(viewers.of(outputs.get(PICTURE), "one"), SEEK_A);
  assert.equal(viewer.position, null);
  intents.report("one", sessionReport(0), AT);
  assert.deepEqual(told.map(([name]) => name), ["plan", "renditions", "quality"]);
});

test("each report of a viewer wakes the waits of the step and the soundtrack prepared for them, and no other; a prepared output that has gone is left alone (AC 3.6)", async (t) => {
  const { intents, outputs, told, watching } = await intentsOf(t);
  const one = watching("one"), other = watching("other");
  const sound = { id: "sound" }, elsewhere = { id: "elsewhere" };
  for (const output of [sound, elsewhere]) outputs.set(output.id, output);
  other.warmingVariantId = elsewhere.id;
  const woken = () => told.splice(0).filter(([what]) => what === "wake").map(([, output]) => output);
  for (const [step, soundtrack, expected] of [
    [STEP, null, [outputs.get(STEP)]],
    [null, sound.id, [sound]],
    [STEP, sound.id, [outputs.get(STEP), sound]],
    ["gone", "gone-too", []],
    [null, null, []]
  ]) {
    Object.assign(one, { warmingVariantId: step, warmingAudioId: soundtrack });
    // Twice in one piece of the picture: the plan stays, the waits are woken.
    for (const report of [sessionReport(9, { playing: true, waiting: false }), sessionReport(9, { playing: true, waiting: false })]) {
      intents.report("one", report, AT);
      const found = woken().sort((a, b) => String(a?.id).localeCompare(String(b?.id)));
      assert.deepEqual(found, expected.toSorted((a, b) => a.id.localeCompare(b.id)), `${step} ${soundtrack}`);
    }
  }
});

// Picture.

test("the picture on screen: its step is the viewer's, with the way it was chosen and the visible size (AC 3.2)", async (t) => {
  const { intents, told, watching } = await intentsOf(t);
  const viewer = watching();
  intents.picture("one", { mode: "manual", height: 720, visible: { width: 1920, height: 1080 } });
  assert.deepEqual(told, [["plays", PICTURE, "one", 720]]);
  assert.equal(viewer.qualityMode, "manual");
  assert.deepEqual(viewer.visiblePicture, { width: 1920, height: 1080 });

  intents.picture("one", { mode: "auto" });
  assert.equal(told.length, 1, "no step is said, so the step stays");
  assert.equal(viewer.qualityMode, "auto");
  assert.deepEqual(viewer.visiblePicture, { width: 1920, height: 1080 });
});

test("a viewer who has no output yet has their way of choosing and visible size kept for it (AC 3.2)", async (t) => {
  const { intents, viewers, told } = await intentsOf(t);
  const viewer = viewers.selectsFile("one", "source", 0);
  intents.picture("one", { mode: "manual", height: 720, visible: { width: 640, height: 360 } });
  assert.deepEqual([viewer.qualityMode, viewer.visiblePicture, told], ["manual", { width: 640, height: 360 }, []]);
});

for (const [what, file] of [["another file", { sourceKey: "source", fileIndex: 1 }], ["another source", { sourceKey: "other", fileIndex: 0 }]]) {
  test(`the step on screen is one of the file the viewer is in, not of an output of ${what} they still hold (AC 3.2)`, async (t) => {
    const { intents, viewers, outputs, told } = await intentsOf(t);
    outputs.get(STEP).file = file;
    outputs.get(PICTURE).file = { sourceKey: "source", fileIndex: 0 };
    const viewer = viewers.selectsFile("one", "source", 0);
    for (const id of [STEP, PICTURE]) viewer.outputs.add(id);
    intents.picture("one", { mode: "manual", height: 720 });
    assert.deepEqual(told, [["plays", PICTURE, "one", 720]]);
  });
}

// Soundtrack.

test("the soundtrack a page states is kept as its viewer's wish: no record is written, no output is opened, nothing is planned (AC 3.6)", async (t) => {
  const { intents, told, watching } = await intentsOf(t);
  const viewer = watching();
  for (const wish of [{ trackIndex: 2, browserPlays: true }, { trackIndex: 1, browserPlays: false }]) {
    intents.soundtrack("one", wish);
    assert.deepEqual(viewer.soundtrackWish, wish, "the last one stated");
    assert.equal(viewer.audio, null, "what the viewer is sent is not the page's to write");
    assert.deepEqual([...viewer.outputs], [PICTURE]);
    assert.deepEqual(told, []);
  }
});

test("a viewer who has a record of what they are sent keeps it when their page states another soundtrack (AC 3.6)", async (t) => {
  const { intents, watching } = await intentsOf(t);
  const viewer = watching();
  viewer.audio = { trackIndex: 1, transcode: true };
  intents.soundtrack("one", { trackIndex: 0, browserPlays: true });
  assert.deepEqual(viewer.audio, { trackIndex: 1, transcode: true });
  assert.deepEqual(viewer.soundtrackWish, { trackIndex: 0, browserPlays: true });
});

test("a soundtrack stated by a viewer who is not here makes no viewer (AC 3.6)", async (t) => {
  const { intents, viewers, told } = await intentsOf(t);
  intents.soundtrack("nobody", { trackIndex: 0, browserPlays: true });
  assert.equal(viewers.size, 0);
  assert.deepEqual(told, []);
});

// Subtitles.

test("a subtitle choice is kept as stated, whatever it names, until it is off or another (AC 3.2)", async (t) => {
  const { intents, viewers } = await intentsOf(t);
  const viewer = viewers.selectsFile("one", "source", 2);
  for (const choice of [{ fileIndex: 2, trackIndex: 0 }, { fileIndex: 2, trackIndex: 99 }, { fileIndex: 7, trackIndex: null }, { fileIndex: 7, trackIndex: 1 }]) {
    intents.subtitles("one", choice);
    assert.deepEqual(viewer.subtitle, { sourceKey: "source", ...choice });
  }
  intents.subtitles("one", { off: true });
  assert.equal(viewer.subtitle, null);
});

// Who.

test("the facts of one viewer change nothing of another on the same output (AC 3.2)", async (t) => {
  const { intents, viewers, watching } = await intentsOf(t);
  const one = watching("one"), other = watching("other");
  for (const viewer of [one, other]) {
    viewers.selectsFile(viewer.id, "source", 0);
    intents.subtitles(viewer.id, { fileIndex: 0, trackIndex: 1 });
    intents.linkSample(viewer.id, linkSampleOf(8));
  }
  const before = stateOf(other);
  intents.picture("one", { mode: "manual", height: 720, visible: { width: 10, height: 10 } });
  intents.report("one", { ...fullReport(SEEK_A), sessionId: PICTURE, positionSeconds: 600 }, AT);
  intents.subtitles("one", { off: true });
  intents.linkSample("one", linkSampleOf(80));
  assert.equal(one.position.seconds, 600);
  assert.equal(one.linkReading().linkMbps, 80);
  assert.deepEqual(stateOf(other), before);
});

test("the facts of a viewer who is not here make no viewer and tell nobody (AC 3.2)", async (t) => {
  const { intents, viewers, told } = await intentsOf(t);
  intents.picture("nobody", { mode: "auto", height: 720 });
  intents.report("nobody", sessionReport(5), AT);
  intents.report("nobody", reportOf(SEEK_A, 5), AT);
  intents.subtitles("nobody", { fileIndex: 0, trackIndex: 1 });
  intents.subtitles("nobody", { off: true });
  intents.linkSample("nobody", linkSampleOf(8));
  assert.equal(viewers.size, 0);
  assert.deepEqual(told.filter(([what]) => what !== "plays"), []);
});

test("a subtitle choice of the current source is kept as stated and is cleared by file selection (AC 3.2)", () => {
  const viewers = new Viewers();
  assert.equal(viewers.selectsSubtitle("alice", "source", 0, 0), false);
  viewers.selectsFile("alice", "source", 0);
  assert.equal(viewers.selectsSubtitle("alice", "source", 1, 0), true);
  assert.deepEqual(viewers.get("alice").subtitle, { sourceKey: "source", fileIndex: 1, trackIndex: 0 }, "kept as stated; whether it can be read is asked later");
  assert.equal(viewers.selectsSubtitle("alice", "source", 0, 2), true);
  assert.deepEqual(viewers.get("alice").subtitle, { sourceKey: "source", fileIndex: 0, trackIndex: 2 });
  viewers.selectsFile("alice", "source", 1);
  assert.equal(viewers.get("alice").subtitle, null);
});

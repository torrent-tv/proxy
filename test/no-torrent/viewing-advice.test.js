/**
 * @file The proxy tells the page the quality advice when it changes, and that a
 * session is gone (torrent-tv/meta#539, AC-15 and AC-16).
 *
 * The page used to ask for it: its keepalive progress request, every 30 s,
 * brought back four fields (`requestedHeight`, `requestedUrgent`,
 * `minimumBufferSeconds`, `servingVerdict`) and a `404` when the proxy had
 * disposed the session. The request goes; the proxy says it instead, on the data
 * channel that carries the viewer:
 *
 *   { type: "viewing-advice", sessionId, requestedHeight, requestedUrgent,
 *     minimumBufferSeconds, servingVerdict }
 *   { type: "session-gone",   sessionId }
 *
 * The advice goes after each judgement of the viewer's report
 * (`QualityController.noteViewerReported`) when, and only when, the four values
 * differ from those last sent to that viewer for that session, and once when the
 * viewer is named on a connection (the handler's `viewer` message, and only it: a
 * route that presents the viewer sends nothing). `session-gone` goes to each viewer on a
 * session the proxy disposes.
 *
 * HOW THESE CHECKS REACH THE MESSAGES. The fixture is the one host that
 * production builds in two halves: a data-channel handler whose channels record
 * what the proxy sends, and a manager. The halves are joined where the
 * production host joins them (`onViewerPresent` of the handler into the
 * manager's viewers; the manager's two host callbacks into the handler's two
 * `publish` methods). Everything a check does goes through the proxy's own entry
 * points: a viewer's report judged by `QualityController.noteViewerReported` or
 * by the intents of the viewer's store, a viewer naming itself with a `viewer` message on a
 * channel, an output disposed by `OutputLifecycle.disposeSession` or by the
 * failure of a hardware encoder. What is asserted is the traffic on the fake
 * channels, never a method of the handler.
 *
 * The names the fixture gives the manager's two host callbacks are in one place,
 * `HOST_CALLBACKS`, because the production names are the implementer's.
 *
 * No torrent is started: the manager is built over a store of its own and the
 * encoder is a fake process (AGENTS.md, "Checks").
 */

import test from "node:test";
import assert from "node:assert/strict";
import { rm } from "node:fs/promises";
import { createDataChannelHandler } from "../../services/transport/data-channel-handler.js";
import { handleApiSourcesPost } from "../../routes/api/sources/post.js";
import { ENCODE_EXIT } from "../../services/encode/encode-exit.js";
import { Output } from "../../services/encode/output/Output.js";
import { Timeline } from "../../services/encode/output/Timeline.js";
import { fmp4Format } from "../../services/encode/segment-formats/fmp4.js";
import { SourceFile } from "../../services/media/SourceFile.js";
import { eventOf } from "./helpers/contract-events.js";
import { fakeProcess as fakeEncoder, startRunOn } from "./helpers/encode-run.js";
import { managerWithOwnStore } from "./helpers/manager.js";
import { outputOn } from "./helpers/output.js";
import { outputSpec } from "./helpers/output-spec.js";
import { linkSampleOf, reportOf } from "./helpers/viewer-reports.js";
import { SEEK_A } from "./helpers/viewer-seeks.js";

/**
 * The options by which the manager's host hands the handler what to send. Each
 * takes the event the handler's method of the same name takes:
 * `{ consumerId, sessionId, requestedHeight, requestedUrgent, minimumBufferSeconds, servingVerdict }`
 * and `{ consumerId, sessionId }`.
 */
const HOST_CALLBACKS = Object.freeze({ advice: "onViewingAdvice", gone: "onSessionGone" });

const BASE_ID = "aaaaaaaabbbbcccc";
const SEGMENT_SECONDS = 4;
const FOUR_VALUES = ["requestedHeight", "requestedUrgent", "minimumBufferSeconds", "servingVerdict"];

/** A fake data channel that records what the proxy sends on it. */
class FakeDataChannel {
  constructor(label) {
    this.label = label;
    this.messages = [];
    this.closed = null;
  }

  getLabel() { return this.label; }

  onMessage(callback) { this.message = callback; }

  onClosed(callback) { this.closed = callback; }

  onError() {}

  sendMessage(message) { this.messages.push(message); }

  sendMessageBinary() {}

  close() { this.closed?.(); }

  /** The JSON messages of one type the proxy sent here, in order. */
  sent(type) {
    return this.messages.map((message) => JSON.parse(message)).filter((message) => message.type === type);
  }
}

/**
 * A 1080p copy of a film, live on a manager: the output on a viewer's screen
 * whose lower rung the proxy asks for when their link cannot carry it (1080p to
 * 720p, urgent, once the viewer's buffer runs dry on a link of 1 Mbit/s).
 *
 * @param {object} manager
 * @returns {object}
 */
function liveCopy(manager) {
  const key = "viewing-advice:fmt=fmp4:grid=kf@0:video-only:v=0/copy";
  const session = outputOn(manager, {
    id: BASE_ID,
    key,
    spec: outputSpec({ transcodeVideo: false, cutGrid: "keyframe" }),
    timeline: new Timeline({
      boundaries: Array.from({ length: 101 }, (_, index) => index * SEGMENT_SECONDS),
      cutGrid: "keyframe"
    }),
    file: new SourceFile({ sourceKey: "source-1", fileIndex: 0, name: "video.mkv" })
      .learn({ width: 1920, height: 1080, durationSeconds: 400 }),
    runState: "running",
    runSerial: 1,
    segmentFormat: fmp4Format,
    transcodeVideo: false,
    transcodeAudio: true,
    audioTrackIndex: 0,
    output: new Output({ encodeWidth: 0, encodeHeight: 0, outputFps: 24, softwarePreset: null, applyTonemap: false }),
    encodeRunGeneration: 0,
    usesExplicitCuts: false,
    progress: { state: "running", processedSeconds: 40, startPositionSeconds: 0 }
  });
  manager.getSourceStats = async () => ({ downloadSpeed: 10e6, fileProgress: 1, fileLength: 4e9 });
  const run = startRunOn(session, { process: fakeEncoder(), speedX: 1, to: session.timeline.segmentCount - 1, producing: false });
  manager.encodeOrchestrator.adopt(key, run);
  return session;
}

/** Four segments of a known size, so the stream's bitrate (4 Mbit/s here) is a reading of files. */
function produceSegments(manager, session, bytesEach) {
  for (let index = 0; index < 4; index += 1) {
    manager.segmentStore.publish(session.outputKey, `making-0-${String(index).padStart(5, "0")}.mp4`, fmp4Format,
      { bytes: Buffer.alloc(bytesEach) });
  }
}

/** The viewer's buffer falls a second per second on a link too thin for the stream. */
function drainingReports(viewer, linkMbps) {
  const now = Date.now();
  viewer.linkSample(linkSampleOf(linkMbps), now - 8_000);
  for (const [ago, held] of [[8_000, 9], [4_000, 5], [0, 1.5]]) {
    viewer.report({ bufferedAheadSec: held, positionSeconds: 40, playing: true }, now - ago);
  }
}

/** The viewer's buffer grows, on a link that carries the stream. */
function fillingReports(viewer, linkMbps) {
  const now = Date.now();
  viewer.linkSample(linkSampleOf(linkMbps), now - 8_000);
  for (const [ago, held] of [[8_000, 40], [4_000, 50], [0, 60]]) {
    viewer.report({ bufferedAheadSec: held, positionSeconds: 40, playing: true }, now - ago);
  }
}

const turn = () => new Promise((resolve) => setImmediate(resolve));

/**
 * A handler and a manager, joined the way the host joins them, and a way to put
 * a viewer on a connection.
 *
 * @param {import("node:test").TestContext} t
 * @param {object} [managerOptions]
 * @returns {{ manager: object, handler: object, connect: Function }}
 */
function room(t, managerOptions = {}) {
  const channels = [];
  let manager;
  const handler = createDataChannelHandler({
    proxyPort: 9090,
    proxyId: "p1",
    // The host's presence wiring (`bin/cli.js`, `onViewerPresent`): the viewer a connection names is present, and is
    // then told the advice of each picture it is on. That is the only place a naming sends advice: `Viewers.present`
    // itself sends nothing, for the sources and playback-plan routes call it too.
    onViewerPresent: (consumerId) => {
      const viewer = manager.viewers.present(consumerId);
      manager.viewerRequests.viewerNamed(viewer);
    }
  });
  const built = managerWithOwnStore({
    ...managerOptions,
    [HOST_CALLBACKS.advice]: (event) => handler.publishViewingAdvice?.(event),
    [HOST_CALLBACKS.gone]: (event) => handler.publishSessionGone?.(event)
  });
  manager = built.manager;
  t.after(async () => {
    for (const channel of channels) channel.close();
    await manager.lifecycle.disposeAll();
    await turn();
    built.cleanup();
  });
  /**
   * The first message of the page on a new connection, which names its viewer.
   *
   * @param {string} consumerId
   * @param {string} [connection] - The WebRTC session id of the connection.
   * @returns {FakeDataChannel}
   */
  function connect(consumerId, connection = `${consumerId}-connection`) {
    const control = new FakeDataChannel("proxy-control");
    channels.push(control);
    handler.handleChannel(connection, control);
    control.message(JSON.stringify(eventOf("link.ping", `/viewers/${encodeURIComponent(consumerId)}`)));
    return control;
  }
  return { manager, handler, connect };
}

/**
 * A room with a live 1080p copy, its segments made, and automatic viewers on it.
 *
 * @param {import("node:test").TestContext} t
 * @param {string[]} names
 * @returns {{ manager: object, handler: object, connect: Function, session: object }}
 */
function roomWithCopy(t, names = ["viewer"]) {
  const made = room(t);
  const session = liveCopy(made.manager);
  produceSegments(made.manager, session, 2_000_000);
  for (const name of names) made.manager.viewers.of(session, name).qualityMode = "auto";
  t.after(() => rm(session.dirPath, { recursive: true, force: true }));
  return { ...made, session };
}

/** One judgement of a viewer's report, as a report that arrives asks for it. */
async function judged(manager, session, consumerId) {
  await manager.quality.noteViewerReported(session.id, consumerId);
  await turn();
}

/** The viewer's buffer runs dry on a thin link; the proxy asks for 720p, urgent. */
async function askedFor720(manager, session, consumerId) {
  drainingReports(manager.viewers.get(consumerId), 1.0);
  await judged(manager, session, consumerId);
  assert.equal(manager.viewers.get(consumerId).qualityAsk?.height, 720, "the fixture's judgement asks for 720p");
}

/** The buffer grows on a link that carries the stream; the next judgement lets the ask go. */
async function askDropped(manager, session, consumerId) {
  fillingReports(manager.viewers.get(consumerId), 80);
  await judged(manager, session, consumerId);
  assert.equal(manager.viewers.get(consumerId).qualityAsk, null, "the fixture's judgement lets the ask go");
}

const withHeight = (channel, height) => channel.sent("viewing-advice").filter((message) => message.requestedHeight === height);

/** The ask of `height` was told on this channel, once. */
function assertToldOnce(channel, height) {
  assert.equal(withHeight(channel, height).length, 1,
    `one viewing-advice message with requestedHeight ${height} was sent to that viewer's channel; found ${withHeight(channel, height).length}`);
}

const fourOf = (message) => Object.fromEntries(FOUR_VALUES.map((name) => [name, message[name]]));

test("a standing ask of 720 set by the judgement sends the viewer one viewing-advice with requestedHeight 720", async (t) => {
    const { manager, session, connect } = roomWithCopy(t);
    const channel = connect("viewer");
    const before = channel.sent("viewing-advice").length;

    await askedFor720(manager, session, "viewer");

    const sent = channel.sent("viewing-advice").slice(before);
    assert.equal(sent.length, 1, `one viewing-advice message with requestedHeight 720 was sent to that viewer's channel; found ${sent.length}`);
    assert.equal(sent[0].requestedHeight, 720);
    assert.equal(sent[0].requestedUrgent, true, "the ask is urgent: the buffer runs dry first");
    assert.equal(sent[0].sessionId, BASE_ID, "the id the page addressed");
  });

test("the next report judged with the same ask sends nothing", async (t) => {
  const { manager, session, connect } = roomWithCopy(t);
  const channel = connect("viewer");
  await askedFor720(manager, session, "viewer");
  const asked = manager.viewers.get("viewer").qualityAsk;
  assertToldOnce(channel, 720);
  const before = channel.sent("viewing-advice").length;

  drainingReports(manager.viewers.get("viewer"), 1.0);
  await judged(manager, session, "viewer");

  assert.equal(manager.viewers.get("viewer").qualityAsk, asked, "the same ask, judged again");
  assert.equal(channel.sent("viewing-advice").length, before, "no message for an ask that did not change");
});

test("the ask dropped sends a message with requestedHeight 0", async (t) => {
  const { manager, session, connect } = roomWithCopy(t);
  const channel = connect("viewer");
  await askedFor720(manager, session, "viewer");
  assertToldOnce(channel, 720);
  const before = channel.sent("viewing-advice").length;

  await askDropped(manager, session, "viewer");

  const sent = channel.sent("viewing-advice").slice(before);
  assert.equal(sent.length, 1, `one viewing-advice message with requestedHeight 0 was sent after the ask was dropped; found ${sent.length}`);
  assert.equal(sent[0].requestedHeight, 0);
  assert.equal(sent[0].requestedUrgent, false);
});

test("a judgement that changes none of the four values sends nothing, however many report", async (t) => {
  const { manager, session, connect } = roomWithCopy(t);
  const channel = connect("viewer");
  assert.equal(channel.sent("viewing-advice").length, 1,
    `naming the viewer on its connection sent its current values once; found ${channel.sent("viewing-advice").length}`);

  // Nothing is asked of a viewer whose buffer grows: three judgements, the same four values as at naming.
  for (let report = 0; report < 3; report += 1) {
    fillingReports(manager.viewers.get("viewer"), 80);
    await judged(manager, session, "viewer");
  }

  assert.equal(manager.viewers.get("viewer").qualityAsk, null);
  assert.equal(channel.sent("viewing-advice").length, 1, "no message repeats what the viewer was last sent");
});

test("no message is a repeat of the last one for that viewer and session", async (t) => {
  const { manager, session, connect } = roomWithCopy(t);
  const channel = connect("viewer");

  await askedFor720(manager, session, "viewer");
  await askedFor720(manager, session, "viewer");
  await askedFor720(manager, session, "viewer");
  await askDropped(manager, session, "viewer");
  await askDropped(manager, session, "viewer");
  await askedFor720(manager, session, "viewer");

  const sent = channel.sent("viewing-advice");
  assert.deepEqual(sent.map((message) => message.requestedHeight), [0, 720, 0, 720],
    "naming (no ask), the ask, the drop, the ask again: four messages and no more");
  for (let index = 1; index < sent.length; index += 1) {
    assert.notDeepEqual(fourOf(sent[index]), fourOf(sent[index - 1]), `message ${index + 1} repeats the one before it`);
  }
});

test("a change of any one of the four values alone is told, once, with the other three as they were", async (t) => {
    const { manager, session, connect } = roomWithCopy(t);
    const channel = connect("viewer");
    const viewer = manager.viewers.get("viewer");
    await askedFor720(manager, session, "viewer");
    assertToldOnce(channel, 720);
    const told = () => channel.sent("viewing-advice");
    const judgeAgain = async () => {
      drainingReports(viewer, 1.0);
      await judged(manager, session, "viewer");
    };
    const only = (name, value) => ({ ...fourOf(told().at(-2)), [name]: value });

    // The serving verdict alone.
    let count = told().length;
    viewer.servingVerdict = { verdict: "estimated to fit", linkMbps: 1, streamMbps: 4 };
    await judgeAgain();
    assert.equal(told().length, count + 1, `one viewing-advice message after the serving verdict changed; found ${told().length - count}`);
    assert.deepEqual(fourOf(told().at(-1)), only("servingVerdict", viewer.servingVerdict));

    // The cushion alone: the worst wait this file's supply has shown went up.
    count = told().length;
    manager.hostLoad.supplyFor = () => ({ worstWaitSec: 10 });
    await judgeAgain();
    assert.equal(told().length, count + 1, `one viewing-advice message after the cushion changed; found ${told().length - count}`);
    assert.deepEqual(fourOf(told().at(-1)), only("minimumBufferSeconds", SEGMENT_SECONDS + 10));

    // The urgency alone: the standing ask is the same height, no longer urgent.
    count = told().length;
    viewer.qualityAsk = { ...viewer.qualityAsk, urgent: false };
    await judgeAgain();
    assert.equal(viewer.qualityAsk.height, 720);
    assert.equal(told().length, count + 1, `one viewing-advice message after the urgency changed; found ${told().length - count}`);
    assert.deepEqual(fourOf(told().at(-1)), only("requestedUrgent", false));
  });

test("a viewer named on a new connection gets one message with the current values", async (t) => {
  const { manager, session, connect } = roomWithCopy(t);
  await askedFor720(manager, session, "viewer");

  const channel = connect("viewer");

  const sent = channel.sent("viewing-advice");
  assert.equal(sent.length, 1, `one viewing-advice message with the current values was sent when the viewer was named; found ${sent.length}`);
  assert.equal(sent[0].sessionId, BASE_ID);
  assert.equal(sent[0].requestedHeight, 720);
  assert.equal(sent[0].requestedUrgent, true);
});

/**
 * What the sources and playback-plan routes do to a viewer: `routes/api/sources/post.js` (`viewers.present`, then
 * `selectsSource`) and `routes/api/playback-plan/post.js` (`selectsFile` with the page's selection).
 */
async function routesPresent(manager, consumerId) {
  assert.ok(manager.viewers.present(consumerId));
  const reply = { code() { return this; }, send(value) { return value; } };
  await handleApiSourcesPost({ body: { sourceType: "torrent", source: "magnet:?xt=urn:btih:a", consumerId } }, reply,
    { sourceRegistry: { upsert: async () => "source-1" }, viewers: manager.viewers });
  manager.viewers.selectsSource(consumerId, "source-1");
  manager.viewers.selectsFile(consumerId, "source-1", 0, Date.now(), { positionSeconds: 0, wantsToPlay: true });
}

for (const [name, changeFirst] of [
  ["when the four values are those last sent", async () => {}],
  ["when a value has changed since the naming and no judgement has told it yet", async ({ manager, session }) => {
    await askedFor720(manager, session, "viewer");
    // A size picked by hand is theirs: requestedHeight is 0 from now on, and the page has not been told.
    manager.viewers.get("viewer").qualityMode = "manual";
  }]
]) {
  test(`a route that presents an already named viewer sends no advice, ${name}`, async (t) => {
    const room = roomWithCopy(t);
    const channel = room.connect("viewer");
    await changeFirst(room);
    const before = channel.messages.length;

    await routesPresent(room.manager, "viewer");
    room.manager.viewers.present("viewer");

    assert.equal(channel.messages.length, before, "present(), the sources route and the playback-plan route send nothing to the viewer's channel");
  });
}

test("the judgement tells what a route did not: a value changed since the naming is sent once, by the judgement", async (t) => {
  const { manager, session, connect } = roomWithCopy(t);
  const channel = connect("viewer");
  await askedFor720(manager, session, "viewer");
  manager.viewers.get("viewer").qualityMode = "manual";
  await routesPresent(manager, "viewer");
  assert.equal(withHeight(channel, 0).length, 1, "only the naming has sent requestedHeight 0 so far");

  drainingReports(manager.viewers.get("viewer"), 1.0);
  await judged(manager, session, "viewer");

  assert.equal(withHeight(channel, 0).length, 2, "the judgement of the next report sent the changed value, once");
});

test("a viewer who reconnects is told again on the new connection although nothing changed, and the old one hears nothing", async (t) => {
    const { manager, session, connect } = roomWithCopy(t);
    const first = connect("viewer", "first-connection");
    await askedFor720(manager, session, "viewer");
    assertToldOnce(first, 720);
    const told = first.sent("viewing-advice").at(-1);
    const heard = first.sent("viewing-advice").length;

    const second = connect("viewer", "second-connection");

    assert.equal(second.sent("viewing-advice").length, 1,
      `one viewing-advice message was sent to the new connection; found ${second.sent("viewing-advice").length}`);
    assert.deepEqual(fourOf(second.sent("viewing-advice")[0]), fourOf(told));
    assert.equal(first.sent("viewing-advice").length, heard, "the old connection is not told again");
  });

test("a viewer with no channel at the moment is told the advice when it is named on a connection", async (t) => {
    const { manager, session, connect } = roomWithCopy(t);

    // Present on the output, named on no connection: nowhere to send to.
    await askedFor720(manager, session, "viewer");
    const channel = connect("viewer");

    const sent = channel.sent("viewing-advice");
    assert.equal(sent.length, 1, `one viewing-advice message with requestedHeight 720 was sent when the viewer was named; found ${sent.length}`);
    assert.equal(sent[0].requestedHeight, 720, "the ask made while it had no channel");
  });

test("a viewer whose connection has closed is told the advice again when it is named on another", async (t) => {
    const { manager, session, connect } = roomWithCopy(t);
    const first = connect("viewer", "first-connection");
    first.close();

    await askedFor720(manager, session, "viewer");
    assert.equal(first.sent("viewing-advice").some((message) => message.requestedHeight === 720), false,
      "nothing is sent on a channel that has closed");
    const second = connect("viewer", "second-connection");

    const sent = second.sent("viewing-advice");
    assert.equal(sent.length, 1, `one viewing-advice message with requestedHeight 720 was sent on the new connection; found ${sent.length}`);
    assert.equal(sent[0].requestedHeight, 720);
  });

test("a second viewer on the same session is judged on its own values", async (t) => {
  const { manager, session, connect } = roomWithCopy(t, ["viewer", "other"]);
  const viewer = connect("viewer");
  const other = connect("other");
  const heardOther = other.sent("viewing-advice").length;

  await askedFor720(manager, session, "viewer");

  assertToldOnce(viewer, 720);
  assert.equal(other.sent("viewing-advice").length, heardOther, "the other viewer is not told of the first one's ask");
  assert.equal(manager.viewers.get("other").qualityAsk, null, "the other viewer has no ask");

  // The other viewer's own judgement, with the same values the first was sent.
  await askedFor720(manager, session, "other");

  const sent = other.sent("viewing-advice").slice(heardOther);
  assert.equal(sent.length, 1, `one viewing-advice message with requestedHeight 720 was sent to the second viewer; found ${sent.length}`);
  assert.equal(sent[0].requestedHeight, 720);
  assert.equal(viewer.sent("viewing-advice").filter((message) => message.requestedHeight === 720).length, 1,
    "and the first viewer is not told a second time");
});

test("an ask judged from a report of the viewer's store is told to the viewer (AC 3.2)", async (t) => {
  const { manager, session, connect } = roomWithCopy(t);
  const channel = connect("viewer");
  const before = channel.sent("viewing-advice").length;
  const judgements = [];
  const noteViewerReported = manager.quality.noteViewerReported.bind(manager.quality);
  manager.quality.noteViewerReported = (...args) => {
    const judgement = noteViewerReported(...args);
    judgements.push(judgement);
    return judgement;
  };
  drainingReports(manager.viewers.get("viewer"), 1.0);

  const { createViewerIntents } = await import("../../services/server/viewer-intents.js");
  const { outputs, viewers, renditions, quality, viewerRequests } = manager;
  const intents = createViewerIntents({ outputs, viewers, renditions, quality, viewerRequests });
  intents.picture("viewer", { mode: "auto" });
  intents.report("viewer", reportOf(SEEK_A, 40, { sessionId: session.id, bufferedAheadSec: 1.5, playing: true, waiting: false }), Date.now());
  await Promise.all(judgements);
  await turn();

  assert.equal(manager.viewers.get("viewer").qualityAsk?.height, 720, "the report was judged to an ask of 720p");
  const sent = channel.sent("viewing-advice").slice(before);
  assert.equal(sent.length, 1, `one viewing-advice message with requestedHeight 720 was sent to that viewer's channel; found ${sent.length}`);
  assert.equal(sent[0].requestedHeight, 720);
});

/**
 * Two outputs named by two encoders, the way the encoder-failure check of
 * `format-keyed-outputs.test.js` builds them, with a viewer on each, and a
 * viewer on neither. Each is named on its own connection before it is put on an
 * output, so no advice is made of an output that is only a record.
 *
 * @param {import("node:test").TestContext} t
 */
function twoEncodersWithViewers(t) {
  const made = room(t, { planless: true, videoEncoder: { kind: "vaapi", name: "h264_vaapi", inputArgs: [] } });
  const { manager, connect } = made;
  const channels = { failing: connect("on-failing"), software: connect("on-software"), nowhere: connect("on-nothing") };
  const file = new SourceFile({ sourceKey: "torrent:abc", fileIndex: 0, name: "film.mkv" });
  const record = (id, encoder) => {
    const spec = outputSpec({ sourceKey: "torrent:abc", transcodeVideo: true, width: 1280, height: 720, encoder });
    const output = { id, spec, get outputKey() { return this.spec.toKey(); }, file };
    manager.outputs.set(id, output);
    return output;
  };
  const failing = record("aaaaaaaa00000001", "h264_vaapi");
  const software = record("aaaaaaaa00000002", "libx264");
  manager.viewers.of(failing, "on-failing");
  manager.viewers.of(software, "on-software");
  return { ...made, channels, failing, software };
}

test("an encoder failure that disposes the outputs a viewer is on sends that viewer session-gone with the id it addressed, and a viewer on no disposed output none", async (t) => {
    const { manager, channels, failing } = twoEncodersWithViewers(t);
    const run = { from: 0, to: -1, argsDescribed: "ffmpeg …" };
    manager.encodeOrchestrator.adopt(failing.outputKey, run);

    manager.encodeRuns.noteRunEnded(failing, run, {
      address: failing.outputKey, run, ending: ENCODE_EXIT.FAILED, from: 0, to: -1,
      livedMs: 30_000, because: "vaapi failed", lastError: "vaapi failed", producedCount: 3
    });
    await turn();

    assert.equal(manager.outputs.has(failing.id), false, "the output of the failed encoder is disposed");
    assert.deepEqual(channels.failing.sent("session-gone"), [{ type: "session-gone", sessionId: failing.id }],
      `exactly one session-gone with the id the viewer addressed was sent to the viewer on the disposed output; found ${channels.failing.sent("session-gone").length}`);
    assert.deepEqual(channels.software.sent("session-gone"), [], "a viewer on an output that was not disposed is sent none");
    assert.deepEqual(channels.nowhere.sent("session-gone"), [], "a viewer on no output is sent none");
  });

test("an output disposed by the proxy sends session-gone to the viewers on it and to nobody else", async (t) => {
  const { manager, channels, failing } = twoEncodersWithViewers(t);
  manager.viewers.of(failing, "on-software");
  assert.equal(manager.viewers.forOutput(failing).size, 2, "two viewers are on the output to be disposed");

  await manager.lifecycle.disposeSession(failing.id);

  assert.deepEqual(channels.failing.sent("session-gone").map((message) => message.sessionId), [failing.id],
    `the viewer on the disposed output was sent session-gone once; found ${channels.failing.sent("session-gone").length}`);
  assert.deepEqual(channels.software.sent("session-gone").map((message) => message.sessionId), [failing.id],
    "the second viewer on it was sent it too, with the same id");
  assert.deepEqual(channels.nowhere.sent("session-gone"), []);
});

test("the advice message carries the four values the progress answer carries for the same viewer and session", async (t) => {
    const { manager, session, connect } = roomWithCopy(t);
    const channel = connect("viewer");
    // On what the output was judged against this viewer's link, as a serving choice records it.
    manager.viewers.get("viewer").servingVerdict = { verdict: "estimated to fit", linkMbps: 1, streamMbps: 4 };

    await askedFor720(manager, session, "viewer");

    const progress = await manager.viewerRequests.getSessionProgress(BASE_ID, "viewer");
    assert.equal(progress.requestedHeight, 720);
    assert.equal(progress.requestedUrgent, true);
    assert.equal(typeof progress.minimumBufferSeconds, "number");
    assert.notEqual(progress.servingVerdict, null);
    const message = channel.sent("viewing-advice").at(-1);
    assert.notEqual(message, undefined, "a viewing-advice message was sent to the viewer's channel; found 0");
    assert.deepEqual(fourOf(message), {
      requestedHeight: progress.requestedHeight,
      requestedUrgent: progress.requestedUrgent,
      minimumBufferSeconds: progress.minimumBufferSeconds,
      servingVerdict: progress.servingVerdict
    });
    assert.equal(message.sessionId, progress.sessionId);
  });

test("the advice sent after the ask is dropped carries the four values of the progress answer, as does the one sent on naming", async (t) => {
    const { manager, session, connect } = roomWithCopy(t);
    const channel = connect("viewer");
    manager.viewers.get("viewer").servingVerdict = { verdict: "fits", linkMbps: 80, streamMbps: 4 };
    await askedFor720(manager, session, "viewer");
    await askDropped(manager, session, "viewer");
    const progress = await manager.viewerRequests.getSessionProgress(BASE_ID, "viewer");
    const expected = {
      requestedHeight: progress.requestedHeight,
      requestedUrgent: progress.requestedUrgent,
      minimumBufferSeconds: progress.minimumBufferSeconds,
      servingVerdict: progress.servingVerdict
    };
    assert.equal(progress.requestedHeight, 0);

    const judgedMessage = channel.sent("viewing-advice").at(-1);
    assert.notEqual(judgedMessage, undefined, "a viewing-advice message was sent to the viewer's channel; found 0");
    assert.deepEqual(fourOf(judgedMessage), expected, "after the judgement");
    const named = connect("viewer", "reconnection").sent("viewing-advice");
    assert.equal(named.length, 1, `one viewing-advice message was sent on naming; found ${named.length}`);
    assert.deepEqual(fourOf(named[0]), expected, "on naming");
  });

test("a viewer who picked their quality by hand is told requestedHeight 0, the figure the progress answer gives them", async (t) => {
    const { manager, session, connect } = roomWithCopy(t);
    const channel = connect("viewer");
    await askedFor720(manager, session, "viewer");
    assertToldOnce(channel, 720);
    // A size picked by hand is theirs: the ask that stood is not asked of them any more.
    manager.viewers.get("viewer").qualityMode = "manual";
    const before = channel.sent("viewing-advice").length;

    drainingReports(manager.viewers.get("viewer"), 1.0);
    await judged(manager, session, "viewer");

    const sent = channel.sent("viewing-advice").slice(before);
    assert.equal(sent.length, 1, `one viewing-advice message with requestedHeight 0 was sent to that viewer's channel; found ${sent.length}`);
    const progress = await manager.viewerRequests.getSessionProgress(BASE_ID, "viewer");
    assert.equal(progress.requestedHeight, 0);
    assert.deepEqual(fourOf(sent[0]), {
      requestedHeight: progress.requestedHeight,
      requestedUrgent: progress.requestedUrgent,
      minimumBufferSeconds: progress.minimumBufferSeconds,
      servingVerdict: progress.servingVerdict
    });
  });

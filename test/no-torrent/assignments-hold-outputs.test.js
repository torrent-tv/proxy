/**
 * @file What a viewer's requests hold of the outputs that answered them —
 * roadmap item 97, step 9; torrent-tv/meta#574, AC 3.2.
 *
 * The property under all of it: an output is not taken away while a response is
 * still being sent from it or a request it answered stands, and the file routes
 * hand the id of the request on, by which its cancellation ends that.
 *
 * Nothing here starts a torrent, a worker or ffmpeg: the routes, the viewer
 * registry and the lifecycle are driven with plain values.
 */

import { pictureKeyOf } from "../../services/encode/output/index.js";
import { outputSpec } from "./helpers/output-spec.js";
import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { handleTranscodeVariantFileGet } from "../../routes/transcode/variant-file/get.js";
import { handleTranscodeSessionFileGet } from "../../routes/transcode/session-file/get.js";
import { serveSessionFile } from "../../services/server/transcode-session-files.js";
import { Viewers } from "../../services/viewer/Viewers.js";
import {
  chooseOutput,
  givenOutputOf,
  holdForResponse,
  noteGivenOutput
} from "../../services/viewer/choices.js";
import { ViewerRequests } from "../../services/server/ViewerRequests.js";
import { OutputRetention } from "../../services/encode/output/OutputRetention.js";
import { OutputLifecycle } from "../../services/server/OutputLifecycle.js";
import { fmp4Format } from "../../services/encode/segment-formats/fmp4.js";
import { checkedReply, typeOf } from "./helpers/problem-answers.js";

const OUTPUT_ID = "1111111122223333";
const OTHER_ID = "4444444455556666";

/**
 * A reply that records what the route answered, with a response underneath
 * that can say it finished, closed or failed.
 *
 * @returns {{ reply: object, sent: { code: number, headers: Record<string, string>, body: unknown } }}
 */
function recordingReply() {
  const sent = { code: 200, headers: {}, body: undefined };
  const raw = Object.assign(new EventEmitter(), { destroyed: false, writableEnded: false });
  const reply = {
    raw,
    code(value) {
      sent.code = value;
      return reply;
    },
    header(name, value) {
      sent.headers[name.toLowerCase()] = String(value);
      return reply;
    },
    send(body) {
      sent.body = body;
      return reply;
    }
  };
  return { reply: checkedReply(reply), sent };
}

/**
 * @param {Record<string, string>} params
 * @param {Record<string, string>} query
 * @returns {object}
 */
function requestOf(params, query) {
  return { params, query, headers: {}, raw: { on() {}, off() {} } };
}

/** A request as the data channel hands it to the local server: its id in a header. */
const forwarded = (params, id, query = {}) =>
  ({ ...requestOf(params, { consumer: "viewer-a", ...query }), headers: { "x-ttv-forwarded-request-id": id } });

test("the step route hands on who asks and the id of the request, whatever number an old page adds (AC 3.2)", async () => {
  const resolved = [];
  const renditions = { resolveVariantFile: async (...args) => { resolved.push(args); return { sessionId: null }; } };
  for (const query of [{}, { generation: "3" }]) {
    const { reply } = recordingReply();
    await handleTranscodeVariantFileGet(forwarded({ sessionId: OUTPUT_ID, height: "720", fileName: "segment-00005.mp4" }, "r7", query),
      reply, { renditions, serving: {}, viewerRequests: {} });
  }
  const asked = [OUTPUT_ID, 720, "segment-00005.mp4", "viewer-a", "r7"];
  assert.deepEqual(resolved, [asked, asked]);
});

test("the picture's route notes its answer under the id of the request (AC 3.2)", async () => {
  const noted = [];
  const serving = {
    subscribeFileChange: () => ({ changed: new Promise(() => {}), release: () => {} }),
    getFileStream: async () => ({ kind: "file", contentType: "video/mp4", stream: "bytes", isPlaylist: false })
  };
  const viewerRequests = { holdResponse: () => () => {}, noteAnsweredDirectly: (...args) => { noted.push(args); } };
  const { reply, sent } = recordingReply();
  await handleTranscodeSessionFileGet(forwarded({ sessionId: OUTPUT_ID, fileName: "segment-00005.mp4" }, "r7"), reply, { serving, viewerRequests });
  assert.equal(sent.body, "bytes");
  assert.deepEqual(noted, [[OUTPUT_ID, "viewer-a", "segment-00005.mp4", "r7"]]);
});

test("a response already begun holds its output across a seek, and its release is safe to repeat", async () => {
  const viewers = new Viewers();
  const output = { id: OUTPUT_ID, outputKey: "key-sent" };
  viewers.of({ id: OTHER_ID, outputKey: "key-other" }, "viewer-a");
  const serving = {
    subscribeFileChange: () => ({ changed: new Promise(() => {}), release: () => {} }),
    getFileStream: async () => ({ kind: "file", contentType: "video/mp4", stream: "bytes", isPlaylist: false })
  };
  const viewerRequests = {
    holdResponse: (_sessionId, consumerId) => holdForResponse(viewers, consumerId, output.outputKey)
  };
  const { reply, sent } = recordingReply();

  await serveSessionFile(
    requestOf({}, { consumer: "viewer-a" }),
    reply,
    { serving, viewerRequests, sessionId: OUTPUT_ID, fileName: "segment-00005.mp4" }
  );
  assert.equal(sent.body, "bytes", "the fixture must reach sending");

  viewers.get("viewer-a").assignments.forgetGiven();
  assert.equal(viewers.assignmentsHold(output), true, "the response is still going out");

  reply.raw.emit("finish");
  assert.equal(viewers.assignmentsHold(output), false, "finished, it holds nothing");
  reply.raw.emit("close");
  reply.raw.emit("error", new Error("after the end"));
  assert.equal(viewers.assignmentsHold(output), false, "and the events after it change nothing");
});

test("a response over before it began is released at once", async () => {
  const viewers = new Viewers();
  const output = { id: OUTPUT_ID, outputKey: "key-sent" };
  viewers.of({ id: OTHER_ID, outputKey: "key-other" }, "viewer-a");
  const serving = {
    subscribeFileChange: () => ({ changed: new Promise(() => {}), release: () => {} }),
    getFileStream: async () => ({ kind: "file", contentType: "video/mp4", stream: "bytes", isPlaylist: false })
  };
  const viewerRequests = {
    holdResponse: (_sessionId, consumerId) => holdForResponse(viewers, consumerId, output.outputKey)
  };
  const { reply } = recordingReply();
  reply.raw.destroyed = true;

  await serveSessionFile(
    requestOf({}, { consumer: "viewer-a" }),
    reply,
    { serving, viewerRequests, sessionId: OUTPUT_ID, fileName: "segment-00005.mp4" }
  );

  assert.equal(viewers.assignmentsHold(output), false, "no event of it will fire again to release it");
});

test("the picture's own route records its answer under the height it is named after", () => {
  const viewers = new Viewers();
  const picture = {
    id: OUTPUT_ID,
    outputKey: "key-picture",
    spec: outputSpec({ sourceKey: "source-a", transcodeVideo: true, height: 1080, width: 1920 }),
    segmentFormat: fmp4Format
  };
  const soundtrack = {
    id: OTHER_ID,
    outputKey: "key-sound",
    spec: { video: null },
    segmentFormat: fmp4Format
  };
  viewers.of(picture, "viewer-a");
  const byId = new Map([[picture.id, picture], [soundtrack.id, soundtrack]]);
  const requests = new ViewerRequests({
    outputs: { get: (id) => byId.get(id) ?? null, variantHeightOf: () => 1080 },
    noteGivenOutput: (...args) => noteGivenOutput(viewers, ...args)
  });

  requests.noteAnsweredDirectly(OUTPUT_ID, "viewer-a", "segment-00012.mp4", "r1");
  requests.noteAnsweredDirectly(OUTPUT_ID, "viewer-a", "init.mp4", "r1");
  requests.noteAnsweredDirectly(OUTPUT_ID, "viewer-a", "index.m3u8", "r1");
  requests.noteAnsweredDirectly(OTHER_ID, "viewer-a", "segment-00012.mp4", "r1");

  assert.equal(givenOutputOf(viewers, "viewer-a", pictureKeyOf(picture.spec), 1080, 12), "key-picture");
  assert.equal(givenOutputOf(viewers, "viewer-a", pictureKeyOf(picture.spec), 1080, -1), "key-picture", "the init is segment -1");
  const held = viewers.get("viewer-a").assignments.heldKeys();
  assert.equal(held.has("key-sound"), false, "a soundtrack is not a height and records nothing");
  assert.deepEqual([...held], ["key-picture"], "and a playlist records nothing either");
});

/**
 * An output lifecycle whose disposals are recorded instead of carried out:
 * what is checked is WHETHER it disposes, not how.
 *
 * @param {{ viewers: Viewers, outputs: object[] }} setup
 */
function lifecycleOver({ viewers, outputs }) {
  const byId = new Map(outputs.map((output) => [output.id, output]));
  const lifecycle = new OutputLifecycle({
    viewers,
    retention: new OutputRetention(),
    outputNeeded: (key, now) => viewers.assignmentsHold({ outputKey: key }, now) ||
      [...byId.values()].some(output => output.outputKey === key && viewers.stillNeeded(output, now)),
    outputWriting: () => false,
    outputReading: key => viewers.responsesHold(key),
    sessionTtlMs: 0,
    outputs: {
      get: (id) => byId.get(id) ?? null,
      has: (id) => byId.has(id),
      touch() {},
      familyOf: (output) => [output],
      expiredBefore: () => [...byId.keys()],
      values: () => byId.values()
    },
    timelines: { forgetUnused() {} },
    sourceFiles: { forgetUnused() {}, get() {} },
    keyframeTables: { forgetUnused() {} },
    machineBudget: { revise: async () => {}, segmentBytes: () => 0 },
    returns: { describe: () => null },
    segmentStore: { addresses: () => [], inventory: () => [] },
    viewerSegmentsOn: () => []
  });
  const disposed = [];
  lifecycle.disposeSession = async (id) => {
    disposed.push(id);
    byId.delete(id);
  };
  return { lifecycle, disposed };
}

for (const [how, end] of [
  ["its request is cancelled", (assignments) => assignments.requestCancelled("r1")],
  ["the viewer of that request seeks", (assignments) => assignments.forgetGiven()]
]) test(`an output an assignment holds is kept when its last viewer leaves, and by the idle expiry until ${how} (AC 3.2)`, async () => {
  const viewers = new Viewers();
  const output = { id: OUTPUT_ID, outputKey: "key-held" };
  const elsewhere = { id: OTHER_ID, outputKey: "key-elsewhere" };
  viewers.of(output, "viewer-a");
  // Viewer B moved to another output a moment ago; a request of theirs made
  // against this one may still be repeated.
  viewers.of(elsewhere, "viewer-b");
  noteGivenOutput(viewers, "viewer-b", "picture-a", 720, 5, output.outputKey, "r1");
  const { lifecycle, disposed } = lifecycleOver({ viewers, outputs: [output] });

  await lifecycle.releaseSessionConsumer(OUTPUT_ID, "viewer-a", "test");
  assert.deepEqual(disposed, [], "nobody watches it, but an assignment still holds it");

  await lifecycle.cleanupExpired();
  assert.deepEqual(disposed, [], "the idle expiry asks the same assignments");

  end(viewers.get("viewer-b").assignments);
  await lifecycle.cleanupExpired();
  assert.deepEqual(disposed, [OUTPUT_ID], "nothing holds it any more, and it goes");
});

test("a paused viewer protects its output from idle expiry", async () => {
  // A pause is not a departure, regardless of time since the last file read.
  const viewers = new Viewers();
  const output = { id: OUTPUT_ID, outputKey: "key-paused" };
  viewers.of(output, "viewer-paused");
  const { lifecycle, disposed } = lifecycleOver({ viewers, outputs: [output] });

  await lifecycle.cleanupExpired();

  assert.deepEqual(disposed, []);
});

test("a response already begun holds its output across a change of choice and the viewer leaving that output", () => {
  // Roadmap item 97, step 11: the viewer was given 720p at 2800 and is being
  // moved to 1400. The piece of 2800 already going out must finish, and its
  // output must not be taken away under it — even once the viewer has left it.
  const viewers = new Viewers();
  const at2800 = { id: OUTPUT_ID, outputKey: "key-720-2800" };
  const at1400 = { id: OTHER_ID, outputKey: "key-720-1400" };
  viewers.of(at2800, "viewer-a");
  viewers.of(at1400, "viewer-a");
  chooseOutput(viewers, "viewer-a", 720, at2800.outputKey);
  const release = holdForResponse(viewers, "viewer-a", at2800.outputKey);

  chooseOutput(viewers, "viewer-a", 720, at1400.outputKey);
  viewers.leaves(at2800, "viewer-a");

  assert.equal(viewers.forOutput(at2800).size, 0, "nobody is watching it any more");
  assert.equal(viewers.stillNeeded(at2800), true, "but the response being sent from it holds it");
  release();
  assert.equal(viewers.stillNeeded(at2800), false, "and once it is finished, nothing does");
});

test("the step route answers what the rule decided: unavailable, lost, or the stored piece", async () => {
  const viewerRequests = {
    holdResponseForKey: () => () => {}
  };
  const route = async (resolved, serving = {}) => {
    const { reply, sent } = recordingReply();
    await handleTranscodeVariantFileGet(
      requestOf({ sessionId: OUTPUT_ID, height: "720", fileName: "segment-00005.mp4" }, { consumer: "viewer-a" }),
      reply,
      { renditions: { resolveVariantFile: async () => resolved }, serving, viewerRequests }
    );
    return sent;
  };

  const unavailable = await route({ sessionId: null, unavailable: { reason: "no limit fits", figures: { verdict: "does not fit" } } });
  assert.equal(unavailable.code, 409);
  assert.equal(unavailable.body.type, typeOf("output-unavailable"));
  assert.equal(unavailable.body.figures.verdict, "does not fit", "the figures travel to the page");

  const lost = await route({ sessionId: null, lost: { reason: "the output that answered it has gone" } });
  assert.equal(lost.code, 409);
  assert.equal(lost.body.type, typeOf("assignment-lost"), "not a retry: the same request would be answered the same way");

  const stored = await route(
    { sessionId: null, recover: { key: "gone-key", likeId: OUTPUT_ID } },
    { storedPieceOf: async () => ({ kind: "file", stream: "stored-bytes", contentType: "video/mp4", isPlaylist: false }) }
  );
  assert.equal(stored.body, "stored-bytes", "the very piece that was given");
  assert.equal(stored.headers["content-type"], "video/mp4");

  const vanished = await route(
    { sessionId: null, recover: { key: "gone-key", likeId: OUTPUT_ID } },
    { storedPieceOf: async () => null }
  );
  assert.equal(vanished.body.type, typeOf("assignment-lost"), "a stored piece that went meanwhile is a lost address");
});

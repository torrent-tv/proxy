/**
 * @file A page and a proxy with everything between them real: the data channel handler, `ViewerStores`, `ViewerRequests`,
 * `Assignments`, the file and progress routes on the proxy's own server at 127.0.0.1 (torrent-tv/meta#574, AC 3.2). Fakes: the
 * data channels, the encoders (none is planned or started) and the source. No torrent, no worker, no sleep.
 *
 * What `server.js` and `bin/cli.js` join is joined here in the same way, as neither can run in a check.
 */

import { randomUUID } from "node:crypto";
import { writeFileSync } from "node:fs";
import path from "node:path";

import Fastify from "fastify";

import { createReader, createWriter } from "../../../contract/replica.js";
import { handleApiTranscodeSessionsProgressGet } from "../../../routes/api/transcode-sessions/progress/get.js";
import { handleTranscodeAudioFileGet } from "../../../routes/transcode/audio-file/get.js";
import { handleTranscodeSessionFileGet } from "../../../routes/transcode/session-file/get.js";
import { handleTranscodeVariantFileGet } from "../../../routes/transcode/variant-file/get.js";
import { fmp4Format } from "../../../services/encode/segment-formats/fmp4.js";
import { requestIdOf } from "../../../services/server/transcode-session-files.js";
import { createDataChannelHandler } from "../../../services/transport/data-channel-handler.js";
import { logger } from "../../../utils/logger.js";
import { roomFor } from "../helpers/body-room.js";
import { eventOf } from "../helpers/contract-events.js";
import { managerWithOwnStore } from "../helpers/manager.js";
import { NO_MATERIAL } from "../helpers/no-material.js";
import { outputOn } from "../helpers/output.js";
import { untilWatchIsLive } from "../helpers/store-watch.js";
import { settle, until } from "../helpers/wait.js";
import { createWire, FakeDataChannel, openPage } from "./viewer-page.js";

export const PICTURE_ID = "2222222233334444";
export const FILE = { sourceKey: "torrent:abc", fileIndex: 0 };
/** Segments of 100 s, so that a place names its segment: 900 s is in #9. */
export const SEGMENT_SECONDS = 100;
const SEGMENTS = 40;

/**
 * @param {import("node:test").TestContext} t
 * @param {{ planned?: () => void, routes?: Record<string, (req: object, reply: object) => Promise<unknown>>, parts?: object,
 *   material?: object, ports?: object }} [options] - `planned`: called each time a plan of the encoders is asked for. `routes`: more
 *   routes of the proxy's server, by address. `parts`: options of the manager over those of the scene. `material`: with it the
 *   files have their real stores, made with these options. `ports`: more ports of the intents.
 */
export async function intentsScene(t, { planned = () => {}, routes = {}, parts = {}, material = null, ports = {} } = {}) {
  // Loaded in the check itself, so that a check fails for a missing part and the file does not.
  const { createViewerStores } = await import("../../../services/viewer/ViewerStores.js");
  const { createViewerIntents } = await import("../../../services/server/viewer-intents.js");
  const createMaterialStores = material && (await import("../../../services/viewer/MaterialStores.js")).createMaterialStores;
  const { SourceFile } = await import("../../../services/media/SourceFile.js");
  const { Timeline } = await import("../../../services/encode/output/Timeline.js");
  const lines = [];
  for (const level of ["info", "warn", "error"]) t.mock.method(logger, level, (line) => { lines.push(String(line)); });
  const wire = createWire();
  let handler, stores;
  const { manager, cleanup } = managerWithOwnStore({ planless: true, isRequestOpen: (id) => handler.isRequestOpen(id),
    advise: (viewerId, advice) => stores.advise(viewerId, advice), ...parts });
  for (const plan of ["planEncodersNow", "planEncodersSoon"]) manager.encodeRuns[plan] = () => { planned(); };
  const app = Fastify();
  const { serving, viewerRequests, renditions } = manager;
  /** The requests whose requester has hung up, and those that their route is done with; the progress is not among them. */
  const hungUp = new Set(), over = new Set();
  const watched = (route) => async (req, reply) => {
    reply.raw.once("close", () => { if (!reply.raw.writableEnded) hungUp.add(requestIdOf(req)); });
    try {
      return await route(req, reply, { renditions, serving, viewerRequests });
    } finally {
      over.add(requestIdOf(req));
    }
  };
  app.get("/transcode/:sessionId/:fileName", watched(handleTranscodeSessionFileGet));
  app.get("/transcode/:sessionId/v/:height/:fileName", watched(handleTranscodeVariantFileGet));
  app.get("/transcode/:sessionId/a/:trackIndex/:fileName", watched(handleTranscodeAudioFileGet));
  app.get("/api/transcode-sessions/:sessionId/progress", (req, reply) => handleApiTranscodeSessionsProgressGet(req, reply, { viewerRequests }));
  for (const [address, route] of Object.entries(routes)) app.all(address, watched(route));
  await app.listen({ port: 0, host: "127.0.0.1" });

  const intents = createViewerIntents({
    outputs: manager.outputs, viewers: manager.viewers, renditions, quality: manager.quality, viewerRequests,
    planSoon: () => manager.encodeRuns.planEncodersSoon(),
    segmentAt: (_output, seconds) => Math.floor(seconds / SEGMENT_SECONDS),
    invalidateWaits: (output) => serving.invalidateWaits(output),
    ...ports
  });
  const log = (line) => { lines.push(line); };
  /** What was done with the stores the proxy writes, in its order: `[what, type, id, connection or fact, value]`. */
  const written = [];
  const writerOf = (options) => {
    const writer = createWriter(options), { type } = options;
    const noted = (what, act) => (...said) => { written.push([what, type, writer.id, ...said]); return act(...said); };
    return Object.assign(Object.create(writer), { set: noted("set", writer.set), attach: noted("attach", writer.attach), detach: noted("detach", writer.detach) });
  };
  const materials = createMaterialStores?.({ createWriter: writerOf, log, now: () => Date.now(),
    onNamed: (file) => stores.materialChanged(file), ...material });
  stores = createViewerStores({ createReader, createWriter: writerOf, log, now: () => Date.now(), intents, material: materials ?? NO_MATERIAL,
    sessionsOf: (viewerId) => viewerRequests.sessionsOf(viewerId) });
  manager.viewerChanges.on("change", () => stores.sessionsChanged?.());
  /** The channels of each peer connection. */
  const peers = new Map();
  /** Who was named on a connection, and who was let go of. */
  const present = [], gone = [];
  handler = createDataChannelHandler({
    proxyPort: app.server.address().port,
    proxyId: "p1",
    logger,
    getTransportSnapshot: () => ({ bytesSent: 0, bytesReceived: 0 }),
    bodyRoom: roomFor(),
    onViewerPresent: (viewerId) => {
      present.push(viewerId);
      manager.viewers.present(viewerId);
    },
    onViewerGone: (viewerId, because) => {
      gone.push(viewerId);
      stores.viewerHasGone(viewerId);
      void manager.lifecycle.viewerHasGone(viewerId, because);
    },
    onStoreEvent: (connection, event) => stores.receive(connection, event),
    onStoreClosed: (connection) => stores.disconnected(connection),
    onRequestCancelled: (viewerId, requestId) => manager.viewers.get(viewerId)?.assignments.requestCancelled(requestId),
    onLinkSample: (viewerId, sample) => intents.linkSample(viewerId, sample),
    closeConnection: (sessionId) => { for (const channel of peers.get(sessionId) ?? []) channel.close(); }
  });

  /** A channel of a peer connection of its own, or of the one named; `channel`: one the check has made. */
  function open(label = "proxy", peer = randomUUID(), channel = new FakeDataChannel(label)) {
    peers.set(peer, [...(peers.get(peer) ?? []), channel]);
    handler.handleChannel(peer, channel);
    return channel;
  }

  /** The page reaches the proxy over a channel: its store and the proxy's meet there. Ended by closing the channel. */
  function join(page, channel = open()) {
    const line = page.connect((text) => wire.carry(() => { if (channel.isOpen()) channel.message(text); }));
    channel.heardBy((text) => wire.carry(() => line.take(text)));
    // A long event of a file's store: the bytes of its frames, joined, are its text (OpenSpec change `framed-store-events`).
    let framed = [];
    channel.framesHeardBy((frame) => {
      if (!(frame[0] & 2)) return;
      framed.push(frame.subarray(2 + frame[1]));
      if (!(frame[0] & 1)) return;
      const text = Buffer.concat(framed).toString("utf8");
      framed = [];
      wire.carry(() => line.take(text, { framed: true }));
    });
    const { closed } = channel;
    channel.closed = () => { line.end(); closed(); };
    return channel;
  }

  t.after(async () => {
    for (const channel of [...peers.values()].flat()) channel.close();
    await wire.quiet();
    app.server.closeAllConnections();
    await app.close();
    await manager.lifecycle.disposeAll();
    cleanup();
  });

  const film = new SourceFile({ ...FILE, name: "video.mkv" }).learn({ durationSeconds: SEGMENTS * SEGMENT_SECONDS });
  return {
    manager, handler, stores, materials, written, lines, present, gone, open, join,
    /** Everything said has arrived and been answered. */
    quiet: () => wire.quiet(),
    page: (viewerId, options) => openPage(viewerId, options),
    /**
     * A page that has said which file it is in, on a connection, answered. Its channel is `channel`.
     *
     * @param {string} [viewerId]
     * @param {Record<string, unknown>} [facts] - What else it says, or another file.
     */
    async opens(viewerId, facts = {}) {
      const page = openPage(viewerId);
      page.say({ file: FILE, ...facts });
      const channel = join(page);
      await wire.quiet();
      return Object.assign(page, { channel });
    },
    /** Another connection names the viewer and carries nothing of their page: it keeps them here while the page is away. */
    keeps(page) { open().message(JSON.stringify(eventOf("link.ping", page.source))); },
    /** The lines that begin so. */
    said: (start) => lines.filter((line) => line.startsWith(start)),

    /** An output of the film, with the viewers named on it. */
    output({ id = PICTURE_ID, viewers = [], ...overrides } = {}) {
      const output = outputOn(manager, { id, key: `scene-${id}`, file: film, segmentCount: SEGMENTS,
        timeline: new Timeline({ boundaries: Array.from({ length: SEGMENTS + 1 }, (_, index) => index * SEGMENT_SECONDS), cutGrid: "uniform" }),
        ...overrides });
      for (const viewerId of viewers) manager.viewers.of(output, viewerId);
      return output;
    },
    /** The encoder of an output has closed a segment. */
    async makes(output, segment) {
      await untilWatchIsLive(manager.segmentStore, output.outputKey, output.dirPath);
      writeFileSync(path.join(output.dirPath, fmp4Format.segmentFileName(segment)), Buffer.alloc(256, segment));
      await until(() => manager.segmentStore.isClosed(output.outputKey, segment), `segment ${segment} to be closed`);
    },

    /** A transfer of the page has ended, and it says what the link carried. */
    samples(page, channel, sample) { channel.message(JSON.stringify(eventOf("link.sample", page.source, sample))); },

    /** The page asks for something; the answer is read from the channel. @returns {string} The request's id. */
    asks(page, channel, requestPath, query = `consumer=${page.viewerId}`) {
      const event = eventOf("http.request", page.source, { method: "GET", path: requestPath, query, headers: {}, bodyBytes: 0 });
      channel.message(JSON.stringify(event));
      return event.id;
    },
    /** The same with a body, which follows in one frame. @returns {string} The request's id. */
    posts(page, channel, requestPath, said) {
      const body = Buffer.from(JSON.stringify(said));
      const event = eventOf("http.request", page.source, { method: "POST", path: requestPath, query: "",
        headers: { "content-type": "application/json" }, bodyBytes: body.length });
      channel.message(JSON.stringify(event));
      channel.message(Buffer.concat([Buffer.from([1, event.id.length]), Buffer.from(event.id), body]));
      return event.id;
    },
    asksSegment(page, channel, output, segment) {
      return this.asks(page, channel, `/transcode/${output.id}/${fmp4Format.segmentFileName(segment)}`);
    },
    cancels(page, channel, requestId) {
      channel.message(JSON.stringify(eventOf("http.cancel", page.source, {}, { causationid: requestId })));
    },
    answer: (channel, requestId) => until(() => channel.answerTo(requestId)?.ended, `the whole answer to ${requestId}`)
      .then(() => channel.answerTo(requestId)),
    /** The proxy's server knows that who asked is gone. */
    hangsUp: (requestId) => until(() => hungUp.has(requestId), `the server to hear that ${requestId} is gone`),
    /** The route is done with the request. */
    isOver: (requestId) => over.has(requestId),
    /** The request is held: the proxy has looked at it, found no file and waits. */
    async held(channel, output, requestId, howMany = 1) {
      await until(() => manager.segmentStore.waitingFor(output.outputKey) >= howMany, `the request ${requestId} to be held`);
      await settle(3);
    }
  };
}

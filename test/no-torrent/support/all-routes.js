/**
 * @file Every route of the proxy over stand-ins, each with a request it refuses. `server.js` is not started by a check:
 * its routes are named here again, and `http-problem-answers.test.js` compares the two lists.
 */

import Fastify from "fastify";

import { handleApiClientLogsPost } from "../../../routes/api/client-logs/post.js";
import { handleApiDeliverySinkGet } from "../../../routes/api/delivery-sink/get.js";
import { handleApiLinkProbeGet } from "../../../routes/api/link-probe/get.js";
import { handleApiPlaybackPlanAudioTracksPost } from "../../../routes/api/playback-plan/audio-tracks/post.js";
import { handleApiPlaybackPlanPost } from "../../../routes/api/playback-plan/post.js";
import { handleApiSourceContainerMetadataGet } from "../../../routes/api/sources/container-metadata/get.js";
import { handleApiSourceCoverGet } from "../../../routes/api/sources/cover/get.js";
import { handleApiSourceFilesGet } from "../../../routes/api/sources/files/get.js";
import { handleApiSourceFingerprintGet } from "../../../routes/api/sources/fingerprint/get.js";
import { handleApiSourcesPost } from "../../../routes/api/sources/post.js";
import { handleApiSourceStatsGet } from "../../../routes/api/sources/stats/get.js";
import { handleApiSourceWarmPost } from "../../../routes/api/sources/warm/post.js";
import { handleApiSubtitlesGet } from "../../../routes/api/subtitles/get.js";
import { handleApiTranscodeSessionFragmentFarPost } from "../../../routes/api/transcode-sessions/fragment-far/post.js";
import { handleApiTranscodeSessionsPost } from "../../../routes/api/transcode-sessions/post.js";
import { handleApiTranscodeSessionsProgressGet } from "../../../routes/api/transcode-sessions/progress/get.js";
import { handleApiTranscodeSessionReleasePost } from "../../../routes/api/transcode-sessions/release/post.js";
import { handleEncodeInputGet } from "../../../routes/encode-input/get.js";
import { handleHealthGet } from "../../../routes/health/get.js";
import { handleHealthzGet } from "../../../routes/healthz/get.js";
import { handleMediaGet } from "../../../routes/media/get.js";
import { handleStreamGet } from "../../../routes/stream/get.js";
import { handleTranscodeAudioFileGet } from "../../../routes/transcode/audio-file/get.js";
import { handleTranscodeAudioWarmGet } from "../../../routes/transcode/audio-warm/get.js";
import { handleTranscodeSessionFileGet } from "../../../routes/transcode/session-file/get.js";
import { handleTranscodeVariantFileGet } from "../../../routes/transcode/variant-file/get.js";
import { handleTranscodeVariantWarmGet } from "../../../routes/transcode/variant-warm/get.js";
import { BodyRoom } from "../../../services/transport/body-room.js";
import { createSourceRegistry } from "../../../store/source-registry.js";
import { logger } from "../../../utils/logger.js";
import { answersProblems } from "../helpers/problem-answers.js";

const FILE = "/api/sources/:sourceKey/files/:fileIndex";

/** Each route: method, path, handler, a request it refuses (address, body) and the status of the refusal. */
export const ROUTES = [
  ["GET", "/health", handleHealthGet, "/health", 503],
  ["GET", "/healthz", handleHealthzGet, "/healthz", 503],
  ["GET", "/media", handleMediaGet, "/media", 400],
  ["GET", "/api/delivery-sink", handleApiDeliverySinkGet, "/api/delivery-sink", 404],
  ["GET", "/api/link-probe", handleApiLinkProbeGet, "/api/link-probe?bytes=none", 400],
  ["POST", "/api/sources", handleApiSourcesPost, "/api/sources", 400],
  ["GET", "/api/sources/:sourceKey/stats", handleApiSourceStatsGet, "/api/sources/gone/stats", 404],
  ["GET", "/api/sources/:sourceKey/files", handleApiSourceFilesGet, "/api/sources/gone/files", 404],
  ["GET", `${FILE}/fingerprint`, handleApiSourceFingerprintGet, "/api/sources/gone/files/-1/fingerprint", 400],
  ["GET", `${FILE}/container-metadata`, handleApiSourceContainerMetadataGet, "/api/sources/gone/files/-1/container-metadata", 400],
  ["GET", `${FILE}/cover`, handleApiSourceCoverGet, "/api/sources/gone/files/-1/cover", 400],
  ["POST", "/api/sources/:sourceKey/warm", handleApiSourceWarmPost, "/api/sources/gone/warm", 404],
  // The route takes any object; what it refuses is a body that is no JSON.
  ["POST", "/api/client-logs", handleApiClientLogsPost, "/api/client-logs", 400, "{"],
  ["POST", "/api/playback-plan", handleApiPlaybackPlanPost, "/api/playback-plan", 400],
  ["POST", "/api/playback-plan/audio-tracks", handleApiPlaybackPlanAudioTracksPost, "/api/playback-plan/audio-tracks", 400],
  ["GET", "/api/subtitles", handleApiSubtitlesGet, "/api/subtitles", 400],
  ["GET", "/encode-input/:token/:fileIndex", handleEncodeInputGet, "/encode-input/x/y", 400],
  ["GET", "/stream", handleStreamGet, "/stream", 400],
  ["POST", "/api/transcode-sessions", handleApiTranscodeSessionsPost, "/api/transcode-sessions", 400],
  ["POST", "/api/transcode-sessions/:sessionId/release", handleApiTranscodeSessionReleasePost, "/api/transcode-sessions/s/release", 400],
  ["GET", "/api/transcode-sessions/:sessionId/progress", handleApiTranscodeSessionsProgressGet, "/api/transcode-sessions/s/progress", 404],
  ["POST", "/api/transcode-sessions/:sessionId/fragment-far", handleApiTranscodeSessionFragmentFarPost, "/api/transcode-sessions/s/fragment-far", 400],
  ["GET", "/transcode/:sessionId/:fileName", handleTranscodeSessionFileGet, "/transcode/s/index.m3u8", 404],
  ["GET", "/transcode/:sessionId/v/:height/warm", handleTranscodeVariantWarmGet, "/transcode/s/v/none/warm", 400],
  ["GET", "/transcode/:sessionId/a/:track/warm", handleTranscodeAudioWarmGet, "/transcode/s/a/none/warm", 400],
  ["GET", "/transcode/:sessionId/a/:trackIndex/:fileName", handleTranscodeAudioFileGet, "/transcode/s/a/1/index.m3u8", 404],
  ["GET", "/transcode/:sessionId/v/:height/:fileName", handleTranscodeVariantFileGet, "/transcode/s/v/720/index.m3u8", 404]
].map(([method, path, handler, url, status, payload = method === "POST" ? "{}" : undefined]) =>
  ({ method, path, handler, status, request: { method, url, payload, headers: payload && { "content-type": "application/json" } } }));

// Fixed inputs isolate host and V8 memory observations while retaining real admission.
const OBSERVED_BYTES = 64 * 1024 * 1024;

/** What the handlers are given: no source, no torrent, no session. */
const nothingHeld = () => ({
  version: "0.0.0",
  getHealthReason: () => "the torrent worker has stopped",
  sourceRegistry: createSourceRegistry(200, { bodyRoom: new BodyRoom({
    freeBytes: () => OBSERVED_BYTES, heapBytes: () => OBSERVED_BYTES, logger
  }) }),
  // Existing broad pool stub, unchanged by A02; not certified as the smallest necessary.
  // Default production wiring starts a worker; this fixture starts none. A narrower
  // candidate would need exact parity across the stats, files/subtitles, and warm consumers.
  // The stub preserves refusals and registered stats pending without a torrent or worker.
  torrentPool: { knownTorrent: () => null, wholeFiles: new Map() },
  viewers: {},
  playbackPlanner: {},
  inputOf: () => null,
  lifecycle: {},
  clientLogs: null,
  renditions: { resolveVariantFile: async () => ({}), resolveAudioRenditionFile: async () => ({}) },
  serving: {
    subscribeFileChange: () => ({ changed: new Promise(() => {}), release() {} }),
    getFileStream: async () => ({ kind: "not-found" }),
    noteHeld() {},
    noteReleased() {}
  },
  viewerRequests: { getSessionProgress: async () => null, noteAnsweredDirectly() {}, viewerPositionOf: () => 0 }
});

/**
 * An app with every route of the proxy, answering errors as the proxy's own does.
 *
 * @param {import("node:test").TestContext} t
 * @param {object} [held] - What replaces a stand-in.
 * @returns {Promise<import("fastify").FastifyInstance>}
 */
export async function appOfAllRoutes(t, held = {}) {
  const deps = { ...nothingHeld(), ...held };
  const { answerFrameworkError } = await import("../../../services/server/http-responses.js");
  const app = Fastify(answerFrameworkError ? { frameworkErrors: answerFrameworkError } : {});
  t.after(() => app.close());
  await answersProblems(app);
  for (const { method, path, handler } of ROUTES) {
    app.route({ method, url: path, handler: async (request, reply) => handler(request, reply, deps) });
  }
  return app;
}

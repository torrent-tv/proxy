import {
  consumerOf,
  requestIdOf,
  serveSessionFile
} from "../../../services/server/transcode-session-files.js";

/**
 * Serve HLS playlist and segment files from an active transcode session.
 *
 * A file not yet produced is held, with no deadline: until it can be served,
 * its production has failed, the segment is in nobody's zone of the map, or the
 * requester closes the connection (`waitForSessionFile`).
 *
 * GET /transcode/:sessionId/:fileName
 *
 * @param {import("fastify").FastifyRequest} req
 * @param {import("fastify").FastifyReply} reply
 * @param {{ serving: object, viewerRequests: object }} deps
 * @returns {Promise<void>}
 */
export async function handleTranscodeSessionFileGet(req, reply, { serving, viewerRequests }) {
  const sessionId = typeof req.params.sessionId === "string" ? req.params.sessionId : "";
  const fileName = typeof req.params.fileName === "string" ? req.params.fileName : "";
  // This route names its output outright, so the answer is recorded rather
  // than chosen — under the height the output is named after, which is where
  // the step route answers with the picture itself.
  viewerRequests.noteAnsweredDirectly(sessionId, consumerOf(req), fileName, requestIdOf(req));
  return serveSessionFile(req, reply, { serving, viewerRequests, sessionId, fileName });
}

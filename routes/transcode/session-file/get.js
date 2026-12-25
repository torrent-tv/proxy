import {
  consumerOf,
  refusedAsStale,
  serveSessionFile,
  statedGenerationOf
} from "../../../services/server/transcode-session-files.js";

/**
 * Serve HLS playlist and segment files from an active transcode session.
 *
 * A file not yet produced is held, with no deadline: until it can be served,
 * its production has failed, the request is obsolete (a seek has left it behind), or the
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
  if (refusedAsStale(req, reply, viewerRequests, fileName)) {
    return reply;
  }
  // This route names its output outright, so the answer is recorded rather
  // than chosen — under the height the output is named after, which is where
  // the step route answers with the picture itself.
  viewerRequests.noteAnsweredDirectly(
    sessionId,
    consumerOf(req),
    statedGenerationOf(req),
    fileName
  );
  return serveSessionFile(req, reply, { serving, viewerRequests, sessionId, fileName });
}

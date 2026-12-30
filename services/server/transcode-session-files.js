import { deliveryForRequest } from "../../utils/delivery-observation.js";
import { logger } from "../../utils/logger.js";
import { replyProblem } from "./http-responses.js";
/**
 * Which viewer is asking, or an empty string where the transport names nobody.
 *
 * @param {import("fastify").FastifyRequest} req
 * @returns {string}
 */
export function consumerOf(req) {
  return typeof req.query?.consumer === "string" ? req.query.consumer : "";
}

/**
 * The id the data channel gave this request, or an empty string for one that
 * came without it (plain HTTP on the host). A cancellation of the page names the
 * request by it (`services/transport/data-channel-handler.js`).
 *
 * @param {import("fastify").FastifyRequest} req
 * @returns {string}
 */
export function requestIdOf(req) {
  const id = req.headers?.["x-ttv-forwarded-request-id"];
  return typeof id === "string" ? id : "";
}

/**
 * Serve one playlist or segment from a named session.
 *
 * Split from the route above because the variant route
 * (`/transcode/:sessionId/v/:height/:fileName`) serves the same files from
 * another session of the same family, and must hold, log and answer them
 * identically — a switch of quality must not go through a different code path
 * from the stream it switches away from.
 *
 * @param {import("fastify").FastifyRequest} req
 * @param {import("fastify").FastifyReply} reply
 * @param {{ serving: object, viewerRequests: object, sessionId: string, fileName: string, seekId?: string | null, stillGiven?: () => boolean }} params
 *   `seekId`: the seek the viewer had when the request came. A route that
 *   resolves the output first reads it before that (`seekIdOf`).
 *   `stillGiven`: whether the address is still given to this session; when it
 *   stops being, nothing is answered and "reassigned" is returned for the
 *   caller to resolve the address again.
 * @returns {Promise<void | "reassigned">}
 */
export async function serveSessionFile(req, reply, { serving, viewerRequests, sessionId, fileName,
  seekId = serving.seekIdOf?.(consumerOf(req)) ?? null, stillGiven = null }) {
  // Which viewer is asking: whose presence the request is evidence of, and whose
  // player waits for the segment while it is held. Absent on a plain HTTP
  // transport, where no loader of ours builds the URL; such a request says
  // nothing about anybody.
  const consumerId = consumerOf(req);
  // Hold the output-key lifetime that this request entered. Disposal followed
  // by reopening the same key must not let its old completion write into the
  // new output's measurements.
  const waitIdentity = typeof serving.waitIdentity === "function"
    ? serving.waitIdentity(sessionId)
    : undefined;
  // Readiness or a terminal state ends the wait. A caller leaving cancels it;
  // elapsed time is not evidence that media preparation failed.
  const holdStartedAt = Date.now();
  let clientAborted = false;
  let onClientAbort = () => {};
  const clientGone = new Promise((resolve) => {
    onClientAbort = () => {
      clientAborted = true;
      resolve();
    };
  });
  const onResponseClose = () => { if (!reply.raw?.writableEnded) onClientAbort(); };
  req.raw.on("aborted", onClientAbort);
  reply.raw?.on("close", onResponseClose);
  // They may have gone while the output was being resolved: neither event comes again.
  if (req.raw.aborted || reply.raw?.destroyed) onClientAbort();

  let result;
  try {
    result = await waitForSessionFile(serving, sessionId, fileName, {
      until: clientGone,
      consumerId,
      seekId,
      stillGiven,
      ...(deliveryForRequest(req) ? { delivery: deliveryForRequest(req) } : {})
    });
  } finally {
    req.raw.off("aborted", onClientAbort);
    reply.raw?.off("close", onResponseClose);
  }
  const heldMs = Date.now() - holdStartedAt;
  if (!clientAborted && result.kind === "reassigned") {
    logger.info(`[hold] ${fileName} given to another output after ${heldMs}ms; asked again there`);
    return "reassigned";
  }
  if (clientAborted || result.kind === "cancelled") {
    logger.info(`[hold] request=${req.id ?? "unknown"} ${fileName} cancelled after ${heldMs}ms`);
    result.stream?.destroy?.();
    return;
  }
  if (result.isPlaylist !== true) {
    const outcome = clientAborted
      ? "client-aborted"
      : result.kind === "ok" ? "served" : result.kind;
    // AGAINST THE RANK THE MAP GAVE IT. A wait is the only thing that says
    // whether the prioritisation is being used well, and this is the one place
    // in the proxy where a viewer is measurably waiting for a named segment.
    // Recorded even when the segment was served at once: a run of short waits
    // at the top rank is what "the urgent zone is being served first" looks
    // like, and without them the table would hold only the failures.
    const ranked = result.ranked ?? null;
    if (ranked) {
      serving.noteWait?.(ranked, heldMs, waitIdentity);
    }
    logger.info(
      `[hold] ${fileName} ${outcome} after ${heldMs}ms` +
      (ranked ? ` (the map wants it ${serving.waitBandOf?.(ranked.rank, ranked.topRank) ?? "later"}, ` +
        `rank ${ranked.rank} of ${ranked.topRank})` : "")
    );
  }

  if (result.kind === "not-found") {
    return replyProblem(reply, 404, { detail: "Transcode session file was not found." });
  }
  if (result.kind === "superseded") {
    // The segment is in nobody's zone of the map (`SegmentServing`,
    // `#holdForProduction`): nothing is going to make it, so the request is
    // answered at once and is not to be repeated. A seek does not end a held
    // request; the page cancels it itself.
    //
    // Named in the log with where the viewer is, because a refusal that says
    // neither the segment nor the place cannot be explained afterwards
    // (measured 2026-08-18: a freeze that took a day).
    logger.info(
      `[hold] ${fileName} refused: the viewer is at ` +
      `${viewerRequests.viewerPositionOf(sessionId, consumerId).toFixed(1)}s and the segment is in nobody's zone`
    );
    return replyProblem(reply, 409, { detail: "Nobody is watching this part.", reason: "request-obsolete", canRetry: false });
  }
  if (result.kind === "failed") {
    return replyProblem(reply, 500, { detail: result.message, canRetry: false });
  }

  if (result.isPlaylist) {
    reply.header("Cache-Control", "no-store");
  } else {
    reply.header("Cache-Control", "public, max-age=60");
    holdWhileSending(reply, result.stream, viewerRequests.holdResponse(sessionId, consumerId));
  }
  reply.header("Content-Type", result.contentType);
  return reply.send(result.stream);
}

/**
 * Keep the output this response comes from held until the response is over.
 *
 * Over means any of `finish`, `close` or `error` of the response, or `error`
 * of the stream being sent — whichever comes first, and usually more than one
 * of them comes: a response that finishes also closes. `release` is safe to
 * call any number of times, which is what makes listening to all of them
 * correct rather than a leak or a double release.
 *
 * A response already over before it began (the requester went during the
 * hold) is released at once: none of its events will fire again.
 *
 * @param {import("fastify").FastifyReply} reply
 * @param {import("node:stream").Readable | undefined} stream
 * @param {() => void} release
 * @returns {void}
 */
function holdWhileSending(reply, stream, release) {
  const response = reply.raw;
  if (!response || response.destroyed || response.writableEnded) {
    release();
    return;
  }
  response.once("finish", release);
  response.once("close", release);
  response.once("error", release);
  stream?.once?.("error", release);
}

/**
 * Wait for a file on behalf of a warm-up: the page prepares an output its
 * player has not been told of, so the wait says nothing about what the player
 * needs.
 *
 * @param {import("fastify").FastifyRequest} req
 * @param {import("fastify").FastifyReply} reply
 * @param {object} serving - `services/server/SegmentServing.js`
 * @param {string} sessionId
 * @param {string} fileName
 * @param {string} consumerId
 * @param {() => string | null} nameNow - The file the warm-up waits for, asked at each look: it moves with the
 *   viewer's place. Null keeps the name of the look before.
 * @returns {ReturnType<typeof waitForSessionFile>}
 */
export async function waitForRequestedFile(req, reply, serving, sessionId, fileName, consumerId, nameNow) {
  let cancel;
  const until = new Promise(resolve => { cancel = resolve; });
  let gone = false;
  const aborted = () => { gone = true; cancel(); };
  const closed = () => { if (!reply.raw?.writableEnded) aborted(); };
  req.raw?.on?.("aborted", aborted);
  reply.raw?.on?.("close", closed);
  if (req.raw?.aborted || reply.raw?.destroyed) aborted();
  try {
    const result = await waitForSessionFile(serving, sessionId, fileName, { until, consumerId, warmUp: true, nameNow });
    if (gone) {
      result.stream?.destroy?.();
      return { kind: "cancelled" };
    }
    return result;
  } finally {
    req.raw?.off?.("aborted", aborted);
    reply.raw?.off?.("close", closed);
  }
}

/**
 * Ask `serving.getFileStream()` again each time the file may have become
 * available — a segment's publication, or a waited-on invalidation — until it
 * is, the session fails, the segment is in nobody's zone, or the requester goes.
 *
 * While a player's request is held, its viewer keeps the segment it waits for
 * (`SegmentServing.noteHeld`); every way out of here ends that, an error
 * included.
 *
 * @param {object} serving - `services/server/SegmentServing.js`
 * @param {string} sessionId
 * @param {string} fileName
 * @param {object} [hold]
 * @param {Promise<void>} [hold.until] - Settles when the requester has gone.
 * @param {string} [hold.consumerId] - Which viewer is asking, where the
 *   transport carries it.
 * @param {string | null} [hold.seekId] - The seek the viewer had when the request came.
 * @param {() => boolean} [hold.stillGiven] - Whether the address is still given to this session.
 * @param {boolean} [hold.warmUp] - Not a request of the player's: nothing is kept in the viewer.
 * @param {(() => string | null) | null} [hold.nameNow] - The file waited for, asked at each look; `fileName` while it
 *   has none. A request of the player names one file.
 * @returns {Promise<Awaited<ReturnType<import("./SegmentServing.js").SegmentServing["getFileStream"]>>>}
 */
export async function waitForSessionFile(serving, sessionId, fileName, { until = null, consumerId = "",
  seekId = serving.seekIdOf?.(consumerId) ?? null, stillGiven = null, warmUp = false, nameNow = null, delivery } = {}) {
  // A request made for a place the viewer has left since ranks nothing, which its seek says.
  const request = { sessionId, fileName, consumerId, seekId };
  let kept = false;
  const held = () => {
    if (warmUp || !consumerId) return;
    kept = true;
    serving.noteHeld(request);
  };
  try {
    return await holdUntilAnswered(serving, request, { until, stillGiven, held, nameNow, delivery });
  } finally {
    if (kept) serving.noteReleased(request);
  }
}

/**
 * The wait itself. `held` is called each time the request is found to be held.
 *
 * @param {object} serving
 * @param {{ sessionId: string, fileName: string, consumerId: string, seekId: string | null }} request
 * @param {{ until: Promise<void> | null, stillGiven: (() => boolean) | null, held: () => void,
 *   nameNow: (() => string | null) | null }} hold
 * @returns {ReturnType<typeof waitForSessionFile>}
 */
async function holdUntilAnswered(serving, request, { until, stillGiven, held, nameNow, delivery }) {
  const { sessionId, consumerId } = request;
  let gone = false;
  const requesterGone = until ? until.then(() => { gone = true; }) : new Promise(() => {});
  /** @type {{ address: string, rank: number, topRank: number } | null} */
  let lastRanked = null;
  // What this request last said it waits for, the file and the reason: said when
  // the wait begins and each time either changes, so a held request is never silent.
  let lastSaid = null;
  const file = !nameNow && delivery ? serving.observeFile?.(sessionId, request.fileName, delivery) : undefined;
  let publication;
  while (!gone) {
    const change = file ? serving.subscribeFileChange(sessionId, file.published) : serving.subscribeFileChange(sessionId);
    try {
    if (stillGiven && !stillGiven()) {
      file?.finish("reassigned");
      return { kind: "reassigned" };
    }
    // Asked after the subscription, so that a move between the two still wakes this look.
    request.fileName = nameNow?.() ?? request.fileName;
    const result = await serving.getFileStream(sessionId, request.fileName, file ? { consumerId, observation: file } : { consumerId });
    if (gone) {
      result.stream?.destroy?.();
      file?.finish("cancelled");
      return { kind: "cancelled" };
    }
    if (result.kind !== "warming-up") {
      file?.finish(result.kind, publication);
      return result;
    }
    file?.hold();
    held();
    // The rank the map last gave this segment, returned with the "cancelled"
    // ending, which has no result of its own. `serveSessionFile` does not count
    // the wait of a request whose requester has gone.
    lastRanked = result.ranked ?? lastRanked;
    const waits = `[hold] ${request.fileName} of ${sessionId} for ${consumerId ? JSON.stringify(consumerId).slice(1, -1) : "an unnamed viewer"} waits: ${result.reason}`;
    if (result.reason && waits !== lastSaid) {
      lastSaid = waits;
      logger.info(waits);
    }
    const reason = await Promise.race([change.changed, requesterGone]);
    if (file) publication = reason;
    } finally {
      change.release();
    }
  }
  file?.finish("cancelled");
  return { kind: "cancelled", ranked: lastRanked };
}

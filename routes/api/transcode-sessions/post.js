/**
 * Create or return an existing HLS transcode session for a torrent file.
 *
 * POST /api/transcode-sessions
 *
 * @param {import("fastify").FastifyRequest} req
 * @param {import("fastify").FastifyReply} reply
 * @param {{ viewerRequests: object, renditions: object, quality: object, outputs: object, lookaheadSeconds: number, sourceRegistry: object, torrentPool: object }} deps
 * @returns {Promise<void>}
 */

import { logger } from "../../../utils/logger.js";
import { performance } from "node:perf_hooks";
import { OUTPUT_NO_CAPACITY, OUTPUT_UNAVAILABLE } from "../../../services/encode/output/index.js";
import { replyNoCapacity, replyOutputUnavailable } from "../../../services/server/http-responses.js";
import { waitForPlan } from "../../../services/media/await-plan.js";

/**
 * Extract a plain object from the request body, guarding against
 * non-object payloads (arrays, primitives, null).
 *
 * @param {unknown} body
 * @returns {Record<string, unknown>}
 */
function getPayload(body) {
  if (body && typeof body === "object" && !Array.isArray(body)) {
    return body;
  }
  return {};
}


export async function handleApiTranscodeSessionsPost(req, reply, { viewerRequests, renditions, quality, outputs, lookaheadSeconds, sourceRegistry, torrentPool, subscribeSource }) {
  const payload = getPayload(req.body);
  const sourceKey = typeof payload.sourceKey === "string" ? payload.sourceKey.trim() : "";
  const fileIndex = Number(payload.fileIndex);
  const transcodeVideo = payload.transcodeVideo === true;
  const transcodeAudio = payload.transcodeAudio === true;
  const consumerId = typeof payload.consumerId === "string" ? payload.consumerId.trim() : "";
  const fileName = typeof payload.fileName === "string" ? payload.fileName.trim() : "";
  const targetWidth = Number(payload.targetWidth);
  const targetHeight = Number(payload.targetHeight);
  // The picture as the viewer sees it, in physical pixels. For a re-encoded
  // picture the height made is the smallest rung whose frame is not smaller
  // than this (roadmap item 98); it takes the place of a target box.
  const visibleWidth = Number(payload.visiblePicture?.width);
  const visibleHeight = Number(payload.visiblePicture?.height);
  const visiblePicture = visibleWidth > 0 && visibleHeight > 0
    ? { width: Math.round(visibleWidth), height: Math.round(visibleHeight) }
    : null;
  // The target box is produced exactly (capped to source), with the realtime
  // budget's auto-downscale and runtime downswitch off for this session.
  //
  // It says nothing about WHO asked — a rung sets it whether the viewer picked
  // that rung or the player moved itself onto one.
  const exactSize = payload.exactSize === true;
  // Whether this browser will take its audio from a separate rendition group in
  // the master playlist rather than muxed into the picture. It has to say so:
  // publishing renditions AND muxing the same audio would play it twice, while
  // a browser that does not know about them would get no sound at all.
  const audioRenditions = payload.audioRenditions === true;
  const startPositionSeconds = Number(payload.startPositionSeconds);
  const viewerLinkMbps = Number(payload.viewerLinkMbps);
  const linkSampleMbps = Number(payload.linkSampleMbps);
  const linkSampleAt = Number(payload.linkSampleAt);
  const linkSampleAgeMs = Number(payload.linkSampleAgeMs);
  const bufferedAheadSec = Number(payload.bufferedAheadSec);
  const bufferLimitSeconds = Number(payload.bufferLimitSeconds);
  const audioTrackIndex = Number(payload.audioTrackIndex);
  // Which container to produce. The browser knows what its media stack will
  // accept for the tracks it asked to be copied; an absent or unknown value
  // leaves the proxy's own `--segment-format` in charge.
  const segmentFormatId =
    typeof payload.segmentFormat === "string" ? payload.segmentFormat.trim() : "";

  if (!sourceKey || !Number.isInteger(fileIndex) || fileIndex < 0) {
    return reply.code(400).send({ error: "sourceKey and valid fileIndex are required." });
  }
  // The output is opened FOR somebody, and a viewer always has a name.
  if (!consumerId) {
    return reply.code(400).send({ error: "consumerId is required." });
  }
  // The viewing the page is in: it raises its generation with every seek,
  // sessions or not, and the viewer is placed in it. Without it a proxy that
  // did not hear those seeks holds 0 and refuses every progress request of the
  // page as superseded (torrent-tv/meta#247, item 10).
  const generation = payload.generation;
  if (!Number.isSafeInteger(generation) || generation < 0) {
    return reply.code(400).send({ error: "generation must be a whole number of 0 or more." });
  }

  const cancellation = new AbortController();
  const timing = { startedAt: performance.now(), openMs: 0, openCalls: 0,
    planWaitInclusiveMs: null, masterMs: null, offerMs: null, tracksMs: null };
  const forwardedRequestId = typeof req.headers?.["x-ttv-forwarded-request-id"] === "string"
    ? req.headers["x-ttv-forwarded-request-id"] : "unknown";
  const cancelled = () => cancellation.abort();
  reply.raw?.once?.("close", cancelled);
  if (reply.raw?.destroyed) cancelled();
  try {
    const open = async () => {
      const openStartedAt = performance.now();
      timing.openCalls += 1;
      try {
        return await viewerRequests.createOrGetSession({
          signal: cancellation.signal,
          sourceKey,
          fileIndex,
          transcodeVideo,
          transcodeAudio,
          consumerId,
          generation,
          fileName,
          targetWidth: Number.isInteger(targetWidth) && targetWidth > 0 ? targetWidth : 0,
          targetHeight: Number.isInteger(targetHeight) && targetHeight > 0 ? targetHeight : 0,
          exactSize,
          visiblePicture,
          audioRenditions,
          startPositionSeconds:
            Number.isFinite(startPositionSeconds) && startPositionSeconds > 0
              ? startPositionSeconds
              : 0,
          viewerLinkMbps: Number.isFinite(viewerLinkMbps) && viewerLinkMbps > 0 ? viewerLinkMbps : null,
          linkSampleMbps: Number.isFinite(linkSampleMbps) && linkSampleMbps > 0 ? linkSampleMbps : null,
          linkSampleAt: Number.isFinite(linkSampleAt) && linkSampleAt > 0 ? linkSampleAt : null,
          linkSampleAgeMs: Number.isFinite(linkSampleAgeMs) && linkSampleAgeMs >= 0 ? linkSampleAgeMs : null,
          bufferedAheadSec: Number.isFinite(bufferedAheadSec) && bufferedAheadSec >= 0 ? bufferedAheadSec : 0,
          bufferLimitSeconds:
            Number.isFinite(bufferLimitSeconds) && bufferLimitSeconds > 0 ? bufferLimitSeconds : null,
          audioTrackIndex:
            Number.isInteger(audioTrackIndex) && audioTrackIndex > 0 ? audioTrackIndex : 0,
          segmentFormatId
        });
      } finally {
        timing.openMs += performance.now() - openStartedAt;
      }
    };
    const planWaitStartedAt = performance.now();
    const session = subscribeSource ? (await waitForPlan({ signal: cancellation.signal,
      subscribe: listener => subscribeSource(sourceKey, fileIndex, listener),
      read: async () => {
        try { return { pending: false, session: await open() }; }
        catch (error) {
          if (error?.code === "MEDIA_BYTES_UNAVAILABLE") return { pending: true };
          throw error;
        }
      }
    })).session : await open();
    timing.planWaitInclusiveMs = performance.now() - planWaitStartedAt;
    // The index of quality variants, when this session has more than one to
    // offer. Its presence is what tells the browser it can change quality
    // without a new session: the player switches variants itself, appending the
    // new one after what is already buffered. Absent for a copied video, whose
    // segments are cut at the source's own keyframes and so cannot be spliced
    // with a re-encoded rung.
    let stageStartedAt = performance.now();
    const hasVariants = renditions.buildMasterPlaylist(session.id) !== null;
    timing.masterMs = performance.now() - stageStartedAt;
    stageStartedAt = performance.now();
    const offeredHeights = quality.offeredHeights(session);
    timing.offerMs = performance.now() - stageStartedAt;
    stageStartedAt = performance.now();
    const tracks = renditions.declaredTracks(session);
    timing.tracksMs = performance.now() - stageStartedAt;
    return reply.send({
      sessionId: session.id,
      playlistPath: `/transcode/${session.id}/index.m3u8`,
      ...(hasVariants
        ? {
            masterPath: `/transcode/${session.id}/master.m3u8`,
            // Which of the master's variants this session IS. The browser pins
            // the player to it, so loading the master costs nothing: an encoder
            // is already producing that height, and any other rung would be a
            // second cold start before the first frame.
            variantHeight: outputs.variantHeightOf(session)
          }
        : {}),
      // The heights this host will actually serve this file at, largest first
      // — the ladder minus every rung it cannot produce faster than it is
      // watched. The browser needs it whether or not a master exists: without
      // it, it fell back to a ladder of its own invention and offered rungs the
      // proxy had just refused, and picking one re-opened the session at a
      // height measured at a third of realtime.
      offeredHeights,
      // What this session's output will carry, stated rather than left to be
      // discovered. The browser checks what it actually got against this: a
      // track that never arrives is otherwise noticed only by its absence,
      // minutes later, as a black picture with working sound.
      tracks,
      // The soundtrack this viewer is sent and whether it is re-encoded — the
      // proxy's decision, which can differ from what the page asked for: a
      // track no figure states a rate for is re-encoded even for a browser that
      // would play it, so its load on the viewer's link can be asked about.
      soundtrack: renditions.soundtrackOf(session, consumerId),
      // How far ahead of the viewer this proxy lets the encoder run, in seconds
      // of playback. The browser sizes its own forward buffer from it, so the
      // two sides agree by construction instead of each carrying a constant of
      // its own — which is how the browser came to hold thirty seconds while
      // two minutes stood produced on disk (roadmap item 4).
      lookaheadSeconds: lookaheadSeconds
    });
  } catch (error) {
    if (cancellation.signal.aborted || error?.name === "AbortError") return;
    if (error?.code === "SOURCE_FORGOTTEN") {
      return reply.code(410).send({ error: error.message, retryable: false, terminal: true });
    }
    if (error instanceof Error && error.code === "TRANSCODE_DISABLED") {
      return reply.code(409).send({ error: error.message });
    }
    if (error?.code === OUTPUT_UNAVAILABLE) {
      return replyOutputUnavailable(reply, error.details);
    }
    if (error?.code === OUTPUT_NO_CAPACITY) {
      return replyNoCapacity(reply, error.details);
    }
    const message = error instanceof Error ? error.message : String(error);
    // Say why on the proxy's own log, not only in the answer. This route
    // answered 500 for every viewer of proxy 2.9.101-2.9.102 (an undeclared
    // constant) and the addon log carried nothing but the data-channel layer's
    // bare "→ 500": the cause had to be recovered by replaying the request
    // against the live proxy. The stack is worth the two lines it costs — a
    // programming error here is invisible to the viewer, who only sees that
    // nothing plays.
    logger.error(
      `transcode-sessions: ${sourceKey}:${fileIndex} failed to prepare: ${message}\n` +
        `${error instanceof Error ? (error.stack ?? "") : ""}`
    );
    return reply.code(500).send({ error: `Failed to prepare transcode session: ${message}` });
  } finally {
    reply.raw?.removeListener?.("close", cancelled);
    const handlerReturnAt = performance.now();
    const elapsed = (key) => Number.isFinite(timing[key]) ? timing[key].toFixed(1) : "n/a";
    logger.info(
      `transcode-session timing outcome=${cancellation.signal.aborted ? "cancelled" : "handler-return"} ` +
        `requestId=${JSON.stringify(forwardedRequestId).slice(1, -1)} ` +
        `consumer=${consumerId ? JSON.stringify(consumerId).slice(1, -1) : "unknown"} file=${fileIndex} openCalls=${timing.openCalls} ` +
        `openMs=${timing.openMs.toFixed(1)} planWaitInclusiveMs=${elapsed("planWaitInclusiveMs")} ` +
        `masterMs=${elapsed("masterMs")} offerMs=${elapsed("offerMs")} tracksMs=${elapsed("tracksMs")} ` +
        `handlerReturnAtMs=${handlerReturnAt.toFixed(3)} ` +
        `handlerMs=${(handlerReturnAt - timing.startedAt).toFixed(1)}`
    );
  }
}

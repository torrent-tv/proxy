import { performance } from "node:perf_hooks";
import { contentsOf } from "../../../../services/torrent/Contents.js";
import { escapeLogLine, logger } from "../../../../utils/logger.js";
import { isStated } from "../../../../utils/own-words.js";
import { openingForRequest, traceSnapshotTransport } from "../../../../utils/wait-trace.js";
import { replyProblem } from "../../../../services/server/http-responses.js";

/**
 * List the files of a registered source (torrent file OR magnet).
 *
 * GET /api/sources/:sourceKey/files
 *
 * The browser parses `.torrent` files locally, but a magnet URI carries no
 * file list — the metadata comes from the swarm and can take a while to
 * arrive on a cold magnet. Metadata readiness, failure or caller cancellation
 * ends the request; elapsed time does not change the answer about a torrent.
 *
 * @param {import("fastify").FastifyRequest} req
 * @param {import("fastify").FastifyReply} reply
 * @param {{
 *   sourceRegistry: ReturnType<import("../../../../store/source-registry.js").createSourceRegistry>,
 *   torrentPool: import("../../../../services/torrent/torrent-pool.js").TorrentPool,
 *   viewerRequests?: object
 * }} deps
 * @returns {Promise<void>}
 */

const CANCELLED = Symbol("cancelled");

export async function handleApiSourceFilesGet(req, reply, { sourceRegistry, torrentPool, viewers, viewerRequests }) {
  const requestReceivedAtProxyMs = performance.now();
  const sourceKey = typeof req.params?.sourceKey === "string" ? req.params.sourceKey.trim() : "";
  if (!sourceKey) {
    return replyProblem(reply, 400, { detail: "sourceKey is required." });
  }
  const sourceRecord = sourceRegistry.get(sourceKey);
  if (!sourceRecord) {
    return replyProblem(reply, 404, { detail: "Source key was not found." });
  }

  const consumerId = typeof req.query?.consumerId === "string" ? req.query.consumerId.trim() : "";
  const viewerToken = viewerRequests?.viewerTokenOf?.(consumerId) ?? null;
  const frameScope = viewerRequests?.frameScopeOf?.(consumerId, req.query);

  let cancelled;
  const waitPromise = new Promise(resolve => { cancelled = () => resolve(CANCELLED); });
  reply.raw?.once?.("close", cancelled);
  if (reply.raw?.destroyed) {
    reply.raw?.removeListener?.("close", cancelled);
    return;
  }
  const opening = openingForRequest(req);
  const torrentPromise = torrentPool
    .getTorrent(sourceRecord.sourceType, sourceRecord.source, opening ?? undefined)
    // Swallow so a rejection that loses the race is not an unhandled rejection;
    // the next poll re-issues getTorrent and re-observes any real error.
    .catch((error) => (error instanceof Error ? error : new Error(String(error))));

  let result;
  try {
    result = await Promise.race([torrentPromise, waitPromise]);
  } finally {
    reply.raw?.removeListener?.("close", cancelled);
  }

  if (result === CANCELLED) return;
  if (result instanceof Error) {
    logger.warn(`source ${escapeLogLine(sourceKey)}: metadata not loaded: ${escapeLogLine(result.message)}`);
    // Of what the torrent client says, only the proxy's own refusal of the metadata is repeated.
    return replyProblem(reply, 502, { detail: isStated(result)
      ? `Could not load torrent metadata: ${result.message}` : "Could not load torrent metadata." });
  }

  const torrent = result;
  // WHAT IS IN THIS TORRENT, decided here and nowhere else. The browser used to
  // decide it again — a list of video extensions in its parser and a second,
  // shorter pair inside its picker — and the three answers had already diverged
  // (measured 2026-09-12: `.dat` was offered there and not counted here, which
  // also decides whether a sidecar whose name matches nothing can belong to the
  // only video present). It ships the paths already relative to the torrent
  // root, so there is no stripping rule on the other side either.
  const snapshotStartedAtProxyMs = performance.now();
  const contents = contentsOf(torrent);
  // In the order a person reads them, by folder and name, with numeric runs compared as numbers.
  const sourceFiles = contents.files();
  const name = torrent.name ?? "";
  const infoHash = torrent.infoHash ?? "";
  // The pictures by their index in the file list. The episode is the release's own numbering, used when asking
  // which episode it is. What belongs to a picture is stated by its playback plan.
  const items = contents.items.map(({ fileIndex, episode }) => ({ fileIndex, episode }));
  // One film, series or unknown: whether one identification applies to all pictures.
  const shape = contents.shape;
  const snapshotCompletedAtProxyMs = performance.now();
  for (const file of sourceFiles) {
    if (file.excludedReason) logger.info(`contents request=${req.id ?? "unstated"} source=${sourceKey} ` +
      `file=${file.fileIndex} name=${JSON.stringify(file.relativePath)} bytes=${file.length} excluded=${file.excludedReason}`);
  }
  const scopeCurrent = !frameScope || viewerRequests.frameScopeIsCurrent(frameScope);
  if (consumerId && scopeCurrent && (!viewerToken || viewerRequests?.viewerTokenOf?.(consumerId) === viewerToken)) {
    viewers?.visibleFiles(consumerId, sourceKey, items.map(item => item.fileIndex));
  }
  const files = sourceFiles.map(file => {
    if (!consumerId || file.kind !== "video" || file.excludedReason) return file;
    if (scopeCurrent) viewerRequests?.noteWaitFileSnapshot?.({ consumerId, sourceKey,
      fileIndex: file.fileIndex, fileName: file.relativePath ?? file.name, fileLength: file.length,
      ...(viewerToken ? { viewerToken } : {}) });
    const frameForecast = viewerRequests?.frameForecastFor?.(frameScope, { sourceKey, fileIndex: file.fileIndex,
      phase: "file", reason: "source-readiness-unavailable" });
    return frameForecast ? { ...file, frameForecast } : file;
  });
  const responsePreparedAtProxyMs = performance.now();
  return reply.send({ name, infoHash, files, items, shape, ...(frameScope ? { sourceSnapshotTransport: traceSnapshotTransport(req, {
    clockEpoch: performance.timeOrigin, snapshotClockEpoch: performance.timeOrigin,
    requestReceivedAtProxyMs, snapshotStartedAtProxyMs, snapshotCompletedAtProxyMs, responsePreparedAtProxyMs
  }) } : {}) });
}

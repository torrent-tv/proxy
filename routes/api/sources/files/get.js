import { performance } from "node:perf_hooks";
import { contentsOf } from "../../../../services/torrent/Contents.js";
import { logger } from "../../../../utils/logger.js";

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
    return reply.code(400).send({ error: "sourceKey is required." });
  }
  const sourceRecord = sourceRegistry.get(sourceKey);
  if (!sourceRecord) {
    return reply.code(404).send({ error: "Source key was not found." });
  }

  const consumerId = typeof req.query?.consumerId === "string" ? req.query.consumerId.trim() : "";
  const generationRaw = typeof req.query?.generation === "string" ? req.query.generation : "";
  const generation = generationRaw !== "" && /^\d+$/.test(generationRaw) ? Number(generationRaw) : null;
  const viewerToken = viewerRequests?.viewerTokenOf?.(consumerId) ?? null;
  const frameScope = viewerRequests?.frameScopeOf?.(consumerId, req.query);

  let cancelled;
  const waitPromise = new Promise(resolve => { cancelled = () => resolve(CANCELLED); });
  reply.raw?.once?.("close", cancelled);
  if (reply.raw?.destroyed) {
    reply.raw?.removeListener?.("close", cancelled);
    return;
  }
  const torrentPromise = torrentPool
    .getTorrent(sourceRecord.sourceType, sourceRecord.source)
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
    return reply.code(502).send({ error: `Could not load torrent metadata: ${result.message}` });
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
  // Picture associations are indexed into the file list, never a second copy of the files.
  const items = contents.items.map(item => ({
    fileIndex: item.fileIndex,
    audio: item.audio.map(part => part.fileIndex),
    subtitles: item.subtitles.map(part => part.fileIndex),
    images: item.images.map(part => part.fileIndex),
    // The release's own episode numbering, used when asking which episode it is.
    episode: item.episode
  }));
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
  const linkMbps = Number(req.query?.linkMbps);
  const linkSampleAgeMs = Number(req.query?.linkSampleAgeMs);
  const earlyLink = Number.isFinite(linkMbps) && linkMbps > 0
    ? { linkMbps, linkSampleAgeMs: Number.isFinite(linkSampleAgeMs) && linkSampleAgeMs >= 0 ? linkSampleAgeMs : null }
    : {};
  const files = sourceFiles.map(file => {
    if (!consumerId || !Number.isSafeInteger(generation) || file.kind !== "video" || file.excludedReason) return file;
    if (scopeCurrent) viewerRequests?.noteWaitFileSnapshot?.({ consumerId, generation, sourceKey,
      fileIndex: file.fileIndex, fileName: file.relativePath ?? file.name, fileLength: file.length,
      ...earlyLink, ...(viewerToken ? { viewerToken } : {}) });
    const frameForecast = viewerRequests?.frameForecastFor?.(frameScope, { sourceKey, fileIndex: file.fileIndex,
      phase: "file", reason: "source-readiness-unavailable" });
    return frameForecast ? { ...file, frameForecast } : file;
  });
  const responsePreparedAtProxyMs = performance.now();
  return reply.send({ name, infoHash, files, items, shape, ...(frameScope ? { sourceSnapshotTransport: {
    clockEpoch: performance.timeOrigin, snapshotClockEpoch: performance.timeOrigin,
    requestReceivedAtProxyMs, snapshotStartedAtProxyMs, snapshotCompletedAtProxyMs, responsePreparedAtProxyMs
  } } : {}) });
}

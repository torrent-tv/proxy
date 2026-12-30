/**
 * Serve a subtitle FILE as WebVTT, with the detected language reported in the
 * `X-Subtitle-Language` / `X-Subtitle-Language-Name` response headers:
 * `?sourceKey&fileIndex=<subtitle file>`. The file is read, decoded
 * (UTF-8/Windows-1251) and converted (.srt/.ass/.ssa → WebVTT) here on the
 * proxy.
 *
 * The lines of a track inside a film are not served here: they go to the pages
 * in the track's store (`material.sync`), and a request with `trackIndex` gets 400.
 *
 * The proxy owns subtitle conversion + language detection so no model or
 * converter ships to the browser and detection sees the full text.
 *
 * @param {import("fastify").FastifyRequest} req
 * @param {import("fastify").FastifyReply} reply
 * @param {{
 *   sourceRegistry: ReturnType<import("../../../store/source-registry.js").createSourceRegistry>,
 *   torrentPool: import("../../../services/torrent/torrent-pool.js").TorrentPool,
 *   subtitles: import("../../../services/media/SubtitleOrchestrator.js").SubtitleOrchestrator
 * }} deps
 * @returns {Promise<void>}
 */

import { SubtitleController } from "../../../services/server/controllers/SubtitleController.js";
import { replyProblem } from "../../../services/server/http-responses.js";

/** Set the detected-language response headers (no-op when detection failed). */
function setLanguageHeaders(reply, lang) {
  if (lang && typeof lang.code === "string") {
    reply.raw.setHeader("X-Subtitle-Language", lang.code);
    if (typeof lang.name === "string") {
      reply.raw.setHeader("X-Subtitle-Language-Name", encodeURIComponent(lang.name));
    }
    // These are custom headers on a cross-origin fetch — expose them.
    reply.raw.setHeader("Access-Control-Expose-Headers", "X-Subtitle-Language, X-Subtitle-Language-Name");
  }
}

export async function handleApiSubtitlesGet(req, reply, { sourceRegistry, torrentPool, subtitles }) {
  const query = req.query ?? {};
  const sourceKey = typeof query.sourceKey === "string" ? query.sourceKey.trim() : "";
  const fileIndex = Number(query.fileIndex);

  if (!sourceKey || !Number.isInteger(fileIndex) || fileIndex < 0) {
    return replyProblem(reply, 400, { detail: "sourceKey and fileIndex are required." });
  }
  if (query.trackIndex !== undefined) {
    return replyProblem(reply, 400, { detail: "The lines of a track are sent in its store, not by this request.", canRetry: false });
  }

  // Interface layer delegates to SubtitleController (orchestrator + domain).
  const controller = new SubtitleController({ sourceRegistry, torrentPool, subtitles });
  const cancellation = new AbortController();
  const closed = () => cancellation.abort(new DOMException("Subtitle caller closed.", "AbortError"));
  reply.raw.once("close", closed);
  // The text of a subtitle file is waited for, and its page may have left before this handler began to wait: the event
  // does not come again.
  if (reply.raw.destroyed) closed();
  let result;
  try {
    result = await controller.getSubtitle({ sourceKey, fileIndex, signal: cancellation.signal });
  } finally { reply.raw.removeListener("close", closed); }

  if (result.error) {
    return replyProblem(reply, result.status ?? 400, { detail: result.error });
  }
  if (result.vtt !== undefined && result.vtt !== null) {
    const lang = result.language ?? null;
    if (lang) setLanguageHeaders(reply, lang);
    reply.header("content-type", "text/vtt; charset=utf-8");
    reply.header("cache-control", "no-store");
    return reply.send(result.vtt);
  }
  return reply.code(202).send({ pending: true });
}

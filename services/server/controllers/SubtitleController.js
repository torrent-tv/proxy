/**
 * @file Subtitle controller — interface layer over SubtitleOrchestrator.
 *
 * Routes (HTTP or data-channel) call this, not the domain module directly. It answers for a subtitle FILE; the lines of a
 * track inside a film go to the pages in their stores (`material.sync`) and are not asked for here.
 */

export class SubtitleController {
  /**
   * @param {object} deps
   * @param {object} deps.sourceRegistry
   * @param {object} deps.torrentPool
   * @param {import("../../media/SubtitleOrchestrator.js").SubtitleOrchestrator} deps.subtitles -
   *   HANDED IN rather than built here. A controller translates a request for
   *   an orchestrator and reaches every layer below it THROUGH that one; putting
   *   the media layer and the torrent's cue reading together is composition, and
   *   composition belongs to the one place that already knows about both.
   */
  constructor({ sourceRegistry, torrentPool, subtitles }) {
    this.sourceRegistry = sourceRegistry;
    this.torrentPool = torrentPool;
    this.orchestrator = subtitles;
  }

  /**
   * The text of a subtitle file as WebVTT, waited for until its bytes have been read.
   * Returns { vtt, language } or { pending } or { error, status }.
   */
  async getSubtitle({ sourceKey, fileIndex, signal }) {
    const rec = this.sourceRegistry.get(sourceKey);
    if (!rec) return { error: "Source key was not found.", status: 404 };
    const torrent = this.torrentPool.knownTorrent(sourceKey);
    if (!torrent) return { pending: true, status: 202 };
    const file = torrent.files[fileIndex];
    if (!file) return { error: "File index was not found in torrent.", status: 404 };

    const document = await this.orchestrator.waitForDocument(sourceKey, fileIndex, signal);
    if (document.kind === "terminal") return { error: document.message ?? document.reason, status: 422 };
    return document.value;
  }
}

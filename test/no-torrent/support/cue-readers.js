/**
 * @file Both readers of a file's subtitle lines, the walk and the packet read, over containers of the check, and the one
 * owner of the lines they hand over to, `services/media/TrackCues.js` (torrent-tv/meta#574, AC 4.1). Bytes come from memory;
 * a piece that arrives is a call of the check. No torrent.
 */

import { SubtitleWalk } from "../../../services/media/SubtitleWalk.js";

/** An owner of lines that keeps none, for a check of something else than the lines. */
export const NO_TRACK_CUES = { readingOf: () => ({}), walked() {}, packets() {}, forget() {} };

/**
 * The walk of files that one check knows, with its orchestrator in `subtitles`.
 *
 * @param {object} containers - A container orchestrator, or what of it the check needs.
 * @param {object} [ports] - Ports of `SubtitleWalk` that the check brings itself.
 */
export function walkOver(containers, ports = {}) {
  return new SubtitleWalk({
    torrents: { knownTorrent: () => null, heldRangesOf: () => [], readHeldOf: () => null },
    containers,
    paramsFor: async () => null,
    wantedSeconds: () => [],
    isWanted: () => true,
    trackCues: NO_TRACK_CUES,
    ...ports
  });
}

/** What is handed on of a track, as plain values: each line as its number, its start, its end and its text. */
const plain = (file, trackIndex, { cues, clusters, detectedLanguage, from }) => ({
  file: { sourceKey: file.sourceKey, fileIndex: file.fileIndex }, trackIndex, clusters, detectedLanguage, from,
  lines: [...cues].map(([n, { start, end, text }]) => [n, start, end, text]) });

/** The owner of the lines, what it handed on in `handed`, and its log in `lines`. */
export async function trackCuesOf(onChanged = () => {}) {
  // Loaded in the check itself, so that a check fails for a missing part and the file does not.
  const { createTrackCues } = await import("../../../services/media/TrackCues.js");
  const handed = [], lines = [];
  const say = (line) => { lines.push(String(line)); };
  const trackCues = createTrackCues({
    onChanged: (file, trackIndex, change) => {
      handed.push(plain(file, trackIndex, change));
      onChanged(file, trackIndex, change);
    },
    logger: { info: say, warn: say, error: say, success: say }
  });
  return { trackCues, handed, lines };
}

/**
 * Both readers and the owner of their lines.
 *
 * @param {object} containers
 * @param {object} [options] - Ports of `SubtitleWalk`, and `onChanged`, which gets what is handed on.
 */
export async function cueReaders(containers, { onChanged, ...ports } = {}) {
  const { trackCues, handed, lines } = await trackCuesOf(onChanged);
  const walk = walkOver(containers, { trackCues, ...ports });
  return {
    trackCues, handed, lines, walk, subtitles: walk.subtitles,
    /** As the server does when a source is forgotten. */
    forget(sourceKey) {
      walk.subtitles.forget(sourceKey);
      trackCues.forget(sourceKey);
    }
  };
}

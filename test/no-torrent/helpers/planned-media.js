/**
 * @file The media info the real playback planner makes of a file's declarations: the one the first offer is asked with, and
 * the one a session learns from. The planner's three edges onto a torrent are stand-ins; no torrent and no ffmpeg.
 */

import { createPlaybackPlanner } from "../../../services/media/playback-planner.js";
import { SourceFile } from "../../../services/media/SourceFile.js";

/**
 * @param {object} params
 * @param {object[]} params.tracks - The file's tracks, as a container reader states them.
 * @param {object} params.media - The file's media info, as a container reader states it.
 * @param {number} [params.fileLength] - The file's length in the torrent; 0 is a length that states no rate.
 * @param {(mediaInfo: object) => object | null} [params.predictOfferedHeights] - The offer the plan carries.
 * @returns {Promise<{ plan: object, offerInfo: object, sessionInfo: object, file: SourceFile }>}
 */
export async function plannedMedia({ tracks, media, fileLength = 100, predictOfferedHeights = () => null }) {
  let offerInfo = null;
  const planner = createPlaybackPlanner({
    transcodeAudioEnabled: true,
    localBaseUrl: "http://127.0.0.1:9090",
    /* test-double: {"collaborator":"SourceRegistry","reason":"unsafe-external","evidence":"A registered record names a torrent source for the pool to start, which is forbidden on this machine.","preserves":"The planner's lookup of the source before it asks for the torrent."} */
    sourceRegistry: { get: () => ({ sourceType: "fake", source: "fake" }) },
    /* test-double: {"collaborator":"TorrentPool","reason":"unsafe-external","evidence":"getTorrent starts a torrent client, which is forbidden on this machine.","preserves":"The file's name and length, the two things the planner reads of it."} */
    torrentPool: { getTorrent: async () => ({ files: [{ name: "film.mkv", length: fileLength }] }) },
    /* test-double: {"collaborator":"readPlaybackDeclarations over the torrent file","reason":"unsafe-external","evidence":"The real read takes its bytes from a torrent's download.","preserves":"The tracks and media info a container reader states; the planner's own derivation of both media infos from them is real."} */
    readDeclarations: async () => ({ kind: "result", value: { tracks, media } }),
    predictOfferedHeights: (mediaInfo) => {
      offerInfo = mediaInfo;
      return predictOfferedHeights(mediaInfo);
    }
  });
  const plan = await planner.getPlan({ sourceKey: "source", fileIndex: 0 });
  const sessionInfo = planner.getCachedMediaInfo({ sourceKey: "source", fileIndex: 0 });
  const file = new SourceFile({ sourceKey: "source", fileIndex: 0, name: "film.mkv" }).learn(sessionInfo);
  return { plan, offerInfo, sessionInfo, file };
}

import { FPS_SOURCE } from "./container/picture-rate.js";
import { ContainerTrack } from "./tracks/ContainerTrack.js";

/**
 * Request a complete timeline when the container header declares no duration, or the picture states no rate:
 * the complete packet index is the last source of the rate (frames over the span they cover, torrent-tv/meta#520),
 * and one read of it serves both.
 *
 * @param {{ inspect: Function }} orchestrator
 * @param {{ sourceKey: string, fileIndex: number, deferNativeObservation?: (record: () => void) => void }} params
 * @param {{ info: (line: string) => void }} [log] - Told which fact the index is read for.
 */
export async function readPlaybackDeclarations(orchestrator, params, log = { info() {} }) {
  const tracks = await orchestrator.inspect(params, "tracks");
  if (tracks.kind !== "result") return tracks;
  let media = await orchestrator.inspect(params, "media-info");
  if (media.kind !== "result") return media;
  const initialMedia = media;
  let packets;
  const picture = ContainerTrack.firstUsable(tracks.value, "video");
  const reasons = [
    ...(picture && !(picture.fps > 0) ? ["the picture states no rate in its headers or first frames"] : []),
    ...(!(media.value.durationSeconds > 0) ? ["the file states no duration"] : [])
  ];
  if (reasons.length > 0) {
    log.info(`plan ${String(params.sourceKey).slice(0, 8)}:${params.fileIndex} reads the complete packet index: ${reasons.join("; ")}`);
    packets = await orchestrator.inspect({ ...params, packetInterval: undefined }, "packets");
    if (packets.kind !== "result") return packets;
    media = await orchestrator.inspect(params, "media-info");
    if (media.kind !== "result") return media;
    if (picture && !(picture.fps > 0)) {
      const unavailable = rateFromIndex(picture, packets.value);
      if (unavailable) return unavailable;
    }
    if (!(media.value.durationSeconds > 0)) {
      return { kind: "terminal", reason: "media-duration-unavailable",
        message: "The complete source index does not declare a positive playback duration." };
    }
  }
  if (params.openingTrace && params.openingContext) {
    try { orchestrator.observeNativeDeclarations?.(params, tracks, initialMedia, packets, media, params.deferNativeObservation); }
    catch { /* The declarations do not depend on diagnostic evidence. */ }
  }
  return { kind: "result", value: { tracks: tracks.value, media: media.value } };
}

/**
 * The picture's frame count over the span the complete index gives its frames, written on the track. A rate the
 * reading of the index itself found (an SPS in the stream) stays.
 *
 * @returns {object | null} A terminal result when the index holds no timed picture frame.
 */
function rateFromIndex(picture, index) {
  if (picture.fps > 0) return null;
  const bounds = index.boundsOf(picture.trackNumber);
  const frames = index.frameCountOf(picture.trackNumber);
  if (!bounds || !(frames > 0) || !(bounds.end > bounds.start)) {
    return { kind: "terminal", reason: "media-picture-timing-unavailable",
      message: "The complete source index holds no timed picture frame." };
  }
  picture.fps = frames / (bounds.end - bounds.start);
  picture.fpsSource = FPS_SOURCE.FRAME_COUNT;
  return null;
}

import { AudioTrack } from "./tracks/AudioTrack.js";
import { TextSubtitleTrack } from "./tracks/TextSubtitleTrack.js";
import { ContainerTrack } from "./tracks/ContainerTrack.js";
import { videoCodecName } from "./tracks/codec-names.js";

const SUBTITLE_CODECS = new Map([
  ["S_TEXT/UTF8", "subrip"], ["S_TEXT/ASS", "ass"], ["S_TEXT/SSA", "ssa"],
  ["S_TEXT/WEBVTT", "webvtt"], ["wvtt", "webvtt"], ["tx3g", "mov_text"],
  ["S_HDMV/PGS", "hdmv_pgs_subtitle"], ["S_VOBSUB", "dvd_subtitle"]
]);
function videoCodecOf(track) {
  let id = track.codecId;
  if (id === "V_MS/VFW/FOURCC" && track.codecPrivateB64) {
    const header = Buffer.from(track.codecPrivateB64, "base64");
    if (header.length >= 20) id = header.toString("ascii", 16, 20);
  }
  return videoCodecName(id);
}

/** One playback inventory, taken from the same declarations used for input. */
export function playbackDeclarations({ tracks, media, fileBytes = null }) {
  const ordered = type => tracks.filter(track => track.type === type)
    .sort((a, b) => a.declaredIndex - b.declaredIndex);
  // The picture is the first video track the container marks usable; a
  // disabled one is not played (torrent-tv/meta#49).
  const video = ContainerTrack.firstUsable(tracks, "video") ?? undefined;
  const inventory = type => ordered(type).map((track, index) => ({
    ...track, index, streamIndex: track.declaredIndex,
    codec: type === "audio" ? AudioTrack.codecNameOf(track)
      : SUBTITLE_CODECS.get(track.codecId) ?? track.codecId.toLowerCase(),
    title: track.name ?? "",
    // The browser offers only tracks marked text-based: a picture subtitle
    // cannot become WebVTT. Dropped when the plan moved to these declarations
    // (torrent-tv/meta#95), which emptied every subtitle menu (#8).
    ...(type === "subtitle" ? { textBased: TextSubtitleTrack.isTextCodec(track.codecId) } : {})
  }));
  const audioTracks = inventory("audio"), subtitleTracks = inventory("subtitle");
  return { tracks, video, audioTracks, subtitleTracks,
    // The soundtrack a file opens with is its first usable one.
    audioCodec: ContainerTrack.firstUsable(audioTracks, "audio")?.codec ?? "",
    videoCodec: video ? videoCodecOf(video) : "",
    container: media.format,
    durationSeconds: media.durationSeconds,
    startTimeSeconds: media.startTimeSeconds,
    videoWidth: video?.width ?? 0, videoHeight: video?.height ?? 0,
    fps: video?.fps ?? null, fpsSource: video?.fpsSource ?? null, isHdr: video?.isHdr ?? false, bitDepth: video?.bitDepth ?? null,
    // The picture's own average, where the container states it per track.
    videoBitrateKbps: video?.bitrateKbps ?? null,
    // The whole file's average. Decoding is priced on the picture's own rate
    // (`sourcePictureRate`), which this bounds or completes; it never addresses packets.
    bitrateKbps: Number.isFinite(media.bitrateKbps) ? media.bitrateKbps
      : Number.isSafeInteger(fileBytes) && fileBytes > 0 && media.durationSeconds > 0
        ? fileBytes * 8 / media.durationSeconds / 1000 : null,
    streamCounts: { video: ordered("video").length, audio: audioTracks.length, subtitle: subtitleTracks.length }
  };
}

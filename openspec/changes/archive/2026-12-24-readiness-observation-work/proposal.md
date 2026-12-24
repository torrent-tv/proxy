# State when a chosen subtitle will be read (torrent-tv/meta#261)

## Why

The proxy holds a start for the subtitle the viewer chose with a Boolean: `withSubtitleReadiness`
(`services/viewer/subtitle-readiness.js`, in `services/server/` before this change) answers `ready: false, delaySeconds: null` until `SourcePreparation` says the
cues were read. The answer does not say which read is outstanding, when its bytes come or that its service is not
known. The page therefore cannot place its next question, and the forecast has no term for a required prerequisite.

## What

- The answer's `subtitles` term of a pending subtitle states `finishSeconds` (when the read is forecast to end) or
  `unknown` (the name of the first fact that is missing).
- The start waits for the later of the media and the cues when both are known.
- The cue read is measured where it runs, in packets per second, and a prior read of the same track in the same source
  lifetime prices the pending one.
- The answer states the proxy-clock moment its delays count from.
- No chosen subtitle, subtitles off, a track already read and a track the proxy refuses add no work, as today.

The page's side (when it learns that the start is ready) is the server change of the same name.

## Not changed

What makes a subtitle ready, the download priority of its bytes, the release rule (`ready: true`), the kept forecast's
marks, and the unavailable first-frame time.

# Proposal: An output's identity is decided from the file's playback plan

Issue: torrent-tv/meta#247 ("How it is solved", item 11, step 5), found by the
AC-47 run on the Home Assistant host (plan: issue comment 8000260410; run:
issue comment 7999645919).

## Why

`OutputOpening.open` decides three facts of the output it opens before it reads
the file's media: whether the sound travels beside the picture
(`Renditions.audioTravelsSeparately`), which file and track the soundtrack is
read from (`Renditions.resolveAudioSource`) and whether it is copied or
re-encoded (`chooseSoundtrackMode`). All three read the playback planner's
cache (`getCachedAudioTracks`, `getCachedMediaInfo`), which holds a plan only
once a plan with detected codecs completed (`playback-planner.js:545-554`,
`:743-748`). The media read that follows (`readSourceMedia`, the planner) is
what makes the plan when none is cached.

A page asks for the plan before it opens a session, so the cache is full on a
first open. A recreate after a proxy restart sends no plan request: on the
host the session request reached a proxy with no plan, the opening's third
call made the plan in its own media read, and its output was keyed
`...:muxed:v=0/copy:a=0/0/aac` with id `03319525`, while the same request with
the plan cached (the page's next rebuild) got `...:video-only:v=0/copy` and
`e33db35a`. The viewer was handed a second output of the same film.

## What changes

- `OutputOpening.open` reads the file's media first, directly after the
  `TRANSCODE_DISABLED` check: it always awaits
  `readSourceMedia({ sourceKey, fileIndex })` (the planner, which answers at
  once from a cached plan and otherwise throws `MEDIA_BYTES_UNAVAILABLE`, on
  which the route waits for source events), and only then asks
  `resolveAudioSource`, `chooseSoundtrackMode` and `audioTravelsSeparately`.
  The `SOURCE_MEDIA_READER_UNAVAILABLE` branch stays.
- The `cold-start "<name>": ...` line names its media read `cached` when the
  plan was cached before the read and `planned` otherwise, and gains
  `sound=<separate|muxed> (plan: <n> audio track(s), height <h>)`; an audio
  rendition writes `cold-start soundtrack <n> of "<name>": media-info=<n>ms
  (<cached|planned>) create-total=<n>ms` instead.
- The comments of the media read, `Renditions.audioTravelsSeparately` and
  `Renditions.resolveAudioSource` say they are asked only after the opening
  has the plan; `docs/logs.md` (the cold-start line) and
  `docs/first-frame-wait-model.md` row B1 follow.

## Out of scope

- Keeping the planner's cache over a restart.
- The page's recreate path, which sends no plan request (server).

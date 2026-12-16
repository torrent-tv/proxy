# Proposal: The soundtrack output opens with the session

Issue: torrent-tv/meta#500.

## Why

A viewer whose browser cannot play the file's soundtrack as it is (AC3 in Firefly S01E01) is served
the picture and the soundtrack as two outputs: the session's own output (`video-only`) and an
`audio-only` output. Today the proxy opens the `audio-only` output only when the player asks for one
of its files (`Renditions.resolveAudioRenditionFile`, `services/encode/Renditions.js:2000`) or warms
it for a track change (`prepareAudioTrack`, `Renditions.js:1599`). The session-open request already
states that the soundtrack is re-encoded and which track (`routes/api/transcode-sessions/post.js:38`,
`:69`), and the proxy answers with its own soundtrack decision (`soundtrackOf`, `post.js:185`), but
nothing prepares that output.

On the Home Assistant host (proxy 2.107.136, 2026-12-14, `logs/session-logs-2026-12-14-ttv498-ac1/`)
the first page opened the session at 16:52:12 and its player asked for the master playlist only at
16:58:36, 2 ms after its tab became visible. For those 6 min 24 s the proxy made 471 segments of the
copied picture and no soundtrack at all, and readiness answered `separate-audio-not-observed` (the
page's text "The selected audio track has not reached the playhead"). The same text stood for
17 min on proxy 2.107.140 (meta#500, comment of 2026-12-16).

A viewer's first frame needs both tracks. The product rule is to measure and prepare ahead, never
on the viewer's wait; the part the proxy controls must be ready when the player arrives.

## What changes

- `Renditions.openSoundtrack(base, consumerId, positionSeconds)` (new): when the session serves
  audio separately, it opens (or finds) the soundtrack output this viewer is given
  (`soundtrackOf`) through the existing `#resolveAudioRenditionSession`, and places the viewer on
  it at `positionSeconds`, as `resolveAudioRenditionFile` does today at the first audio file.
- `ViewerRequests.createOrGetSession` calls it once the viewer is placed on the picture and their
  soundtrack is chosen (`chooseAudioTrack`), without making the session's answer wait for it. A
  failure is logged and leaves today's path (the player's first audio request) in place.
- The open is logged once:
  `transcode <session> soundtrack <track> (<copy|aac>) opened with the session for <consumer> at <s>s: <output key>`
  or `... not opened: <reason>`.
- `encode: no encoder could be made for #a..#b of <key>` names why
  (`EncodeOrchestrator.#start`, `EncodeOrchestrator.js:1270`): `its input is being prepared`,
  `its input failed here <n> time(s)`, `no session serves it`. Today the same words cover an input
  that is still being prepared (`EncodeRuns.js:1028`), and the comment above the line calls every
  case a refusal.
- A held file request logs what it waits for when its wait begins and whenever the reason changes
  (`waitForSessionFile`, `services/server/transcode-session-files.js:250`). On 2026-12-14 the
  second page's requests for `v/1080/init.mp4` and `segment-00000.mp4` (16:58:49) got no answer and
  no log line for six minutes.

- The output's header is kept when its first piece is published (a `SegmentStore.onPublished`
  listener in `services/server/wire-outputs.js`), and `SegmentServing.#initFromFirstSegment`
  (`services/server/SegmentServing.js:784`) reads pieces one at a time up to the first that carries
  the declared tracks, one derivation per output. Today it reads every proven piece whole into one
  map before choosing: on 2026-12-14 page 2's `init.mp4` and `segment-00000.mp4` (16:58:49) started
  two such scans over 470 pieces (about 2.4 GB) of a picture copied ahead with no request; main-thread
  `arrayBuffers` rose to 3930 MiB, the process ended at 17:03:22, and neither request was answered.

## Out of scope

- The browser's own deferral of media loading in a hidden tab (server repository).
- The dial queue of torrent-tv/meta#498.

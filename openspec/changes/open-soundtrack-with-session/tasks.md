# Tasks: The soundtrack output opens with the session

Parent: torrent-tv/meta#500. Branch `ttv-500`.

## 1. Tests (test writer)

- [ ] 1.1 Unit tests with fakes (no torrent, `test/no-torrent/`), marked `todo` with the AC ids of
  meta#500, for every scenario of `specs/session-soundtrack/spec.md`. The test plan goes here.

## 2. Code (implementer)

- [ ] 2.1 `services/encode/Renditions.js`: `openSoundtrack(base, consumerId, positionSeconds)`:
  return null unless `servesAudioSeparately(base)`; `const { trackIndex } = soundtrackOf(base, consumerId)`;
  `const rendition = await #resolveAudioRenditionSession(base, trackIndex, consumerId)`;
  `#host.placeViewerOn(rendition, consumerId, positionSeconds)`; log the `opened with the session` line.
  No `noteAudioBeingWarmed`: this is the played track, not a warm-up.
- [ ] 2.2 `services/server/ViewerRequests.js` `createOrGetSession`: after `chooseAudioTrack` (line 408),
  when a viewer is placed, call `renditions.openSoundtrack(output, consumerId, startPositionSeconds)`
  without awaiting it in the answer; catch and log the `not opened` line.
- [ ] 2.3 `services/encode/EncodeRuns.js` `makeRunAt`: the null returns carry their reason
  (`{ run: null, because }` or an equivalent the orchestrator reads); `EncodeOrchestrator.#start`
  (line 1266-1271) appends it; fix the comment at line 1268.
- [ ] 2.4 `services/server/transcode-session-files.js` `waitForSessionFile`: the `waits:` line at the
  first `warming-up` answer and when its reason changes; `SegmentServing.getFileStream` returns the
  reason with `warming-up`.
- [ ] 2.5 `services/server/wire-outputs.js`: an `onPublished` listener keeps the header of an output
  with none kept, from the published piece alone (the per-piece part of `#initFromFirstSegment` moved
  to a `SegmentServing` function), and logs the `header ... kept` line.
- [ ] 2.6 `services/server/SegmentServing.js` `#initFromFirstSegment`: pieces read one at a time in
  order, stop at the first carrying the declared tracks, no `pieces` map, one promise per output.
- [ ] 2.7 `docs/logs.md`: the four lines; `docs/encode-architecture.md`: the soundtrack opens with
  the session; the header is kept at the first published piece.
- [ ] 2.8 A changeset for the proxy (`.changeset/`, lower-case file name).

## 3. Host check

- [ ] 3.1 The Home Assistant host AC of meta#500 after the release, logs attached to the issue.

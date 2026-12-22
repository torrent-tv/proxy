# Proposal: the audio stream's waits for the picture and for its track are placed by the forecast

Issue: torrent-tv/meta#239, field check of 2026-12-22 (AC-9, round 3). Paired server change:
`server/openspec/changes/audio-waits-reported` (it merges after the add-on release carrying this change). Diagnosis: meta
`research/diagnosis-ttv239-ac9-round3-2026-12-22.md` (fact F2.1, analysis A2.1). Code anchors are proxy `origin/main`
080e1e5c.

## Why

Field check of 2026-12-22 (11:31 to 11:45 UTC, proxy 2.108.54, film `c0930.com_chijyo0073.wmv`): after the encode-rate
line, the forecast said `delaySeconds: null` with reason `request-release-unavailable` at 11:32:07.383
(`{state:"OTHER", segment:0, sn:0, openIndex:null, heldTestIndex:0}`) and the page showed "Required playback measurements
are unavailable" at 11:32:07-08.

The proxy has no release rule for the state `OTHER` (`services/viewer/request-demand.js:527-528`). The page sends `OTHER`
for every hls.js stream state outside its wire set (server `public/domain/request-demand.js:17`), and the wire set
lacks two states of the audio stream: `WAITING_TRACK` and `WAITING_INIT_PTS` (hls.js 1.7.5,
`src/controller/audio-stream-controller.ts:259-275`, `:685-701`). An audio fragment whose bytes arrived before the
picture's first timestamps is cached and the audio stream waits in `WAITING_INIT_PTS`. The log fits: audio
`segment-00000.mp4` delivered 11:32:05.516, video `segment-00000.mp4` 11:32:06.761, `level switched to 480p`
11:32:07.005, the null line 11:32:07.383.

Assumption (not a fact): the state at 11:32:07.383 was `WAITING_INIT_PTS`; today the page cannot say it. The field log
shows the state by name once the server change ships.

The proxy owns what a stream in these states costs the link: nothing, in `WAITING_INIT_PTS` (every byte has arrived),
and a playlist read, in `WAITING_TRACK` (the audio track's playlist is not there yet). The forecast must place them
instead of answering unavailable.

## What changes

- `services/viewer/request-demand.js`: `STATES` gains `WAITING_INIT_PTS` and `WAITING_TRACK`, so the proxy keeps the
  name the page sends instead of reading it as `OTHER`.
- `demandJobsOf`, release chain of a track's stream: a stream in `WAITING_INIT_PTS` whose `sn` is the required fragment,
  with no open media request for it, is a delivered job (`release: { kind: "released", at: 0 }`, no link work, class
  `completed`), as a `PARSING` stream is. With another `sn` it stays `request-release-unavailable`. A stream in
  `WAITING_TRACK` follows the `WAITING_LEVEL` branch (an open playlist request of known size is a dependency).
- Documentation: the stream states in `docs/browser-proxy-contract.md` (net-report row) and the release rules in
  `docs/playback-start-forecast.md`.
- A changeset (`fix`).

## Out of scope

- The page's wire set (server change `audio-waits-reported`).
- `KEY_LOADING` and `FRAG_LOADING_WAITING_RETRY` (hls.js 1.7.5 `base-stream-controller.ts:80-93`): not seen in any field
  log of this task; they stay `OTHER`.
- Which fragment a `WAITING_INIT_PTS` stream holds when `sn` is not the required one: unavailable, as before.

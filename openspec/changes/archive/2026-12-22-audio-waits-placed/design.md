# Design: audio-waits-placed (torrent-tv/meta#239, field check of 2026-12-22, round 3)

Code anchors are proxy `origin/main` 080e1e5c; re-locate by name. Field anchors: PL = proxy log window
`logs/meta239-ha-field-20261222T1132Z/proxy-window-since-start-v2.108.54-1131Z.log.gz`, CL1 = client log of run 1.

## 1. Facts

1. PL 11:32:07.383: readiness `reason: request-release-unavailable`, detail
   `{track: ...audio-only..., state:"OTHER", segment:0, sn:0, openIndex:null, heldTestIndex:0}`.
2. CL1: audio `segment-00000.mp4` delivered 11:32:05.516, video `segment-00000.mp4` 11:32:06.761, `level switched to
   480p` 11:32:07.005.
3. Server `public/domain/request-demand.js:17` (`WIRE_STATES`): STOPPED, IDLE, FRAG_LOADING, PARSING, PARSED, ENDED, ERROR,
   WAITING_LEVEL; any other name is sent as `OTHER`.
4. Proxy `services/viewer/request-demand.js:31` (`STATES`) lists the names it keeps; any other becomes `OTHER`
   (`streamOf`, `:67-74`). The release chain of `demandJobsOf` (`:486-529`) ends in `request-release-unavailable`
   for a state no branch names (`:527-528`).
5. hls.js 1.7.5 (server `package.json:31`): `audio-stream-controller.ts:259-275` `WAITING_TRACK` becomes
   `WAITING_INIT_PTS` once the track's details exist; `:685-701` a fragment whose `initPTS[frag.cc]` is unknown is cached
   (`waitingData`) and the state is `WAITING_INIT_PTS`. `inFlightFrag` is `{ frag: this.fragCurrent, state }`
   (`base-stream-controller.ts:255-257`), and `fragCurrent = null` is set only at `:194`, `:2364`, `:2398`, `:2777`
   (stop and reset paths), so in `WAITING_INIT_PTS` the entry still names the fragment (`frag.sn`).

## 2. Decisions

### 2.1 Keep the two names

`STATES` (`request-demand.js:31`) gains `"WAITING_INIT_PTS"` and `"WAITING_TRACK"`. The comment above it ("the hls.js 1.7.5
stream states the wire names") is extended with the two names.

### 2.2 `WAITING_INIT_PTS` is delivered

In `demandJobsOf`, in the chain after the `PARSING`/`PARSED` branch that sets `delivered = true` (`:496-499`), add

```js
} else if (stream.state === "WAITING_INIT_PTS" && stream.sn === required.index) {
  // The fragment's bytes arrived before the picture's first timestamps; the page holds them and demuxes them when
  // the picture is parsed. It is no link work (design 2.2).
  delivered = true;
  release = { kind: "released", at: 0 };
}
```

The branch stands after `if (asked)` (an open media request for the fragment is read first) and before the
`STOPPED` branch. A `WAITING_INIT_PTS` stream with another `sn` (or `sn: null`) reaches the final `else` and is
`request-release-unavailable` with `releaseNamed` as today. `fact.class` becomes `completed` through the existing line
`fact.class = delivered ? "completed" : release.kind`.

Why `at: 0` and delivered: the same fact as `PARSING` (`:496-499`): every byte has arrived, nothing waits on the link;
what the stream waits for is the picture's timestamps, which the forecast already schedules as the picture's own job.

### 2.3 `WAITING_TRACK` waits for a playlist

The `WAITING_LEVEL` branch (`:514`) becomes `stream.state === "WAITING_LEVEL" || stream.state === "WAITING_TRACK"`:
the stream waits for a playlist; an open playlist request of this track with a known `playlistBytes` is the dependency,
otherwise `playlist-release-unavailable`, as for `WAITING_LEVEL`.

### 2.4 Not changed

`LOADING_STATES` (`:262`) and `loaderFragmentOf` are unchanged: the required fragment still comes from the open
request or the held test, so `sn !== required` stays unavailable (AC-36). The stored-forecast marks are unchanged: a
stream's `state` and `sn` are marks already.

## 3. Order and pairing

Merges and ships first. Server `audio-waits-reported` (AC-37) merges after the add-on release that carries this commit:
until the server sends the names, the proxy still receives `OTHER` and answers as today, so this commit changes nothing
in the field on its own.

## 4. Docs and log

1. `docs/browser-proxy-contract.md`, net-report row (`streams ... any other state name is OTHER`): list the stream
   states the proxy keeps, with the two new ones.
2. `docs/playback-start-forecast.md`, the paragraph on the page's streams (around "`STOPPED` stream the page marks"):
   one sentence each for `WAITING_INIT_PTS` (delivered) and `WAITING_TRACK` (as `WAITING_LEVEL`).
3. Log: the readiness line's stream fact and `unavailableDemand` already print `state`; the field reading of AC-35 (1) is
   0 `request-release-unavailable` after the encode-rate line, and any audio stream fact with `state` named.

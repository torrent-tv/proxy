# Design: browser request demand and shared link work in the start forecast

Line numbers are at proxy `origin/main` 3f10cec7 (server `origin/main`
d123f6b); the implementer re-locates by name after rebasing on #255 and #256
(§10). hls.js references are to `hls.js@1.7.5` (`src/`), the version pinned in
server `package.json`; read from the npm tarball, not from the Mac's
`node_modules` (1.7.4 there). Times in the scenarios are seconds from the
forecast snapshot (`now`).

## 1. Facts

Each fact names its anchor; anything unmeasured is in §11.

1. **The schedule today.** `predictPlaybackReadiness` builds one
   `transferJobs` entry per fragment not already held by the page with
   `readyAt = producedAt` (`playback-readiness.js` `transferJobs.push`, ~L720)
   and `scheduleTransfers(transferJobs, link)` (L1026) serves "the earliest
   released fragment" per stream: a job's start is
   `max(linkFreeAt, job.readyAt, trackFreeAt)`; `trackFreeAt` is the end of the
   stream's previous fragment *as the page processes it* (#260, merged:
   `completionAt`). "Released" there means produced. The audio-ready-at-1 s,
   video-at-10 s case already completes at 11 s (`playback-readiness.test.js`,
   "a ready audio fragment uses the shared link while video production is
   unfinished").
2. **The tail is a separate bundle.** `scheduleTail` (L1235) prices the film
   after the near window as one fluid transfer of every track's bits starting
   at `deliveryStart = max(transferFinish, earliestTrackStart)` (L1350), where
   `transferFinish` is the latest near delivery of any track. Audit §7.5:
   "the near/tail queue split is an approximation".
3. **hls.js releases a stream's next request only after the previous is
   buffered, and only below the forward limit.**
   1. State after a fragment is `PARSING`, then `PARSED`; `FRAG_BUFFERED` →
      `onFragBuffered` → `fragBufferedComplete` sets `State.IDLE`
      (`stream-controller.ts` L963–985, `base-stream-controller.ts` L892–908).
   2. In `IDLE`, `doTickIdle` returns without a request while
      `bufferInfo.len >= maxBufLen` (`stream-controller.ts` L319–322;
      `audio-stream-controller.ts` L372, L399). Both controllers read the same
      figure: `Hls#maxBufferLength` is `streamController.maxBufferLength`
      (`hls.ts` L1059; `stream-controller.ts` L1584–1590 =
      `getMaxBufferLength(levelInfo.maxBitrate)`).
   3. So a stream has at most one media request open. The page already relies
      on it (`hls-player.js`: "hls.js keeps one fragment outstanding per
      track") and `restartLoadAt` reads the public `Hls#inFlightFragments`
      (`{ main, audio }` → `{ frag, state }`, `hls.ts` L670, `base-stream-controller.ts`
      L255).
4. **The init request is made with the fragment's.** `loadInitSegmentIfNeeded`
   starts inside the same fragment load (`base-stream-controller.ts`
   L1063–1090: `Promise.all([keyLoadingPromise, initDataPromise])`), so the
   init and the first media request are released together and both occupy the
   link; the init is requested once per session (`SegmentServing.js`: "cache
   the FIRST one … the player fetches it once").
5. **Two init alternatives exist on the proxy** (`SegmentServing.js` init
   branch, ~L231–250): a retained init (`segmentStore.initOf`); else, when the
   output cuts at given times (`cutsAtGivenTimes(session)`), the init is lifted
   from the first published piece (`#initFromFirstSegment`, answers null until a
   piece is published); else the file the run writes at its opening
   (`readFile(…, initFileName)`, `ENOENT` until written). The choice is a fact
   of the output, not a formula per container.
6. **Where the page issues every request.** Every request of the page passes
   `WebRtcProxy.fetch` (`webrtc-proxy.js` L1184), which holds the open set
   (`#pending`, L259, L1226: `startedAt`, `path`, `channel`, `chunks`) and
   sends `http.cancel` on abort (L1247). Control and media may use two
   channels or two SCTP associations (`isBulkPath` L114 and
   `#controlChannelFor`) on one network path (`first-frame-wait-model.md` §4:
   R5.m media connection, R5.c control connection, R5.n "the network path…
   capacity not measured; the link probe measures only R5.m").
7. **The report already carries the capture.** `net-report.js` builds the body
   with `captureRevision`, `appendEpoch`, `appendSnapshotAt`, `bufferedRanges`,
   `bufferLimitSeconds` (L356–392) every 1.5 s (`REPORT_INTERVAL_MS`, L30) and
   on `reportNow`; the proxy keeps `bufferedRanges` only when `useCapture`
   holds (`Viewer.js` `netReport`, L709). `bufferLimitSeconds` is the
   page's ceiling (`BUFFER_CEILING` event), not the figure hls.js gates on.
8. **The page starts loading late on purpose.** `autoStartLoad: false`
   (`hls-player.js` L1224); `startLoad` is called by page code (L1654). Before
   it, a stream is `STOPPED`.
9. **`FRAG_LOADING` is logged only with `?waitTrace=1`** (`wait-trace.js`
   L199); the forecast never sees it.

## 2. Principle

The link is **one machine scheduled with release dates and precedence
constraints** (single-machine scheduling, Graham notation `1 | r_j, prec | ·`),
dispatched **non-delay** (work-conserving): whenever the link is free and a job
is eligible, the link serves the eligible job with the earliest eligibility.
For makespan any non-delay schedule is optimal on one machine, so AC-1's 11 s
is the optimum, not a tuned figure. The release date of a job is a
**measured fact or it is unknown**: no release is inferred from production
readiness, and a job with no release fact is not placed (it is named). The
per-stream outstanding limit is a **precedence chain** (one open request per
stream, next after the previous is buffered), which is the page's own
mechanism (fact 3), not a fitted constraint. This extends the scheduler of
#185/#260; it is not a second engine.

Why not earliest-deadline-first among released jobs: the forecast's quantity is
the delay that makes every presentation deadline met; the order among released
jobs affects only which deadline is missed first and no fact says hls.js or the
proxy orders by deadline. Non-delay earliest-eligible keeps the order the code
has today and the replay of audit §6 (11 s) unchanged.

## 3. Wire contract: page → proxy, field `requestDemand` of the net report

Amended for torrent-tv/meta#574: the field stands in the `report` of the viewer's store
(`docs/browser-proxy-contract.md`, "The report"), not in a request `net-report`. It has no `epoch`, a path has no
`generation`, and a later report replaces the earlier one with no revision compared. The sections below
describe the form at the time of this change.

Owner of each fact: the page owns what it asked, when, and whether it cancelled;
the proxy owns sizes, init alternative and playlist bytes. The page sends no
size it does not know and the proxy keeps no copy of what the page owns beyond
the latest capture.

```
requestDemand: {
  available: true,
  epoch: string,                    // = appendEpoch of the same report
  snapshotAt: number,               // = appendSnapshotAt: ages below are at this moment, page clock
  forwardLimitSeconds: number|null, // Hls#maxBufferLength, the figure both stream controllers gate on
  streams: { video: Stream|null, audio: Stream|null },   // from Hls#inFlightFragments (main, audio)
  open:   Request[],                // requests with no outcome yet, at most MAX_ENTRIES (the first opened)
  closed: Request[],                // outcomes in the last 30 s (SAMPLE_WINDOW_MS), at most MAX_ENTRIES
                                    // (the ones closed most recently), in the order opened
  cut: { open: integer, closed: integer }
                                    // what the page left out for want of room (§14 D1): entries dropped from
                                    // `open` and from `closed`
}
| { available: false, reason: "http-transport" | "no-player" }

Stream  = { state: "IDLE"|"FRAG_LOADING"|"PARSING"|"PARSED"|"WAITING_LEVEL"
                  |"STOPPED"|"ERROR"|"ENDED"|"OTHER",     // hls.js State; any other name → "OTHER"
            sn: integer|null,                              // frag.sn of fragCurrent
            releasedAgeMs: number|null }                   // snapshotAt − frag.stats.loading.start
Request = { id: string,            // `${method} ${path without consumer} #${attempt}`, ≤ 240 chars
            path: string,          // pathname + query without `consumer`, ≤ 200 chars (keeps `generation`)
            method: string,
            link: "media"|"control",         // channel the request left on
            attempt: integer ≥ 1,            // nth request of this method+path in this epoch
            releasedAgeMs: number ≥ 0,       // snapshotAt − the moment fetch() sent it
            receivedBytes: integer ≥ 0,      // open: body bytes so far; closed: final body bytes
            closedAgeMs?: number ≥ 0,        // closed only
            outcome?: "completed"|"cancelled"|"failed"|"replaced" }  // closed only
```

Caps (`MAX_ENTRIES` 64, path 200 characters, `id` 240 characters) are chosen
validation bounds with no measured basis, named constants in both repositories
(`server` `request-demand.js`, proxy `request-demand.js`) and marked chosen;
they change together. A cap decides only how much is sent, never whether the
report is valid: what a cut means to the schedule is §5 ("What a cut means"). `SAMPLE_WINDOW_MS` (30 000 ms) is the page's existing
sample window (`append-service.js`, `fragment-service.js`).

Rules (identity and cancellation):

1. `id` is unique within a report. A repeat of a request (same method and
   path) is a new `attempt` and a new `id`; a repeat of a media, init or playlist
   request is made after the earlier attempt ended and it is in `closed` with its
   outcome. Two entries with the same `id`, an `open` entry that is also in
   `closed`, or two open media, init or playlist entries of one method+path make
   the capture invalid (`request-demand-invalid`). Two open entries of one
   method+path of any other kind (control, probe, other) are two requests the
   page's independent loops made at once, each its own job (§14 D3).
2. A request replaced on a new connection (`TransportReplacedError`, loader
   `load()` again) closes the old attempt as `replaced` and opens the next.
   An abort closes it as `cancelled` at the abort, before any later request.
3. The snapshot replaces the previous one; it is not cumulative. `closed` is
   the page's evidence that a request ended; its sizes are the measured size
   source for control requests (§7). It is history: a cut of it is counted in
   `cut.closed` and does not invalidate the capture (§14 D1).
4. Ages are on the page clock and are interpreted only with the capture they
   come with (same `epoch`, newer `captureRevision`), exactly as the buffered
   ranges (`bufferCapture.validity`); nothing subtracts two hosts' clocks.

## 4. Proxy intake

1. `routes/api/transcode-sessions/net-report/post.js`: pass
   `requestDemand: body.requestDemand` beside `appendService` (L144–145) as an
   object or `undefined`.
2. `Viewer.js`: new `requestDemandSnapshot(value)` beside
   `appendServiceSnapshot` (L84) validating every field of §3 (types, ranges,
   caps, rule 1; `cut.open` and `cut.closed` are safe integers of at least 0, and
   a `cut.identity` an earlier page stated is not read; a report without `cut`, one that carries only the
   earlier `truncated`, is malformed: no compatibility with the earlier contract)
   and returning `{ available: true, … }`,
   `{ available: false, reason }` (page said so) or `null` (malformed); stored
   in `netReport.requestDemand` and `netReport.requestDemandReceivedAt` **only
   when `useCapture`** holds, preserved when `stale || staleCapture`, else
   cleared — the same three-way rule as `bufferedRanges` (L709). It is not
   cumulative, so no monotonicity check. `Viewer.js` logs the edges of the set:
   `request demand <session> consumer=<id>: opened <id> releasedAgeMs=<n>` for
   an `id` new since the previous used report, `closed <id> outcome=<o>
   bytes=<n> closedAgeMs=<n>` for one new in `closed`, once each. The memory of
   what was logged is the ids of the last used report and its `epoch`, kept
   apart from the stored report so that clearing the stored report does not
   make the next one log its closed records again; the first used report of an
   epoch logs its `closed` records too (§14 L).
3. `ViewerRequests.#forecast` (the `tracks.push` at L1034 and the `input` at
   L1113): add `input.requestDemand = { capture, report, receivedAtAgeMs,
   outputs }` where `capture` is the `bufferCapture` record used for the
   buffered ranges, `report` is `netReport.requestDemand` (or
   `{ available:false, reason:"no-report" }`) and `outputs` maps each track to
   the proxy facts of §5 (segment sizes already in `segmentSizesBytes`;
   `initFacts`, `playlistBytes` per output). The proxy's own facts are looked
   up where `ViewerRequests` already reads them (`segmentStore`, `outputs`);
   no new host method is needed beyond `initFactsOf(output)` and
   `playlistBytesOf(output)`, each a plain reader over `segmentStore.initOf`,
   `cutsAtGivenTimes(output)` and the output's `playlistText`.
   `forecastInputState`/`browserServiceFingerprint` (L56–70) gain the demand
   fingerprint so the readiness line is rewritten when the demand changes.

## 5. Jobs and release classes: `services/viewer/request-demand.js` (new, pure)

```js
/**
 * @param {{ report, capture, tracks: Array<{ id, outputIndex, sessionId, initFacts, playlistBytes,
 *   segmentSizesBytes, segments, clientRanges }>, positionSeconds, generation, now }} input
 * @returns {{ jobs: LinkJob[], streams: StreamFact[], unmodeled: Array<{kind, reason, track?}>,
 *   unavailable: { reason: string, … } | null, summary: object }}
 */
export function demandJobsOf(input)
export function requestDemandSnapshot(value)      // the validator of §4 (used by Viewer.js)
export function demandOfPath(path, outputs)       // { kind, trackIndex, index, generation } | null
```

`demandOfPath` classifies a reported path with the proxy's own route grammar
(`/transcode/:sessionId/:fileName`, `/v/:height/:fileName`,
`/a/:trackIndex/:fileName`, `server.js` L830–848), `segmentFormat.initFileName`,
`isSegmentFileName`, `segmentIndexFromName`, `PLAYLIST_FILE_NAME`/`isOutputName`,
`/api/link-probe?bytes=N`, `/api/transcode-sessions/:id/{progress,seek,
net-report,release,fragment-far}`; the URL grammar has one owner (the proxy).
Kinds: `media`, `init`, `playlist`, `probe`, `control`, `other`.

**Release classes** of a media job of stream `s`, segment `k` (the next fragment
the stream loads).

*Who owns `k` (field amendment 2026-12-19, §14 D2).* The fragment a stream is
loading is the page's fact: the hls.js stream controller decides it from its own
buffer, and the page reports it (`streams[s].state` and `sn`, and the open media
request of the current viewing). The forecast's held test (below) is a second
reading of the same fact, made on another clock from ranges and tolerances that
copy hls.js's finder; the field shows the two disagree (§14 D2). So `k` is read
from the page when the page names a fragment, and from the held test only when it
names none:

1. An open media request of the stream at the current generation names `k` (its
   index). When `streams[s].state` is `FRAG_LOADING` with an `sn` that is not that
   index, the page contradicts itself: `request-release-unavailable`, detail
   `loader-disagrees` with `pageSn` and `openIndex`; neither is chosen. A
   fragment the page names that the playlist does not list is also
   `request-release-unavailable`, detail `loader-fragment-unknown` with the
   `segment`: a page-named fragment is never read as no demand. (Coordinator
   amendment 2026-12-19, accepting the implementer's addition in e5b129fe.)
2. With no such request, `FRAG_LOADING` with an `sn` names `k = sn`
   (released at the stream's `releasedAgeMs`), and `PARSING` or `PARSED` with an
   `sn` names `k = sn`, received in full (`delivered`).
3. Any other state names no fragment (`IDLE`, `WAITING_LEVEL`, `STOPPED`, ...):
   `k` is the forecast's held-test reading, below, and the result says so
   (`source: "held-test"`, §8).
4. A fragment the page names is pending whatever the held test says of it (it is
   on the link, with its remaining bytes), and a fragment of the stream with an
   index below it is held: the loader passed it, the stream asks in order
   and holds one request, so the page has its bytes. The page's ranges must
   agree: a passed piece whose served end lies after the position joins only
   when the page's ranges hold part of it (a range overlaps its served range).
   A passed piece after the position that the page holds none of contradicts the
   loader: `request-release-unavailable`, detail `loader-ahead-of-page`, with the
   `segment`, `pageSn` and `openIndex`; never held (review round 1 of proxy#111,
   finding 1: `sn` 3 with the page holding 0-10 s read as ready). The test is
   presence, not completeness: hls.js 1.7.5 starts the next fragment only after
   the previous one's append completed (`buffer-controller.ts:1215-1243` fires
   `FRAG_BUFFERED`, `base-stream-controller.ts:924` sets `IDLE`, and loading
   starts only from `IDLE`, `stream-controller.ts:232-234`), and the page reads
   the stream state and `SourceBuffer.buffered` in one synchronous report. A
   passed piece is therefore whole on the page unless the report is false; the
   gap is still measured in `heldShortBySeconds` (review round 2). Such a piece is no job, and
   its served ranges join what the page holds at time 0, as a held piece's do, so
   the continuity test sees no hole where the page's range ends short of the
   piece's served end (the field case of §14 D2: 0.104 s short at segment 4). The
   one exception is the round-3 rule: a piece ending within the player's seek
   tolerance of the position is still priced. Competing jobs (two progress
   polls, a poll and a fragment) start on the link in the order of their
   reported release time, ties by job order, as the link serves the earliest
   released request when it becomes free. (Coordinator amendment 2026-12-19:
   the test writer showed that "not pending" alone left those ranges out and gave
   `media-continuity-unavailable` in the field case.) The schedule loop skips such
   pieces as it skips held ones, and `predictPlaybackReadiness` takes the page's `k` before the loop,
   from one pure function of `request-demand.js` that `demandJobsOf` also uses,
   so the two never read the report twice.

*The held-test reading* (used when the page names none, and always computed so the
log can show both). `k` per track is the first segment, other than one ending within the player's seek tolerance of the
position, that the forecast's own held test does not count as held: the one
predicate the schedule loop uses (`playback-readiness.js`, placed
`segment.ranges` from `mediaRanges` against the widened `heldRanges`, with
`contains` and `endsWithinPlayerSeekTolerance`), extracted into one function
that both the schedule loop and the held-test reading (`heldTestPieceOf`) call; segments
without placed ranges (`tailSegments`) fall back to their nominal bounds through
the same function. `predictPlaybackReadiness` passes `heldTestIndex` and the page's
`loader` (`loaderFragmentOf`) to `demandJobsOf`.
Called with neither `loader` nor `heldTestIndex` (unit tests of `request-demand.js` only),
`demandJobsOf` reads the page's ranges against nominal bounds; production always
passes it, so the forecast holds no second comparison of its own. A fragment's
served timestamps differ from its nominal boundary and float sums are inexact.
The required fragment for matching the page's request is the one hls.js asks
for: hls.js 1.7.5, the version the page ships, takes the fragment that contains
the position and skips one ending at or before it (`fragment-finders.ts:143-181`,
`maxFragLookUpTolerance` 0.25 by default, `config.ts:463`). So the required
reading skips a piece that ends within the player's seek tolerance of the
position, while the schedule loop still prices that piece. Tail pieces are read
in seconds on the page's clock (`fromSeconds`), as the schedule loop keeps them,
never rescaled to the forecast's unit (coordinator amendments 2026-12-19, review
rounds 1-3 of proxy#109; round 3 corrected the coordinator's round-2 reading of
the boundary piece). Whether the held-test reading agrees with the fragment hls.js
asks for after an `IDLE` stream is not measured: assumption A8, with its line
(§8 `demand.required`).

| Class | Condition (page fact → proxy reading) | Release time |
|---|---|---|
| `released` | an `open` request for (`s`, `k`) at the current generation, or `FRAG_LOADING` with `sn` = `k` (rule 2 above) | `−releasedAge` (report receipt basis, §11 A3), start no earlier than 0 |
| `chained` | every job of the stream after its first: the stream's previous request is not yet buffered (the first job is never `chained`: the page names it, rules 1-3 above) | the previous job's `completionAt` (#260's processing end), as `trackFreeAt` does today |
| `now` | `IDLE` and `forwardSeconds(s) < forwardLimitSeconds` | 0 (the stream asks as soon as the report is read) |
| `gated` | `IDLE` and `forwardSeconds(s) ≥ forwardLimitSeconds` | none: it waits for playback; **named** `playback-gated-release`, not in the queue |
| `dependency` | `WAITING_LEVEL`: an open `playlist` request of the output exists | after that request's completion |
| `unknown` | `STOPPED`, `ERROR`, `ENDED`, `OTHER`, `WAITING_LEVEL` with no open playlist, no `forwardLimitSeconds`, no report, or `loader-disagrees` (rule 1 above) | none; reason named |

`forwardSeconds(s)` = `contiguousEnd(clientRanges(s), at) − position` (the
proxy's exact media time, `media-time.js`); hls.js's `maxBufferHole` tolerance
is not modelled (§11 A6). A required job whose class is `unknown` makes the
forecast unavailable (`request-release-unavailable`, naming track, state, and
segment); a `gated` job is not placed and is named in `summary.futureDemand`.

**Size of a job (remaining bits at the snapshot).** Media: the existing size
(`segmentSizesBytes` exact, else bitrate × seconds) minus `receivedBytes` of its
open request; `receivedBytes` greater than the size makes the capture
`request-demand-inconsistent`. Init: `initFacts.bytes` (retained size); playlist:
`playlistBytes`, which `ViewerRequests` gives as the byte length of the output's
synthetic playlist text and as `null` when the output serves ffmpeg's own
playlist file (`useSyntheticPlaylist` false: its size is unknown, never 0); probe: `bytes` in its path; control and `other`: the
`receivedBytes` of the newest `closed` request of the same kind and route in
this epoch with outcome `completed`, 0 included (a 204 answer is a measured size
of 0), else unknown. Bytes that arrived after the snapshot are not known;
the remaining size is an upper bound (§11 A4).

**Required and competing demand.** Required: media of the tracks the viewer
needs (`requiredAudio`), their init (when the output has one) and the playlist
of an output a required stream waits on. Competing: probe, control, `other`,
and any request of a generation that is not current (a seek's earlier viewing:
its bytes still travel). An unknown size of a required job →
`init-size-unavailable` / `playlist-release-unavailable` /
`segment-size-unavailable`; of a competing job in flight →
`competing-demand-size-unavailable`; the forecast is unavailable with the
reason and `unavailableDemand: { id, kind, track }`. Future competing demand
(the next poll, report or probe) has no release fact in the report: it is not
scheduled and it is always named, whether or not a competing request is open,
`summary.unmodeled: [{ kind: "control-future",
reason: "release-by-timer-not-reported" }]`.

**What a cut means (field amendment 2026-12-19, §14 D1).** The page says what it
left out per list (`cut`, §3). The capture is invalid only for a cut of what the
schedule needs: `cut.open > 0` (an open request may be missing) is
`request-demand-invalid` with detail `open-cut`, `entries` (the length of `open`)
and `cut`. (A `cut.identity`, an `id` may repeat, was `request-demand-invalid` with
detail `identity-cut` until torrent-tv/meta#239, change `identity-cut-removed`, 2026-12-22: the page no longer states it
and a repeated `id` is `duplicate-id`.) `cut.closed > 0` is history trimmed: the proxy reads
`closed` only to check that ids are unique, which a cut cannot break, and to take
the newest completed size of a control route (below), which a cut can only
remove, so the capture stays valid and `summary.report.cut` says it (§8). A
competing request whose size would come from a `closed` record that is not
there is `competing-demand-size-unavailable`, named with `closedCut` when
`cut.closed > 0`, so the field reading says why.

**Identical open requests (§14 D3).** Two open entries of one method+path of kind
`control`, `probe` or `other` are two requests, each its own competing job with
its own release and `receivedBytes`, and each of the size of the newest completed
request of the route. They are named in `summary.overlap`. Two open media, init
or playlist entries of one method+path remain invalid (§3 rule 1); two open media
requests of one stream remain `two-media-open-on-stream` (A1).

**A report that is not used.** When `Viewer` drops a report's `requestDemand`
(malformed, or its epoch differs from the capture's), it logs one line on the
edge, when the state turns from used to dropped or the reason changes:
`request demand <session> consumer=<id>: dropped reason=<invalid|epoch-mismatch>`;
`docs/logs.md` names the line.

**Init alternatives** (`initFacts`, from `ViewerRequests`):

| `initFacts.alternative` | Proxy fact | Init readable at | Bytes |
|---|---|---|---|
| `retained` | `segmentStore.initOf(outputKey)` is non-empty | already (job completed, zero remaining) | its length |
| `run-open` | not retained, `!cutsAtGivenTimes`, the file is written by the run | the run's opening complete = `productionStartAt` of the output's first run (#256's per-run opening; until #256 lands, the existing `startupRemainingSeconds` start) | unknown until written → `init-size-unavailable` |
| `first-piece` | not retained, `cutsAtGivenTimes` | production complete of the first published piece (`productions[first].at`) | unknown until a piece is published → `init-size-unavailable` |

The init is a job outside its stream's media chain: hls.js requests it
together with the first fragment (fact 4), so the two are not serial. The init
is `released` when an open init request exists, else it gets the media job's
class; on the link it ties before its media fragment (lower `order`) and uses
the same capacity. The media fragment's **completion** (not its transfer)
depends on the init's completion (`completeAfter`): the fragment is complete
when both are delivered and processed.

**Link identity.** Every job has `linkId = "viewer-path"`; `link: "media" |
"control"` in the report is kept for the log only. Two channels are two queues
of one link until a measurement (§11 A2) shows a separate capacity; the
capacity is the measured `linkReadings` curve of the media connection (R5.m),
and a control transfer's bits are charged to it once.

## 6. Schedule: `services/viewer/link-schedule.js` (new, pure)

`scheduleTransfers` (L1026, with #260's `measured`/`browserSeconds` page queue)
moves here unchanged in its first commit (a pure move: existing tests pass);
then it changes.

```js
/**
 * @param {Array<{ id, kind, stream, order, sizeBits, readyAt,
 *   release: { kind: "released"|"chained"|"now"|"dependency", at?: number, after?: string },
 *   after?: string[],           // must complete before this job may start (playlist → media)
 *   completeAfter?: string[],   // this job's completion waits for these (init → its media fragment)
 *   measured?: boolean, browserSeconds?: number }>} jobs   // placed jobs only; `stream: null` = outside any chain
 * @param {{ finish: (bits, startAt) => number }} link
 * @returns {{ transfers: Array<{ id, startAt, deliveryAt, completionAt }>, pageFreeAt: number }}
 */
export function scheduleLink(jobs, link)
```

Eligibility `eligibleAt(job) = max(job.readyAt, releaseAt(job), completionAt of
every id in job.after, completionAt of the stream's previous job)`, where
`releaseAt` is `max(0, at)` for `released`, the named job's completion for
`chained`/`dependency`, 0 for `now`. The link serves, whenever it is free, the
job with the smallest `eligibleAt`; ties by `releaseAt`, then `order`. Start =
`max(linkFreeAt, eligibleAt)`; `deliveryAt = link.finish(sizeBits, start)`; the
page-processing queue of #260 is applied to media jobs as today. The media jobs
of a stream run in `order`, one at a time (init, playlist, probe and control
jobs have `stream: null`); `completionAt = max(deliveryAt, completionAt of
every id in completeAfter) + browserSeconds`; a job `after` itself, a missing id or a cycle throws (a
programming error, tested). Invariants the tests check on generated cases:
no two transfers overlap on the link; a job never starts before its
`eligibleAt`; the link is never idle while a job is eligible (non-delay); one
stream has at most one job on the link or in the page's queue at a time.

## 7. Near and tail (`playback-readiness.js`)

1. Job assembly: where `transferJobs.push` stands, add the job fields of §5
   (`kind`, `stream`, `release`, `after`); init, playlist, probe and control
   jobs are built by `demandJobsOf` and appended with `order` below the media
   jobs of their stream. `predictPlaybackReadiness` returns early with the
   `demandJobsOf` unavailable reason before scheduling.
2. Tail merge. `scheduleTail` replaces `deliveryStart = max(transferFinish,
   earliestTrackStart)` for the **released part of the tail**: per track, one
   fluid job with `readyAt = that track's tail production start`, stream = the
   track, `order` after its near jobs, bits = the track's tail bits whose media
   time is before `position + forwardLimitSeconds`; it is `chained` after the
   track's last near job, so it starts when that track's last near fragment is
   processed, not when every track's near fragments are. The tail bits at or
   beyond `position + forwardLimitSeconds` are `gated`: priced as today (one
   fluid transfer after the merged schedule's last delivery) and named in
   `summary.futureDemand` with `fromSeconds`. The `completedAt = max(latestTrackFinish,
   deliveryAt, …)` of #260 is kept. When `forwardLimitSeconds` is absent the
   whole tail stays gated.
3. Merge only on a release fact: the tail job of a track is merged only when
   that track's stream state is `released`/`chained`/`now`; with `unknown` the
   forecast is unavailable (`request-release-unavailable`), with `gated` the
   job is not merged. The same function builds near and tail, so order across
   windows is the one stream chain.

## 8. Result and log

New fields on the forecast result (`result(...)` unchanged for the old ones):

```
demand: {
  jobs: { open, released, chained, now, dependency, gated, unknown, completed },
  linkId: "viewer-path",
  init: [{ track, alternative, bytes, readyAtSeconds }],
  futureDemand: [{ kind: "playback-gated-release", track, fromSeconds }],
  unmodeled: [{ kind, reason, track? }],
  tail: { mergedUntilSeconds, gatedFromSeconds },
  // field amendment 2026-12-19 (§14):
  report: { open, closed, cut: { open, closed } },   // sizes of the lists used, and what the page cut
  required: [{ track, index, source: "page" | "held-test", state, sn, heldTestIndex, heldShortBySeconds }],
  overlap: [{ kind, route, open }]     // identical open requests of one route: kind and `method path`, how many
}
unavailableDemand?: { id?, kind, track, state?, segment?, sn?, pageSn?, openIndex?, heldTestIndex?, detail?, entries?, cut?,
                      closedCut? }
```

`required` has one row per track: `index` is the fragment the
schedule treats as the stream's next (null when the page holds the rest),
`source` says who named it (§5), `state` and `sn` are the page's stream as
reported (null when it reported none), `heldTestIndex` is the held-test reading,
always computed, and `heldShortBySeconds` is, when `source` is `page` and
`heldTestIndex` is below `index`, how far the page's range that contains the
start of the held-test piece ends short of that piece's served end, in seconds
(null when no range contains the start, or when the two agree). It is the
measurement D2 lacked: the held test said "not held" for a fragment the loader had
already passed, and the line now gives the gap. `request-release-unavailable`
names `state`, `sn`, `openIndex` and `heldTestIndex` besides `segment`, so the
line says at once which of the page's and the held test's readings it stopped on.

New reasons: `request-demand-unavailable` (no report / page says
`available:false`), `request-demand-invalid`, `request-demand-inconsistent`,
`request-release-unavailable`, `init-size-unavailable`,
`playlist-release-unavailable`, `competing-demand-size-unavailable`.

Log: the existing `playback readiness` line (`ViewerRequests` L1225) carries
`demand` (jobs per class, init alternative per track, unmodeled, tail merge
edge, and since the field amendment `report`, `required` and `overlap`); it is
rewritten on a demand fingerprint change, and the fingerprint includes `cut`, each
`required` row's `index` and `source`, and `overlap`. `Viewer.js` logs the
open/closed edges (§4.2). A field reading therefore joins page release
(`FRAG_LOADING` of `?waitTrace=1`, `id` = method + path + attempt) to the
proxy's `http-start`/response lines by path and attempt, and shows per forecast
whether a fragment was `released`, `chained` or `gated`.

## 9. Test plan

Pass/fail command for the change (never the whole suite):

```
npm run lint && node --require ./test/no-torrent/support/refuse-torrent.cjs --test \
  test/no-torrent/link-schedule.test.js test/no-torrent/request-demand.test.js \
  test/no-torrent/viewer-report-request-demand.test.js \
  test/no-torrent/playback-readiness-demand.test.js \
  test/no-torrent/viewer-requests-request-demand.test.js \
  test/no-torrent/playback-readiness.test.js test/no-torrent/forecast-tail.test.js \
  test/no-torrent/playback-start-regressions.test.js test/no-torrent/source-service.test.js \
  test/no-torrent/viewer-forecast-parity.test.js test/no-torrent/audio-buffer-continuity.test.js \
  test/no-torrent/browser-processing.test.js test/no-torrent/composition-root-states-no-facts.test.js
```

All of it is pure values and fakes; no file starts a torrent (checked
statically by `scripts/check-tests-start-no-torrent.mjs`, which CI runs). The
whole `npm test` is CI only; every file above also runs locally under the
no-torrent guard (`--require refuse-torrent.cjs`) when the owner permits a run
of these classes; the `test` plan stage runs none (this stage ran none).

| AC | File (new unless noted) | Asserts | Where it runs |
|---|---|---|---|
| 1 | `link-schedule.test.js` | spec scenarios "Audio ready at 1 s, video at 10 s", "Release after ready", "No reservation by video" with the numeric results; invariants over generated cases (seeded) | local + CI |
| 1 | `playback-readiness-demand.test.js` | the same case through `predictPlaybackReadiness` with all fragments `released`: deliveries 2 and 11 | local + CI |
| 2 | `link-schedule.test.js` | "Produced but unreleased", "Per-stream limit" | local + CI |
| 2 | `request-demand.test.js` | identity: repeat is a new attempt, cancel closes the earlier attempt, partial `receivedBytes`, duplicate/inconsistent captures refused, old generation is competing demand | local + CI |
| 2 | `viewer-report-request-demand.test.js` | `useCapture`/stale/preserve rule, malformed → null, edge logs once | local + CI |
| 3 | `link-schedule.test.js` | init alternatives, playlist dependency, probe and control competition, one capacity for two channels | local + CI |
| 3 | `request-demand.test.js` | `initFacts` → job `readyAt`/bytes per alternative, `init-size-unavailable`, `competing-demand-size-unavailable`, path classification | local + CI |
| 3 | `viewer-requests-request-demand.test.js` | `ViewerRequests` passes `requestDemand`, `initFacts`, `playlistBytes` and logs `demand` (recording logger, fake host as `viewer-requests-wait-estimate.test.js`) | local + CI |
| 4 | `link-schedule.test.js` | per-track chain across windows, tail job merge numbers | local + CI |
| 4 | `playback-readiness-demand.test.js` | merge when the limit justifies it, `gated` named, `unknown` → `request-release-unavailable`, near/tail order | local + CI |
| 4 | existing files above | migrated fixtures (a shared `support/request-demand.js` helper builds an all-`released` demand for existing inputs); results unchanged | local + CI |
| 4 | CI | `Required checks` green on the proxy PR; published by the release App | CI only |
| 5 | `request-demand.test.js` | `requestDemandSnapshot`: `cut` required (absent, or `truncated` alone, gives null), counts safe integers of at least 0, an `identity` field not read; `demandJobsOf`: `cut.closed` 26 with a whole `open` is not invalid and `summary.report.cut.closed` is 26; `cut.open` 1 gives `request-demand-invalid` detail `open-cut` with `entries` and `cut`; an open control request with no completed record of its route and `cut.closed` 26 gives `competing-demand-size-unavailable` naming `closedCut`; the existing test at L118 (`truncated: true`) migrated | local + CI |
| 5 | `viewer-report-request-demand.test.js` | `Viewer` keeps a report with a `closed` cut and drops one without `cut` (`dropped reason=invalid`) | local + CI |
| 5 | `playback-readiness-demand.test.js` | AC-1's deliveries (audio 2 s, video 11 s) with `cut.closed` 26 | local + CI |
| 6 | `request-demand.test.js` | the loader's fragment (rules 1-3 of §5): `FRAG_LOADING` with `sn` and an open request; `PARSING`/`PARSED` with `sn` (delivered); `FRAG_LOADING` with `sn` and no open request; `sn` null with an open request; an open request and a different `sn` gives `request-release-unavailable` detail `loader-disagrees` with `pageSn` and `openIndex`; `IDLE` names none (`source: "held-test"`); the migrated cases that expected `request-release-unavailable` for an open request one ahead of `k` | local + CI |
| 6 | `playback-readiness-demand.test.js` | spec scenarios "The loader is one fragment ahead of the held test" (segment 1 delivered at 1 s, segment 2 at 2 s, no job for segment 0), "A named fragment is pending though the held test says held", "The loader has received the fragment", "Fragments below the loader's are not pending"; `IDLE` below the limit unchanged; `demand.required` rows and `unavailableDemand` fields of §8 | local + CI |
| 7 | `request-demand.test.js` | two open `GET progress` of one path: valid, two competing jobs with their own release and bytes, `summary.overlap` names route and count 2; two open probes valid; two open media or init or playlist of one path still `open-route-twice`; the existing test at L110 narrowed to media | local + CI |
| 7 | `playback-readiness-demand.test.js` | spec scenario "Two progress polls in flight": poll 1 s, fragment 2 s, second poll 3 s | local + CI |
| 8 | `viewer-report-request-demand.test.js` | the first used report of an epoch logs each `closed` record once (at most `MAX_ENTRIES` lines), the next report logs only ids new to the memory, a report dropped and resumed in one epoch repeats no id, a new epoch logs its first closed records again; every `closed` line ends `closedAgeMs=<n>` | local + CI |
| 8 | `viewer-requests-request-demand.test.js` | the readiness line's `demand` has `report`, `required` and `overlap`; the line is rewritten when `cut`, a `required` row's `index` or `source`, or `overlap` changes and not otherwise | local + CI |

Existing tests: absence of `input.requestDemand` is the state "no demand
facts" and yields `request-demand-unavailable`, so fixtures that call the
forecast (`playback-readiness.test.js` `input()`, `support/whole-film-forecast.js`,
`forecast-tail.test.js`, `source-service.test.js`,
`playback-start-regressions.test.js`, `audio-buffer-continuity.test.js`) pass
the all-released demand of the shared helper. #256 migrates 11 files to its
track fields in the same fixtures; the test writer starts from the tip after
#256 (§10).

### 9.1 Test plan, written by the test writer (2026-12-19)

**Scope and risk.** In scope: `link-schedule.js` (high risk: the forecast's
numbers), `request-demand.js` (high: parses an untrusted page report),
`Viewer.js` intake and logs (medium), `ViewerRequests` input and readiness line
(medium), `playback-readiness.js` job assembly, new reasons and tail merge
(high). Out of scope: `server` page code (its own change), `net-report/post.js`
(a pass-through of one field, covered by the `Viewer` report tests),
`support/whole-film-forecast.js` (a separate copy of the forecast that does not
read `requestDemand`). Nothing here touches torrent startup: every test passes
plain values or uses the fake-host manager of `viewer-forecast-parity.test.js`.

**Levels and commands.** Unit: `link-schedule`, `request-demand`,
`viewer-report-request-demand`; integration: `playback-readiness-demand`
(`predictPlaybackReadiness`), `viewer-requests-request-demand` (manager of its
own store, progress route). Each file:
`node --require ./test/no-torrent/support/refuse-torrent.cjs --test test/no-torrent/<name>.test.js`.
Exit: the command at the top of this section. The five new files import the
two new modules inside each test (`await import`), so before the code exists
each `todo` test fails with `ERR_MODULE_NOT_FOUND` or, where the module exists,
with the missing field, and the file exits 0.

**Cases.** Positive: every numeric scenario of the spec (AC-1 2 s / 11 s, 11.5 s;
AC-2 1.5 s / 6 s and 1 s / 2 s / 3 s; AC-3 6 s / 9 s, 6 s / 9 s, 9 s / 10 s,
playlist 1 s / 2 s, probe 1 s / 2 s, control 1 s / 2 s / 3 s; AC-4 1 / 3 / 11 / 13 s).
Negative: every reason of §8 (`request-demand-unavailable`, `-invalid`,
`-inconsistent`, `request-release-unavailable`, `init-size-unavailable`,
`playlist-release-unavailable`, `competing-demand-size-unavailable`), malformed
reports, a stale or reordered capture, a report of an earlier viewing, a path
with a line break. Boundary: 64 and 65 entries, a 200 and a 201 character path,
5 of 10 bytes received, 11 of 10 bytes received, a forward limit equal to, above
and absent from the near window. Invariants: 200 seeded job sets (seed 259) for
`scheduleLink`: no overlap, start = max(link free, eligibility), served in
(eligibility, release, order). Not covered: the `chained` release class's
processing end (#260's `browserSeconds`, tested in `readiness-browser-processing`),
release at a positive time through `predictPlaybackReadiness` (an open request
is never released in the future; tested in `link-schedule`), a numeric
13 s tail through `predictPlaybackReadiness` (the fixture needs the whole tail
production state; the numbers are in `link-schedule`, the merge edge in
`playback-readiness-demand`).

**Shapes the tests fix** (the spec leaves them open; the implementer follows
them, a change is a change of the tests):

1. `demandJobsOf({ report, capture, tracks, positionSeconds, generation, now,
   receivedAtAgeMs })` returns `{ jobs, streams, unmodeled, unavailable, summary }`;
   a job is `{ id, kind, stream, track, segment, order, sizeBits, readyAt,
   release: { kind, at?, after? }, after?, completeAfter?, competing, linkId }`.
   `id` of a reported request is its `id`; a media job's `stream` is the track
   `id`; the media jobs returned are the next required fragment per stream.
   `summary` has `futureDemand`, `unmodeled`, `init`.
2. `tracks[i].initFacts` is `{ alternative, bytes: number | null, readyAtSeconds }`;
   `tracks[i].playlistBytes` a number; `outputs[i]` of the forecast input is
   `{ sessionId, initFacts, playlistBytes }`, in track order, `sessionId` the
   `:sessionId` of the path.
3. `unavailable` is `{ reason, ... }`; for `init-size-unavailable` it carries
   `alternative` and `readyAtSeconds`; the forecast result carries
   `unavailableDemand: { track, state, ... }` for `request-release-unavailable`.
4. `demandOfPath(path, outputs)` takes `outputs` as `[{ sessionId }]` and
   returns `trackIndex` as the position in it; only `/transcode/:sessionId/:fileName`
   and `/api/...` paths are tested (the `/v/` and `/a/` routes are not pinned).
5. A path without `generation` belongs to the current viewing; a path with an
   older `generation` than the capture's is competing demand.
6. Forecast `demand` is `{ jobs: { released, gated, ... }, linkId, init: [{ track,
   alternative, bytes, readyAtSeconds }], futureDemand, unmodeled, tail:
   { mergedUntilSeconds: number | null, gatedFromSeconds } }`, `track` the
   forecast's track id; `mergedUntilSeconds` is `null` when no tail is merged.
7. `Viewer` stores `netReport.requestDemand` and `requestDemandReceivedAt`; its
   log lines are `request demand <session> consumer=<id>: opened <id>
   releasedAgeMs=<n>` and `... closed <id> outcome=<o> bytes=<n>`. The viewer
   layer imports nothing above itself (`biome.json` viewer rule), so it writes
   them through a `log` function passed in: `new Viewer(id, now, { log })` and
   `new Viewers({ onChange, log })`; `services/server/wire-outputs.js`, which
   builds `Viewers`, passes `logger.info` of `utils/logger.js`. Without `log`
   nothing is written. Tests pass a recording `log`. (Coordinator amendment
   2026-12-19.)
8. `scheduleLink` returns `transfers` in service order.
9. The validator `requestDemandSnapshot` returns `null` for a report over the
   entry cap (64) or a path over 200 characters; a duplicate id is not its
   concern (`demandJobsOf` reports `request-demand-invalid`).
10. (Field amendment.) A report is `{ available: true, epoch, snapshotAt,
   forwardLimitSeconds, streams, open, closed, cut: { open, closed } }`;
   the helper's `report()` defaults `cut` to `{ open: 0, closed: 0 }`
   and takes it as an option, and the literal reports of `support/viewer-forecast.js`
   and `viewer-forecast-parity.test.js` carry `cut`, not `truncated`.
11. The loader's fragment is read by one exported pure function of
    `request-demand.js`, `loaderFragmentOf({ report, tracks, generation })`,
    returning per track `{ index, source: "page" | "held-test", state, sn,
    openIndex } | { unavailable }`; `demandJobsOf` takes the same result in
    `tracks[i].loader` and `tracks[i].heldTestIndex`. (The name is the tests' to
    fix; a change is a change of the tests.)
12. `summary` of `demandJobsOf` gains `report` (`{ open, closed, cut }`) and
    `overlap` (`[{ kind, route, open }]`, empty when none).

**Field amendment cases (2026-12-19, AC-5 to AC-8).** Positive: the numbers of the
spec scenarios "A closed cut is not an invalidity", "The loader is one fragment
ahead of the held test" (1 s, 2 s), "Two progress polls in flight" (1 s, 2 s, 3 s).
Negative: `cut.open` 1, `loader-disagrees`, a report without `cut`,
two open media of one path. Boundary: `cut.closed` 0, 1 and 26; `cut.open` 0 and 1;
`sn` 0 (a valid index) and null; `heldShortBySeconds` of exactly 0 (agree, null)
and 0.1. Not covered: which loops of the page overlap (the page's code, the
server change), the share of `IDLE` readings where the held test agrees with the
next loader fragment (a field measurement, A8).

**Fixtures.** `test/no-torrent/support/request-demand.js` builds reports, the
80 bit/s link and `predictWithReleasedDemand`: the forecast fixtures written
before this change (`playback-readiness`, `forecast-tail`,
`playback-start-regressions`, `source-service`, `audio-buffer-continuity`
tests) import it in place of `predictPlaybackReadiness`; it states no forward
limit, so the whole tail stays gated and their results do not change.

**Expected failure.** `link-schedule` and `request-demand` tests:
`ERR_MODULE_NOT_FOUND` for the module; `viewer-report-request-demand`:
`requestDemand` is `undefined` on `netReport`; `playback-readiness-demand` and
`viewer-requests-request-demand`: `demand` is `undefined` on the result, or the
reason is `minimum-safe-delay` where the spec names a new reason.

## 10. Order, overlap and conflict avoidance

| Item | State read | Overlap with this change | Rule |
|---|---|---|---|
| #260 | merged (proxy `3caa0e96`…, server `d123f6b`) | `scheduleTransfers`/`scheduleTail` page-processing queue, `browser-processing.js` | already in the base; `link-schedule.js` moves its code unchanged first |
| #255 (proxy PR #24, branch `chore/ttv-255-opening-work`) | open | `predictPlaybackReadiness` renamed `predictPlaybackContinuity` plus a wrapper (L270, ~L944); `ViewerRequests` `startupWork` input (the `input` at L1113 and the cleanup after the readiness line) | merges first (small); this change reads `input.requestDemand` in the inner function and adds the field beside `startupWork`; rebase, no shared lines |
| #256 (`feat/ttv-256-encoder-forecast`, local 469b8a22, not pushed) | impl running | `runStarts`/`productions`/`trackFinish` (L611–716), `startupRemainingSeconds`/`runSpans` removal in `ViewerRequests` (L1058), 11 test files | merges before this change's tests start; `readyAt = producedAt` stays the single hand-off; init `run-open` readiness reads #256's opening completion |
| This change | – | `transferJobs.push` (L720) and `scheduleTail` delivery block (L1335–1360) only | both repositories on branches `feat/ttv-259-browser-demand`; proxy merges and releases first (add-on carries it), then server |

| Field amendment 2026-12-19 | server `request-demand-report` design §7 (`cut` replaces `truncated`) | `requestDemandSnapshot`, `demandJobsOf`, `Viewer.js` edges, `predictPlaybackReadiness` loop and `heldTestPieceOf`, logs | the server amendment merges and releases first (a report with `truncated` and no `cut` is malformed to this amendment); then this one |

The OpenSpec change itself adds only new files (this folder) and conflicts with
nothing. Implementation tasks start after #255 and #256 are on `main`; the
implementer's worktree is created from that tip.

## 11. Assumptions and the measurement that settles each

| # | Assumption | Settled by |
|---|---|---|
| A1 | Each stream has at most one media request open (§1.3, read from source) | the `open` list in logged reports on the Home Assistant host never shows two media entries of one stream; a violation makes the capture invalid (`request-demand-invalid`) and is logged. The `request demand` lines of the field check of 2026-12-19 do not settle it: within one report the `opened` lines are written before the `closed` lines, so a stream's next request and its previous one appear open together; `demand.report.open` and `demand.jobs` (§8) give the count per report |
| A2 | Media and control share one capacity (`linkId`) | on the HA host, link-probe rate alone and with a concurrent control stream, same viewer path, both associations (not run here) |
| A3 | A release age is read from the report's receipt (uplink transit of the report is not subtracted) | the page's report round trip is an upper bound of that transit; a paired page-release age against the proxy's route-entry time of the same path+attempt in the logs |
| A4 | `remaining = size − receivedBytes@snapshot` is an upper bound | `receivedBytes` of a request in two consecutive reports against `now` between them |
| A5 | Init size is unknown until the init exists | proxy log of `initOf` length at first serve; if stable per output, a later change may add a measured size |
| A6 | hls.js's `maxBufferHole` tolerance and `Hls#maxBufferLength` are not different from the proxy's exact `contiguousEnd` reading at the gate | the page logs `forwardLimitSeconds` and `bufferInfo.len` at the first `IDLE` gate in a field run |
| A7 | `State` names are stable at hls.js 1.7.5 | `OTHER` maps any other name to `unknown` release; a version bump re-reads `base-stream-controller.ts` `State` (a test lists the names) |
| A8 | After a stream that names no fragment (`IDLE`), the held-test reading is the fragment hls.js asks for next | the `demand.required` rows (§8): the `heldTestIndex` of the last line with `source: "held-test"` for a stream against the `sn` of the first following line with `source: "page"` for it; disagreements and their `heldShortBySeconds` are the measurement. Until measured, an `IDLE` stream's `k` is the held test's, as before this amendment |
| A9 | The page's `sn` is the index in the segment file name the proxy classifies (`segmentIndexFromName`) | field: `segment-00205.mp4` requested while `frag-buffered track=main sn=205` and `track=audio sn=205` for the audio file `a/0/segment-00205.mp4` (`page-console.log` msgid 430-443, `proxy-window.log`); a mismatch is `loader-disagrees`, named, never chosen between |

Unknown inputs are not guessed: each is named in the result when it applies.

## 12. Forecast of the task (recorded in `~/.codex/forecasting/log.jsonl`, task `torrent-tv/meta#259`)

Self estimate written before any history: 240 min; per stage o/m/p (min, one
instance): tests proxy 25/45/90, tests server 20/35/70, implementation proxy
40/70/140, implementation server 30/55/110, review 15/30/60, release 10/20/45.
Kind `torrent-tv forecast change two repos: tests, code, review, release`;
T-shirt L (stages: tests proxy L, tests server M, implementation proxy L,
server M, review M); counted size 4 AC. Review rounds `[2, 3, 5, 8]` (round
numbers seen in torrent-tv test-writer run descriptions of #498, #500, #256,
#260). Classes not thin: n = 16, 18, 8, 26, 28, 46 for the stages and 13 for the
whole task; no class was widened. Risk: a usage-limit wait inside one agent run,
p = 3/16 (3 of 16 torrent-tv sonnet/high test-writer runs; minutes 252.3, the
median of 252.3, 706.1, 96.3). Not quantified: waiting for #255 and #256 to
merge (no source of its length yet).

| Method | P50 min | P80 min |
|---|---|---|
| self | 240 | 240 |
| class (13 top-level torrent-tv sessions) | 65.4 | 438.4 |
| stages (Monte Carlo) | 55.3 | 147.8 |
| cpm | 34.7 | 34.7 |
| pert_history | 73.8 | 100.5 |
| pert_self | 294.6 | 361.0 |
| triangular_self | 306.0 | 419.9 |
| ebs (n = 50) | 125.3 | 176.7 |
| tshirt_stages, tshirt_task, parametric, risk_history | null (no logged actuals of this kind; the release stage has no T-shirt because the script fails on a mixed token set) | |

Committed P80 (skill rule: the P80 of `class` when it is not thin):
438.4 min, from the start of the first test stage; the P80 of `stages`
(147.8 min) is a lower bound that omits the wait for #255 and #256.

## 13. Rejected alternatives

1. **Page sends only `FRAG_LOADING` events.** They carry no cancellation, no
   bytes and no state of a stream that is not loading; the schedule needs the
   open set and the gate state.
2. **Proxy infers release from its own route entries.** The proxy sees a
   request after uplink transit and cannot see a cancel that has not arrived or
   a stream that has not asked; the release fact belongs to the page.
3. **Schedule the tail ASAP after the near window (today).** Charges link time
   to fragments the page does not ask for until playback advances; kept only for
   the gated part, named.
4. **Independent links for control and media.** No measurement supports it
   (A2); the shared path is the rule until one does.

## 14. Field amendment, 2026-12-19 (defects D1, D2, D3 and the log gaps L)

Field check: visible tab, 13:00-13:04 UTC, `logs/meta-259-field-20261219T130022Z-visible/`
(`proxy-window.log`, `page-console.log`), proxy 2.108.17 with the released server.
The viewer waited 88.6 s for the first frame (`page-console.log` L341, `[first-frame]
wait=3 elapsedMs=88633`; `prebuffer=77105ms`, L323) and 59.7 s after a seek to 1500 s
(L604, `wait=4 elapsedMs=59674`), with 93-128 s buffered. The forecast was
unavailable for `request-demand-invalid` 61 s (13:00:59.8 to 13:02:01) and 46 s
(13:02:42 to 13:03:28), and for `request-release-unavailable` from 13:00:45.2
(`proxy-window.log`, `playback readiness` lines). Each fact below names its anchor;
what the logs cannot show is marked.

### D1. A cut of the page's `closed` list invalidated the report

1. **Facts.** `request-demand-invalid` with detail `truncated` from 13:00:59.777
   (`proxy-window.log` L1156) to 13:02:01 and from 13:02:42 to 13:03:28. Proxy
   `request-demand.js` L267-268 (at origin/main 47ce3b14) reads `report.truncated` as invalid; server
   `public/domain/request-demand.js` `snapshot` sets it when `closed` or `open`
   exceeds `MAX_ENTRIES` (64, chosen, "memory and wire bound only"). The
   proxy's `request demand … closed` lines give 95 closures in one 30 s span ending
   13:02:58.7, 62 of them on `/api/` paths (net report, progress, client logs); the
   most open at once by the same lines is 6 (an upper bound: within one report the `opened`
   lines are written before the `closed` ones). The proxy reads `closed` in two places
   only: the duplicate-id check (L273) and the newest completed size of a control
   route (L419-421).
2. **5 Whys.** The viewer waited, because the forecast was unavailable, because the
   proxy read `truncated`, because the page set it for 90 `closed` entries in 30 s,
   because control requests close about twice a second (62 in 30 s) and the list is a
   time window, because one flag meant both "something the schedule needs was cut" and
   "old history was trimmed". The root cause is that conflation. A trim of history
   cannot make an id repeat or hide a live request; it can only remove a size
   source, and that case already has a named reason.
3. **Rule (AC-5).** The page states what it cut per list, `cut: { open, closed }`
   (§3), and the proxy decides: an `open` cut is
   `request-demand-invalid` (detail `open-cut` with the numbers);
   a `closed` cut is counted in `summary.report.cut` and is valid (§5, "What a
   cut means"). `MAX_ENTRIES` is not raised and stays a marked, chosen bound.
4. **Rejected.** (a) Raising `MAX_ENTRIES`: a second chosen number, and the cut
   returns at the next traffic rate. (b) Compacting `closed` to the newest per
   route on the page: the URL grammar has one owner, the proxy (§5). (c)
   Dropping `closed` from the wire: the proxy reads it. (d) The proxy keeping the
   size of its own last answer per route: it removes the copy of a fact the proxy
   owns (it writes those answers), but needs a measurement that the page's
   `receivedBytes` equals the answer's length and a change in every route; a
   separate task if `competing-demand-size-unavailable` with `closedCut` shows up in
   the field.
5. **Order.** The server amendment first, the proxy after (§10): a report that has
   `truncated` and no `cut` is malformed to this proxy.
6. **Field line.** The readiness line's `demand.report` (§8) gives the lists' sizes
   and the cut for every forecast that is available; an invalid one names
   `detail`, `entries` and `cut`; the page logs the edge of the cut
   (server `design.md` §7 D1 item 6).

### D2. The required fragment lagged the loader by one

1. **Facts.** `request-release-unavailable` 13:00:45.203 to 13:00:58.1 (`proxy-window.log`
   L556 to L1060), `unavailableDemand` `{ track: video, state: FRAG_LOADING,
   segment: k }` with k = 0 (six lines), 2 (one), 3 (one), 4 (three). In each line the
   page had an open request for segment k+1 and had completed segment k: video
   segment 0 closed 13:00:43.238 (1 362 835 bytes, L459), segment 1 opened
   13:00:44.781 (L536), readiness at 13:00:45.203 named segment 0; segment 2 closed
   13:00:54.371 (L897), segment 3 opened 13:00:54.370 (L895), readiness at 13:00:54.523
   named segment 2; segment 3 closed 13:00:55.174 (L954), segment 4 opened 13:00:55.173
   (L952), readiness at 13:00:55.371 named segment 3; segment 4 closed (L992), segment 5
   opened (L991), readiness at 13:00:56.113 named segment 4. The code that
   answers is `demandJobsOf`: `asked.path.index !== required.index` returns
   `request-release-unavailable` (`request-demand.js` L323). `required.index` is the held test's reading (`requiredIndexOf`,
   `playback-readiness.js` L1212).
2. **Cause, not proven.** The held test counts a piece held only when the page's
   ranges contain its served range (`pieceHeld`, L1181). The page's buffered end was
   0.10 s short of the served end of one piece (`bufferedSeconds` 46.609 against
   audio `processedSeconds` 46.713 at 13:00:56.113, L997); the shortfall is the
   reading of the field check's author, and the logs hold neither the page's `clientRanges` nor the
   piece's served range, so the cause of the disagreement is a hypothesis. The
   rule below does not depend on it, and the new field line measures it.
3. **Owner.** One owner per fact. The fragment a stream loads is decided by the hls.js
   stream controller from its own buffer, with its own tolerances
   (`maxFragLookUpTolerance`, `maxBufferHole`, §5, A6); the page already reports
   it (`streams[s].state`, `sn`, the open request). The held test is a copy of
   that decision made on another clock; the field shows the copies drift apart,
   which is what the one-owner rule predicts. So the page's loader owns "the next
   fragment the stream needs" whenever it names one (states `FRAG_LOADING`,
   `PARSING`, `PARSED`, or an open media request), and the held test owns only the
   prediction for a stream the page names nothing for (`IDLE` and the other states),
   where no page fact exists and the stream asks within one hls.js tick.
4. **Rule (AC-6).** §5, "Who owns `k`": rules 1-4, with `loader-disagrees` when two
   page facts conflict (unknown stays unknown) and pieces below the loader's
   fragment not pending.
5. **Rejected.** (a) Widening the held test's tolerance until it agrees: a chosen
   number tuned to one run, and a copy of the owner's decision. (b) Reading the
   fragment from `sn` alone: the open request is the fact that bytes are travelling,
   and `sn` can be null (the server `streamOf`); both are read and a conflict is
   named. (c) Having the page report "next fragment" computed from hls.js
   internals: hls.js exposes no such value; the page would copy the finder.
6. **Measurement (A8, A9).** `demand.required` rows (§8): `heldTestIndex` and
   `heldShortBySeconds` next to the page's `sn`, in every readiness line. They
   settle whether the held test also lags in `IDLE` (A8) and by how much the
   page's range falls short (the cause of item 2). `sn` equals the file index
   in the one place logged (A9).

### D3. Overlapping identical control requests are legitimate

1. **Facts.** 13:02:34.549, `request-demand-invalid` detail `open-route-twice`, id
   `GET …/progress?generation=1 #5` (L6435): `#4` and `#5` open together (released
   1273 ms and 715.6 ms before the snapshot, L6418, L6420), both answered with
   waitMs 1466 and 933 (`page-console.log` msgid 435, 436). The proxy check is
   `request-demand.js` L276-279.
2. **Page code (server `design.md` §7 D3).** Five loops fetch the progress path
   with no shared in-flight guard; the buffering poll is a `setInterval` of 1500 ms
   that does not wait for the previous poll, and a progress answer took 0.3-1.5 s
   during the seek hold. Overlap is therefore legitimate by construction. Which two
   loops were these is not established (no `?waitTrace=1`).
3. **Rule (AC-7).** §3 rule 1 and §5, "Identical open requests": two open entries of
   one method+path of kind `control`, `probe` or `other` are two competing jobs;
   media, init and playlist stay one request per route (a repeat follows the
   earlier attempt's end) and the media of a stream stays one (A1).
4. **Rejected.** (a) Making the page share one in-flight progress request: each loop
   wants a reading taken after its own trigger (server `loading.js` L5545), so
   sharing would hand a loop an older one, and it is a different task with its own
   measurement of what two polls cost. (b) Keeping `open-route-twice` for all kinds
   and merging the two: it would hide a request that is on the link.
5. **Field line.** `demand.overlap` (§8); the two requests are also in the
   `request demand … opened` lines by `id`.

### L. Log gaps

1. **Facts.** The readiness line named `detail: "truncated"` and nothing else (L1156):
   not which list, not how many entries. `Viewer.js` `sayRequestDemandEdges` returns
   before logging `closed` when there is no earlier used report (L105), so the closed
   records of the first used report (the session create, the playlists, the first
   link probes, which opened and ended before it) are in no line.
2. **Rule (AC-8).** `unavailableDemand` and `demand.report`/`required`/`overlap` (§8)
   say lists, counts and the two fragment readings; `Viewer` logs the first used
   report's `closed` records once per epoch, from a memory of ids that clearing the
   stored report does not reset (§4.2), and each `closed` line ends with
   `closedAgeMs`.

### Docs the implementer changes with the code

`docs/logs.md` (the `closed` line text, the fields of `demand`),
`docs/browser-proxy-contract.md` (the `requestDemand` field: `cut`),
`docs/playback-start-forecast.md` (the paragraph on what the stream asks for:
the page's loader names the fragment), a `patch` changeset.

## 15. Perf amendment, 2026-12-19: source arrivals are indexed in place

1. **Facts.** `scheduleTailSourceRanges` (`playback-readiness.js`) visits the unique
   tail pieces in deadline order and calls `withArrival` for each missing one.
   `withArrival` appends only when the range sorts after the last one; otherwise it
   calls `indexedArrivals` on the whole list (filter, sort, map). The torrent
   thread's planned pieces sit near the file end, so every tail piece is out of
   order and the cost is quadratic. A CPU profile on fake input: 945 pieces 12 ms,
   1889 57 ms, 3778 236 ms, 7556 784 ms, 92 % in this path; on the Home Assistant
   host one forecast took 4-7 s and the watchdog restarted the add-on. The cause
   came with 0648d9ff (#ttv-258); `withArrival` is from 13c97ef5.
2. **Principle.** A sorted array with a binary-searched insert and a repaired prefix
   maximum: `maximumEnd[i]` is the maximum of the ends up to `i`, so an added end
   `e` makes it `max(old, e)` for every later entry, and the walk stops at the first
   entry whose `maximumEnd` is already at least `e`, because `maximumEnd` does not
   decrease. The sorted order and `maximumEnd` are the only things `latestArrival`
   reads (binary search on `maximumEnd`, walk while `start < interval.end`), so its
   results do not change.
3. **Cost** for n arrivals, k of them after the place: insert O(log n) to find the
   place, O(k) to move (one native `splice`), O(r) to repair with r at most k, and 0 when a later entry already
   reaches the added end; query unchanged, O(log n + matches). The rebuild was
   O(n log n) with n allocations per piece.
4. **Alternatives by the same costs.** (a) Two lists (the index of the planned
   pieces, which never changes, and the tail's own), both queried: an insert is O(1)
   only while the tail pieces come in address order; two tracks reading one source
   do not, so a rebuild of the tail list stays as the fallback, and
   `latestArrival` and the near window need a merge of two walks. (b) Collect the
   additions and sort before a read: the tail reads after every piece, so each read
   is O(n). (c) A balanced tree with a maximum per subtree: O(log n) for both, but a
   new structure with no use elsewhere in the proxy. Chosen: the sorted insert; the
   smallest change that gives the same list `indexedArrivals` gives.
5. **Measured**, a copy of both functions on fake input (not the proxy, no torrent),
   3800 tail pieces: 10 planned arrivals, old 23 ms, new 0.5 ms; 2200 planned, old
   525 ms, new 0.8 ms (4.6 million entries moved in all, no repair walk); the lists
   deep equal; 300 generated sequences of 40 additions with overlaps and equal keys
   gave the same lists. These sizes are the measurement, not a threshold of any check.
6. **Rule (AC-9 to AC-11).** `withArrival(arrivals, range)` loses its third
   parameter; the near-window call (`service`) and the tail call
   (`[...arrivals, arrival]`) stop building it. `withArrival`, `indexedArrivals`
   and `latestArrival` are exported so a test reaches them. The forecast's verdict, times and log fields
   are identical for every input; the cost is read in the field in the line
   `readiness parts … start forecast <n>ms` (`services/server/ViewerRequests.js`, the `readiness parts` line) and the
   minute line of `ForecastDiagnostics.note`.
7. **Not changed.** `numericCoverage(residence)` in `scheduleTailSourceRanges` (`playback-readiness.js`)
   sorts the source's residence once per tail piece; it is a separate cost, not
   measured here. `test/no-torrent/support/whole-film-forecast.js` keeps its own copy
   of the near-window functions as a reference and is not changed.

### 15.1 Test plan, written by the test writer (2026-12-19)

**Scope and risk.** In scope: `withArrival`, `indexedArrivals`, `latestArrival` and the
two callers of `withArrival` in `predictPlaybackReadiness` (`playback-readiness.js`;
high risk: every number of the forecast reads the lists), the cost in the line of
`services/server/ViewerRequests.js` (the `readiness parts` line) and in `ForecastDiagnostics.note` (low risk: one positive
case each, with the boundary of the minute and the reset). Out of scope: the
`numericCoverage(residence)` sort per tail piece (§15.7; its entries have no `finish`,
so the sort counter does not see it), `support/whole-film-forecast.js` (its own copy),
the `tail-caller` write of a piece's own arrival (no later read: tail pieces of one
source are distinct, disjoint ranges and nothing reads `sourceArrivals` after the tail,
so no test can tell it from a write that never happens), and the rate and encoder
parts of the forecast. Nothing here touches torrent startup: plain values and the fake
host of `viewer-requests-request-demand.test.js`.

**Levels and commands.** All unit or integration, `node:test`, one file each:
`node --require ./test/no-torrent/support/refuse-torrent.cjs --test test/no-torrent/<name>.test.js`
for `source-arrivals` (new; unit for the three functions, integration for the sort
count through `predictPlaybackReadiness`), `forecast-tail` (changed; integration),
`viewer-requests-request-demand` (changed; integration, manager of its own store) and
`forecast-diagnostics` (new; unit, fake `Date`). Exit: the command at the top of §9 with
`source-arrivals.test.js` and `forecast-diagnostics.test.js` added (the other two files
are in it), after `npm run lint`.

**Cases.** AC-9, positive: 300 sequences of up to 40 generated additions (seeds 1 to
300, a PRNG of the file, no clock) over initial lists of 0 to 7 ranges, each addition
checked against `indexedArrivals` of every range added (entry by entry, `planned` present
or absent) and against it on 4 generated intervals (finish and `plan.finish`); ranges of
equal start, of equal start and end, nested, overlapping, ending beyond every later
entry, planned or not; three named cases with literal expected values: the place among
equal ranges (after them), the repair of `maximumEnd` (`[10, 12, 12, 12, 20, 20]`), and
the empty list and the append; the list is returned in place (not copied). Negative:
`finish` 0 and -1 for a range before, on and after the entries, and for an empty list.
AC-9 forecast, positive: `tailFilm` (`support/tail-film.js`: two tracks read one source,
one up the file and one from the first piece down it, the plan above every piece), with
and without a plan inside the tail (across two pieces, over two whose end starts a third,
and an early range reaching into that third), the whole answer deep equal to the one of
`fcac96b1` in `fixtures/tail-film-forecast.json` (made from the unchanged code; the
file's `.md` says how). AC-10: `Array.prototype.sort` counted for arrays whose entries
have a `finish`, with 0, 20 and 40 unique tail pieces, and with 1, 5 and 9 near-window
pieces over 20 tail pieces (the near window is part of the requirement's "whether by
the near window or by the tail"); the counts are equal; the film is asserted to have
the tail it names. AC-11: one `readiness parts` line per forecast, `start forecast 1235ms`
for a forecast the clock puts 1234.6 ms long (a mocked `performance.now` stepping by
1234.6 ms per read, so the two reads around the forecast are that far apart), the same
cost given to `noteForecast`; `ForecastDiagnostics`: no line at 59 999 ms, a line at
60 000 ms with `longest 2501ms` for costs 100.4, 2500.6 and 40, and a second minute with
its own `longest 70ms`, count and reasons. Not covered, with the reason: the
`in all <n>ms` and `<n>ms each` parts of the minute line and `source stats` of the
parts line (not in AC-11: the requirement names `start forecast` and `longest`); a
timing threshold (the task forbids it: the sort count is the measurement); a forecast
with 7556 tail pieces (the cost measured in §15.5 is not a pass or fail value).

**Fixtures.** `test/no-torrent/support/tail-film.js` (`tailFilm({ tailPieces,
nearPieces, plannedInside })`), through `predictWithReleasedDemand` of
`support/request-demand.js`.

**Expected failure.** Before the code: the eight `source-arrivals` tests (six AC-9, two
AC-10) are marked `todo`. The six AC-9 tests fail with `withArrival is exported by
playback-readiness.js` (`'undefined'` against `'function'`): the three functions are not
exported. With only the exports added, four of them fail with `TypeError: Cannot read properties
of undefined (reading 'filter')` (the rebuild of an out-of-order range reads the
third argument that `withArrival(arrivals, range)` does not give), and the empty-list
and the finish-0 cases pass, as the code already does them. The AC-10 tests fail on the
unchanged code with sort counts `[3, 23, 43]` for 0, 20 and 40 tail pieces and
`[23, 27, 31]` for 1, 5 and 9 near-window pieces. The two AC-9 forecast tests, the AC-11
line test and the three `ForecastDiagnostics` tests pass on the unchanged code and are
not marked `todo`: they state what the code before the change does and must go on doing
(a `todo` marks only a test whose code is not written yet).

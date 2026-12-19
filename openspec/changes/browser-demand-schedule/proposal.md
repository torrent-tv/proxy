# Proposal: Schedule the browser's actual request demand and its shared link work in the start forecast

Issue: torrent-tv/meta#259 (parent torrent-tv/meta#185, audit
`meta/research/forecast-atomic-audit-2026-10-24-ttv185.md` §5 rows 6, 7 and
§5.2 R5, §6, §7.5). Paired server change:
`server/openspec/changes/request-demand-report`. Design: `design.md` beside
this file. Code read at proxy `origin/main` 3f10cec7 and server `origin/main`
d123f6b.

## Why

The start forecast (`services/viewer/playback-readiness.js`) puts each
fragment on one link queue when its production is ready:
`transferJobs.push({ …, readyAt: producedAt, … })` then `scheduleTransfers`.
It never asks whether the browser has requested the fragment. Four facts the
audit names are therefore absent:

1. **Request release.** A fragment is on the link only after the browser's
   stream controller issues its request. hls.js keeps at most one fragment
   request per stream and asks for the next one after the previous is buffered,
   and only while the media held ahead is below `Hls#maxBufferLength`
   (`stream-controller.ts` `doTickIdle`, `base-stream-controller.ts`
   `fragBufferedComplete`, hls.js 1.7.5). The forecast reserves link time for a
   produced fragment the browser has not asked for, and treats the
   `FRAG_LOADING` events the page already logs as evidence only
   (`hls-player.js` `FRAG_LOADING`; proxy does not receive them).
2. **In-flight demand and its identity.** A request in flight, a cancelled
   one and the repeat of a cancelled one are not told apart; the proxy has no
   list of what the page has asked.
3. **Init and playlists.** The init segment has two real alternatives
   (written by the run at its opening, or lifted from the first published
   piece, `SegmentServing.js` init branch) and the playlists precede the first
   fragment; none is a job on the link (audit §5 rows B3, B5, B6, P13).
4. **Competing traffic on the shared path.** Probes, progress polls and net
   reports share the viewer's path with the media (`first-frame-wait-model.md`
   §4 R5.m, R5.c, R5.n); the second channel is not a second link.

Besides, the near and tail schedules are separate: the tail starts after the
latest near delivery of any track (`playback-readiness.js` `scheduleTail`,
`deliveryStart = Math.max(transferFinish, …)`), a barrier no release fact
justifies.

## What changes

1. The page reports its request demand in the net report: per stream the
   hls.js state, the open requests with their release ages and received bytes,
   the requests closed in the last 30 s with their outcome, and
   `Hls#maxBufferLength` (new field `requestDemand`; server change).
2. `Viewer` validates and keeps it with the same capture as the buffered
   ranges (`services/viewer/Viewer.js`, route `net-report/post.js`).
3. A new pure module `services/viewer/request-demand.js` turns the report,
   the proxy's own facts (segment sizes, retained init, playlist sizes, the
   output's init alternative) and the buffered ranges into link jobs, each with
   a release class: `released` (actual), `chained` (after its stream's previous
   request, by the per-stream limit), `gated` (waits for playback, future
   demand named), `unknown` (named reason).
4. A new pure module `services/viewer/link-schedule.js` holds the schedule
   (moved from `scheduleTransfers`): one shared link, a job starts at the
   latest of its production, its release, its dependencies and its stream's
   previous completion, and the link serves the earliest eligible job.
   Media, init, playlist, probe and control jobs share one capacity.
5. `scheduleTail` takes the tail as per-stream jobs on the same schedule
   instead of one bundle after the latest near delivery, for the part of the
   tail whose release the page's limit justifies; the rest stays the existing
   fluid bound and is named as playback-gated future demand.
6. New explicit reasons (`request-demand-unavailable`,
   `request-release-unavailable`, `init-size-unavailable`,
   `playlist-release-unavailable`, `competing-demand-size-unavailable`, …); an
   unknown required quantity is never zero.
7. The readiness log line names the demand: job counts per release class, the
   init alternative per track, what is unmodeled and why.

Already met and kept: ready audio uses the link while video production is
unfinished (`playback-readiness.test.js`, "a ready audio fragment uses the
shared link while video production is unfinished"); source bytes shared once;
the page's processing as one queue (#260, `browser-processing.js`).

## Impact

- Proxy: `services/viewer/request-demand.js` and `link-schedule.js` (new),
  `playback-readiness.js`, `Viewer.js`, `routes/api/transcode-sessions/net-report/post.js`,
  `services/server/ViewerRequests.js`, docs (`browser-proxy-contract.md`,
  `playback-start-forecast.md`, `first-frame-wait-model.md`, `layout.md`), a
  `patch` changeset.
- Server (paired change): `public/domain/request-demand.js` (new),
  `webrtc-proxy.js`, `proxy-transport.js`, `net-report.js`, `hls-player.js`,
  `torrent-session.js`, `components/loading/loading.js`, docs, a `patch`
  changeset.
- Wire: one new field, `requestDemand`, page to proxy only. The proxy ships
  first (it reports `request-demand-unavailable` until the page sends it); the
  server merges after the add-on carrying that proxy is released (root
  `AGENTS.md`, "Process" 3).
- Out of scope: the browser's append and parse work (#260, merged); run
  admission and opening (#255, #256); future periodic control traffic
  (named, not scheduled); whether control and media are independent links
  (measurement in design §11); the first-frame sink.

## Amendment, 2026-12-19 (field check; design §14)

The released change was checked in the field (visible tab, 13:00-13:04 UTC). Three
causes kept the forecast unavailable for 46-61 s each, and the log did not say why:
a cut of the page's history list invalidated the whole report (D1); the next
fragment of a stream was read from the forecast's held test, one fragment behind
the loader the page reports (D2); two identical progress polls in flight were read
as an invalid capture (D3). The amendment gives the page the ownership of the
fragment it loads, the proxy the decision of what a cut means, and the readiness
line the numbers that show both. Paired server amendment: `request-demand-report`
design §7 (`cut` replaces `truncated`).

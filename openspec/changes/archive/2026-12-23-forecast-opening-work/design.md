# Design: Bind pending range merging to the viewer's opening

## Existing ownership

`PriorityOrchestrator` visits each present viewer and output before it
combines demand on a file. `PlaybackProjection.#ownerOf` names the zone
with the earliest deadline for a segment, not a viewer action. Multiple
viewers can contribute to one file. `ViewerPlaybackState` keeps wait
identifiers within each viewer. The forecast's existing source/file/generation
string is insufficient on its own to identify a viewer in the shared map.

`DownloadMaps.playback` owns the current file revision and provides an
`isCurrent` callback to its resolver. `PlaybackResolution.resolve` yields
before each unresolved zone, then obtains the zone's ranges and joins them
synchronously. `predictPlaybackContinuity` identifies the first required
segment per track and distinguishes unavailable media ranges from an already
buffered segment.

## Snapshot supplied to the readiness calculation

1. Preserve the viewer-scoped identity of a recorded opening wait in demand
   for the relevant output before demand is combined. Keep the identity
   stable over retries within the opening. The existing per-viewer wait and
   generation identify the proxy-side opening only when that viewer actually
   has the corresponding wait. A seek or later progress request by itself
   does not establish that association. A background segment, a throttled
   viewer, or the earliest deadline of an aggregated zone does not establish
   that association either.
2. Pass the file revision with `isCurrent` to `PlaybackResolution`. Just
   before its existing between-zone yield, look for the next zone's already
   known ranges without changing the segment record or initiating a read.
   Retain a pending fact only if a real merge is still required. A cached
   merged record is completed. Unknown inputs are unknown work. Keep
   the existing yield count and recheck currency afterward. Ranges that
   become known after that yield continue through the existing immediate
   merge.
3. Time only the positive-duration synchronous `joinedWithinPieces` call
   and count its input ranges. A prior merge supplies service only for the
   very same raw range array, piece length, source file, source lifetime
   and monotonic clock epoch. Record the sample at the actual merge even
   if no opening demand caused it. Keep its original output, segment,
   action identities when present, pass, revision and clock interval.
   The pending work has its own current action, output and map revision.
   The scheduler validates the measured operation separately from the work
   it serves. Sampling the pending merge after it completes cannot price
   that merge's own prior snapshot. If the owner cannot establish
   compatibility, the pending operation's service is unknown. All pending
   merges share the proxy main-thread service lane. Each is priced using
   its own validated sample, not the sample of another input simply
   because both use that lane.
4. Compose `PlaybackResolution` into the existing `startupWorkOf` port in
   `server.js` and `wire-outputs.js`. `ViewerRequests` asks for the fact
   only for the current action and the segment the existing readiness
   calculation identifies as the first required segment with unavailable
   media ranges. Match the relevant track's source and output, including a
   separate audio file. Keep the result as work within P4.1. Do not count
   the same merge again as an independent P4 job or add it to an enclosing
   wait duration. Log changes to availability and identity of the opening
   work even if the continuity reason is stable.

## Required instances

The first required video and selected audio may have distinct outputs and
source files. Every still-unmapped required output, source and segment gets
its own work result. A required lookup with no matching owner record is an
explicit unknown for that instance. If a separate required track does not
have geometry, keep its identity or geometry unknown without manufacturing
a segment index. Completed work or known inapplicability comes from current
owner facts. A measured video result stays visible beside unknown audio.
The records carry current work identity. A prior sample never substitutes
for that identity.

## Proof of integration

Use two existing re-encoded outputs with the same cut, source reading
interval and track modes. Resolve the real demand for the first output,
which performs the merge and primes the source range cache. The second
output has a distinct merge record and sees the same cached raw range array.
Exercise `PriorityOrchestrator.publishFor`, `DownloadMaps.playback`,
`PlaybackResolution` and the progress request with fake source reads, a
controlled monotonic clock and the resolver's existing injected turn
function. Drive progress while the second output's first required merge is
pending at the already existing yield. The fixture must not inject a
previous segment's demand ahead of the viewer's actual position. Observe
a matching pending merge during the yield and then a completed or withdrawn
record after it. Use a prior compatible measurement from a distinct merge
and verify the full forecast stays unknown when opening atoms remain absent.
Exercise a replacement during the yield, two viewers with the same
generation, unknown ranges, cache hits, and nonblocking demand. Verify the
existence of this overlap through a release check. The current source
establishes the yield and the immediate merge but does not establish how
often a matching pending merge will exist in a real opening.

## Test plan for the pending range merge

### Scope and risk

The progress-route integration in `test/no-torrent/viewer-forecast-parity.test.js`
covers `PlaybackResolution`, the `wire-outputs.js` forwarding port,
`ViewerRequests`, and the existing playback-readiness calculation. The high
risk is attaching service to the wrong opening or mistaking unknown work for
completion. The isolated cases inject demand and a current-map callback at the
resolver boundary. The positive integration case uses `DownloadMaps` and
the real demand construction in `PriorityOrchestrator`. The tests use no
source network, torrent client, or encoder. The actual overlap remains part
of the release check in Proof of integration.

### Level and existing runner

Run in continuous integration (CI).

```sh
node --require ./test/no-torrent/support/refuse-torrent.cjs --test test/no-torrent/viewer-forecast-parity.test.js
```

The cases below address acceptance criteria (AC) 2–4 of torrent-tv/meta#255.
The opening-atom coverage table for AC 1 has its own existing checks.

The narrow port exercised here is `parts.startupWorkOf(request)`, attached to
`resolution.startupWorkOf(request)`. The request states the selected opening's
`consumerId`, `generation`, `waitId` and `actionId`, and the required segment's
`sourceKey`, `fileIndex`, `outputKey` and `segmentIndex`. The port returns
opening work records or no records. Resolution receives a file `revision`
and an `openingDemands` array before projection. Entries state `consumerId`,
`generation`, `waitId`, `actionId`, `outputKey`, the half-open demand interval
`[from, to)` and `isCurrent()` for the recorded wait. This retains
viewer identities alongside the aggregated zones. The owner's response uses
the existing readiness log JSON field `startupWork`.

### Cases

- The prior output merges the raw range array on the owner's controlled
  clock. The next output needs the same array merged at the same piece
  length. While that first required merge is pending, the forecast reports
  the measured cost and preserves the prior sample's provenance. The opening
  total still names missing atoms and stays unknown. The next progress
  request observes withdrawal at the same continuity state. Count existing
  turns and confirm the snapshot started no range reads.
- A required video merge has compatible evidence and an independently required
  audio input has no matching owner record. The video result remains numeric,
  the audio input remains explicitly unknown, and the full result is unknown.
  Distinct raw array, piece length or source lifetime likewise cannot reuse a
  previous service sample.
- The second pending segment has unknown ranges. A prior merge's service
  cannot establish its input count.
- A second viewer with the same generation and wait identifier sees the
  same map and output. Only the viewer whose demand includes the pending
  segment can obtain that measurement. A replacement of that viewer's wait
  or the file revision invalidates the pending observation during the yield.
- A required segment whose merge is cached adds no pending work. A merge of
  a known later segment adds no work if playback needs a different segment.
- Separate-audio routing, actual source arrival, and rate freshness in a real
  opening are release checks. The simulated owner clock does not measure
  performance.

### Exit

Before the connection is implemented, the new cases can run with the port
absent. They should fail on the missing measured or unknown-work state.
The specific failures and the unmarked tests are verified in CI. The fixture
uses the existing progress fixture and executes requests directly from the
injected turn. It has no sleeps or unresolved barrier after a failed assertion.
The repository exit command in CI is `npm test`.

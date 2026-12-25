# Tail source work and continuity

`services/viewer/playback-readiness.js` schedules exact pieces through the
configured near window. For each mapped source piece after that window, it now
uses the piece's earliest required output-segment end as a deadline. The source
piece is charged once, even when two required tracks read the same bytes. Its
arrival contributes the same lateness condition as near-window work:

```text
startDelay >= sourceArrival - max(0, mediaDeadline - viewerPosition - reserve)
```

The tail source queue begins after the source work already scheduled in the
near window. It uses whole torrent pieces, current residence and planned
arrivals, and the same torrent-level service object used by the near schedule.
When multiple tracks need a piece, the earliest deadline owns it. Later uses
reuse that arrival and add no byte work. These are forecast service assignments;
they do not change the torrent's priority map or selection policy. An explicit
worker arrival remains authoritative for the piece it names. That holds in the
near window too for a range only partly planned: the output segment waits for
the planned arrival and for the rest, whichever comes later. In both windows the
bytes without a plan are priced beside the plans' times, after the bytes still
missing of the torrent's planned pieces (`plannedBytes`).

The response reports one summary per source (`uniquePieces`, byte totals,
deadline span and latest arrival), so the diagnostics do not grow by one JSON
record per tail piece. The calculation still visits each mapped unique piece.

This mapped-source refinement visits the supplied tail segment maps and their
unique torrent pieces. Its work grows with that supplied map, even though the
aggregate processing and delivery estimates still scale with tracks. It does
not claim the previous source-and-track-only complexity bound for fully mapped
tails.

## Addressed and unmapped work

When every unfinished tail segment names valid source ranges, those ranges are
expanded to whole torrent pieces and scheduled at their segment deadlines. A
range already held or planned is reused. If any remaining segment lacks a
usable source map, the source keeps the aggregate estimate for the whole tail
instead of mixing an exact subset with a guessed remainder: the bytes with no
map are priced by the file's measured density (`fileLength / durationSeconds`)
at the source's measured rate, as the near window prices a segment with no
map. The returned tail entry states `addressed: false`,
`estimatedAddress: "file-density"`, `mappedSegments` and `unmappedSegments`
(the unfinished tail segments of the tracks that read the source which have a
usable map and those which have not, the segments the profile does not list
among the latter); its `missingBytes` and completion time remain visible.
Missing addresses never mean zero work. `ViewerRequests` now gets every
remaining segment from `OutputForecastGeometry`; that profile reads each
segment's current source map from `SegmentInputTable`. A segment whose source
ranges have not been resolved stays present with no `sourceInputs`, so it
cannot disappear from the schedule. Source-complete inputs need no map because
they require no remaining download work.

The delay of a density-priced tail is published as `delaySeconds` and
`predictedStartAt`, and the answer goes through the same storage check as an
exact one (`cushion-exceeds-storage`). A container without an index, such as
ASF, reads a segment's map from that segment's own packets, so the map exists
only once those bytes are held: withholding the delay until every segment has
a map meant withholding it until almost the whole file was on the proxy. On
the Home Assistant host a WMV of 812 021 394 bytes and 3164 s at 314 to
518 KB/s showed no wait for the whole 11 minutes of 2026-11-12 while the same
answers carried a safe delay of 0 s from 41 s on (torrent-tv/meta#239). The
answer is computed again whenever a mark of the kept result changes
(`tracks[].tailSegments`, `sources[].residence`): a resolved map or a held byte.
A piece made does not end the kept result unless a made piece is lost or changed: the made pieces
are compared append-only (`stored-forecast.js`). A source whose every unfinished tail segment is mapped
moves to the exact per-piece schedule and its entry becomes `addressed: true`.
The readiness line is written again when the set of density-priced sources
changes. A track with unfinished tail segments and no source at all has nothing
to price: the answer is `source-measurement-unavailable`, with
`unavailableSource` naming the track, its first unfinished tail segment and
`phase: "tail"`.

The fallback assumes the source file's measured byte density is spread over
the remaining media duration. It is an aggregate bound at the tail's end: for a
constant rate and uniform density, if the last byte arrives in time, every
earlier byte does. That cannot bound arbitrary local density changes: without a
map for a segment, a large byte burst may occur before a deadline even when the
file-wide average predicts otherwise. The forecast does not label this estimate
exact and has no finite relative-error bound for that case. Legacy callers
without a `tailSegments` profile retain the aggregate estimate, but the live
`ViewerRequests` path always supplies the complete profile. Exact mapped source
pieces add intermediate source deadlines, but the tail's processing and
delivery are still duration-level estimates and are conditional on measured
service rates continuing.

## Small schedule checks

The no-torrent cases in `test/no-torrent/forecast-tail.test.js` describe these
independent expectations:

1. A 10 KB middle piece at 1 KB/s arrives after its 9-second media deadline,
   so it holds playback by 3 seconds even though total source work is close to
   the full-film completion deadline.
2. Two tracks naming the same mapped bytes charge each whole torrent piece
   once.
3. Removing the tail maps prices the tail by the file's density at the
   source's rate and publishes its delay, with one `addressed: false` entry
   that counts the mapped and unmapped segments.
4. Moving the near-window boundary to 6 seconds includes the next mapped
   source bytes once in the tail; extending it to 12 seconds schedules the
   entire remaining film exactly and leaves no suffix work.
5. The saved 3,600-second suffix regression expects first-piece completion:
   `4 / 1.5 + (4 × 8,000,000) / 12,000,000 = 5.333333333…` seconds. The
   previously recorded 1,120-second result is historical evidence of the
   pre-fix serial-tail calculation, not a claim about the current result.

These checks use constant measured rates and synthetic segment maps. They do
not establish a bound for unknown source addresses, changing future rates,
variable tail processing, browser work, or delivery at every later segment
deadline. The forecast is conditional on its measured services continuing.

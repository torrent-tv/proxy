# Acceptance test plan: observe the pending merge at its owner edge

The existing work snapshot was not observed on a deployed proxy: the second
range merge completed before the browser's progress request. The merge owner
must be able to submit its real pending work to the same opening scheduler
without waiting for a browser request or reporting historical work as current.
This observation is not the whole opening forecast.

## Cases (AC 2–4)

- Use two actual output choices, the same source, cut, cached raw range
  object and a controlled monotonic clock. Let the first output actually
  execute the merge. Let the second output's real PriorityOrchestrator map
  and DownloadMaps resolution execute without a progress request. The first
  pending estimate is unknown because there is no prior rate; the second is
  numeric and retains the prior output/action capture while naming the new
  opening. Verify that observation precedes actual range registration and
  the P4.1 end on the same operation. The total remains unknown.
- The exact first required segment alone is observed. Later map zones and
  completed/retired records must never be reported as a new opening atom.
- Supersede the current map or the seek generation within an existing
  resolver turn, while a compatible rate is still available. No callback
  may report the superseded opening after the turn returns.
- Unknown or incompatible/retired service is not numeric; the scheduler
  retains its existing unavailable-work semantics.
- Count the real resolution turns and traces: observation adds no turn,
  starts no media read and does not widen the raw-range lookup. No sleeps,
  network, actual torrent, real browser or ffmpeg in this fixture.

## Runner

Run in CI only, not on the development Mac. The focused case is
`test/no-torrent/viewer-forecast-parity.test.js`; CI runs the existing full
suite. The release check must use the deployed product and distinguish an
owner observation of pending work from a later browser progress report.

# Test plan (AC 5.16)

Reads are counted, not time.

- `segment-store.test.js`: ranges given at publication are answered after `clearUpAfter`, a later
  publication and its clean-up, with no walk of a published piece; other bytes under a piece's name are read.
- `forecast-piece-ranges.test.js`: pieces with nothing kept are neither read nor walked inside
  `outputForecastGeometry.segmentsOf`; later answers have their ranges, each piece walked once, other work
  running between the stops. A piece whose format reads nothing is walked once; a publication over it is answered.
- `viewer-requests-page-clock.test.js`: its pieces are read before the poll, as at their closing; its
  expectations stand.

## Added after the implementation

- `segment-store.test.js`: ranges stay with the bytes past an unnamed notice, a lost watch with a new reading
  and `forget`, and the publication keeps its identity; other bytes under the name are read again once.
- `forecast-piece-ranges.test.js`: the queued reading takes one piece at a time and stops for an output that is
  gone; a failed reading is not repeated until the bytes change; a piece read before the header is read again
  with it; what was read of bytes replaced during the walk is not kept.
- `segment-store.test.js`: a new reading under the watch answers what is on disk; a piece not available stays
  so and nothing is told of it; a piece whose stamp cannot be read keeps its bytes counted; asking what is kept
  counts as a read of the output and watches its directory.
- `copy-piece-boundary-proof.test.js`: a proof stamp that moves over the same record and bytes is not validated
  again.
- `forecast-piece-ranges.test.js`: each piece is read where its cut puts it; the line of the reading counts the
  pieces read; two outputs are each read; a reading that throws does not end the queue; a format that reads no
  ranges queues nothing.

## A read that fails for a passing reason (AC 5.16)

- `forecast-piece-ranges.test.js`: a read of a piece or of the header that fails once is logged, keeps nothing
  and is made again at a later answer, outside it; the line of the reading counts the pieces read; a piece that
  fails every time is tried once for each answer.
- A header that could not be read: ranges the piece gives without it are kept, a walk that gives nothing keeps
  nothing. A read without a system error code and a walk with one are asked for again. A queued piece published
  meanwhile is not counted; nothing is asked of the store for a queued piece of a gone output.

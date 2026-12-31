# Test plan (AC 5.15)

File system calls are counted, not time.

## New, `test/no-torrent/segment-store.test.js`

- Bulk answers over published pieces and over pieces found by the first reading of a watched directory: no call.
- After `clearUpAfter` removed a working file: no call, the same answers and revision.

## Changed, `test/no-torrent/copy-piece-boundary-proof.test.js` (tests of torrent-tv/meta#604)

What keeps an unproven piece from a viewer stays: every query of one piece and `assertUnavailable`. What
only held a `stat` in a bulk answer changes: the bulk answer now follows a notice or a query of that piece.
A bulk answer serves nothing: it feeds the plan, the forecast, the peak rate, eviction and the room's size.

- "required proof removal ... before a watcher notice": the path query stays; the bulk one now waits for the notice.
- "... restored proof pairs ...": the trigger "proof-stamp query" (a bulk query that reconciles) is gone; the
  unwatched query and the unnamed watch keep the property, that a listener sees both pieces reconciled.
- "known proof-only media restored before a watch ...": the bulk variant follows the notice; the point variant stays.
- "ordinary known fMP4 with a present proof ...": the four bulk queries answer from the record with no call,
  then follow the notice.
- "... both restored proof-only indices ...": reconciled by an unnamed notice instead of a bulk query.
- "... unreadable proof stamp ...": fails closed and recovers at the notices.
- "... bulk readiness only inspects the proof stamp": now no call at all.

## Added after the implementation, `segment-store.test.js`

- A record read before its watch began is followed after one more reading; then bulk answers make no call.

## A stamp that could not be read (AC 5.15)

- `segment-store.test.js`: while the media or the proof stamp of one piece cannot be read under the watch, a bulk
  answer makes calls for that piece only; once it can be read the piece is answered, and then no call is made.
- A piece that becomes available so is said to have arrived; one removed while its stamp was unread is not
  looked for again.

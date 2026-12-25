# Design

Why the two name different segments. The init of a copied picture with reordered frames has an edit list; the proxy takes its offset
from every piece's `tfdt` (`mp4-boxes.js`, `rebaseSegmentDecodeTimes`), Chrome applies it, and hls.js 1.7.5 does not read edit lists. So
hls.js holds the later fragments of the picture 0.084 s later than the playlist states them (measured in episode 10:
`frag=895.438` for a piece the media buffer holds from 895.354). At 780.0 s it stands in #103; by the published grid the place is in #104.
Sound can differ by up to one packet. Earlier fixes (torrent-tv/meta#159, torrent-tv/meta#245) widened the map's own estimate of what
hls.js asks (`Timeline.inSegments`); each left another width.

Which segment a player needs is a fact of the player, and its open request states it. So:

1. The viewer keeps, for each output, the segment whose request of the current viewing is held: set when the hold begins, dropped when
   the request ends (served, cancelled, superseded, failed, given to another output) and when the viewer seeks. A request still held after
   a seek is judged again against the new place, and is kept in the viewer again if it is of the viewing now current, or names none. The
   segment route passes the request's `generation` to the hold. A warm-up (`variant-warm`, `audio-warm`) is no request of the player's
   and states nothing.
2. `PriorityOrchestrator.publishFor`: where that segment is exactly the one before the segment that holds the viewer's place, the viewer
   is counted on that output, and in the files it reads, from the published start of that segment. The place itself
   (`positionSeconds`) is not changed, nor is the viewer on any other output. The opening demand of that viewer (`openingDemands`: `from`,
   `firstSegmentIndex` and the check that it is still current) follows the same count, so that the opening's work is recorded against the
   segment the player waits for.
3. The beginning and the end of such a hold ask for the plan again (`planEncodersSoon`), as an event.
4. `requestStillWanted` keeps a request for that segment too: a player's request may reach the proxy before the seek that explains it.
   Not one of an earlier viewing, which a seek releases as before: it would be held and rank nothing. Nor one that names no viewer, whose
   place is not known.
5. A paused viewer counted from the segment waited for does not have the urgent film ready, since that segment is not made, and keeps the
   priority of a viewer who waits.

The ranks come from the map as it is: it counts whole seconds, and `Timeline.inSegments` also gives a segment the second its end falls in,
so the segment before the one waited for can share the top rank, as it can for any place near a start. That is one segment more, not a wait.

The end of the film. At or after the end of the playlist hls.js asks for the last fragment (`getFragmentAtPosition`, 1.7.5), and
`segmentIndexForTime` puts that place in the last segment, while the map ranks every second below the place as passed: with a length of
whole seconds no second is left, and the last segment ranks as #0 does (1420 s film: 1 of 1). So a viewer whose place is at or after the
end of an output's published grid is counted on it from the published start of its last segment, or of the one before it while that one
is waited for (item 2).

Only the segment just before. A player has asked for #0 of a new soundtrack while its viewer was at #354, and holds many requests ahead
of its place; steering by those is what made nine restarts from one seek ("A REQUEST STEERS NO ENCODER", `SegmentServing`). Two segments
that differ by more than one are not two readings of one place.

Not chosen: taking the edit offset out of the init, so that hls.js reads the true times. It removes the picture's 0.084 s and leaves the
sound's packet and any other player's reading, each of them still a wait without an end.

The log says once per hold that a viewer is counted from the segment waited for, with both segments and the place.

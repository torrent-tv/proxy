# Design: Read the queued operation from its owner

After the existing projection update, `PlaybackResolution` exposes the
projection, readers, piece length and mutable pass-local waiting/withdrawal
facts through its private active pass. The projection's segment index and
unresolved set provide a direct lookup of the requested output and segment,
without walking the queue or building segment readers upfront. The demand
must still overlap the recorded current opening and match its identity.

The lookup derives only the requested segment's existing reading and checks
the raw range cache. The existing per-segment turn can already have retained
its exact array; the active turn records that fact so a newer cache entry
does not price a different operation. If that turn begins an asynchronous
read whose result is still unavailable, its work remains unknown. Lookup
does not initiate reads, alter the projection, or introduce a yield.

Successful resolution removes the segment from the unresolved set. A
failed or deferred attempt may leave the projection unresolved, so record
its withdrawal from this pass; later queries must not present it as newly
queued work. Output-level waiting suppresses unknown remaining operations
that the pass will not attempt, but a known cached merge remains eligible
because the resolver checks cached ranges before the waiting condition.
The next current pass reevaluates its actual queue.

A positive capture remains an earlier synchronous merge of the same raw
range array and piece length, within the current file lifetime and owner
clock. It is measured at the actual operation and its age is read at query;
there is no substitute for an absent sample. One shared main-thread lane
and the existing startup scheduler accept it. Completion, replacement and
source removal withdraw visibility. Full opening coverage stays unknown
until all required atoms have evidence.

## Validation

Exercise the actual projected queue, including querying a compatible later
merge during an earlier segment's existing yield, after it finishes,
and after map replacement or an unresolved attempt. Also inspect the cache
and active turn to verify a changed array cannot price pinned work and no
extra source read or yield occurs. Run regression checks in CI. A live
numeric result still requires a genuine compatible sample and a live
progress request before that queued operation completes; never add a delay
merely to obtain that evidence.

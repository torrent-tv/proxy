# Delivery replay preserves exact browser evidence

The replay admits an explicit B9 reattachment to the same live physical
SourceBuffer across a revision or seek. Browser, page, consumer, player,
selection, buffer and physical type must match; intervening retirement or
creation prevents the join, including discard/superseded retirement.
Every earlier attachment in that chain must itself name a valid physical
creation or same-scope muxed logical membership. This does not prove retained
bytes.

A complete retained sample outside the target is negative evidence, not a
required current attachment. After partial removal, an earlier append
can only retain the intersection of its range and the actual later ranges.
An unchanged range or witnessed surviving target preserves the proof;
an unknown or removed target does not certify readiness.

A playlist completes page work at its exact accepted body and successful
parse, not at a SourceBuffer append. A buffer cut requires the current
named item and, for picture media with a separate sound inventory, matching
current sound at the exact known target when the picture contains it;
otherwise matching sound over the observed picture range for completed sound.
A concurrent pending request does not replace the sound or require an
additional completed append when the sound is already proved. Known terminal
dispositions remain distinct from unobserved evidence.

A parser can emit initialization for a distinct map item. Replay requires
the map's own accepted body (or exact held map), an explicit same-chunk
parser result with a witnessed dispatch in the same scope and selection,
and that init item's exact append and native buffer acknowledgement. The
init range credits no media time, even when the actual buffer ACK observes
older media ranges; the raw sample remains evidence.

The same receiving application counter measures the encoded header and body
frames. Its unique header sample identifies which side of the receiving edge
its observations occupy; match the cumulative body prefix on that side
against a unique native dispatch and successful handoff. Every supporting
observation uses a non-conflicting owner sequence and the same counter
epoch. The successful return and its proof-only admission count certify the
dispatch without being added to that earlier prefix. Missing counts, counter
regressions, competing sends and unobserved admission remain gaps.

An actual F1/F2 callback can start while no action demands an already traced
source. Keep that owner's job until its actual terminal within the existing
source lifetime and bounds, with the owner's measured start and the actual
observation time when they differ. Impossible future timestamps cause
explicit loss without moving the observer's clock. Match the live output
session object, physical input file and run token, separately from the
selected viewer file; a replacement session's reused name cannot resolve the
original job. Weak lifetime aliases preserve this distinction without
retaining the encoded output object. Attach only exact current matching demand. Do not invent a
start for an unobserved or expired source or extend its lifetime.

At a picture ACK, a known current separate audio append may be executing.
Require its accepted body, successful parser dispatch and result, queue, live
current item and track attachment, release and dispatch. Its dispatch
precedes the selected picture cut in the same viewing scope and continuity.
For a pending changed selection on the same native audio lifetime, require
the latest applicable current-scope selected inventory or actual selection
transition within the cut; an automatic HLS switch need not emit a manual
choice notification. A completed rebind instead proves its independently
observed current append and range on the same physical lifetime.
Project the pending state as active, not a completed ACK or an observed range. A subsequent actual audio ACK and
matching range independently prove completion; they cannot complete an
earlier cut.

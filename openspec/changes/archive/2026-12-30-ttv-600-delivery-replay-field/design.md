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
otherwise matching sound over the observed picture range. A concurrent pending
request does not replace the sound or require an additional completed
append when the sound is already proved. Known terminal dispositions
remain distinct from unobserved evidence.

A parser can emit initialization for a distinct map item. Replay requires
the map's own accepted body (or exact held map), an explicit same-chunk
parser result with a witnessed dispatch in the same scope and selection,
and that init item's exact append and native buffer acknowledgement. The
init range credits no media time, even when the actual buffer ACK observes
older media ranges; the raw sample remains evidence.

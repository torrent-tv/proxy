# Observe pending opening range merges at their owner (torrent-tv/meta#255)

## Why

The P4.1 merge is synchronous and can complete before the first browser
progress request. A deployed v2.108.69 field run completed the second
output's segment-zero merge 235 ms before the first actual readiness
response, even though its prior compatible input had already merged.
Polling can correctly miss all pending work under these conditions.

## What

Observe the real current opening merge at the owner's pending edge, using
its existing live record and the same forecast scheduler as readiness.
Keep this diagnostic separate from the progress response and its full
opening coverage. Never delay a merge, retain completed work as pending,
or change its measured duration to obtain an observation.

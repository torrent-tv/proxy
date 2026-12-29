# Proposal: linear Matroska reading

Issue: torrent-tv/meta#582.

## Why

Matroska tags and chapters throw on deep nesting or long lists; the walk over
clusters is quadratic in the clusters and repeated once per subtitle track on
every arrived piece. A field whose stated size runs past its parent, clusters over
one another and bytes searched again also cost more than the file's size
(`design.md`).

## What changes

Tags and chapters read with an explicit stack; the cluster walk keeps its spans
and starts ordered and runs once per arrived piece; track lookups by number.
A stated size counts only as far as the bytes of the field's parent, a block belongs to
one cluster, a position that a search found waits for the next pass once 64 refused ones
have read over it, and a file forgotten while its plan is read still answers that call.
Same cues for a file whose clusters do not overlap and whose fields fit; what changes for
a damaged one is in `design.md`, "What sections 6 to 10 change in the results". One
difference in timing: a cluster start whose header read answered
"not available" is tried again on the next pass, and clusters left for the next
run are read by that run only.

## Out of scope

Limits on what a file may state beyond the bytes of the parent and the eight bytes of an
integer, thread moves, new dependencies. Work of one pass staying
linear and repeated for each arrived piece.

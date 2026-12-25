# Proposal: linear Matroska reading

Issue: torrent-tv/meta#582.

## Why

Matroska tags and chapters throw on deep nesting or long lists; the walk over
clusters is quadratic in the clusters and repeated once per subtitle track on
every arrived piece (`design.md`).

## What changes

Tags and chapters read with an explicit stack; the cluster walk keeps its spans
and starts ordered and runs once per arrived piece; track lookups by number.
Same cues. One difference in timing: a cluster start whose header read answered
"not available" is tried again on the next pass, and clusters left for the next
run are read by that run only.

## Out of scope

New limits on what a file may state, thread moves, new dependencies. Work of one pass staying
linear and repeated for each arrived piece.

# Proposal: Make queued opening range merges observable

Issue: torrent-tv/meta#255, continued field verification.

## Why

The released owner only exposed one segment immediately before its existing
yield. The live field check found 109 resolved P4.1 events but no scheduled
P4.1 atom in the forecast samples. A resolved event does not establish that
its input matches a prior capture or that a progress request overlapped it.
It does establish that looking only at one between-zone yield is too narrow
to observe other required work that is already queued.

## What changes

The owner exposes each queried required segment that the current projection
actually queues, including during navigation and preceding segment work.
Lookup uses existing cached inputs and the same measured-rate compatibility
rule. It never advances or delays the pass. It stops reporting jobs that
complete or are withdrawn after an unsuccessful attempt.

The change neither manufactures measurements nor guarantees that a progress
request overlaps an eligible live merge. It does not make the entire
opening forecast numeric.

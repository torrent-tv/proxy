# Proposal: warm a torrent's files once

Issue: torrent-tv/meta#582.

## Why

Preparing the videos of a torrent compares every video with every queued read
and restarts and reprices all of them for every finished read: files times
files (`design.md`).

## What changes

Indexes by file, sets in place of list scans, and one pass after the running
one instead of a restart for every result. Results start a pass again only where
it comes to another torrent or waits for a torrent's candidates; results that
wait together start it once. The same reads are asked. Their order differs in
one case: when a read that needed ranges answers later in the same pass, the
reads that depend on it come after the rest of the torrent being read. What a
result changes is applied when the running pass ends or starts again.

## Out of scope

New limits on what a file may state, thread moves, new dependencies. A redesign of the pass into
steps that wake one another.

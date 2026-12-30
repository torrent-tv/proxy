# Proposal: The memory report walks the mappings only when memory has grown

Issue: torrent-tv/meta#591 (found while planning it). Code anchors are proxy `origin/main` ec161784; `memory-report.js` has not changed since 0e78f5b4.

## Why

The `memory:` line of the proxy breaks its anonymous memory down by reading and parsing `/proc/self/smaps` on the main thread. This is
diagnostics only. In run 2 (2026-12-26) it was done 176 times, and the profile has 7.6 s of it in 360 s; in the three slow sends
it was 8 % of what the main thread did, 2.2 s of 29.3 s.

Two causes:

1. The walk is due when anonymous memory has moved by 25 MiB **either way** (`services/storage/memory-report.js`, `mappingsDue`). Fragments
   are taken and given back all the time, so the same state is broken down again and again.
2. Readings overlap. One begins each second (`bin/cli.js`, `intervalMs: 1_000`), and the figures it is compared with are stored only
   after its last wait. On a busy host a reading takes longer than a second, so the next ones judge by old figures and walk too: 19 such
   lines within the second 19:20:35 UTC.

## What changes

1. The mappings are walked when anonymous memory is 25 MiB above the most that was broken down before, or once in the quiet interval (60 s).
2. A reading does not begin while the one before it is not finished.

The line itself, its other figures and when it is written stay.

## What it gives

By the lines of the two runs, 22 walks in place of 176 and 23 in place of 101. None of the 12 walks in the slow send of `segment-00001.mp4` of run 2 is left.
A turn of the main thread becomes shorter by at most the 8 %: it does not fix the fault of the issue, whose cause is the number of turns.

## Can it be undone

Yes: one commit.

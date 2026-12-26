# Proposal: The log says where the time of reading a fragment goes

Issue: torrent-tv/meta#591. Code anchors are proxy `origin/main` 4fab7cf7.

## Why

On a busy Home Assistant host the proxy needs seconds to read a fragment that is already made from its own HTTP
server: `segment-00001.mp4`, 14 720 457 bytes, `readMs=12043` at 20:16:50.666 UTC of 2026-12-25 against `readMs=817` at
20:14:23.523 (field run 4 of torrent-tv/meta#263, `proxy-window.log`). The viewer's picture stopped meanwhile.

`readMs` is one sum. It does not say whether the main thread worked, was ready but had no processor, or slept, nor how
many turns of the event loop the read took. The cause cannot be named from it, and it can mislead: a wait for the
channel's queue hides the wait for the read, so a small `readMs` does not mean a fast read (`design.md`, section 1).

## What changes

1. The `[net-debug] sent` line also says how the time inside `readMs` was spent: on a processor, waiting for a
   processor, asleep in the event loop, and the rest; in how many turns of the loop; how many turns the queue waits
   took; and how many bytes the local connection had carried before.
2. A new line `[fragment-file]` says the same of the two file operations before the answer (the check that the file is
   there and its read), for a fragment that is read whole.
3. `design.md` states, before the run, which reading confirms and which refutes each hypothesis.

Nothing else changes: no byte, header, order or wait of an answer.

## Out of scope

The fix. Its design is written after the measurement (issue, "Solution" 3).

## Can it be undone

Yes: one commit, no stored data, no message between components.

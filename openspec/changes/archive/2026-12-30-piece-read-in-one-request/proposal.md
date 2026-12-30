# Proposal: A made piece is read from the disk in one request

Issue: torrent-tv/meta#591. Code anchors are proxy `origin/main` ec161784.

## Why

Before a made fragment is answered it is read from the disk, and that read is most of the wait before the answer:
`segment-00001.mp4` after the seek back, `fetchMs=3304`, of it `readMs=2954` (run 2, `[fragment-file]`, 19:19:00 UTC, 2026-12-26).
The disk is not slow: the main thread's `idleMs` was 20. `fs.promises.readFile` asks for 512 KiB at a time and asks again only when
the main thread has run (Node 24.22.2, `lib/internal/fs/promises.js`, `readFileHandle`; `kReadFileBufferLength`). So 14.7 MB
take 32 requests, one after another, and each waits for a turn of the busy event loop.

## What changes

A piece of an output is read with one request for its whole length: open, length, read, close. Four requests, whatever
the size. The one place that reads a made piece whole is the segment store (`SegmentStore.readSegmentBytes`).

## What the viewer gets

A made fragment is answered sooner on a busy host. Probe with 120 ms of other work a turn: 14.72 MB in 0.48 s, 3.85 s
before; 6.37 MB in 0.48 s, 1.92 s before. For the host, predicted in `design.md`: the reads of 2.1 to 4.8 s in run 2 become 0.2 to 0.8 s.

## Can it be undone

Yes: one commit, one function.

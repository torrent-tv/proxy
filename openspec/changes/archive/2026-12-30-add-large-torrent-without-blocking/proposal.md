# Proposal: add a large torrent without blocking the torrent thread

Issue: torrent-tv/meta#588.

## Why

Adding a torrent keeps the torrent thread busy for tens of seconds when it has many
pieces or many files, even when nothing of it is on disk: 35.2 s for 33 278 pieces and
333 files, 12.6 s in one block for 998 pieces and 10 786 files (Home Assistant,
2026-12-30, proxy 2.114.1). Meanwhile no viewer of that proxy is given a piece.

The time goes into asking for every piece of the torrent to check its hash. For a piece
that is held nowhere the answer costs a buffer of a whole piece, a pass over the files
and a second pass over the files (`design.md`, "Cause").

## What changes

- The piece store says which pieces it holds, and only those are read and hashed when a
  torrent is added. Every held piece is still hashed before it is trusted.
- The search for a piece in files held whole goes straight to the piece's files, and a
  buffer is taken only when all of them are held.
- The `added:` log line says how many pieces there are, how many were held, how many of
  those were good, and how long the check and the whole add took.

## Out of scope

Checking a torrent whose every file is held whole: it is already skipped.

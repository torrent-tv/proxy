# Test plan: add a large torrent without blocking (AC16 of torrent-tv/meta#588)

## Scope and risk

In scope, with the tests that cover each:

1. `services/storage/files/piece-from-whole-file.js`: `piece-from-whole-file.test.js`.
2. `SharedPieceStore.heldPieces`: `shared-piece-store.test.js`.
3. `verifyHeldPieces` in `WebTorrentTailRepeatAdapter.js`: `webtorrent-internals-behavior.test.js`.
4. `TorrentPool` (the call of `verifyHeldPieces`, the `added:` line, the trace):
   `torrent-add-verification.test.js`.

Out of scope: `locationOf` callers in the download and demand passes (their behaviour does not
change); time measured on Home Assistant
(task 7).

Risk: trusting a piece without a check, and adding a torrent, are high risk (all cases below);
the log line and the trace are low risk (main case and one other). Nothing starts a torrent.

## Levels and commands

Unit: the lookup, `heldPieces`, `verifyHeldPieces`. Integration: `getTorrent` over the
stand-in client of `helpers/torrent-client.js`. The stand-in of the library's verification is
`helpers/verification-torrent.js`. End to end: task 7 of `tasks.md`.

    node --require ./test/no-torrent/support/refuse-torrent.cjs --test \
      test/no-torrent/piece-from-whole-file.test.js test/no-torrent/shared-piece-store.test.js \
      test/no-torrent/webtorrent-internals-behavior.test.js test/no-torrent/torrent-add-verification.test.js

## Contract the tests use

`verifyHeldPieces(torrent, onVerified)` calls `onVerified` once with one object
`{ pieces, held, good, checkMs }`: the pieces of the torrent, the held, those found good, and
the milliseconds with the listing included. `heldPieces()` returns an array at once.

## Cases

1. Lookup: a piece in one file, over two and over many; files of zero length between them; the
   short last piece; a file in the middle missing; files that end before the piece does; a
   piece of 2^53 - 1 bytes in a file that is not held; 16 times the pieces and files read less
   than 64 times the entries.
2. `heldPieces`: memory, being written, disk, whole file, in order; nothing held; closed.
3. `verifyHeldPieces`: only held pieces read; none held; wrong bytes; a piece gone before its
   read; `checkMs`; startup bitfield; a store without `heldPieces`; an error.
4. Through the pool: only held pieces read; the `added:` line after a check, with nothing held,
   after a skipped check, after the library's own path; `addMs` of a link; the trace counts the
   held pieces and ends a batch of none as `no-change`.

## Expected failures before the code

1. The pieces of 2^53 - 1 bytes: `RangeError` from the buffer.
2. The growth tests: the entries read grow about 256 times.
3. `heldPieces` and `verifyHeldPieces`: the function does not exist.
4. Through the pool: every piece is read, the line has no new fields, the trace counts all
   pieces.

## Exit

`npm test`, as CI runs it.

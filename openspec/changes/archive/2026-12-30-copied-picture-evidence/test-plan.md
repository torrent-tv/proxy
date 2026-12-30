# Test plan: the evidence of a copied picture is taken as it is written

Issue torrent-tv/meta#588. AC1: the thread is offered back by the bytes
written, not by the number of pictures stated; the memory of the evidence is 17 bytes for each picture. AC2: the
answers of the proof and the bytes given to the encoder are as before. The files and the property each shows are in
`design.md`, "Tests".

## Scope and risk

1. In scope: the files of `design.md`, "Files".
2. Out of scope: the stored record and its checks (`copy-boundary-record.js`) and the pieces that need no proof.
3. Risk. High: which piece needs a proof, the digest and records against what was written, the reservation past the input's
   release. Low: the mode stated by `SegmentInputs`. Nothing starts a torrent.

## Levels and command

Unit and integration tests with `node:test` in `test/no-torrent/`; the runs of `copy-piece-boundary-proof` use FFmpeg over
files the test builds.

```
node --require ./test/no-torrent/support/refuse-torrent.cjs --test test/no-torrent/<name>.test.js
```

## Cases

New tests are marked with their criterion and fail before the code exists: the module is absent, or the reservation and the
modes are as they were. The tests of `copy-piece-boundary-proof` that call the evidence are marked until it exists; their
cases are unchanged. Counted, not timed: packets made, packets read, bytes reserved, part lengths, turns of the event loop.

## Exit

The full command in CI.

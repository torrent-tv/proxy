# Test plan: a metadata message that cannot be processed is dropped

Issue torrent-tv/meta#588, AC 12. The cases are those of `design.md`, "Tests".

## Scope and risk

| File in scope | Tests |
|---|---|
| `services/torrent/worker/WebTorrentTailRepeatAdapter.js` | `test/no-torrent/metadata-messages.test.js` |
| `services/torrent/torrent-pool.js` (the call and the log line) | `test/no-torrent/metadata-refusal.test.js`, the block for AC 12 |
| `test/no-torrent/helpers/metadata-peer.js` (`sendRaw`) | used by both |

Out of scope: `ut_metadata` and `bittorrent-protocol` themselves; the comparison of a
description (`magnet-description-hash.test.js`, run beside these); `ut_pex` and
`lt_donthave`, which catch their own errors.

Risk: the worker's wire to a peer, high. Every kind of message the issue lists has a case.
It touches how a torrent is added: stand-ins only, under `refuse-torrent.cjs`.

## Levels and command

Unit: the real `ut_metadata` over a stand-in wire. Integration: `TorrentPool.getTorrent`
over a stand-in client. No end-to-end case: a peer that sends such a message cannot be
arranged in a real swarm.

```
node --require ./test/no-torrent/support/refuse-torrent.cjs --test \
  test/no-torrent/metadata-messages.test.js test/no-torrent/metadata-refusal.test.js \
  test/no-torrent/magnet-description-hash.test.js
```

## Cases

Positive: valid messages after a dropped one are read, and the description is taken.
Negative: each kind of message of the issue; a wire without the exchange or without
`onMessage`. Boundary: the piece number one past the end and one below the first; the last
piece one buffer too long; an empty message; no size stated; several on one wire and one on
a second wire. Each of valid data, request and reject stays as before.

## Rules and exit

Each case marked `todo: "AC-12"` fails before the code: the error of `ut_metadata` reaches
the caller, the next message is not read, or `dropMalformedMetadata` is not a function. The
other cases pass before and after. No timer is awaited. Exit: `npm test`.

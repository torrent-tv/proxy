# Test plan: a description being asked for is not asked for again

Issue torrent-tv/meta#588, AC 13. The cases are those of `design.md`, "Tests".

## Scope and risk

| File in scope | Tests |
|---|---|
| `services/torrent/worker/WebTorrentTailRepeatAdapter.js` | `test/no-torrent/description-asked-once.test.js` |
| `services/torrent/torrent-pool.js` (the call and the log line) | `test/no-torrent/metadata-refusal.test.js`, the block for AC 13 |
| `test/no-torrent/helpers/metadata-peer.js` (`shake` with a size) | used by both |

Out of scope: `ut_metadata` itself; the comparison of a description
(`magnet-description-hash.test.js`, run beside these); the other extensions, which get the
handshake as before.

Risk: the wait for a magnet's description, high: a handshake wrongly ignored loses a peer,
so each row of "Order of events" has a case. It touches how a torrent is added: stand-ins
only, under `refuse-torrent.cjs`.

## Levels and command

Unit: the real `ut_metadata` over a stand-in wire, with `refuseWrongDescriptions`.
Integration: `TorrentPool.getTorrent` over a stand-in client. No end-to-end case: a peer
that repeats its handshake cannot be arranged in a real swarm.

```
node --require ./test/no-torrent/support/refuse-torrent.cjs --test \
  test/no-torrent/description-asked-once.test.js test/no-torrent/metadata-refusal.test.js \
  test/no-torrent/magnet-description-hash.test.js
```

## Cases

Positive: a repeat between two pieces; many repeats with one size and with two; a size
stated later; a peer that has the description later. Negative: repeats between rejects and
after a refusal; after the last refusal; while comparing; on a complete wire; a wire without
the exchange or without `onExtendedHandshake`. Boundary: the last reject before the count is
used up and the count used up; one report for a wire and one for a second.

## Rules and exit

Each case marked `todo: "AC-13"` fails before the code: a repeat asks again and makes a new
buffer, the right description is refused, or `askForDescriptionOnce` is not a function. The
other cases pass before and after. No timer is awaited. Exit: `npm test`.

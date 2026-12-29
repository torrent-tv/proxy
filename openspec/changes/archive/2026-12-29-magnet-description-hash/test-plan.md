# Test plan: a magnet's description is taken only with the link's infohash

Issue torrent-tv/meta#588, criterion 11 (`AC11`). The scenarios are those of `specs/`.

## Scope and risk

| File | Tests | Depth |
|---|---|---|
| `worker/WebTorrentTailRepeatAdapter.js`, `refuseWrongDescriptions` | `magnet-description-hash.test.js` | high: what a torrent is built from |
| `torrent-pool.js`, its call in `getTorrent` and the log line | `metadata-refusal.test.js` | high: the wait of a request |

Out of scope: `ut_metadata`, `parse-torrent` and `webtorrent` themselves (not changed; the first two run for real), the
`xs` address of a link and the `.torrent` that replaces a magnet (`design.md`, "The other ways to a description").

## Names the tests use

- `refuseWrongDescriptions(torrent, onRefused)`, exported by the adapter; `onRefused({ wire, stated, real, asksAgain })`.
- The line of `design.md`, section 4, a warning. `<address>` is `wire.remoteAddress` through `escapeLogLine`.

## Level and command

Unit and, through `getTorrent`, integration; `node:test`, in `test/no-torrent/`:

`node --require ./test/no-torrent/support/refuse-torrent.cjs --test test/no-torrent/magnet-description-hash.test.js test/no-torrent/metadata-refusal.test.js`

`helpers/metadata-peer.js` runs the real `ut_metadata` over a stand-in for a wire. The torrent is an `EventEmitter`, or
the stand-in of `metadata-refusal.test.js`. No client, worker, DHT or swarm is made. The field check is the release
task (`tasks.md`, 5).

Order, not time: a comparison ends in a later microtask than the one it began in, so what a peer sends in the same turn
comes while the bytes are compared. A check waits for the comparisons begun, and one case holds the end of a comparison
until the wire has the torrent's description.

## Cases

| Case | Before the code |
|---|---|
| Another first piece, another last piece, while the right description is compared | fails: another infohash is taken |
| The description twice at once | fails: 4 comparisons |
| Wrong five times, then right: 2 comparisons, nothing kept after them | fails: 6 comparisons |
| The arguments of a refusal, first and second | fails: no `refuseWrongDescriptions` |
| `real` is of the bytes compared, not of what comes meanwhile | fails: no `refuseWrongDescriptions` |
| `asksAgain` after 2 and after 3 rejected pieces of 3, and the requests sent | fails: no `refuseWrongDescriptions` |
| A wrong peer beside a right one: one refusal, of its wire | fails: no `refuseWrongDescriptions` |
| `getTorrent`: another description while the right one is compared | fails: the torrent is built from the other |
| `getTorrent`: the lines of a first and a second refusal; the address escaped | fails: no line |

The rule for the life of a connection, before its code (the adapter as in task 1 of `tasks.md`):

| Case | Before the code |
|---|---|
| Four wrong descriptions, an extended handshake after each: `asksAgain` | fails: true four times |
| After the second refusal: a handshake, a rejected piece, the right description; requests, comparisons, the buffer | fails: 3 more pieces are asked for |
| `fetch()` after the second refusal, and after a first one that is not asked again | fails: the pieces are asked for |
| `getTorrent`: the lines of one connection over four wrong descriptions | fails: `asked again` four times |

These pass before and after, with no marker:

- `magnet-description-hash`: the sizes of the descriptions used; the right description; wrong, then right; a wrong peer
  beside a right one, piece by piece; a wire given the torrent's description while it compares; a description not
  encoded canonically; the torrent's own encoding of it given to a wire that still waits; a hybrid description; an
  extended handshake while the bytes are compared; a wire without the exchange, and an exchange without `setMetadata`.
- `magnet-description-hash`, one connection: the right description after one wrong and a handshake, and after one
  wrong and a `fetch()`; the torrent's description given to a wire after its second refusal is held, and a peer is answered from it; another wire has its own two.
- `metadata-refusal`: a wrong peer's description ends nothing, and the right one of another answers the request.

Inputs of `refuseWrongDescriptions`: the event `wire`; the wire's `ut_metadata` (absent, without `setMetadata`, waiting,
complete); the bytes and when they come; the refusals the library still tolerates; the earlier refusals of the wire;
`fetch()` and handshakes after them. Not covered: a description with a key
`info`, and bytes that are no dictionary (`design.md`, "Limits, not changed").

## Rules and exit

Every marked test fails before the code exists for the reason in the table. No timers and no network. Exit: `npm test`.

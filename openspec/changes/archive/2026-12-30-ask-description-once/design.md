# Design: a description being asked for is not asked for again

Issue torrent-tv/meta#588. Code is that of commit `ec161784`. Libraries: `ut_metadata`
4.0.3 (`index.js`), `bittorrent-protocol` 4.1.21 (`index.js`, below "wire"). "Read"
marks what was only read; "run" what the real `ut_metadata` did over stand-in wires,
2026-12-30. No torrent was started.

## The cause

`onExtendedHandshake` (`ut_metadata:41-59`) calls `_requestPieces` (`:204-210`) for
every handshake with a valid size. That makes a new buffer of the stated size and asks
for each piece, without looking whether they are asked for already. The bits of the
received pieces are kept while their bytes are gone, so the next pieces can complete a
buffer that is partly empty.

## The rule

The library already keeps the state needed. While `_fetching` is on and
`_remainingRejects` is above 0, each piece that has not come is asked for: every reject
is answered with a new request (`:193-198`). A handshake then has nothing to start.
When `_remainingRejects` is 0, the library has stopped asking for rejected pieces, and
a handshake is the only thing that starts it again. Before the first valid size
`_remainingRejects` is `null`.

In `services/torrent/worker/WebTorrentTailRepeatAdapter.js`, beside
`refuseWrongDescriptions`:

```js
/**
 * Leave a description that is being asked for as it is when the peer repeats its
 * extended handshake: `ut_metadata` would empty it and ask for every piece again. BEP 10
 * lets a client ignore a repeated handshake or a part of it. A description that is started
 * anew counts no piece as received: `ut_metadata` empties its bytes and would keep the bits.
 * To be called before any peer is added.
 */
export function askForDescriptionOnce(torrent, onRepeated) {
  torrent.on("wire", (wire) => {
    const exchange = wire.ut_metadata;
    if (typeof exchange?.onExtendedHandshake !== "function") return;
    const start = exchange.onExtendedHandshake;
    const requestPieces = exchange._requestPieces;
    if (typeof requestPieces === "function") {
      exchange._requestPieces = function () {
        if (this._fetching) this._bitfield.buffer.fill(0);
        requestPieces.call(this);
      };
    }
    let reported = false;
    exchange.onExtendedHandshake = function (handshake) {
      // Null before the first size; 0 once the library no longer answers a reject with a request.
      const asking = this._fetching && this._remainingRejects > 0;
      if (!asking) return start.call(this, handshake);
      if (reported) return;
      reported = true;
      onRepeated({ wire, stated: this._infoHash, pieces: this._numPieces });
    };
  });
}
```

`services/torrent/torrent-pool.js` calls it beside `refuseWrongDescriptions(added, ...)`
and logs. One place adds a torrent
(`#startAdd`); for a torrent that has its description from the start the call does nothing.

Only the metadata exchange ignores the handshake. The wire has taken the rest of it
before (`wire:921-927`), and the other extensions get it.

## A description started anew

`_requestPieces` makes a new, empty buffer and keeps the bits of the received pieces, so
the pieces that come next could complete a buffer that is partly empty. The adapter clears
the bits where the new buffer is made: each piece is asked for and counted again.

## The bound

No number is chosen. A handshake starts the description anew only after the library's
own count of rejects is used up: 2 for each piece of the stated size (`:56`). With N
pieces, 2N messages of the peer bring 2N requests and the next handshake N, so there
are at most 3 requests for 2 messages, plus the first N, whatever sizes are stated.
There is one buffer for a wire, as before, and a new one only with a new start.

## Order of events

| Event | Result (run) |
|---|---|
| A handshake without a size, a later one with it | the pieces are asked for, the description is taken |
| The same handshake again before, between or after the pieces | 3 requests for 3 pieces; what came stays; the description is taken |
| A handshake with another size while the pieces are asked for | ignored. The infohash fixes the description, so it has one size; a peer that states two is wrong in one of them |
| The peer rejects every piece until the count is used up, then shakes hands and has them | asked for again, taken, also when a piece had been received before |
| A handshake while the bytes are compared | `_fetching` is off (`refuseWrongDescriptions`): passed on; no buffer and no request (`:205`) |
| After a first refusal the peer is asked again | asking again, so a repeat is ignored |
| After the last refusal, or on a complete wire | passed on; `_requestPieces` does nothing |

The wrapped functions are not those of `refuseWrongDescriptions` or of
`drop-malformed-metadata`, so the order of the calls does not matter, and each change
stands on its own.

## The log

An information line, one for a connection, since a repeat is allowed; the address
through `escapeLogLine`:

`torrent-pool: [<8 of the infohash>] peer <address> repeated its extended handshake while its description is asked for: the <N> piece(s) are not asked for again; more repeats on this connection are not logged`

## Measured

| | Today | With the repair |
|---|---|---|
| Requests for N pieces when the handshake is repeated k times, with one size or with changing sizes | N for each handshake, N(k + 1) | N |
| 3 pieces; a reject and a handshake, 3 times in turn | 15 requests | 6 |
| One repeat between the first and the second of 3 pieces | 9 requests; the right description is refused | 3 requests; it is taken |
| Rejects until the count is used up, then a handshake, 5 times (6,116 messages) | 9,776 requests | 9,776 |

With the repair inserted in a copy of the adapter, the 28 cases of
`magnet-description-hash.test.js` pass (run).

## Compared

| Way | Why not |
|---|---|
| A newer `ut_metadata` | 5.0.1, the newest, has the same `index.js`, byte for byte |
| Take only the first handshake | a size stated later, and a peer that has the description later, would be lost |
| Ignore only a repeat with the same size | the work would again have no bound but the peer's |
| A number of handshakes or a time between them | a chosen number; it can refuse a valid peer, and the lost bytes stay |
| Count the requests that have no answer | the same decision as the library's count gives, with a second state to keep |

## Tests

`test/no-torrent/description-asked-once.test.js`, new: the real `ut_metadata` through
`helpers/metadata-peer.js`; its `shake` gets an optional size.

| Case | Today |
|---|---|
| Many handshakes while asking, with one size and with two in turn: the requests are the pieces, and the buffer is the same object | fails: every repeat asks and makes a buffer |
| A repeat after the first piece: the description is taken, nothing is refused (with `refuseWrongDescriptions`) | fails: refused |
| Rejects and a handshake in turn: no start before the count is used up | fails: starts at each |
| A piece received, the count used up, a handshake: every piece is needed again; also after a refusal | fails: a partly empty description is completed and refused |
| A repeat after the first refusal: no further request | fails: every piece again for each repeat |
| One report for a wire, its arguments; a second wire has its own | fails: no function |
| A size stated later; a peer that rejects all and has them later; a repeat while comparing, after the last refusal and on a complete wire; a wire without the exchange or without `onExtendedHandshake` | passes before and after |

`test/no-torrent/metadata-refusal.test.js`, through `getTorrent`: a peer that repeats
its handshake between two pieces answers the request, and the line is logged once
(fails: no line, and the description is refused). It needs a description of two pieces
or more.

## Limits, not changed

- A peer that turns the metadata exchange off and on again on one connection while it is
  asked, and drops the open requests without a reject, is not asked again there; other
  peers are.

## Files

The adapter, `torrent-pool.js`, `docs/layout.md` (the adapter's duty), `docs/logs.md`
(the line), the tests, a patch changeset.

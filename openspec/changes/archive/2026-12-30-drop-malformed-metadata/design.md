# Design: a metadata message that cannot be processed is dropped

Issue torrent-tv/meta#588. Code is that of commit `ec161784`. Libraries: `ut_metadata`
4.0.3 (`index.js`), `bittorrent-protocol` 4.1.21 (`index.js`, below "wire"),
`webtorrent` 2.8.5 (`lib/torrent.js`). "Read" marks what was only read; "run" what the
real `ut_metadata` did over stand-in wires, 2026-12-30. No torrent was started.

## The cause

`onMessage` (`ut_metadata:61-91`) decodes inside a `try` and drops what fails. What
follows, `:74-90`, is outside it. The wire calls `onMessage` synchronously inside its
stream write (`wire:940`, `:996`) and reports the write done only after it
(`wire:1000`). An error skips that line, so the write stays open: the stream reads
nothing more and cannot finish, and what hangs on `finish` and `close` stays too.

The two other extensions WebTorrent registers, `ut_pex` and `lt_donthave`, catch
their own errors (read), so `ut_metadata` is the one place to repair.

## The repair

In `services/torrent/worker/WebTorrentTailRepeatAdapter.js`, beside
`refuseWrongDescriptions`:

```js
/**
 * Drop a metadata message that `ut_metadata` cannot process, as it drops one it cannot
 * decode. An error there would leave the wire's write open: the wire would neither read
 * on nor close. Reported once for a wire. To be called before any peer is added.
 */
export function dropMalformedMetadata(torrent, onDropped) {
  torrent.on("wire", (wire) => {
    const exchange = wire.ut_metadata;
    if (typeof exchange?.onMessage !== "function") return;
    const read = exchange.onMessage;
    let reported = false;
    exchange.onMessage = function (message) {
      try {
        read.call(this, message);
      } catch (error) {
        if (reported) return;
        reported = true;
        onDropped({ wire, stated: this._infoHash, reason: error.message });
      }
    };
  });
}
```

`services/torrent/torrent-pool.js` calls it where a torrent is added, beside
`shareDescription`, and logs. It is needed for every torrent, also for one opened from
its file: a wire with a complete description reads metadata messages too. One place adds
a torrent (`#startAdd`), so that place does.

## Order of events

| Event | Result |
|---|---|
| The wire is announced | the event `wire` comes synchronously from the peer's handshake (`webtorrent/lib/peer.js`, `onHandshake`), before any extended message (read) |
| A message that cannot be processed, then valid ones | it changes nothing: each error comes before the first change of the exchange's state (run: the received pieces, the requests and the tolerated rejects are the same); the valid ones are taken (run) |
| Data before the peer stated a size | dropped (run); the size stated later is used as before |
| A request the wire has no way to answer | dropped (run) |
| A message on a complete wire, or while a description is compared | the same function, the same result |
| The wire is closed after a drop | the stream ends with `finish` and `close` (run) |

Nothing of ours is hidden by the `catch`. A received description is compared and
announced in asynchronous functions (`_checkDone`, `setMetadata`), whose errors are
rejections and do not pass here; the only synchronous listener is WebTorrent's debug
line for `warning` (`torrent.js:1339`, read).

## Asking again of a peer that withdrew the exchange

A later handshake of the peer can name `ut_metadata` with 0, which withdraws it; a name left
out keeps its mapping (`wire:923-926`). `wire.extended` then throws `Unrecognized extension`
(`wire:614`). When such a peer completes a wrong description, the
library asks for the pieces again from an asynchronous function (`_checkDone`,
`_failedMetadata`), where the error would be an unhandled rejection. `refuseWrongDescriptions`
wraps `_failedMetadata`: an error there ends the asking for that wire (`cancel()`, and
`fetch()` does nothing). The refusal is reported after this attempt, once, so its line says
`not asked again on this connection` when no request could be sent.

## The log

A warning, one for a connection, with the address through `escapeLogLine`:

`torrent-pool: [<8 of the infohash>] dropped a metadata message from peer <address> that cannot be processed: <reason>; more of them on this connection are not logged`

It takes the place of `thread hit an uncaught error` for this cause.

## Measured

| | Today | With the repair |
|---|---|---|
| A stream after such a message | the write throws; no `finish`, no `close` | reads on; `finish`, `close` |
| Several such messages handed to one exchange | an error for each | none; one report |

With the repair inserted in a copy of the adapter, the 28 cases of
`magnet-description-hash.test.js` pass (run).

## Compared

| Way | Why not |
|---|---|
| A newer `ut_metadata` | 5.0.1, the newest, has the same `index.js`, byte for byte |
| Check each field before the library reads the message | a second decoder with the library's rules, which can differ from it; the `catch` cannot |
| Catch in the wire, around every extension or message | wider than the cause; it would hide errors of the code that listens to wires |
| Close the connection | the library's own answer to a bad message is to drop it; the peer may hold pieces, which have their own hashes |

## Tests

`test/no-torrent/metadata-messages.test.js`, new: the real `ut_metadata` through
`helpers/metadata-peer.js`; the helper gets `sendRaw(bytes)`. Expected failure on
today's code: the error reaches the caller, or there is no `dropMalformedMetadata`.

| Case | Today |
|---|---|
| Each kind of message that the issue lists: nothing is thrown; pieces, requests and rejects are unchanged | fails: throws |
| After it the right description is taken, and its infohash is the link's | fails: throws |
| A `Writable` that hands each chunk to `onMessage`, as `wire:963-1001`: the next message is read, and `finish` and `close` come | fails: neither comes |
| Many on one wire give one report; a second wire gives its own; the arguments of `onDropped` | fails: no function |
| The same on a wire with a complete description; it still answers a request | fails: throws |
| Data, request and reject that are valid; a wire without the exchange, or without `onMessage` | passes before and after |

`test/no-torrent/metadata-refusal.test.js`, through `getTorrent` with its stand-ins:
the line is logged once, its address escaped, and the right description of the same
peer then answers the request (fails: throws). Also for a torrent added from its file.

`metadata-refusal.test.js` also has such a peer that withdrew `ut_metadata` and completes a
wrong description: one refusal line that says not asked again, no unhandled rejection, the next
message is read, and nothing more is asked of that wire. A peer whose handshake leaves the name
out is asked again.

## Limits, not changed

A valid description whose piece a peer sent only in a dropped message stays incomplete
on that connection until the peer sends the piece; other peers go on.

## Files

The adapter, `torrent-pool.js`, `docs/layout.md` (the adapter's duty), `docs/logs.md`
(the line), the tests, a patch changeset.

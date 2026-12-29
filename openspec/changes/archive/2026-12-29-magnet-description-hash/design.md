# Design: a magnet's description is taken only with the link's infohash

Issue torrent-tv/meta#588, criterion 11. Code references are to commit `5a352bb8`.
Libraries: `webtorrent` 2.8.5 (`lib/torrent.js`, below "torrent.js"; `lib/peer.js`),
`ut_metadata` 4.0.3 (`index.js`), `parse-torrent` 11.0.24 (`index.js`),
`bencode` 4.0.1. "Read" marks what was only read in the code; "run" what the real
`ut_metadata`, `parse-torrent` and `bencode` did over a stand-in for a wire, Node on
a Mac, 2026-12-29. No torrent was started.

## The way of the bytes

| Step | Where | Bytes |
|---|---|---|
| The peer's pieces are put together | `ut_metadata` `_onData` `:184-191` | one buffer of the wire |
| All pieces are there: their SHA-1 is compared with the infohash of the handshake | `_checkDone` `:217`, `setMetadata` `:128` | the same buffer |
| The wire is complete and emits `metadata` | `:134-141` | the buffer decoded and encoded again |
| WebTorrent takes the event | torrent.js:1344-1347 | that new encoding, held by nobody else |
| The count of piece hashes is compared | `wrapOnMetadata` in the adapter | parsed from it |
| Files, store and pieces are made | torrent.js:573-650 | the parsed object |

The comparison of `:128` is the only one with the infohash on this way.
`parse-torrent` computes an infohash too (`:143-144`), and WebTorrent does not
compare it: `_processParsedTorrent` puts it on the torrent in the place of the
link's (torrent.js:361, read).

## The other ways to a description

| Way | Compared with the infohash |
|---|---|
| `xs` address of the link | yes, torrent.js:543, after the last wait; another one is a warning, and the wait goes on |
| `as`, `ws` | no description: web seeds, added after the metadata (torrent.js:578-582); their bytes are pieces, each with its hash |
| A second wire | the same way as the first; ignored once the torrent has metadata (torrent.js:556 and `wrapOnMetadata`) |
| The `.torrent` that replaces a waiting magnet (`torrent-pool.js:2262`) | it brings its own description; it is used only for a duplicate, that is for the same infohash |
| The torrent's own file given to wires when it is ready (torrent.js:941) | not from a peer |

So the exchange with a peer is the one place to repair.

## 1. The wire takes nothing while it compares

The cause is that a wire goes on taking data between the comparison and the use.
`ut_metadata` has the state for "takes data": `_fetching`. `_onData` drops what
comes without it. The adapter turns it off for the time of the comparison:

```js
/**
 * Take a description from a peer only as it was compared with the infohash: the
 * wire takes no metadata from its peer until the comparison has ended.
 */
export function refuseWrongDescriptions(torrent, onRefused) {
  torrent.on("wire", (wire) => {
    const exchange = wire.ut_metadata;
    if (typeof exchange?.setMetadata !== "function") return;
    const compare = exchange.setMetadata;
    let refusedBefore = false;
    exchange.setMetadata = async function (metadata) {
      // The torrent's own description, given to the wire, is not the peer's.
      if (!this._fetching || metadata !== this.metadata) return compare.call(this, metadata);
      this._fetching = false;
      if (await compare.call(this, metadata)) return true;
      // The torrent may have given the wire its description meanwhile.
      if (this._metadataComplete) return true;
      // Once for the life of the wire, and only when the library asks (`_failedMetadata`).
      const asksAgain = !refusedBefore && this._remainingRejects > this._numPieces;
      refusedBefore = true;
      if (asksAgain) this._fetching = true;
      else this.fetch = () => {}; // For good: `fetch()` would start it again.
      onRefused({ wire, stated: this._infoHash, real: sha1(metadata), asksAgain });
      return false;
    };
  });
}
```

`getTorrent` calls it beside `wrapOnMetadata(added)`, before any peer is added. The
wire's `fetch()` has been called by the time `wire` is emitted (torrent.js:1348,
1385), and no data can have come: the handshake follows. The torrent that replaces
a magnet has its description from the start and never fetches one, so it does not
need the call (read).

Three details are needed for it to be right:

- **A wire completed meanwhile stays complete.** When the torrent becomes ready it
  gives its description to every wire, also to one that is comparing. Turning
  `_fetching` on again there makes the library start a new, empty buffer on a
  complete wire (run: the wire then no longer holds the description).
- **The object identity `metadata !== this.metadata`** tells the peer's bytes from
  the torrent's, so a description of our own is never logged as a peer's.
- **The wrapper remembers the refusal, for the life of the wire.** The number of
  times is the library's own: it asks a peer twice. The library's count belongs to
  one extended handshake, the rule to the connection. Its count is still read at the
  first refusal, so that the log says "asked again" only when the library does ask.

Run, a description of 40 069 bytes in 3 pieces:

| The peer sends | Comparisons | Result |
|---|---|---|
| the description | 1 | taken |
| the description, and more data at once | 1 | taken, with the link's infohash |
| the description twice at once | 1 | taken once |
| wrong bytes, then the description | 2 | refused, asked again, taken |
| wrong bytes five times | 2 | refused twice, then nothing more is taken |
| wrong bytes 20 000 times, an extended handshake after each | 2 | the same; the wire has sent 3 requests in all, and none after the second refusal |
| wrong bytes, an extended handshake, the description | 2 | refused, asked again, taken |
| after the second refusal `fetch()` is called, and wrong bytes and the description come | 2 | nothing is taken |

### Why there and not at the entry

`wrapOnMetadata` is the one entry of every way, but the received bytes do not reach
it: it gets the new encoding. A description that was not encoded in the one
canonical way (keys not sorted, for example) has another SHA-1 when it is encoded
again (run), so a comparison there would refuse a valid torrent. It is accepted
today, and with this design. A comparison at both places would need the received
bytes carried to the second and would prove the same fact again.

Considered and not taken: a copy of the buffer for each comparison. It is right
too, but each repeated message would make one more comparison and one more copy of
up to 10 MB (`MAX_METADATA_SIZE`). Without data taken there is neither.

## 2. After a refusal

- **Same peer.** It is asked again after its first wrong description, and the second
  is the last for the life of the connection. Honest repeats are no refusal at all:
  the first complete description is compared alone.
- **Other peers.** Each wire has its own exchange. A refusal touches no other wire,
  no field of the torrent, and never reaches `_onMetadata`, so it ends no torrent.
- **After the second refusal** the wire takes no more metadata from its peer:
  nothing is kept, compared or asked for, whatever comes. Nothing the library still
  does by its own count has to be stopped: it asks only while `_fetching` is on
  (`_requestPieces`, `_onReject`). The connection stays, its pieces of the film have
  their own hashes, and the wire can still be given the torrent's own description and
  answer from it (run). A connection costs two comparisons at most; one is 0.7 ms for
  1.4 MB and 8.2 ms for 9.9 MB (run).
- **`wrapOnMetadata` is not changed.** It ends the torrent when the lengths and the
  piece hashes disagree. That is right for a description that has the link's infohash:
  every other peer can only send the same one.

## 3. Versions of the format

`magnet-uri` reads the infohash from `urn:btih:` and the version 2 one from
`urn:btmh:`. A link without `urn:btih:` is refused before (`stated-magnet`).

| Link | Compared |
|---|---|
| version 1 | SHA-1 of the description with `urn:btih:` |
| hybrid | the same; the description holds the fields of both versions, and the SHA-1 is over all of it. `urn:btmh:` is not compared, as today: nothing is read by it |
| version 2 only | not opened, as today |

## 4. The log and the viewer

The pool logs each refusal as a warning; the adapter has no logger:

`torrent-pool: [<8 of the infohash>] refused a description from peer <address>: its infohash is <real>, the link's is <stated>; asked again`

or, at the end, `not asked again on this connection`. `<real>` is computed only for a
refused description. A connection writes two of these lines at most: `asked again`
once, and `not asked again on this connection` once.

The viewer sees the wait for the file list as before, until a peer sends the
description. No answer and no text of the page changes.

## Limits, not changed

- A description that itself has a key `info` is refused by the library on a magnet:
  it takes the inner value for the dictionary (`:119-125`, run). The line then names
  the same infohash twice. Such a torrent opens from its `.torrent` file.
- After a description that is not canonically encoded the torrent's infohash becomes
  that of the new encoding (torrent.js:361, read), and only the peers connected by
  then serve it (`peer.js:217`, read).
- Bytes that have the link's infohash and are no dictionary are an error in the
  worker's log, and the wait goes on (run). No peer can answer such a link.

## Tests

`test/no-torrent/magnet-description-hash.test.js`: the real `ut_metadata` over
stand-in wires, an `EventEmitter` for the torrent, as `torrent-description.test.js`.
The rows of the table of section 1; the infohash of what is emitted, by
`parse-torrent`; a wrong peer beside a right one; a wire given the torrent's
description while it compares; bytes not canonically encoded; a hybrid description;
an exchange without `setMetadata`. The arguments of `onRefused`. The rule for the life
of a wire: wrong descriptions with an extended handshake after each give two
refusals, `asksAgain` true and then false, and no request after the second; `fetch()`
after the second changes nothing; one wrong description, a handshake and the right one
is taken; the torrent's description given after the second refusal is held; a second
wire starts with its own two. In
`metadata-refusal.test.js`, through `getTorrent` with its stand-ins: the wrong peer's
description ends nothing, the line is logged, and the right one answers the request.

## Files

`services/torrent/worker/WebTorrentTailRepeatAdapter.js` (about 35 lines with
comments), `services/torrent/torrent-pool.js` (the call with the log line, about 8),
`docs/layout.md` (the adapter's duty), `docs/logs.md` (the line).

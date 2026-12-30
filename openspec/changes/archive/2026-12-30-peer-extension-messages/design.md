# Design: what a peer states in its messages is checked where it enters

Versions read: `bittorrent-protocol` 4.1.21, `webtorrent` 2.8.5, `ut_pex` 4.0.4,
`ut_metadata` 4.0.3.

## One listener for the wrappers

The wrappers of the adapter share one `wire` listener of a torrent and act on a connection in the
order they were added (`onEachWire`): Node warns of a leak at the eleventh listener of one event.
The list of a torrent's wrappers is held by the torrent's own key in a `WeakMap`, so it goes with
the torrent.

## The extended handshake

`Wire._onExtended` (`index.js:911-946`) decodes inside a `try`. Outside it, it reads the numbers
of `m` (`:924-925`), gives the handshake to each extension (`:928-932`) and to the event
`extended` (`:934`). An error at one of these does not leave the class: `boundMessages`, which
already replaces `_onExtended`, catches it for a handshake (number 0).

`boundMessages(Wire, onRefused, onUnread)`: `onUnread({ wire, reason })` is called once for a
connection, with the message of the error. `TorrentPool` logs the line of its exported function
`describeUnreadHandshake({ wire, reason })` as a warning:

`torrent-pool: dropped an extended handshake from peer <address> that cannot be processed: <reason>; more of them on this connection are not logged`

The address and the reason go through `escapeLogLine`; without an address the line says
`peer of unknown address`.

**What stays of such a handshake.** The library writes as it reads, so what was read before the
place of the error stays: the numbers of the names read before it, and `reqq`, of which the
replacement keeps what it keeps of every handshake (change `stated-messages`). The names after it
are not read, and an extension or listener after it is not given the handshake. Nothing is put
back: each number that stays is one the peer stated, an extension before the error may already
have sent a request under it, and a later handshake writes over it (BEP 10).

## The other handlers of a message

`_onMessage` (`bittorrent-protocol` `index.js:1072-1124`). `getUint32` (`:47`) gives a number for
any bytes, a signed one, also for a message that is too short.

| Message | Handler | Listeners | What is checked |
|---|---|---|---|
| choke | `:760` | `torrent.js:1473` | nothing: no bytes are read |
| unchoke | `:772` | `torrent.js:1479`; adapter `:814` | nothing: no bytes are read |
| interested, not interested | `:778`, `:784` | `torrent.js:1465` | nothing: no bytes are read |
| have | `:790` | `torrent.js:1433`; `rarity-map.js:81`; adapter `:814` | the piece number, below |
| bitfield | `:798` | `torrent.js:1427`; `rarity-map.js:82`; adapter `:814` | its length, below |
| request | `:804` | `torrent.js:1484` | nothing: the store answers a number that is no piece through its callback (`shared-piece-store.js`, `get`) |
| piece | `:828` | `torrent-pool.js:2110`; adapter `:813` | nothing: only a block that was asked for is given to its request |
| cancel | `:837` | none | nothing |
| port | `:843` | `torrent.js:1306` | nothing: a port of 16 bits, 0 ignored |
| suggest | `:848` | none | the piece number, below |
| have all, have none | `:859`, `:871` | `torrent.js:1446`, `:1454` | nothing: no bytes are read |
| reject | `:882` | none | nothing: only a block that was asked for |
| allowed fast | `:898` | `torrent.js:1461` | the piece number, below |
| extended, number 0 | `:911` | `ut_metadata`, `ut_pex`, `lt_donthave` | the handling, above |
| extended, another number | `:935-945` | none | `ut_metadata`: change `drop-malformed-metadata` and below. `ut_pex`: below. `lt_donthave`: below |
| unknown | `:1121` | none | nothing |

`lt_donthave` (2.0.7) reads a piece number too. It returns unless the connection has that piece,
and setting a bit to false never grows the pieces of a connection (`BitField.set`); WebTorrent's
listener does not take the number (`torrent.js:1439`). So no number makes anything grow, and it
needs no check.

## A piece number

**One place: the four handlers of the connection** that read such a number, `_onHave`
(`index.js:790`), `_onSuggest` (`:848`), `_onAllowedFast` (`:898`) and `_onBitField` (`:798`).
Every such number enters there, before the connection keeps it and before any listener reads it:
WebTorrent's (`torrent.js:1427-1464`), the rarity map's (`rarity-map.js:81-82`) and the proxy's.
So none of them needs a check of its own, and `_request` of the torrent, which reads the piece of
an allowed number (`torrent.js:1928-1929`), gets only numbers of pieces. The number of pieces is
read from the torrent, which owns it, at each message (`torrent.pieces.length`); 0 means that it
is not known.

`boundPieceNumbers(torrent, onSkipped)`, exported by the adapter and called before any peer is
added, replaces the four on each connection at the event `wire`.

**The number of pieces is known.** A number below 0 or not below it is skipped: the library's
function is not called, so nothing is kept and no event is given. Of a bitfield longer than the
torrent's, `ceil(pieces / 8)` bytes, the library is given a copy of that many bytes, so the
numbers of the torrent are read as before. No reader looks at the spare bits of the last byte.

**The number is not known yet** (a magnet link). A number below 0 is skipped. The rest goes to
the library as before, and a connection keeps of it:

| Message | Kept at most | Source |
|---|---|---|
| have | 400 000 bits, 50 000 bytes; a number past them is not kept | `BITFIELD_GROW`, `bittorrent-protocol` `index.js:14`, `:104` |
| bitfield | the bytes of the message, at most 1 048 575 | the longest message, change `stated-messages` |
| allowed fast | the last 100 numbers | `ALLOWED_FAST_SET_MAX_LENGTH`, `index.js:16`, `:907` |
| suggest | nothing | |

The torrent keeps nothing of them: WebTorrent listens to the pieces of a connection once it has
its own (`_onWireWithMetadata`), and makes its rarity map with them (`torrent.js:584`), which
reads the numbers below the count.

**When the number becomes known**, at the event `metadata` of the torrent, and at the event `wire`
for a connection that read messages before the torrent was given it (change `stated-messages`,
"Where the wrap goes"): of each connection the allowed numbers that name no piece are taken out,
and pieces longer than the torrent's are replaced by a copy of that length.

The bits to spare in the last byte of the torrent's length stay as they came: no reader looks at
them. A copy is one whose memory is its own bytes, not a view of the message.

`onSkipped({ wire, infoHash, message, number, pieces })` is called once for a connection.
`message` is `have`, `suggest`, `allowed fast` or `bitfield`, whose `number` is its length in
bytes, or `an earlier message` for what was kept. Its `number` is then the first allowed number
that names no piece, or the first piece set past the bytes of the torrent's length; a longer
bitfield with none set there is cut without a report. `pieces` is the number of pieces, 0 when not
known. The bytes past the torrent's length are looked through a byte at a time, and bit by bit in
no more than the first byte that has one set. `TorrentPool` logs the line of `describeSkippedPiece`:

`torrent-pool: [<infoHash, 8>] peer <address> states in <message> what names no piece of the torrent (pieces known: <pieces>): <number>; skipped, more of them on this connection are not logged`

**Skip or close.** What two other clients do with such a number:

| | libtorrent `RC_2_0` at `95402876` | Transmission `main` at `f2eae34d` |
|---|---|---|
| have | closes (`src/peer_connection.cpp:1999-2005`); without the description grows to `max_piece_count`, past it ignores (`:1980-1995`) | closes (`libtransmission/peer-msgs.cc:1621-1625`); without the description ignores (`:1616-1619`) |
| bitfield of another length | closes (`src/bt_peer_connection.cpp:997-1001`) | closes (`:811-812`) |
| suggest | ignores (`src/peer_connection.cpp:1704-1720`) | the handler passes the number on (`:1712-1725`) |
| allowed fast | ignores (`:3490-3512`); without the description keeps it to check later (`:3516`) | the handler passes the number on (`:1728-1740`) |

**We skip and keep the connection**, also for `have` and a bitfield: nothing of the number is
kept, so closing protects nothing more, and it would end connections the proxy keeps today.

## The number of addresses

| Source | Added contacts in one message | Kept for a connection |
|---|---|---|
| BEP 11 | at most 50, IPv4 and IPv6 together, "except for the initial PEX message", for which no number is given; the same for dropped | |
| libtorrent, `RC_2_0` at `95402876` | sends at most 100 together (`src/ut_pex.cpp:61`, `:146`, `:525`); takes what comes in a message of up to 500 KiB (`:272`) | 50 IPv4 and 50 IPv6 (`:345`, `:400`, `max_pex_peers`, `src/settings_pack.cpp:327`) |
| Transmission, `main` at `f2eae34d` | sends at most 50 of each family, added and dropped (`libtransmission/peer-msgs.cc:1137-1162`); takes the first 50 of each family (`:1046`, `:1058`) | |

**100 added and 100 dropped** are taken from one message, IPv4 first. No message of BEP 11 after
the first, no message of Transmission and no added list of libtorrent has more. A bound of 50,
which BEP 11 gives, would take half of what libtorrent sends. The initial message has no number in
BEP 11; libtorrent's has at most 100. A longer list is cut and the connection stays.

## What is kept of the addresses

The readers of `_remoteAddedPeers` and `_remoteDroppedPeers` of `ut_pex`: `onMessage` itself
(`ut_pex` `index.js:139`, `:150`, `:161`, `:171`), so that an address is given once, and
`_addPeer` and `_dropPeer` (`:76`, `:97`), so that an address is not sent back to the peer that
sent it; `webtorrent` 2.8.5 calls neither of the two. A client that keeps to BEP 11 adds an
address again only after it dropped it, and the drop takes it out of the added ones. So the events
of such a client do not depend on how many are kept. Each of the two keeps **at most 100**, what
one message gives, the ones that came first forgotten first.

## Cut the message, or replace the function

The message is cut before the library reads it. `boundPexAddresses(torrent, onCut)`, exported by
the adapter, wraps `onMessage` of each connection's `ut_pex` at the event `wire` (`webtorrent`
makes a class for each connection, `torrent.js:1353`, so there is none to wrap at once): it
decodes the message, takes of `added`, `added6`, `dropped` and `dropped6` only byte strings,
cuts them to the number above, encodes the message and gives it to the library, then cuts the two
maps. What the library is given holds those four lists and `added.f` and `added6.f` only, the
names it reads: flags that are no byte string are given empty, and flags that are absent stay
absent. A message it cannot decode, or that is no dictionary, goes to the library as it came. The rate limit, the decoding of
the flags and the events stay the library's. A replacement would copy those and drift from them.
The cost is a second decoding of one message a minute.

A value that is no byte string is taken out: BEP 11 states strings.

`onCut({ wire, infoHash, added, dropped, limit })` is called once for a connection, with the
numbers of addresses the message states and the number that is taken of each, which the adapter
alone states. `TorrentPool` logs the line of `describeCutPeerList`:

`torrent-pool: [<infoHash, 8>] took at most <limit> added and <limit> dropped addresses of a ut_pex message of peer <address>, which states <added> and <dropped>; more of them on this connection are not logged`

## The memory of a description

A peer states the size of the description, and the memory for it follows the pieces that come
instead: each is held as it is received, and they are put together when one connection has sent all
of its own.

**When the memory is taken: by piece.** Taken at the first piece, it would be the stated size and
not what was received. A limit on the connections asked at once would be a chosen number, and
would need a chosen time after which a silent connection is given up.

`holdDescriptionPieces(torrent)`, exported by the adapter, replaces on each connection's
`ut_metadata` at the event `wire` three functions: `_requestPieces` (`index.js:204-210`),
`_onData` (`:184-191`) and `_checkDone` (`:212-228`).

- Every piece is asked for as before. No memory is taken, and a description that is asked for anew
  holds no piece of the time before.
- A piece is taken only when its number is a piece of the stated size and its data has the length
  of that piece, `min(16384, size - piece * 16384)`: BEP 9 states 16 KiB for each piece but the
  last. Every other is refused by an error, which `dropMalformedMetadata` drops. Of one that is
  taken a copy of its bytes is held, one for each number.
- When all have come they are put together in one piece of memory of the stated size, which the
  library compares (`setMetadata`, through `refuseWrongDescriptions`). A refused one is let go.
- At the event `metadata` of the torrent each connection's held pieces are let go and it is asked
  no more (`cancel`).
- A comparison that ends after that and refuses the peer's description does not ask again:
  `refuseWrongDescriptions` reads from the torrent whether it has its description
  (`torrent.metadata`, set before the event, `torrent.js:575`). A later handshake asks for nothing
  either, and a connection made then is not asked at all (`torrent.js:1337-1348`).

So a connection holds at most the bytes of the pieces it has sent, and at most the size it states,
which `ut_metadata` still limits to 10 000 000 bytes (`MAX_METADATA_SIZE`).

**What is there already.** `askForDescriptionOnce` lets a connection be asked once: a repeated
handshake starts no new description. It does not count across connections. Counting no piece of
the time before in a description asked for anew belongs to the new `_requestPieces`, which
replaces the function of the exchange whole, so `askForDescriptionOnce` wraps the handshake
alone. `shareDescription`
gives the connections that hold the whole description one copy; it does nothing for the ones that
are asked. `TorrentPool` calls `holdDescriptionPieces` after these two wrappers of the exchange
and `dropMalformedMetadata`, before any peer is added.

**A wrong size of one peer** changes nothing for another: each connection holds its own pieces of
the size it states itself.

## Test plan

Scope: `boundMessages`, `boundPieceNumbers`, `boundPexAddresses` and `holdDescriptionPieces` of
the adapter, their calls and the three lines in `torrent-pool.js`. Risk: a real peer cut off, a
message read otherwise, a connection that does not close, a description of an honest peer not
taken. No test starts a torrent, a tracker or a DHT node, and nothing is connected.

Level: the real `Wire`, rarity map, `ut_pex` and `ut_metadata` with stand-ins for the socket and
the torrent, since the guard of the checks refuses the packages `torrent.js` imports. Whatever
reads bytes of a wire or could take much memory runs in a child process with a heap of 100 MB and
a time limit; array buffers are outside the heap and are measured by
`process.memoryUsage().arrayBuffers`. The pool is not started: its calls are read from its source.
Files in `test/no-torrent/`: `peer-extension-messages.test.js` (AC 25 and 26),
`piece-numbers.test.js` (AC 27), `description-memory.test.js` (AC 28), each with its helper in
`helpers/`.

`node --require ./test/no-torrent/support/refuse-torrent.cjs --test <the three files>`

Cases:

0. The wrappers: the order they act in, one listener, one added after a connection, a torrent let
   go is collected.

1. AC 25. A handshake that cannot be processed at a number of `m`, at a list in `m`, at an
   extension and at a listener: the message after it read, the connection finishes and closes when
   ended, one report with the reason. Several on one connection and on a second. What stays, after
   none and after an earlier handshake. A later handshake given to `ut_metadata`, which then asks
   for the description. The line and the call.
2. AC 26. At 100, IPv4, IPv6 and both, added and dropped: the events of the library. Above, one
   more and 70 of each family: the first 100, with their flags. A message of 1 MiB. Each of the
   four values as a dictionary that states a length and as a list: not taken, the others are.
   What is kept after many messages. One report. Messages that add and drop in turn give the
   events of the library; an unreadable message and the rate limit as before. The line and the
   call.
3. AC 27. The last piece, the first number past it, the largest number and the number of all bits
   set in `have`, `suggest` and `allowed fast`; bitfields longer, as long and shorter. Numbers
   before the count is known, what is kept of them, and what stays when it becomes known; numbers
   read before the torrent has the connection. How often the code runs for long bitfields when the
   count becomes known, counted by the coverage of V8. Ordinary messages against an unbounded torrent: the
   same events, pieces and rarest piece. The line and the call.
4. AC 28. 55 connections that state 10 000 000 bytes: before a piece comes, after one each, after
   one piece 1000 times, after every piece with no data. Pieces with no data, one byte short and
   one byte long, and the last piece short and whole. A description refused after the torrent has
   its own, and before; a later handshake and a connection made then. The description of an honest peer among peers that state other sizes,
   connected first and last, and what is held once the torrent has it. A refused description. One
   asked for anew. Messages that cannot be processed. The call.

Not covered: the listeners and `_onMetadata` of `torrent.js` itself, for which a torrent would
have to be made; the DHT node a `port` message adds, which the checks must not load.

In `description-asked-once.test.js` the torrent is covered by `holdDescriptionPieces` too, as the
pool does.

In `stated-messages.test.js` two checks follow this change: a listener that throws no longer has
to throw out of `_onExtended`, and the call of `boundMessages` may have a further argument.

Expected before the code: every test marked `todo` fails.

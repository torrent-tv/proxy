# Design: the length of a peer's message is checked before its bytes are kept

## The longest message

A length counts the byte of the kind and what follows it. The longest message of each kind this
proxy can be sent, and where that comes from:

| Message | Longest, bytes | Source |
|---|---|---|
| choke, unchoke, interested, not interested, have all, have none | 1 | BEP 3, BEP 6 |
| port | 3 | BEP 5 |
| have, suggest, allowed fast | 5 | BEP 3, BEP 6 |
| request, cancel, reject | 13 | BEP 3, BEP 6 |
| piece of a peer | 16 393 | our own request: WebTorrent asks a peer for one block, `BLOCK_LENGTH` of `torrent-piece` 3.0.2, 16 384 bytes, after 9 bytes of kind, piece and offset |
| bitfield, the pieces known | 1 + one byte for 8 pieces | BEP 3, the torrent |
| bitfield of a link without its description | 62 501 | `ut_metadata` 4.0.3 takes no description above 10 000 000 bytes (`MAX_METADATA_SIZE`), which holds at most 500 000 hashes of 20 bytes |
| `ut_metadata` | 16 384 and its dictionary | BEP 9; libtorrent takes 17 KiB |
| `ut_pex` | none stated | BEP 11 leaves the first message open; libtorrent takes 500 KiB |
| extended handshake | none stated | BEP 10; libtorrent takes what it takes of any message |
| any message | 1 048 576 | libtorrent |

libtorrent, branch `RC_2_0` at `95402876`: any message `src/bt_peer_connection.cpp:3699`, a piece
`:1060`, a bitfield `:998`, `ut_metadata` `src/ut_metadata.cpp:299`, `ut_pex`
`src/ut_pex.cpp:272`. Transmission, `main` at `f2eae34d`, checks a message once it is whole
(`libtransmission/peer-msgs.cc:1561`): the same lengths for the fixed kinds, the bitfield and the
piece (`:794`), and no upper length for an extended message.

So the protocol gives no length for an extended message, and the longest any peer may send is what
libtorrent takes: 1 048 576 bytes. A client that sends a longer one is cut off by libtorrent too.

**One bound for every kind.** The kind does not have to decide: a connection may state the kind
with the longest bound, so shorter bounds for the others change nothing about the bytes it can
have held. One bound needs neither the kind, which comes a byte after the length, nor the torrent,
which is not known yet for an incoming connection.

A bitfield would pass the bound for a torrent of more than 8 388 600 pieces, whose hashes alone
are 167 772 000 bytes. No description of that size is taken from a peer.

**A web seed** is a second `Wire` in this process, which makes a message of the bytes it has
fetched. WebTorrent asks it for the rest of a piece, which can be longer than the bound. No peer
states its lengths, and its type (`webSeed`) is set by this process, so it is not checked.

A length is read as an unsigned number of 32 bits.

## Where the wrap goes

On the class, before the client is made. An incoming connection reads its handshake and what comes
in one part with it before WebTorrent has found the torrent (`webtorrent` 2.8.5,
`lib/conn-pool.js`, `onHandshake` waits for `client.get`), so the event `wire` of the torrent,
where the other wraps of an instance are installed, comes after the first messages. Before the
handshake no message is read: `_onMessageLength` is first set by `_onHandshakeBuffer`.

`services/torrent/worker/WebTorrentTailRepeatAdapter.js`, the owner of the library's private
names, exports:

- `wireClass()`: the class `Wire` WebTorrent makes its connections of, found from the package
  `webtorrent` as `utils/bencoded-strings.js` finds the copies of `bencode`, by the same walk. A
  package that is not found throws.
- `boundMessages(Wire, onRefused)`: replaces `_onMessageLength`, `_write` and `_onExtended` of the
  class. It throws, with `bittorrent-protocol` and the name of the function, when the class has not
  all three.
  `onRefused` is called once for a connection, with `{ wire, length, longest }`.

`TorrentPool` calls `boundMessages(wireClass(), ...)` in its constructor, before
`new WebTorrent(...)`, once for the one pool of the process, and logs the line of its exported
function `describeRefusedMessage({ wire, length, longest })` as a warning:

`torrent-pool: closed the connection to peer <address>: it states a message of <length> bytes, the longest read is <longest>`

The address goes through `escapeLogLine`; without one the line says `peer of unknown address`.

## The length

`_onMessageLength` of a length above the bound marks the connection, calls `onRefused` and calls
`wire.destroy()`, which ends the stream: `Peer` closes the socket at its event `finish`. The loop of
`_write` must end there, so the parser is left waiting for more bytes than can come. A part that is
written to a marked connection is dropped and its callback called: without the callback the stream
never finishes. Every other length goes to the library's function.

## The bytes held

`_write` of the library stays: it decrypts, looks for the pattern of the encryption handshake and
runs the parsers. The replacement stands before it and only while a message is awaited (the parser
is `_onMessage`) and the new part does not complete it. Then the part is added to the memory held
for the connection, undecrypted, and the callback is called. A part that completes the message is
given to the library's `_write` together with what is held, as one part; RC4 is a stream, so the
bytes decrypt as they would have part by part. In every other state the part goes straight on.

The held bytes are one piece of memory that at least doubles when it is full, up to the length of
the message, not a list of the parts: a part has its own objects, 231 bytes for a part of one byte
(Node 24.23.0, 2026-12-30). A byte is copied at most five times: once when its part follows a
length cut in two, once into the held memory, less than twice as that grows, and once where the
library joins what completes the message. The memory held is less than twice the bytes that came.

## What is kept of an extended handshake

`_onExtended` of the library (`bittorrent-protocol` 4.1.21, `index.js:911-946`) puts the decoded
handshake in `peerExtendedHandshake` and the numbers of its `m` in `peerExtendedMapping`, gives the
handshake to each extension and to the event `extended`. Read after that call:

| Value | Read by |
|---|---|
| `peerExtendedHandshake.reqq`, when it is a number | `webtorrent` 2.8.5 `lib/torrent.js:2188-2191`; `services/torrent/download/SelectionLimit.js:44` |
| `peerExtendedMapping.ut_metadata` | `bittorrent-protocol` `index.js:605` for `ut_metadata` 4.0.3, `_send` |
| `peerExtendedMapping.ut_pex` | the same line for `ut_pex`, `_sendMessage` |
| `peerExtendedMapping.lt_donthave` | the same line for `lt_donthave`, `donthave` |

Read only in the call: `m` and `metadata_size` by `ut_metadata` (`onExtendedHandshake`, which
keeps the size as a number), `m` by `ut_pex` (`onExtendedHandshake`). Neither WebTorrent nor the
proxy listens to `extended`; the library passes the whole handshake on to a listener, so it stays
whole for the length of the call.

So the replacement of `_onExtended` calls the library's function and then, for a handshake
(number 0), leaves in `peerExtendedHandshake` a new object with `reqq` alone, when that is a number,
and in `peerExtendedMapping` the names of the extensions the connection has (`_ext`) and the three
above. The three are named because an incoming connection can read its peer's handshake before
WebTorrent gives it the extensions ("Where the wrap goes"); they are those of WebTorrent's
`use` (`lib/torrent.js:1337`, `:1353`, `:1381`, `lib/webconn.js:35`). It does so also when the
library's function throws.

BEP 10 lets a later handshake add an extension or withdraw it with 0: the library writes the numbers
of each handshake over the earlier ones, 0 included, and that stays. A handshake without `reqq`
leaves none, as before.

## Test plan

Scope: `wireClass` and `boundMessages` of the adapter, their call and the line in
`torrent-pool.js`. Risk: a real peer cut off, a message read otherwise, a connection that does not
close, an extension that no longer knows its number at the peer. No test starts a torrent,
a tracker or a DHT node, and nothing is connected.

Level: the real `Wire` of the installed `bittorrent-protocol` 4.1.21, written to directly, in a
child process with a heap of 100 MB and a time limit. The pool is not started: its call is read
from its source. All in `test/no-torrent/stated-messages.test.js` with
`helpers/stated-messages-child.js` and `helpers/limited-child.js`:

`node --require ./test/no-torrent/support/refuse-torrent.cjs --test test/no-torrent/stated-messages.test.js`

Cases:

1. Every kind of message at the bound, whole: the events and answers of the library, the message
   after it read. Every kind with one byte more, in one part with the handshake and before any
   event `wire`: closed, one report, no event of a message.
2. Lengths of 2^31 - 1, 2^31 and 2^32 - 1: closed.
3. 16 MiB on their way after a refused length: nothing kept, the stream finishes.
4. A piece of 3 MiB of a web seed: taken.
5. Messages of 64 KiB to 1 MiB in parts of 1 byte to 64 KiB: the bytes copied (counted at `set`,
   `slice`, `Buffer.concat`, `Buffer.from` and `copy`) and the memory held before the last part.
6. A talk of the messages of a real client cut in two at every byte and into single bytes, and 600
   generated talks in parts of 1 byte to 64 KiB: the events and answers of the library.
7. A talk encrypted with RC4 in the same parts: the events of the plain one. The keys are set
   directly; the proxy does not switch encryption on.
8. 50 extended handshakes with 1000 names of their own each: the number of names kept after each is
   that after one, and which they are; each listener is given the whole. Handshakes that add,
   withdraw, leave out or state `reqq` otherwise, and ones that are no dictionary. One that comes
   before the extensions, then a request for the description. The pieces asked for over repeated
   handshakes: the messages the library alone sends. A listener that throws.
9. The class found, a class without a needed function, the place of the call, the line.

Not covered: the exchange of keys before an encrypted talk. The proxy does not switch encryption on
(the option `secure` of WebTorrent), two wires of this version of the library could not be brought
through the exchange in a test, and the replacement passes every part of it to the library's
function unchanged.

Expected before the code: every test marked `todo` fails.

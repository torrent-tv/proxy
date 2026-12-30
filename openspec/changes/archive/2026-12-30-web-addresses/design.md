# Design: web addresses of a torrent are public ones, and their answers are bounded

## The two requests

WebTorrent 2.8.5 asks a web server in two places, both with the `fetch` of
`cross-fetch-ponyfill` 1.0.3, which is the runtime's:

| Request | Where | Addresses |
|---|---|---|
| the description | `lib/torrent.js`, `Torrent._getMetadataFromServer`, for a torrent without one | `xs` |
| a piece | `lib/webconn.js`, `WebConn.httpRequest`, for each request of a piece | `ws`, `as`, `url-list`, which the library joins in `urlList` |

`parse-torrent` can also fetch a torrent named by an address (`remote`). The proxy never gives it one:
`deriveSourceKey` refuses a source that is neither a link, an infohash nor a file.

## Which address is public

`utils/public-address.js` exports `isPublicAddress(address)`, the one decision. It is made of two
`net.BlockList` and the blocks below. Text that `net.isIP` does not take, and an address with a zone,
is not public.

IPv4: every block of the IANA IPv4 Special-Purpose Address Registry that is not globally reachable,
and multicast:
`0.0.0.0/8`, `10.0.0.0/8`, `100.64.0.0/10`, `127.0.0.0/8`, `169.254.0.0/16`, `172.16.0.0/12`,
`192.0.0.0/24`, `192.0.2.0/24`, `192.88.99.0/24`, `192.168.0.0/16`, `198.18.0.0/15`,
`198.51.100.0/24`, `203.0.113.0/24`, `224.0.0.0/4`, `240.0.0.0/4`.

IPv6: only `2000::/3` is public, the one block the IANA IPv6 address space has for global unicast.
Of it these are not, from the IANA IPv6 Special-Purpose Address Registry: `2001::/23` (Teredo
among it), `2001:db8::/32`, `2002::/16`, `3fff::/20`.

An address that holds an IPv4 address is judged as that one: `::ffff:0:0/96` (mapped) and
`64:ff9b::/96` (RFC 6052). The second is how a host with IPv6 only reaches a public IPv4 server.

Two blocks are taken whole though the registries call single addresses in them globally reachable:
`192.0.0.0/24` and `2001::/23`. Those are anycast addresses of relays and identifiers, not of web
servers.

Sources, read on 2026-12-30:
https://www.iana.org/assignments/iana-ipv4-special-registry/ ,
https://www.iana.org/assignments/iana-ipv6-special-registry/ ,
https://www.iana.org/assignments/ipv6-address-space/ .

## Where it is asked

`services/torrent/worker/public-fetch.js` exports
`createPublicFetch({ lookup = dns.lookup, isPublic = isPublicAddress } = {})`, which returns
`fetch(url, options)`: the `fetch` of `undici`, a dependency already, with an `Agent` of its own whose
`connect` asks:

1. The host of a connection is an address: it is judged. Node asks no resolver for it.
2. The host is a name: `lookup`, given to undici's connector, judges every address of the answer and
   hands on only the public ones, in their order. With none left the connection fails.

The connection is made to what `lookup` handed on, so the name is asked once for a connection and
what was judged is what is connected to. `fetch` follows a redirect with a new request to the same
`Agent`, so a redirect is judged in the same place. A connection that is kept and used again leads to
the address it was judged by. `new URL` writes every form of an IPv4 address (`127.1`, `0x7f.1`,
`2130706433`) as four numbers before the host is seen.

TLS stays as undici makes it: the certificate is compared with the name of the address, not with the
number.

The error of a refused connection carries the address and the origin asked for. `fetch` wraps it, so it
is found along `cause` (and `errors` of an `AggregateError`).

The `Agent` reads no proxy settings of the environment: with an HTTP proxy the address connected to
would not be known here. There is one `createPublicFetch()` for the pool.

Alternatives: judging the name first and then fetching asks the name twice and may get two answers;
judging `socket.remoteAddress` after the connection has already contacted it; replacing the runtime's
`fetch` in the thread leaves the library's log lines, which hold the whole address, and does not tell a
description from a piece.

## Where the requests are replaced

`services/torrent/worker/WebTorrentTailRepeatAdapter.js`, the owner of the library's private names,
exports `boundWebAddresses(torrent, { fetch, room, onLeft })`. The pool calls it in `#startAdd` right
after `client.add`: the library reads the source asynchronously, so neither request has been made.

**The description.** `_getMetadataFromServer` of the torrent is replaced. All `xs` are asked at the same
time, as before, with the signal of `_xsRequestsController`, which the library aborts when the torrent
has its description or ends. An answer other than 200 is left. The body is read part by part, each
counted before it is kept (next section). Then, in this order: `readStated`, the room for what it
states, `parseTorrent`, the infohash, `_onMetadata`, where `wrapOnMetadata` compares lengths and piece
hashes. What fails before `_onMetadata` is left and told; the torrent waits for the swarm and the other
addresses. Nothing is told of a request that was aborted.

**What is kept of a description** is one buffer. A part that does not fit moves the bytes to a buffer of twice the
length, or of the length needed when that is more; no part is kept as an object of its own. So the memory taken
follows the bytes of the body, whatever their parts: the buffer is at most twice as long as what has arrived, and
while it is moved the one before is here too, which makes less than three times. Those before that one were each at most
half as long as the next, so all buffers of one description, with those not yet collected, are less than four times its
bytes; the bytes that are moved are less than twice.

A part is counted before the buffer grows. The room asks for `bodyNeed` of what is here, at least 39 times the bytes
(1 263 336 280 for 32 156 240). It asks again only when `MAX_DC_MESSAGE_BYTES` more have come, so less than that is here
unasked, and more than that has been asked about. Four times both together is less than eight times the bytes asked
about, within the 39. Before the first question the buffers are less than four times `MAX_DC_MESSAGE_BYTES`, 1 MiB.

While it is parsed, the buffer is at most one length of the body more than the measured need holds. That need includes the
main thread, which a description does not cross: 483 478 488 of the 1 263 336 280 bytes. The parser is given the part of
the buffer that holds bytes, and what is stated is judged by that length.

**Which text is a web address.** One that begins with `http://` or `https://` and something after it, as the library
asks (`/^https?:\/\/.+/` in `addWebSeed`, the same two beginnings in `_getMetadataFromServer`), and that `new URL`
takes. `new URL` alone also takes a scheme in capitals, one slash or none, and a space before it. Such a text is left as
`not an http or https address`, of `xs` and of a web seed alike: the library has never contacted it. Handing it on in its
normal form would make two names of one web seed: `urlList` holds the text, and `rejoinSwarm` looks a web seed up by it.
The library is not given the text, so its own line, which holds it whole, is not written.

**The end of a request.** Each request, of a description and of a range, has a signal of its own beside the
library's signal or time. It is aborted once the answer was read, refused or left. That closes every
connection with a body that is not read to its end, the body of a redirect among them: `fetch` holds that
connection until its signal is aborted, and cancelling the body of the last answer does not close it.

**A piece.** `addWebSeed` of the torrent is wrapped: after the library has made its connection
(`_peers.get(url).conn`) `httpRequest` of that connection is replaced. The ranges, the address of each
file of a torrent with several, the headers and the 60 s limit stay those of the library. The end the library
asks for in a file after the first can be past the end of that file; a server answers up to the end of the
file (RFC 9110, 14.1.2). So the length expected is that of the part the file has, not that of the range asked
for. Reading ends with an error as soon as more has come; less is an error too. Bytes are counted as `fetch` hands them over, after a content coding was undone,
since those are what is held.
`rejoinSwarm` adds web seeds again through the same wrapped function.

An error of a request goes the library's way: the connection says that it does not have the piece, says
so again after 10 s, and the piece is asked of others meanwhile.

**A server that ignores the range** answers 200 with the whole file. For a torrent with several pieces
that answer has another length than was asked for and gives no piece, before this change and after it; now
it is an error of the request and its reading stops. When the range is the whole file the answer is the
piece. A file of no bytes is still asked for with a range that is not valid, and an empty answer is right.

## The room for a description

`services/torrent/worker/description-room.js` exports the class `DescriptionRoom({ freeBytes, heapBytes })`,
one for the pool. `open()` returns, for one body:

- `add(bytes)`: false when there is no room any more. The bytes of all open descriptions are counted
  together, since each address of a link brings a body. Up to `MAX_DC_MESSAGE_BYTES` (262 144) in all are taken
  without a question, as a request's body is. Above it `freeBytes()` is asked, and again each time as many more
  have come since the last question that was answered with yes: `bodyNeed` of all that is here, the bytes just
  received among them, has to fit. A question that was answered with no moves nothing: after the body it was asked for
  has ended, the next bytes of any other body are asked about. So all bodies together hold at most what fitted
  last, `MAX_DC_MESSAGE_BYTES` and one part more, whatever their number.
- `holds(stated, bytes)`: the same for what `readStated` returned, by the rule of `BodyRoom.takeValues`.
- `shortage`: after a no, the memory or heap needed and free, for the line.
- `end()`: gives back what the body took, once.

A stated length is not used: what comes is counted.

The measured points and the arithmetic over them (`bodyNeed`, `valuesNeed`, the need of names and of the heap,
`MAX_DC_MESSAGE_BYTES`) move from `services/transport/body-room.js` and `webrtc-manager.js` to
`utils/body-need.js`, since this thread imports nothing of the transport; both files export them on. The
points were measured with a `.torrent` that crosses the main thread too, so they are not below the need here.

`worker.js` hands the pool `freeBytes: availableMemoryBytes` and `heapBytes: freeHeapBytes` of
`services/storage/machine-memory.js`. The promises of `BodyRoom` are held in the main thread and are not
subtracted; the bytes it has received are already missing from the free memory.

## What is told

`onLeft({ kind, stated, origin, reason })`, once for each named address of a torrent, however often it is
asked or added again:

| `kind` | When | `origin` | `reason` |
|---|---|---|---|
| `refused` | an address is not public | of the named address | `10.0.0.1 is not public`; after a redirect `it leads to http://host:port, and 10.0.0.1 is not public` |
| `refused` | the text does not begin with `http://` or `https://`, or is no address | `null` | `not an http or https address` |
| `dropped` | a description is not used | of the named address | the status, the check it failed, the memory or heap needed and free, or the code of the network error and without one its text |

`origin` is `URL.origin`: scheme, host, port. Neither field holds a path, a query or a user name.
A web seed whose server only fails is not told, as before.

`torrent-pool.js` exports `describeLeftAddress(report)` and logs it as a warning. `origin` and `reason` are written
as JSON writes a text, without its quotes, so a line feed is `\n`, and then go through `escapeLogLine`, which takes
the line separators and the bidirectional controls that JSON leaves. Each is bounded as `logged` of
`services/encode/HostCalibrationStore.js` bounds a value of a file: its JSON text has at most `LOGGED_VALUE_MAX` (128)
characters, the two quotes counted, and a longer one ends with `...`. So the line holds at most 126 characters of
each, before the escapes of `escapeLogLine`. A host can be longer than that; the end of a reason that names a long one is then
not in the line. `logged` and `LOGGED_VALUE_MAX` move to `utils/logged-value.js`, since the torrent component imports nothing of the
encoding one; the store exports `LOGGED_VALUE_MAX` on. `logText` of the contract is not used: it writes one word, and a
reason is a sentence.

- `torrent-pool: [08ada5a7] not contacted: https://host: 10.0.0.1 is not public`
- `torrent-pool: [08ada5a7] not contacted: not an http or https address`
- `torrent-pool: [08ada5a7] no description from https://host: status 404`

## Not covered

- Trackers (`tr`, `announce`) and the peers a link names (`x.pe`): they are not web requests of these two
  places.
- Peers of the swarm, of the DHT and of local discovery.
- A public address is public whoever has it, a device of the proxy's own network included. The same holds for
  a translation prefix that a network chose for itself out of its public addresses (RFC 6052, 2.2).
- How many addresses a link names, with the connections and socket buffers they take, and the question to the
  resolver itself.

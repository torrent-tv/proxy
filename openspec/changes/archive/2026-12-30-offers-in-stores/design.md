# Design: offers and answers in the stores (proxy)

Lines are those of proxy `08a60d55`; the names come from `server-stores-own-facts`.

## The facts

| Store, fact | Form | Bound |
|---|---|---|
| `connecting.sync`, `offer` | `{}`, or `{ id, proxyId, role, description, candidates, openingTrace }`: `id` a `uuid`, `proxyId` a `name`, `role` `media` or `control`, `description` `{ type: "offer", sdp }`, `candidates` a list of `{ candidate, sdpMid }`, `openingTrace` `true` or absent | 4 000 bytes of its JSON text |
| `signalling.sync`, `answer` | `{ offerId, description: { type: "answer", sdp }, candidates }` | 4 000 bytes |
| `signalling.sync`, `proxyConnected` | boolean | |
| `server.sync`, `offers` | an object from an offer's `id` to the offer, as the page wrote it | 32 |
| `proxy.sync`, `answers` | an object from an offer's `id` to its answer | 32, of ids that `offers` has |

`description` and a candidate are the W3C dictionaries `RTCSessionDescriptionInit` and `RTCIceCandidateInit` with the members used. The schema states `sdp` at most 4 000 and a candidate at most 512 characters, 64 candidates
(all chosen; the longest candidate in our logs has 83 characters) and `maxProperties` 32 with `propertyNames` `uuid`. `connecting.sync` and `signalling.sync` are messages of a new channel `pageSocket`, address `/ws/browser-signal`.

`contract/bounds.js` gains `MAX_OPEN = 32`, `MAX_SIGNAL_BYTES = 4_000` and one function for both sides:

`fitSignal(signal, rankOf)` returns the signal with as many of its candidates as `MAX_SIGNAL_BYTES` takes, and how many were left out. It leaves out, one after another, the newest candidate of the highest
rank. The bound cuts paths, so what is cut is the least useful:

| Side | Rank 0, last to go | Rank 1 | Rank 2, first to go |
|---|---|---|---|
| page | not of type `host` | `host` | |
| proxy | not of type `host`, not predicted | `host` | predicted |

Computed for the answer of libdatachannel with its candidates of this form: the description and 6 candidates have 1 254 bytes, with the 32 predicted ones of a symmetric NAT (16 for each of two STUN servers,
`webrtc-manager.js:27, 337-345`) 4 771, and 30 candidates fit. So at a symmetric NAT 8 of the 32 predicted ports are left out. At most 42 lines `sending … candidate` have one session tag in the saved logs, and such a tag
covers the media and the control connection of that time.

The page chooses a part of the answer: the library writes the offer's `a=mid` into the `sdpMid` of each candidate and answers each media line of the offer. An offer the contract takes can so make an answer
that it refuses, and `answers` is written whole. So `ServerStores.js` asks of each answer by itself what the writer would of the fact (`refusalOfValue`, `contract/replica.js`) and whether it has at most 4 000
bytes; one that does not pass is left out alone, and removed if it was written before, with `[webrtc] Session <id8>: answer left out reason=<size|schema> bytes=<n>`, once for an offer while a server lists it.

The sum fits the one message of a store (258 048 bytes, `contract/replica.js:263`): 32 answers at the bound with ordinary text have 135 193 bytes as the library writes them, beside `state` (65 536), `endpoint` and 32 verdicts of
1 000. What does not fit all the same is refused by the writer with `[sync] left out reason=size`.

The sum does not hold for every text. A store keeps a fact as JSON text inside JSON, so quotes and backslashes are escaped again. Measured with the real library: an answer of 3 996 bytes with an `a=mid` of 256 such
characters takes about 7 152 bytes, and beside a `state` of 63 744 bytes 26 of them fit in 258 048. This is accepted: whoever holds about 26 of the 32 places can take the rest.

## The peers (`webrtc-manager.js`)

`peers` is a map from the offer's id to `{ pc, role, answer, taken, isOffered, names, opening }`. It is the one owner of the answer.

- `takeOffer(offer)` replaces `handleSignal`. For an id it does not know it makes the peer and sets the remote description. For one it knows it makes nothing: it sets no description again and only adds the candidates
  that are not in `taken`. It returns the answer as it is now, or null.
- `onLocalDescription` and `onLocalCandidate` build `answer = { offerId, description, candidates }`. A candidate before the description is kept and goes with it. After each change `onAnswer(offerId, answer)` is called with the
  fitted answer; the predicted candidates of one candidate make one call. The line `[webrtc] Session <id8>: candidates left out predicted=<n> host=<n> other=<n>` is written once for each peer, when gathering is complete, and only when some were left out.
- `offerGone(id)`: no server lists the offer any more. A live peer goes on, because the page takes its offer back as soon as it is connected. The record is removed when the peer ends, or now if it has ended.
- At most `MAX_OPEN` (32) peers are without a connection. A peer has a connection from its first state `connected` on (l.385). When a new one would be the 33rd without, the oldest of them whose offer no server lists is closed first,
  with the line `[webrtc] Session <id8>: closed without a connection, its offer is gone (open=<n>)`. There is one: a server lists at most 32 offers, the new one is among them. With two server processes, in a hand-over, both lists count,
  so at most 64. Without this bound a page that changes the id of its offer leaves a peer at each change: today a new control peer closes the one before it (l.299-304), and that went with `connectionId`.
- A peer that ends while its offer is still listed leaves its record with the last answer and no `pc`. So the next change of `offers` does not make a second peer from an offer the page has given up.
- An offer that cannot be taken (`setRemoteDescription` throws, l.466-483) is logged as today, and its record stays without a peer.
- The tag in the lines `[webrtc] Session <id8>` and `[dc] Session <id8>` is the first 8 characters of the offer's id, for the media and the control connection each its own.
- `connectionId`, `controlPeers` (l.205, 299-304, 521-522), `separateControl` (l.375), `signalBrowser` and the pattern of l.454 go. `closeSession(id)` closes that one peer: the callers already hand it the id of the
  connection the store is on (`bin/cli.js`, `closeConnection`).
- `page-channels-bounded` takes the list of names by `role`.

## The stores (`ServerStores.js`)

Two ports more: `takeOffer`, `offerGone`. On a change of `offers` of a pair:

1. each id that has left it and is in no other pair's `offers` is told by `offerGone`, first, so that the bound of the peers knows which offers are gone;
2. `takeOffer` of each offer in it, which gives the answers known now;
3. `answers` of that pair is written: those of the ids in its `offers`, and no other.

`setAnswer(offerId, answer)`, called by `onAnswer`, writes `answers` in each pair whose `offers` has the id. The calls of one turn of the event loop make one write (`setImmediate`): the value is written whole, and candidates come in groups. In a hand-over the same offer may be in two pairs; both get the same answer.
A pair that is dropped, or a server's store that is replaced, is a change of `offers` to nothing for the ids of the old one.

`answers` with an id that `offers` does not have is never written, so the store has at most 32.

## The opening trace (torrent-tv/meta#597)

The server's own identifier `openingTraceId` tied an offer to its answer, because a message `signal` had none. An offer has an id now, and one peer has one offer. So the offer's id is the `link` of the rows `Signal`
(a `uuid` passes `isOpeningId`, `contract/actual-trace.js:16-18`), and `openingTrace: true` in the offer says that the page observes. `expectAnswer`, `nonceOwners` and `openingRoutes` go; the proxy writes `signal-accept` when it makes
the peer and `signal-answer` with the first answer. `contract/opening-trace-replay.js` does not change: it joins by `link`. A trace over a hand-over has the forward of two servers and is reported by it as `ambiguous-signal`.

## Situations

| Situation | What happens |
|---|---|
| The server is released while a page connects | the page's offer is in the new process's `offers`; `takeOffer` knows it and the answer goes there at once |
| The proxy restarts while a page connects | the offer is unknown to the new process, which makes a new peer and a new answer for the same id. The page that applied the first one ends its attempt (`signalling-in-stores`) |
| A page leaves before it is connected | its offer leaves `offers`; the peer ends by ICE as today, or earlier when 32 others wait for a connection |
| A page changes the id of its offer again and again | the server closes its socket at the second id (`signalling-in-stores`); whatever the server does, at most 32 peers of it wait for a connection |
| A page leaves later | the data channels end, as today |
| A second tunnel | the same pair, the same `offers` |
| 33 offers | the server does not write the 33rd (`signalling-in-stores`) |

## Decisions

1. An offer that is missing in `offers` closes no peer by itself: its absence means connected, gone or a server that restarted, and the proxy cannot tell them apart. Only the bound of 32 closes one, the oldest without a connection. When its page still tries, which needs a server that restarted and 32 newer offers, the offer comes back, gets a new peer and another answer, and the page's attempt ends at once.
2. The page's log tag is the offer's id, known from the first moment and equal on both sides.

## Where the design is wrong or silent

1. "Offer and answer at most 4 000 bytes" does not hold for a symmetric NAT: 4 771 bytes. The bound stays, because the sum of 32 must fit one message, and the order of what is left out is stated here.
2. The fields of the opening trace are not in its table of facts.

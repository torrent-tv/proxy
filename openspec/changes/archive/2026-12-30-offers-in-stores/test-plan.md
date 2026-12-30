# Test plan: Offers and answers of a connection are in the stores (proxy)

Issue torrent-tv/meta#574, stage 5, AC 5.1, 5.4, 5.5. New and changed tests are marked `todo` with their AC.

## 1. Scope and risk

| Files in scope | Tests |
|---|---|
| `contract/asyncapi.json`, `validators.js`, `bounds.js` | `contract-offers.test.js`, `contract-replica.test.js` with `helpers/contract-bad-facts.js` |
| `services/transport/webrtc-manager.js` | `webrtc-offers.test.js`, `webrtc-control-connection.test.js`, `opening-signal-observation.test.js`, `page-channels.test.js` |
| `services/transport/ServerStores.js` | `server-offers.test.js` |
| `services/transport/tunnel-client.js` | `tunnel-move.test.js`, `contract-messages-tunnel.test.js` (the message `signal`) |
| `bin/cli.js` | `webrtc-offers.test.js`: read as text |

`tunnel-request-ignored.test.js` sends and reads no offer and needs no change. `data-channel-handler.js` changes comments and names only.

Out of scope: the documents; the page's side of `fitSignal`; its return value, which the design does not give: the bound is checked on the proxy's answer.

Depth: one peer for each offer, the bound of 32 and the answer of a hand-over are high risk (peers without end, a page that never connects), with every
line of the acceptance table of `tasks.md`. The contract is high risk. The log lines are low risk.

## 2. Levels and commands

All in `test/no-torrent/`, with `node --require ./test/no-torrent/support/refuse-torrent.cjs --test <files>`.

| Level | What it shows |
|---|---|
| Unit | the contract; the peers of the manager with `rtc` a fake; the ports of `ServerStores` |
| Integration | `ServerStores` with the manager against server processes in memory; the tunnel on 127.0.0.1 |
| Field | AC 5.4 with the server, the page and the release |

## 3. Cases

1. Contract: each fact's forms and bad values (writer and, for one of each fact, reader); 32 and 33 entries; the messages of `pageSocket`;
   an entry of `offers` or `answers` under an id that is not its own, alone, among others, and two under each other's: not written, and refused by the reader.
2. Peers: description and candidates once; the answer as it grows; a candidate before the description; the same offer again; media and control; offers gone
   before and after the peer ends; an ended peer that is listed; an offer the library refuses; 1 000 offers, a connected one, a listed one, 64 listed; a
   symmetric NAT; host candidates above the bound.
3. Stores: takeOffer and offerGone and their order; answers per process; one write for one turn; a hand-over; a dropped pair; a replaced store;
   a store with an offer under another id, 64 times: refused, its connection closed, no peer left open;
   an answer of the library that the contract or the bound refuses (a candidate with an `sdpMid` of 300 characters or of none, a description of 14 712
   characters, one of 3 990 that only the bound refuses), beside 33 pages one after another, in a new server process and in one turn with an honest
   answer: it alone is left out, with one line, and `answers` has the others and none of an offer that left.
   An answer that was written and is refused by a later candidate (`sdpMid` of 300 characters): it leaves `answers` of every server process
   that lists the offer, with one line, and the other answers stay.
   Candidates of one offer that the library refuses, one after another: one line for the first, and `candidates refused more=N` when the peer ends.
4. Opening trace: accept and answer under the offer's id; without `openingTrace`, and with it after the peer was made, none.

Removed, because what they checked goes: `webrtc-control-connection.test.js`, "replacing control closes only its old generation and ignores late
candidates" (`connectionId`); of `opening-signal-observation.test.js` the cases of crossed identifiers and "an invalidated tunnel cannot certify its old
native answer on the surviving peer" (the identifier of the server and the tunnel's route for it). `tunnel-move.test.js` loses its `signal` messages.

## 4. Rules and exit

Each new test fails before the code exists: the manager has no `takeOffer`, the contract no such facts. Exit: `npm test`.

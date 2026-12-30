# Design: the proxy's own facts in stores (proxy)

Lines are those of proxy `08a60d55`. The whole of stage 5 for both sides, and the order of releases, is here; the other changes of the stage refer to it. The project design is
`research/event-system-design-2026-12-24-ttv574.md` in the repository meta, "The design" below.

## The stores of stage 5

| Store | One writer | Reader | Facts | Change that adds them |
|---|---|---|---|---|
| `server.sync` | the server process, one store for each proxy | that proxy | `leaving` | this one |
| | | | `offers` | `offers-in-stores` |
| | | | `questions` | `questions-in-stores` |
| `proxy.sync` | the proxy, one store for each server process | that server process | `state`, `endpoint` | this one |
| | | | `answers` | `offers-in-stores` |
| | | | `verdicts` | `questions-in-stores` |
| `connecting.sync` | the page, one store for each `SignallingSession` | the server | `offer` | `offers-in-stores` |
| `signalling.sync` | the server, one store for each page socket | that page | `answer`, `proxyConnected` | `offers-in-stores` |

## The facts of this change

`contract/asyncapi.json`: messages `server.sync` and `proxy.sync` in the channel `tunnel`, each as `viewing.sync` is, and closed schemas:

| Fact | Form | Bound |
|---|---|---|
| `leaving` | boolean | |
| `state` | `{ metrics, holds }`, both required. `metrics`: `cpuLoad`, `memFree`, `encodeOccupiedCostSec`, `takesBodyBytes`, `takesValues`, each a number or absent, `encodeSpeedX` a number, null or absent; no other name. `holds`: a list of `{ infoHash, progress, bytes, wholeFiles }`, `infoHash` a `name`, `progress` a number or null, `bytes` a `count`, `wholeFiles` absent or a list of `index` | 65 536 bytes of its JSON text (chosen in the design), kept by the proxy |
| `endpoint` | `{ externalIp, externalPort, protocol }`: a text of at most 45 characters (the longest text of an IPv6 address, `INET6_ADDRSTRLEN` less its end mark, RFC 3493) or null; 1 to 65 535; `TCP` or `UDP` | by its form |

The six metrics are those the server keeps (`services/proxy-tunnel-server.js:11` of the server). `holds` has the keys of `services/torrent/worker/worker.js:457-464`.

`contract/bounds.js`, new and in `exports` and `files` of `contract/package.json`, is the one place of the bounds that a schema cannot state, because they are bytes of a JSON text: here
`MAX_STATE_BYTES = 65_536`. The page and the server read them from the package.

## `services/transport/ServerStores.js`

Written as `services/viewer/ViewerStores.js` is: `createReader`, `createWriter`, `log` and `now` are handed in, and one object for each connection is the key.

`createServerStores({ createReader, createWriter, log, now, onLeaving })` returns `receive(connection, event)`, `disconnected(connection)`, `setState(state)`, `setEndpoint(endpoint)`.

It keeps `servers`, a map from the `source` of a server process to its pair: `reader` of `server.sync`, `writer` of `proxy.sync`, `connections`. And it keeps `own = { state, endpoint }`, the last
value it was told of each: the only copy on the proxy, from which a new pair is filled.

1. `receive`: the pair of `event.source`, made at its first event. A connection that is new to the pair is `reader.connected(connection)`, the writer is attached to it, and the event is given to
   the reader or, for `proxy.sync`, to the writer. The server attaches its store when it has registered the connection, after the proof, so the proxy's store never leaves before the server takes it.
2. A pair that is made writes `own.state` and `own.endpoint` when they are known, and then drops every other pair that has no connection.
3. `disconnected`: detach and `reader.disconnected`. The pair is dropped when it has no connection left and another pair exists. The only pair stays: a server that lost its connection and gets it back
   has the same store, and only what changed goes over.
4. `setState` and `setEndpoint` keep the value in `own` and write it into every pair whose value differs, compared as JSON text (`ViewerStores.js:88-90`). `setState` first leaves out films from
   the end of `holds` until the text has at most `MAX_STATE_BYTES`, with one line `[tunnel] state left out films=<n> bytes=<bytes before>` (the code of `stateText`, `tunnel-client.js:589-606`).
5. `leaving` is read as a state, at the two moments when it can begin to concern a connection: `onChange` of the reader with `leaving` `true` calls `onLeaving(connections of the pair)`, and `onSynchronized(connection)` of the reader
   (`contract/replica.js:448-457`) calls `onLeaving([connection])` when `leaving` is `true` then. The second is a tunnel that was opened before the hand-over and proven after it. It is not read at the connection's first event, which
   carries only hashes: a pair that lost its connection keeps its replica (point 3), so a `true` whose `false` was written meanwhile would open a tunnel for nothing.

A bad fact of the server ends its replica; the library's reader closes every connection of that server (`contract/replica.js:385-398`). The tunnel client connects again after 5 s, as after any close.

## `services/transport/tunnel-client.js`

- `INBOUND_TYPES` gains `server.sync` and `proxy.sync`; `INBOUND_LEGACY` loses `server-moving`.
- For each WebSocket it makes one store connection: `send({ type, subject, data })` writes the event with `write("proxy.sync", …)` or `write("server.sync", …)`, a literal type in each call, and does
  nothing on a socket that is not open; `close()` closes the socket with 1008 and the reason `bad store`. Options `onStoreEvent(connection, event)` and `onStoreClosed(connection)` replace `onConnect`.
- `moveFrom(connections)` replaces the branch `server-moving` (l.353-359): when the live socket is one of them and the client is not stopped, it logs the present line and connects. A `leaving` of a
  server that is not the live one starts nothing, and of two calls the second finds another live socket. An older connection becomes the live one only as the survivor (l.492-498), and that branch
  itself connects again after 5 s, so `leaving` is not read there.
- `send`, `sendState`, `sendEndpoint` and `stateText` go; `sendText` stays for `link.*` and `identity.*`. `send` stays until `questions-in-stores` for the two kinds that still have their form.
- The liveness of the tunnel, `link.*`, the proof, the renewal and the survivor (l.492-498) do not change.

## `services/transport/proxy-state.js`, `bin/cli.js`

`ProxyStateReporter` keeps `changed` and joins calls as today. `resend` and `#lastSent` go: the store compares. `send` is `serverStores.setState`.
`describeSelf` (`bin/cli.js:431-461`) builds the six metrics and nothing else; a metric that is no finite number is left out, and `encodeSpeedX` may be null. The port mapper
(l.575-578) calls `serverStores.setEndpoint`. `createTunnelClient` (l.635-665) loses `onConnect` and gets the two store options; `serverStores.onLeaving` calls `tunnelClient.moveFrom`.

## Waits

| Wait | Ends by | Line |
|---|---|---|
| The server has the proxy's facts after a connection | the first synchronization | `[sync] first store= type=server.sync ms=` on the proxy, `type=proxy.sync` on the server |
| The server is full (1013) | the next attempt, 5 s later (`RECONNECT_DELAY_MS`, l.115) | the existing `Tunnel disconnected (code=1013)` line, which gains `reason=<text>`, the close's reason through `logText`; so does every other line about a connection closed with 1013 |

## Situations

| Situation | What happens |
|---|---|
| The tunnel ends and comes back to the same process | the same two stores; what changed in between goes over |
| The proxy restarts | a new store and a new `source` stays `/proxies/<id>`; the server's reader takes the store of the newest connection |
| A renewal: a second tunnel to the same process | both connections in one pair; the server closes the older one and the pair stays |
| A release of the server: a tunnel to each slot | two pairs. `leaving` of the old one opens the second tunnel; both get `state` and `endpoint`. The old pair goes when its tunnel closes |
| A tunnel opened before the hand-over is proven after it, a renewal or the proxy's first | it joins with `leaving` `true` and the proxy opens the next one at once; the release does not wait for it longer than that takes |
| The hand-over fails while the proxy has no connection | the replica still says `true`; the next connection brings `false` before it is synchronized, and nothing is opened |
| The hand-over fails: the new slot goes away | the old tunnel is the survivor (l.492-498) and its pair is still there. The old server writes `leaving` `false`; the next `true` moves the proxy again |
| The server crashes and another process answers | the old pair has no connection and is dropped when the new pair is made |
| A server before the proof | it sends no `server.sync`, so there is no pair and nothing of the proxy is sent |

## Order of releases

The commits of one repository stand on each other. They can be dropped only newest first, each together with its counterpart in the other repository; `page-channels-bounded` alone can be dropped at any time.

1. Proxy repository: `page-channels-bounded`, `server-stores-own-facts`, `offers-in-stores`, `questions-in-stores`, `read-takes-events-only`, one pull request, five commits. The release publishes a
   version of the contract for each commit that changes it, from that commit (`.github/workflows/main.yml:541-562`), and then the proxy.
2. The server's pull request is reviewed against those versions before it is merged, and its commits pin them.
3. The add-on's release with the new proxy follows by itself (`contract-release`, first requirement).
4. The server's pull request is merged when the add-on's release exists. The live site serves it.
5. At once the add-on is updated on the Home Assistant host by the two commands of `docs/host-update.md` of `ha-addon`, "Update". The supervisor would do it itself only when the version is a day old.

The proxy is released first and installed last. A message has one form, so whichever side is served first, no page can make a new connection until the other side follows:

| Between | What works | What a viewer misses |
|---|---|---|
| 1 and 4 | everything: the host still has the old proxy | nothing |
| 4 and 5, about 90 s of build on the host (`docs/host-update.md`) and the proxy's start of tens of seconds | a film that is open goes on over its data channels; the proxy is connected and listed, by its handshake alone, with no state | a page that connects gets no answer and shows the error with Retry after 30 s (`CONNECT_TIMEOUT_MS`); then the restart of the proxy interrupts every film, as at every update |
| after 5 | everything | a tab opened before 4 has the old page: it cannot connect again until it is loaded again |

If the supervisor installs the new proxy before 4, the same gap opens on the other side: the old server gets no state and its messages are dropped with `[contract] dropped reason=type`. So 4 is not put off by a
day.

## Decisions

1. The server's `source` names the pair, not the connection: a hand-over has two pairs and a renewal one.
2. The metrics are a closed list. A seventh metric is a change of the contract, as every other fact.
3. A film left out of `state` is still held; a choice then does not know it. That is today's rule with a lower bound (262 144 before): the store shares one message with the answers.

## Where the design is wrong or silent

1. It says `leaving` is written once by a process that then ends. A hand-over can fail, and the process serves again (`services/instance-role.js:350-357` of the server). So the server writes `false` then.
2. It says the host has no automatic update. It has one (`auto_update: true`, told by the coordinator), which waits a day.

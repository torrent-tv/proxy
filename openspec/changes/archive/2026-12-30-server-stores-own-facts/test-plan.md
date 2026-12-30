# Test plan: What a proxy says of itself is in its store for the server (proxy)

Issue torrent-tv/meta#574, stage 5, AC 5.1 to 5.5. New and changed tests are marked `todo` with their AC, save those that section 3 names as
passing before and after.

## 1. Scope and risk

| Files in scope | Tests |
|---|---|
| `contract/asyncapi.json`, `validators.js` | `contract-tunnel-stores.test.js`, `contract-replica.test.js` with `helpers/contract-bad-facts.js` |
| `contract/bounds.js`, `package.json` of both packages | `contract-tunnel-stores.test.js`, `contract-document.test.js` |
| `services/transport/ServerStores.js` | `server-stores.test.js` (server processes: `helpers/server-process.js`) |
| `services/transport/tunnel-client.js` | `tunnel-stores.test.js`, `tunnel-move.test.js`, `tunnel-identity.test.js`, `tunnel-dead-replaced.test.js`, `contract-messages-tunnel.test.js`, `proxy-worker-shutdown.test.js`, `contract-messages-data-channel.test.js` (the kinds sent) |
| `services/transport/proxy-state.js` | `proxy-state.test.js` |
| `bin/cli.js` | `tunnel-stores.test.js`: read as text (it cannot be started in a check) |

`helpers/tunnel-bench.js` takes `stores`: its registry is then a server process with stores of its own, and a move is that process writing
`leaving`. `tunnel-renewal.test.js`, `tunnel-hint.test.js`, `tunnel-request-ignored.test.js` and `no-disk-figure.test.js` send and read none of
what goes and need no change.

Out of scope: the documents; `describeSelf` of `bin/cli.js` (which metrics it builds, a number that is not finite): the closed schema refuses a
further metric, and the function cannot be run without the server.

Depth: the pairs of stores, what leaves before the proof and following a server that leaves are high risk (a proxy that stays unlisted after a
release), with every situation of `design.md`. The contract is high risk (a refused fact ends the replica). The lines are low risk.

## 2. Levels and commands

All in `test/no-torrent/`, with `node --require ./test/no-torrent/support/refuse-torrent.cjs --test <files>`.

| Level | What it shows |
|---|---|
| Unit | the contract; the pairs of `ServerStores` against server processes in memory |
| Integration | the real tunnel client and `ServerStores` against a WebSocket registry on 127.0.0.1 |
| Field | AC 5.4 with the server's change and the release |

## 3. Cases

1. Contract: each fact's least and largest forms; each bad value refused by the writer and, for one of each kind, by a reader in the first
   synchronization and after it; the message with and without a subject, with a long request id.
2. Pairs: facts set before and after a connection; said again; 2 000 films; 65 536 bytes and one more; two connections to one process, either
   closing; the only process away; two processes; the older one's last close; a process without a connection when another comes.
3. `leaving`: true, false, true; a second connection and a first one that join with it true; true, closed, false, connected again; a process that
   is not the live one; a hand-over that fails; a renewal proven after the hand-over; a client closed for good.
4. The tunnel: nothing before the proof; every event of a store read as a proxy's; a bad fact (1008, again after 5 s); the close of each
   connection told to the stores; a renewal; the line of a close with a reason (1013); the full state is described
   at the start of the proxy, before the tunnel connects (`bin/cli.js`, read as text).
5. Passing before and after: the changed tests of `tunnel-identity` without the connect actions, `tunnel-dead-replaced` without their count, the
   ordinary disconnect of `proxy-worker-shutdown`.

Removed, because what they checked goes: the two tests of `contract-messages-tunnel.test.js` on a `proxy-state` of 262 144 bytes (replaced by the
two of 65 536 in `server-stores.test.js`); `tunnel-identity.test.js`, "the client runs its connect actions again after the proof" (replaced by
"a proxy with a key sends nothing of its stores before the server's first server.sync").

## 4. Rules and exit

Each new test fails before the code exists: the contract has no `server.sync`, no store of a server is kept, no leaving is followed. Until
`ServerStores.js` exists, `helpers/server-process.js` stands in a proxy that keeps no store. Delays are moved with `t.mock.timers` and the bench's
clock. Exit: `npm test`.

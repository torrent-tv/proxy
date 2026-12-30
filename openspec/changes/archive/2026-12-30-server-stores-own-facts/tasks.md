# Tasks: What a proxy says of itself is in its store for the server (proxy)

Issue torrent-tv/meta#574, stage 5. One commit (changesets: contract `minor`, proxy `minor`); it builds, runs and passes the repository's full command. `offers-in-stores` and `questions-in-stores` stand
on it. No test starts a torrent: the server is a fake WebSocket server (`test/no-torrent/helpers/tunnel-bench.js`) or a pair of connection objects.
This commit can be dropped only newest first: `read-takes-events-only`, then `questions-in-stores`, then `offers-in-stores`, then `server-stores-own-facts`, each with its counterpart in the server repository.

## 1. The contract

- [x] 1.1 `contract/asyncapi.json`: `server.sync`, `proxy.sync` and their values (`design.md`, "The facts of this change"); run `node scripts/build-contract-validators.mjs`. AC 5.1.
- [x] 1.2 `contract/bounds.js` with `MAX_STATE_BYTES`; `contract/package.json` `exports` and `files`. AC 5.1.

## 2. The proxy

- [x] 2.1 `services/transport/ServerStores.js` with its tests first. AC 5.1, 5.2, 5.3.
- [x] 2.2 `services/transport/tunnel-client.js`: store connections, `moveFrom`, the reason in the lines of a close; what goes. AC 5.2, 5.3.
- [x] 2.3 `services/transport/proxy-state.js`, `bin/cli.js` as in `design.md`. AC 5.3.
- [x] 2.4 `git grep -nE "proxy-state\"|proxy-endpoint|server-moving|sendState|sendEndpoint|stateText|\.resend\(|onConnect\b" -- bin services server.js contract` finds nothing. AC 5.5.

## 3. Documents

- [x] 3.1 `README.md:24, 41, 66-68, 121, 361, 368`: the two stores in place of the three messages. `AGENTS.md:8` when it names them.
- [x] 3.2 `docs/logs.md:233, 817`: the bound of 65 536 bytes and the `[sync]` lines of the two stores. `docs/layout.md`, "`services/transport/`": `ServerStores.js`. `docs/component-architecture.md`: the owner of `state` and `endpoint`.
- [x] 3.3 `docs/first-frame-wait-model.md:147, 518-524, 643-647`: where they name `proxy-state` or its order after a connection.
- [x] 3.4 `openspec/changes/proxy-identity/design.md:41` names `onConnect` after the proof: say there that the store replaces it.
- [x] 3.5 Archive this change in the same commit.

## Tests that change

- `proxy-state.test.js` (no `resend`, no comparison), `tunnel-move.test.js` (`leaving` in place of the message), `tunnel-identity.test.js` (what is sent after the proof), `tunnel-dead-replaced.test.js`,
  `tunnel-renewal.test.js`, `contract-messages-tunnel.test.js`, `no-disk-figure.test.js` and `proxy-worker-shutdown.test.js` (options of the client), `helpers/contract-events.js`, `helpers/contract-bad-facts.js` (bad values of the three
  facts), `helpers/tunnel-bench.js`, all in `test/no-torrent/`.

## Acceptance

| AC | Check |
|---|---|
| 5.1, a state above its bound | 1 000 films: the text has at most 65 536 bytes, the first films are in it, one line, the connection is open |
| 5.2, two tunnels to one process | the older closes: the pair and its store stay, a later `state` reaches the server over the newer one |
| 5.3, a proxy with a key | nothing of `proxy.sync` before the server's first `server.sync`; after it the server's replica has `state` and `endpoint` |
| Two server processes | both replicas have the state; the older pair goes when its last connection closes, the only pair stays without one |
| `leaving` true, false, true | two moves; `leaving` of a process that is not the live one makes none |
| A tunnel that joins with `leaving` true, a second one and a first one | one more connection each, after the synchronization |
| `leaving` true, the connection closes, `false` is written, the proxy connects again | no further connection |
| A bad fact of the server | the socket is closed with 1008 and the client connects again after `RECONNECT_DELAY_MS` |

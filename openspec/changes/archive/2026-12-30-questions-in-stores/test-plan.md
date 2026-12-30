# Test plan: What the server asks a proxy and its answer are in the stores (proxy)

Issue torrent-tv/meta#574, stage 5, AC 5.1 and 5.5. New and changed tests are marked `todo` with their AC, save those that section 3 names as
passing before and after.

## 1. Scope and risk

| Files in scope | Tests |
|---|---|
| `contract/asyncapi.json`, `validators.js` | `contract-questions.test.js`, `contract-replica.test.js` with `helpers/contract-bad-facts.js` |
| `services/transport/ServerStores.js` | `server-questions.test.js` |
| `services/transport/tunnel-client.js` | `tunnel-move.test.js`, `contract-messages-tunnel.test.js` (the message `can-serve-request`) |
| `bin/cli.js` | `server-questions.test.js`: read as text |

`tunnel-request-ignored.test.js` sends and reads no `can-serve-request` and needs no change.

Out of scope: the documents; `predictOfferedHeights`, which does not change; the server's wait of 2 s.

Depth: one verdict for each question and nothing kept of a question that left are high risk (a viewer sent nowhere; a store that grows past one
message). The contract is high risk. The line is low risk.

## 2. Levels and commands

All in `test/no-torrent/`, with `node --require ./test/no-torrent/support/refuse-torrent.cjs --test <files>`.

| Level | What it shows |
|---|---|
| Unit | the contract; the port `verdictOn` of `ServerStores` against server processes in memory |
| Integration | the tunnel on 127.0.0.1 |

## 3. Cases

1. Contract: each form of a question and a verdict, 32 and 33 entries, 64 and 65 heights, each further field.
2. Stores: once for each id; a question that stands; a question that leaves; null and a port that throws; two processes; a closed connection
   beside an open one; 10 000 questions. The merge content is compared with every number at one width: it holds hashes of 1 to 10 digits, so its
   length as text differs by more than 1 byte between equal contents.
3. Passing before and after: the tests that use `barrier` of `helpers/tunnel-bench.js`, which is a ping of the WebSocket now, because the message
   it used goes.

Removed, because what they checked goes: in `tunnel-move.test.js` the `can-serve-request` of each connection, replaced by a `link.probe` of each.

## 4. Rules and exit

Each new test fails before the code exists: the contract has no `questions`, nothing answers them, the old message is still answered. Exit:
`npm test`.

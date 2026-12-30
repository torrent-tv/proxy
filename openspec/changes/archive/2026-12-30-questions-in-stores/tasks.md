# Tasks: What the server asks a proxy and its answer are in the stores (proxy)

Issue torrent-tv/meta#574, stage 5. One commit (changesets: contract `minor`, proxy `minor`) after `server-stores-own-facts`; it builds, runs and passes the repository's full command.
This commit can be dropped only newest first: `read-takes-events-only`, then `questions-in-stores`, then `offers-in-stores`, then `server-stores-own-facts`, each with its counterpart in the server repository.

- [x] 1.1 `contract/asyncapi.json`: `questions`, `verdicts`; run `node scripts/build-contract-validators.mjs`. AC 5.1.
- [x] 1.2 `services/transport/ServerStores.js`, `bin/cli.js:649-651`: `verdictOn`. AC 5.1.
- [x] 1.3 `services/transport/tunnel-client.js`: what goes (`design.md`). `git grep -nE "can-serve|onCanServeRequest|INBOUND_LEGACY" -- bin services server.js` finds nothing. AC 5.5.
- [x] 1.4 `README.md:67`; `docs/first-frame-wait-model.md:166`: "asks every proxy over its tunnel" by the store; `docs/logs.md`: the new line.
- [x] 1.5 Archive this change in the same commit.

## Tests that change

- `test/no-torrent/contract-messages-tunnel.test.js`, `tunnel-move.test.js`, `tunnel-request-ignored.test.js`: the cases of `can-serve-request`. `helpers/contract-bad-facts.js`: both facts.

## Acceptance

| AC 5.1 | Check |
|---|---|
| 10 000 questions | the merge content of the proxy's store has at most 1 byte more than after one |
| The tunnel is renewed between the question and the verdict | the server's replica has the verdict |
| A question the proxy cannot compute | null, one line, and the next one is answered |
| A question that stands while another comes | it is computed once |

# Proposal: What the server asks a proxy and its answer are in the stores (proxy)

Issue: torrent-tv/meta#574, stage 5, acceptance criterion 5.1 (the proxy's part). The server is the change `questions-in-stores` in the server repository.

## Why

"Could you serve this file" is a message `can-serve-request` with its answer `can-serve-response` (`services/transport/tunnel-client.js:441-453`). It is bound to the socket it came on: a tunnel that is renewed at that moment loses
the answer, and the server counts the proxy as one that cannot serve.

What the viewer gets: a proxy that could play their film is not passed over because its tunnel was renewed in those two seconds.

## What changes

- `questions` in `server.sync`, `verdicts` in `proxy.sync`.
- The two messages, and with them the last use of `legacy` in the tunnel client, go.

## Impact

- Code: `contract/`, `services/transport/{ServerStores,tunnel-client}.js`, `bin/cli.js`.

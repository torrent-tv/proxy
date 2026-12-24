# Proposal: One contract for messages, checked where they enter (proxy)

Issue: torrent-tv/meta#574, stage 2 "Contract and checks at the entry". Design:
`meta/research/event-system-design-2026-12-24-ttv574.md`. The server and the page are the change of the
same name in the server repository.

## Why

A message is an object whose shape is written down nowhere: each reader takes it with `JSON.parse` and looks at
the fields it needs (`services/transport/data-channel-handler.js`, `tunnel-client.js`). A wrong field is
used, or lost without a line. The stores of stages 3 to 5 need one package that three programs share.

## What changes

1. The package `@torrent-tv/contract` in `contract/`: the AsyncAPI document, the generated validators, `envelope.js` and
   `replica.js`. The proxy imports it from its own tree; server and page take it from npm.
2. The release workflow and the checks handle two packages.
3. The link, identity and HTTP messages become CloudEvents, checked by `read` before use. `response-error` goes: such a
   request is answered by a status.

The new proxy does not work with a server or a page of the old form (`design.md`, "Order of release").
`replica.js` is shipped and tested here; its first user is stage 3.

## Impact

`contract/` (new), `services/transport/`, `bin/cli.js`, `scripts/check.sh`, `.github/workflows/main.yml`,
`.github/workflows/dependencies.yml`, `package.json`, `README.md`, `docs/`.
New development dependencies: `ajv` 8.20.0 (MIT), `esbuild` 0.28.2 (MIT), `@asyncapi/specs` 6.11.1 (Apache-2.0), the published
schemas of AsyncAPI. It brings one more package; `@asyncapi/parser` would bring 168, one of them with an install script that reports to its maker.
New dependency: `tinybase` 10.1.0 (MIT).

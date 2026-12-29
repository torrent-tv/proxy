# Design: one limit for a request's body

Issue torrent-tv/meta#588.

`Fastify({ bodyLimit: MAX_REQUEST_BODY_BYTES })` in `server.js`, imported from `services/transport/loopback-forward.js`, which
owns the number. A request over a data channel is sent on to this server by that module, so no body the page can send comes
near a new limit. Fastify refuses a larger body with 413 before the route runs: by `content-length` before a byte of the body is
read, and by the bytes counted where the length is not stated. The route's own handling of errors stays.

A torrent file of 32 MiB holds 1 677 721 hashes of 20 bytes, one for each piece.

## Tests

| scenario | how a test reaches it |
|---|---|
| a body over the limit, its length stated | a request with `content-length` one byte over it: 413, and no route has run |
| the same without a stated length | a chunked body one byte over the limit: 413 |
| a body at the limit | a body of exactly 32 MiB reaches the route |

The options are the ones `startProxyServer` (`server.js`) gives Fastify: the test records them and calls it with
`isShuttingDown` true, so it returns after the server is configured, before the torrent worker is made (`createWorker` is a
stand-in that throws). No new export is needed. The test plan is `test-plan.md`.

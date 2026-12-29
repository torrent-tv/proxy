# Test plan: one limit for a request's body

AC1 (torrent-tv/meta#588): the HTTP server takes a body of at most `MAX_REQUEST_BODY_BYTES`.

## Scope and risk

1. In scope: `server.js`, the options it gives Fastify (`test/no-torrent/request-body-limit.test.js`).
2. Out of scope: `services/transport/loopback-forward.js` does not change; its limit is covered by
   `loopback-forward.test.js`, `data-channel-loopback.test.js` and `contract-messages-data-channel.test.js`.
3. Depth: HTTP delivery, low risk, one positive and two negative cases. Torrent startup, high risk: the test reaches the
   options without it (see "Tests" in `design.md`) under `refuse-torrent.cjs`.

## Level and command

Integration: the real options of `server.js` on a real Fastify, `inject` and a server on port 0.

`node --require ./test/no-torrent/support/refuse-torrent.cjs --test test/no-torrent/request-body-limit.test.js`

## Cases

| case | expected |
|---|---|
| 32 MiB and one byte, length stated | 413, the route does not run |
| 32 MiB and one byte, chunked | 413, the route does not run |
| exactly 32 MiB | 200, the route receives every byte |

Not covered: an empty or small body, which every route test already sends.

## Rules and exit

Before the code exists the two cases over the limit fail with `200 !== 413`; the case at the limit passes and is not
marked. No timers; the runner's `timeout` is a backstop only. Exit: `npm test`.

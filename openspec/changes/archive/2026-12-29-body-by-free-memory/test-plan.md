# Test plan: a request body is taken by free memory

Issue torrent-tv/meta#588, criterion 8 (`AC8`). The scenarios are those of `specs/`; the numbers of the cases are those
of `design.md`, "Tests".

## Scope and risk

| Files | Tests | Depth |
|---|---|---|
| `services/transport/body-room.js`, `MAX_DC_MESSAGE_BYTES` of `webrtc-manager.js` | `body-room.test.js` (1 to 5, 17) | high: each edge |
| `services/transport/data-channel-handler.js` | `data-channel-body-room.test.js` (6 to 8), `contract-messages-data-channel.test.js`, `data-channel-loopback.test.js` | high: each end of a request |
| `services/server/direct-body-room.js`, `utils/loopback-address.js` | `direct-body-room.test.js` (9 to 13) | high: each end of a request |
| `server.js`, `bin/cli.js`, `services/` | `body-room-wiring.test.js` (14) | the source read as text |
| `utils/listed-files.js`, `utils/torrent-source-key.js`, `store/source-registry.js`, `routes/api/sources/post.js` | `listed-files.test.js` (15, 16, 18) | high: untrusted bytes |
| `services/transport/loopback-forward.js` | `loopback-forward.test.js`: the tests of the cap go | low |
| `routes/encode-input/get.js` | its present tests, not changed | low |

Out of scope: `machine-memory.js` (not changed); how much memory a body really takes (measured, `design.md`,
"Measurements"); Fastify's own `413` above the longest string, which would need such a body. The run with a film is the
release task (`tasks.md`, 7).

## Level and command

Unit and integration, `node:test`, in `test/no-torrent/`:

`node --require ./test/no-torrent/support/refuse-torrent.cjs --test` with `test/no-torrent/` and `body-room.test.js`,
`data-channel-body-room.test.js`, `direct-body-room.test.js`, `body-room-wiring.test.js`, `listed-files.test.js`,
`contract-messages-data-channel.test.js`, `data-channel-loopback.test.js`, `loopback-forward.test.js`,
`source-refusal.test.js`, `source-registry.test.js`.

No client, worker, DHT or swarm is made: a torrent is built bytes, read as data. The channel is a fake; the local
server is a stand-in or a bare Fastify, on 127.0.0.1 at a port the system gives. `helpers/body-room.js` stands in for
`BodyRoom` where the check is about who asks and gives back: it takes a stated number of bodies and of lists of files.
The real `BodyRoom` runs in `body-room.test.js` and in the checks whose name says "by the real rule" or that send a seek.

Sizes are stated and not made. The bodies sent are 262 145 bytes, and one of 713 856.

## Cases

Beside those of `design.md`, for a rule that had none:

| Case | Rule |
|---|---|
| A promise is held while the request runs, and until the last byte of the answer; a refused body gives nothing back | sections 1 and 2 |
| Ends on a channel: cancelled before the first frame, an answer that breaks off, an answer that cannot be sent, a body that cannot be joined | section 2, the table of ends |
| The time of a body does not end a request that already runs | section 2, `takePartial` |
| A duplicate id and a path that is no browser route do not ask for room; the name in the log is escaped | sections 1 and 2 |
| A direct request: one whose client went before the room was asked; one whose route takes longer than `arrivalMs` | section 3, steps 5 and 6 |
| A forwarded header from an address of the network does not exempt a request | section 3, step 1 |
| `content-length: 0` is not asked for; the name in the log has no query | section 3 |
| The promise for files is held while the torrent is parsed; a torrent refused for its files is not parsed; one that disagrees with its hashes gives back | section 6 |
| The count: entries that are nested, a value that reads `files`, a list in the place of an entry, a length with a leading zero, `info` in another dictionary | section 6, against `parse-torrent` |
| The count: `info` twice, counted no fewer than the parser finds; `files` or `info` under the key `__proto__`, refused | section 6 |
| A torrent that lists no files is taken with nothing free and beside a promise of everything, in the room and through the registry | section 6, "The room" |
| What is promised, in a line, when it is no whole number of MiB | section 1, "Log" |
| A torrent that needs exactly what a body of one message needs is taken without a reading | section 6, "The room" |
| The count throws for a length without its colon, a text or a number cut at the top, a key without its value, a key that is no text, an end that ends nothing | section 6, "The count" |
| The wait for a direct body does not hold the process | section 3, step 6 |
| The time of a direct body does not destroy a request that was read whole, nor touch an answered one | section 3, steps 5 and 6 |
| The scenario of 10 786 files in 713 856 bytes, with 465 and 466 MiB, over HTTP by the real rule | `request-body-room`, "Many files" |

Inputs of `countListedFiles`: one text; every token kind, every place of `files` and `info`, and each way a text can
end early vary it. Inputs of `take` and `takeFiles`: the size, the number of files, the free memory, the promises and
who asks, each varied.

Not covered: a free reading that fails (`machine-memory.js` always answers a number), and that the address of a direct
request is escaped (the server's parser refuses every character that would be).

## Changed tests

- Every test of a cap is removed in the commit of the tests: three and the one of a body of exactly the cap in
  `loopback-forward.test.js`, one in each of `contract-messages-data-channel.test.js` and `data-channel-loopback.test.js`.
- "is forgotten: its id may be used again" uses a room without memory; it passes only with the code and is marked.
- Every handler that gets a body, and every registry, is given a room with space for all; these pass before and after.

## Rules and exit

Each marked test fails before the code exists: `Cannot find module` for the tests of the new modules, "while the
request goes on" for the ends on a channel (the second body is taken), the missing option or `NO_MEMORY` for the
registry and the route, the missing text for the wiring. "A magnet, and a source that is registered already, ask no
room" passes before and after, with no marker.

The clock is mocked where a time is checked (60 s on a channel, `arrivalMs` for a direct request); nothing sleeps.
Exit: `npm test`.

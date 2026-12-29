# Test plan: memory is promised to a body that has arrived

Issue torrent-tv/meta#588, criterion 8 (`588 AC 8`). The scenarios are those of `specs/`; the numbers of the cases are
those of `design.md`, "Tests".

## Scope and risk

| Files | Tests | Depth |
|---|---|---|
| `services/transport/body-room.js` | `body-room.test.js` (1 to 4) | high: each edge |
| `services/transport/data-channel-handler.js` | `data-channel-body-room.test.js` (5 to 7, 10, 11), `contract-messages-data-channel.test.js`, `data-channel-loopback.test.js` | high: each end of a request |
| `services/server/direct-body-room.js` | `direct-body-room.test.js` (8, 9) | high: each end of a request |

Out of scope: `takeFiles` and its callers, which do not change (`listed-files.test.js`, `source-refusal.test.js` and
`source-registry.test.js` use the same stand-in and are run); the comment of `replyNoCapacity` and the documents, which
hold no behaviour. The upload during a film is the check after the release (`tasks.md`, 3.1).

## Level and command

Unit and integration, `node:test`, in `test/no-torrent/`:

`node --require ./test/no-torrent/support/refuse-torrent.cjs --test` with the files of the table and the three named
under it.

No client, worker, DHT or swarm is made. The channel is a fake; the local server is a stand-in or a bare Fastify, on
127.0.0.1 at a port the system gives. The free memory is a number of the check. `helpers/body-room.js` stands in for
`BodyRoom` where the check is about who asks and when; it gets `expect`, and `arrives`, by which a check says whether
there is still room for the bytes it is told of. The real `BodyRoom` runs in `body-room.test.js` and in the checks whose
name says "by the real rule" or that send a seek. The bodies sent are 262 145 bytes; larger ones are only stated.

## Cases

Beside those of `design.md`, for a rule that had none:

| Case | Rule |
|---|---|
| A body is refused at the statement for what others were promised | section 1, `expect` |
| The free memory is read once for each further 262 144 bytes, however they are cut, and not for a frame without payload; the second such question refuses as the first does | section 1, `add` |
| A promise made while a body arrives counts against it, and no longer once it is given back | section 1, `add` |
| A refused body that was whole is promised nothing | section 1, `whole` |
| The bytes of the body are counted, not those of its frames | section 2 |
| A refused body is answered once: neither its later frames nor its 60 s answer again | section 2 |
| The promise is there when the body is joined, and is given back when it cannot be | section 2 |
| A frame without bytes of the body is not kept; the line of a body whose time has passed says how many bytes are here. Both pass before and after | section 2 |
| The room is told of every byte of a direct body, and of none after it refused | section 3 |
| A direct client gone before the room is asked leaves no timer | section 3 |
| A request of 400 000 bytes answered before its body was read leaves its kept connection to the next request, and is promised nothing: a `415`, where Fastify reads no body, and a `GET` with a body, where the route runs at once | section 3, `close` |
| A request answered before its body was read, the rest of which is never sent, still has its time: its connection ends when `arrivalMs` has passed. That a whole request is not touched after its answer is checked by the existing test of the time | section 3, the timer |
| Nothing of a direct request outlives it: the stream handed to Fastify and the request of Node can be collected, the time of the body being far off, after its sender leaves midway; after it is refused while it arrives, while the sender keeps its side open; after a `415` whose body was not whole, once the rest is read; after an answered `GET` with a body, once the sender leaves without the rest; after an answered request with a whole body (this last one passes before and after). Both of the kept connections stay open | section 3, the time of a body |
| A kept connection has the same listeners after four requests of each kind as after one: taken whole, a `415` before the rest, a route that takes no body before the rest. Passes before and after | section 3, the time of a body |
| The promises stay until the third reading without a transport | section 4 |
| Two channels, each with a request, with a viewer named and with none | section 4 |
| A channel that closes ends its own requests and not those of another channel of its connection; passes before and after | section 4, `onClosed` |

Inputs of `expect`, `add` and `whole`: the stated length, the bytes here, the free memory, the promises and who asks,
each varied. Inputs of `connectionGone`: the channels open, the viewers named, what each channel has running or
arriving, and other connections, each varied.

Not covered: a direct body refused for its length (`413`), where Fastify itself ends the connection; how many further
bytes are free of a question when one part passes the mark (the design leaves it open, and no scenario depends on it);
that the frames of a refused body of a data channel are let go in memory, which only a measurement shows. A collection is
forced by `--expose-gc`, set from the check itself.

## Changed tests

- Ends on a channel are two lists. An end before the last frame: another body is taken meanwhile, and nothing is given
  back; marked. An end after it: the room is held from the last frame to the end; passes before and after, no marker.
- "has not arrived in its time" (channel), "a client gone in the middle", "a body that stops" (direct) ask that nothing
  was promised; marked.
- The two checks of what the room is asked look at the statement and at the promise; marked.
- "by the real rule one body of all the free memory" becomes case 7; marked.
- Another body's promise is made by a whole body where it was made by a statement (a seek and a report beside it), and a
  direct body counts as taken when its route runs. No marker.

## Rules and exit

Each marked test fails before the code exists: `room.expect is not a function` for the room; for the channel and the
direct requests the second body is refused, a promise is found where none may be, or no refusal comes. For a connection
that is gone the promise is not given back, and the body that was arriving is answered `408`. On a kept connection the
second request has no answer. A direct request that should be gone cannot be collected.

The clock is mocked where a time is checked (60 s on a channel, `arrivalMs` for a direct request, the readings of the
transport, passed one second at a time); nothing sleeps.
Exit: `npm test`.

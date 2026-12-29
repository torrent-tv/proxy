# Design: memory is promised to a body that has arrived

Issue torrent-tv/meta#588, criterion 8. Code is read at `0edc2417`; "handler" is
`services/transport/data-channel-handler.js`. Fastify 5.12.10. Points and needs are those of the archived
change `body-by-free-memory`.

## Today

`BodyRoom.take` is called once, when the length is stated (handler:1096, `direct-body-room.js:28`),
and promises the whole need until the request ends. The need is 39 to 151 bytes for a byte of the
body; the bytes themselves are 1. So before the join a promise holds at least 39 times what the
request uses.

## 1. `BodyRoom.expect`

```js
/**
 * A body that is on its way. Nothing is promised for it until it is whole; what has arrived is
 * already missing from the free memory.
 *
 * @param {number} bodyBytes - The stated length.
 * @param {string} what - Who asks, for the log, already escaped.
 * @returns {{ add: (bytes: number) => boolean, whole: () => (() => void) | null } | null}
 *   null when there is no room. `add` is told of arrived bytes and is false when there is no room
 *   any more; `whole` is `take`.
 */
expect(bodyBytes, what)
```

- `bodyBytes <= MAX_DC_MESSAGE_BYTES`: never judged, as in `take`; `add` is always true.
- Otherwise it asks whether `bodyNeed(bodyBytes) <= free - promised`. No room: the `refused` line and
  `null`. Room: no line and no promise.
- `add` asks the same again each time a further `MAX_DC_MESSAGE_BYTES` of the body have arrived. That is
  the length that is never judged, so no new number is needed, and small frames do not cause a
  reading each.
- `whole` returns `this.take(bodyBytes, what)`: the promise, with its `taken` line.

The reading, the sum of the promises and the `refused` line are one private method that `#promise`
uses too. `take` does not change.

**What bounds bodies that arrive together.** Not a sum of stated lengths, but the free memory itself.
Each arrived byte leaves it, and each judged body goes on only while its whole need still fits beside
all that has arrived and all that is promised. The least such need is 39 550 403 bytes (262 145
bytes stated), so no question is answered with room below that. Between
two questions up to `MAX_DC_MESSAGE_BYTES` of each body arrive unasked. When memory falls, the body
that asks next is refused and its bytes are let go. Of two bodies that fit alone and not together the first to be
whole is taken; today it is the first to be stated.

**What a late refusal costs the viewer.** The upload so far, then the next proxy, by the same `409`.
At the statement it costs no upload, as today. Later it happens only when the free memory fell
in between, and then at the next 256 KiB, not at the end: the page sends 64 KiB in a frame
(`REQUEST_CHUNK_BYTES`, server `public/domain/webrtc-proxy.js`) and stops when it has the answer. The largest of the 574
real torrents is a body of 925 204 bytes, so its latest refusal costs 15 frames.

## 2. The data channel

`startRequest`: `const arrival = bodyRoom.expect(...)` in the place of `take`; `null` is the same
`409`. The `partials` entry has `arrival` in the place of `giveBack`. An entry holds no promise, so
`dropPartial` only clears the timer and deletes, and the timer gives nothing back.

`handleBodyFrame`, after the check of the size:

```js
if (isLast) {
  dropPartial(requestId);
  const giveBack = entry.arrival.whole();
  if (giveBack) run(entry.request, entry.chunks, giveBack);
  else sendNoMemory(requestId);
} else if (!entry.arrival.add(payload.length)) {   // 0 for a frame without payload
  dropPartial(requestId);
  sendNoMemory(requestId);
}
```

`sendNoMemory` is the `sendProblem` call of `startRequest`, now used in three places.
`handleRequest` joins and gives back as today.

## 3. A direct request

`installDirectBodyRoom` becomes one `preParsing` hook in the place of the `onRequest` one: only there
can the bytes be seen before Fastify joins them. Its steps to the refusal at the statement stay in
their order, with `expect` for `take`. Then:

```js
const refuse = () => { reply.header("connection", "close"); replyNoCapacity(reply, { reason: "memory" }); };
const gate = new Transform({
  transform(chunk, _encoding, done) {
    if (arrival.add(chunk.length)) done(null, chunk);
    else refuse();
  },
  flush(done) {
    giveBack = arrival.whole();
    if (giveBack) done();
    else refuse();
  }
});
endWithin(req.raw, bodyRoom.arrivalMs);
// close: payload.unpipe(gate); payload.resume(); gate.destroy(); giveBack?.();
return payload.pipe(gate);
```

After `refuse` the gate never ends, so Fastify neither joins the body nor runs the route; `close`
destroys it. When the answer has ended before the body was read, the hook lets the rest of the body run off, so that
the connection takes the next request.

**The time of a body belongs to the request, not to its answer.** `endWithin(request, ms)`, a function of the module,
gets the request and the time and nothing else: it destroys the request when the time has passed, and stops when the
request's `end` or its socket's `close` comes, whichever is first, taking both listeners off. A whole body has its `end` as
soon as the gate or `resume()` has read it, so a body left unread keeps its limit, and no request keeps it longer than it lasts. The
`close` of the answer does not touch it. Made inside the hook, the timer would keep the gate and what its buffer and
Fastify's listeners hold until the time has passed; made with a condition at the answer's `close` it outlives the connection.

A hook that runs without a body returns `payload`. The check of `reply.raw.destroyed` stays,
before the gate is made: nothing is promised yet, so it only returns.
Nothing then refers to the gate, so what it held goes with it. That is measured by tests that ask, after a
collection, whether the stream handed to Fastify and the request are still there. They pass with the listeners Fastify
put on the gate left on it, so the hook does not take them off.

Prototype on loopback with a body of 1 048 580 bytes, 2026-12-29, one run each: taken (the route has the whole
body, the promise is given back after the answer); refused at the statement; refused after 300 000
bytes, with the rest sent and not sent; refused when whole: `409` with the three fields each time and
no route. Client gone in the middle, and a body that stops: no route, no promise.

## 4. A connection that is gone

`connectionGone` (handler:887) is reached by the last channel that closes, and by the transport's own
counters when no close event comes. Only `onClosed` ends the requests of a channel, so in the second
case a request that waits for its channel to drain keeps its promise. `waitForBufferDrain` returns
when its signal is aborted, and `handleRequest` then gives back.

- `peers` entry: a new `endings`, a `Set` of one function for each open channel.
- `handleChannel`: `endRequests` holds the three lines of `onClosed` that drop the partial bodies,
  abort the requests and clear the map; it is added to `peer.endings`. `onClosed` calls it and removes it.
- `connectionGone`: calls each of `peers.get(sessionId)?.endings` before it deletes the entry,
  before the return for a connection without viewers.

A second call finds no requests, so both detectors may fire for one connection.

## 5. The comment of `replyNoCapacity`

`services/server/http-responses.js:23` says when it is given: this machine cannot take the output
asked for (nothing it has shown it can encode fits, or no place for one more encoder), or has no
memory for a request body or for what a torrent states. The page asks the rest of the pool in each case.

## Considered

- The promise only when the body is whole, without asking while it arrives: bodies stated together are
  then bounded by nothing until each is whole.
- A promise that grows with what has arrived: at least 39 times what the request uses, the same
  fault in a smaller size.
- A shorter wait than 60 s: a chosen number, and it refuses slow links.

## Files

| File | Change | Lines |
|---|---|---|
| `services/transport/body-room.js` | section 1 | 40 |
| `services/transport/data-channel-handler.js` | section 2, its comments | 25 |
| `services/server/direct-body-room.js` | section 3 | 30 |
| `services/server/http-responses.js` | section 5 | 5 |
| `docs/logs.md` | "Request body lines": `refused` may come at the statement, while the body arrives (`<n> KiB stated, <n> KiB here`) or when it is whole; `taken` when it is whole | 5 |
| `README.md:99`, `docs/layout.md` (`direct-body-room.js`, `body-room.js`) | when it is asked and when promised | 5 |
| `.changeset/` | patch: "A torrent file that is still being sent no longer keeps other viewers from sending theirs." | 5 |
| second commit: `services/transport/data-channel-handler.js` | section 4 | 15 |
| `.changeset/` | patch: "When a viewer's connection is lost, the proxy frees the memory of their unfinished requests at once." | 5 |

## Tests

`node:test`, `test/no-torrent/`; the fakes of the existing files. `roomFor` (`helpers/body-room.js`) gets
`expect`: it records the question, is refused when no body can be promised, `add` answers by a function
of the check, `whole` is its `take`.

`body-room.test.js`:
1. `expect` of a judged body with its need free: not null, no line, and another body of the same need
   can be taken. One byte less free: null and one `refused` line.
2. `add`: with enough free no line; the free memory lowered below the need: true until 262 144 further bytes
   have arrived, then false with one line that names the bytes here. A promise made meanwhile counts.
3. `whole` promises and writes the `taken` line; null when the free memory has fallen.
4. 262 144 bytes stated with 0 free: `expect`, `add` and `whole` never read and never refuse.

`data-channel-body-room.test.js`:
5. A stated body, with none or some of its bytes here, keeps no other body out (changes the
   checks that ask "while the request goes on" before the last frame); the ends before the last frame
   give nothing back, since nothing is held. From the last frame to the end it is held, as today.
6. Refused while it arrives, and when whole: one `409` with the three fields, no connection to the
   local server, later frames ignored, the id may be used again.
7. By the real rule: two bodies that fit alone and not together, frames interleaved: the first whole is
   taken, the other refused, and taken again after the answer.

`direct-body-room.test.js`:
8. As 5 and 6 over a raw socket; refused in the middle with the rest sent and not sent. The route is
   not run, and `Buffer.concat` is not called for the body.
   A request answered before its body was read (415, or a route that takes no body): the next one on the same
   connection is answered, and nothing is promised.
9. The existing checks of 411, of no body, of a client gone, of the time and of who is direct stay.

Second commit, `data-channel-body-room.test.js`:
10. The transport's snapshot is null for `TRANSPORT_UNKNOWN_HEARTBEATS` readings (mock timers) while an
    answer waits for a channel with a full queue, with no `onClosed`: the promise is given back; the
    same with no viewer named, with one, and with two channels. A partial body of it is dropped: its 60 s bring no `408`.
11. Another connection's request goes on. A late `onClosed` gives nothing back twice.

Mutations worth a check: `add` always true (2, 6), `whole` without a promise (3, 5), the gate that
ends after a refusal (8), `connectionGone` that ends only one channel or stands after its return (10).

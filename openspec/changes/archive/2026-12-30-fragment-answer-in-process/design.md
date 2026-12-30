# Design: fragment-answer-in-process

"Run 1" and "run 2" are `logs/session-logs-2026-12-26-ttv591-run1` and `-run2`, `proxy-window.log`, all 54 video sends
(29 and 25); MB is 10^6 bytes. "Probe" is section 3. Code anchors are proxy `origin/main` ec161784; runs 1 and 2 and
the probe were on the code of 2026-12-26.

## 1. The chain of whys

1. The picture waits because the send of a made fragment takes up to 15.7 s (run 2, `segment-00001.mp4`,
   `sendMs=15678`), and 90 % of that is `readMs`.
2. `readMs` is long because the read takes many turns of the event loop and each turn is long: 109 turns of 130 ms.
3. **The turns are many** because each carries one window of a TCP connection, about 133 KB: the 16 slow sends on a
   used connection have 6.95 to 8.00 turns per MB in both runs. Writer and reader share the main thread, so what
   the kernel does not take is written, and read, one turn later.
4. The bytes are on a connection because every relayed request is a `fetch` to 127.0.0.1 (`loopback-forward.js`),
   also when the answer is a buffer of the same process (`SegmentServing.js`, `Readable.from([prepared])`).
5. **Root**: bytes that the thread already holds are sent through the kernel to the same thread.

**The length of a turn is a second, independent cause.** The thread runs 41 % of the time and waits for a processor
52 % (run 2, slow windows). It is not the root of this fault: sends with 1 to 7 read turns in the same seconds have turns
as long (`segment-00002.mp4` at 19:19:11: 258 ms a read turn, 129 ms a queue turn) and are sent in half the time per MB. With
no read turns, the length of a turn has nothing to multiply. It still stretches every other wait of the main thread.

The wait before the answer has the same root in another place, the file read: change `piece-read-in-one-request`.

## 2. Alternatives

Slow case: 14 720 457 bytes, new local connection, 120 ms of other work a turn, 30 Mbit/s link (its floor is 3.9 s).

| way | read turns | queue turns | send, probe | turn length | memory | making and download | build / keep |
|---|---|---|---|---|---|---|---|
| today | 153 | 0 | 18.4 s | - | the fragment, up to 4 MiB in the kernel (`tcp_wmem`), a copy of each chunk | - | - |
| **in-process call of the web server** | 0 | 34 | 4.1 s | less HTTP work (it is 11 to 12 % of the thread) | the fragment, once: 14.7 MB of 14 720 457 bytes, against 15.0 MB over a connection (section 6, "The body") | none, or less work | two functions / Fastify keeps it |
| hand the buffer over beside the HTTP answer (a claim the handler redeems) | 0 | 34 (derived) | as above | as above | as above | as above | an own protocol, its expiry and its abort / ours |
| larger first window (`tcp_rmem` 6 MiB) | 9 | 24 | 4.0 s | same | up to 6 MiB more | none | a kernel setting: Node has no call for it, and a proxy may not change the owner's host |
| warmed connection | 47, 23, 1 for the three sends after a first one | 0, 0, 12 | 2.8 s for 6.4 MB (floor 1.7) | same | same | none | does not hold: run 1 has 49 to 71 turns after 21 to 36 MB carried |
| reader and channel in another thread | 6 (reader alone, no channel) | not measured | 0.6 s (reader alone) | less | a copy between threads | none | the whole transport moves |
| lower priority for encoders | 153 | 0 | not measured | at best without the 52 % spent waiting: 2.1 times shorter | none | slows the making of fragments, which the issue forbids | small |
| less other work a turn | 153 | 0 | not measured | the largest other task is 9.5 % | none | none | many changes |

Chosen: the in-process call. It removes the cause, is the server's own function (a standard tool before own code), and keeps
routing, hooks and errors in one place.

**Only `/transcode/`.** `/stream` must keep the connection: it writes views of shared piece memory and frees a piece when
the write's callback comes (`routes/stream/get.js`, "Only now are these bytes gone"). The in-process response passes the view on
without a copy and calls back at once (light-my-request 6.8.4, `lib/response.js`, `write`), so a freed piece would be sent, and
nothing would hold the writer back. The routes under `/transcode/` answer with `reply.send(stream)`, whose bytes belong to the
answer and whose `pipe` waits for `drain`. `/api/*` and `/health` answers are small; they stay as they are.

## 3. What limits a send afterwards

After each message the loop waits until libdatachannel's queue is empty (`waitForBufferDrain`), because one queue serves
all channels and a control answer waits behind it (torrent-tv/meta#178). Behind it is usrsctp's buffer of 1 MiB
(`webrtc-manager.js`, `MAX_DC_MESSAGE_BYTES`). So a turn can hand over what the buffer let go since the last one, at
most about 1 MiB and what leaves meanwhile. The limit is `min(link, 1 MiB / turn)`: at 130 ms, 8 MB/s. The host's
other sends run at 1.4 to 5.0 MB/s, below it. **The read turns do not move into the queue wait**: they passed 1 MB/s to a
channel that takes more.

Probe, 2026-12-26: this proxy's handler and Fastify with one fake route, a real node-datachannel 0.33.7 pair
between two Linux containers (Node 24.22.3, musl, arm64), `setImmediate` work of 120 ms a turn, no torrent. Medians.

| case | way | read turns | queue turns | `sendMs` |
|---|---|---|---|---|
| 14.72 MB, first use of the connection, 30 Mbit/s | today | 153 | 0 | 18 438 |
| | in process | 0 | 34 | 4 101 |
| 6.37 MB, second use, 30 Mbit/s | today | 47 | 0 | about 5 700 (47 turns of 121 ms) |
| | in process | 0 | 13 | 1 568 |
| 14.72 MB, warm connection, 30 Mbit/s | today | 0 to 1 | 32 | 3 993 |
| 14.72 MB, first use, no link limit | today | 92 | 0 | 11 166 |
| | in process | 0 | 6 | 849 |
| 6.37 MB, warm, no link limit | today | 3 | 0 | 417 |
| | in process | 0 | 3 | 403 |
| 14.72 MB, no other work, no link limit | today / in process | | | 153 / 155 |

153 turns and 47 turns are the host's own numbers (151 in run 1; 47 and 48 for the fragments of 6.4 MB).
With one processor for the whole process the results are the same (18 442 and 4 103 ms).

**Block of the main thread.** The loop goes on in one turn until the queue is not empty. The longest stretch in the
probe was 26 ms in process and 23 ms today. On the host a hand-over costs 62 to 80 ms per MB, so filling the empty
1 MiB buffer is one stretch of about 65 to 85 ms at the start of a fragment; sends today already carry up to 913 KB in a turn (run 2,
19:17:26). `host-load ... loop p99` shows it in the field.

## 4. Predicted for the host

| | before, run 1 / run 2 | after |
|---|---|---|
| read turns of a slow fragment | 47 to 166 | 0 |
| sends slow by the read | 11 of 29 / 7 of 25 | 0 |
| `sendMs` per MB, all | 485 / 636 | at most 407 / 463 (the other sends of the same run); at least 282 / 343 (their `chanMs` + `drainMs`) |
| `segment-00001.mp4`, second send | 7.2 s / 15.7 s | at most 6.0 / 6.8 s |

**Assumption**: a send without read turns goes as fast as the others of its run. The host run settles it.

The "before" figures are of the code of 2026-12-26. The loop that sends a body and the relayed `fetch` have not changed
since (`git diff 0e78f5b4 ec161784 -- services/transport`); what a route does before its answer has. **Assumption**: that
does not change the read turns per MB of a send, which the connection's window sets; the host run reads them.

## 5. The change, in order (one commit)

1. `services/transport/loopback-forward.js`
   1. One address. `resolveAddress(path, query)` resolves path and query once with the URL parser and answers the resolved path
      with its query, or `null` when the path is refused. `isValidRequestPath(path)` is `resolveAddress(path) !== null`; the
      handler's early check before it waits for a body stays. `forwardToLoopback` refuses on `null`, chooses the way on the
      resolved address and gives that address to either way. The text of the path is not used after it.

      ```js
      function resolveAddress(path, query) {
        if (typeof path !== "string" || !path.startsWith("/") || path.includes("..") || !PATH_ALLOWLIST_RE.test(path)) return null;
        const { pathname, search } = new URL(`http://127.0.0.1${path}${query ? `?${query}` : ""}`);
        return PATH_ALLOWLIST_RE.test(pathname) ? pathname + search : null;
      }
      ```

   2. One set of headers. Both ways get the same `Headers` object, made after the path refusal and before the ways part:

      ```js
      function headersOfCall({ port, requestId, headers }) {
        const sent = new Headers(endToEndHeaders(headers));
        sent.set("host", `127.0.0.1:${port}`);
        sent.set("x-ttv-forwarded-request-id", requestId);
        for (const [name, value] of sent) validateHeaderValue(name, value);
        return sent;
      }
      ```

      `Headers` refuses what `fetch` refuses first and joins two spellings; `validateHeaderValue` (`node:http`) refuses the control
      characters that `Headers` lets through and that `fetch` refuses only when it sends (section 6).
   3. `forwardToLoopback` takes an optional `callInProcess(options)`. When it is given, `method` is `GET`, `body` is null and
      the resolved address starts with `/transcode/`, it returns `answerInProcess(…)`; otherwise it calls `fetch` with the same
      address and headers. A `GET` with a body keeps the connection and is refused by `fetch` as today.
   4. `answerInProcess`, with `NULL_BODY_STATUSES = new Set([204, 205, 304])`, the statuses `fetch` gives no body for:

      ```js
      async function answerInProcess({ address, headers, signal, callInProcess }) {
        signal.throwIfAborted(); // light-my-request throws outside the call for a signal already aborted
        const left = new AbortController();
        const answer = await callInProcess({
          method: "GET",
          url: address,
          headers: Object.fromEntries(headers),
          payloadAsStream: true,
          signal: AbortSignal.any([signal, left.signal])
        });
        const stream = answer.stream();
        // Tells the route that the reader stopped: without it a cancelled body leaves the route's stream open.
        stream.once("close", () => { if (!stream.readableEnded) left.abort(); });
        const answered = new Headers();
        for (const [name, value] of Object.entries(answer.headers)) {
          for (const one of [value].flat()) answered.append(name, one);
        }
        return {
          status: answer.statusCode,
          headers: answered,
          body: NULL_BODY_STATUSES.has(answer.statusCode) ? null : bodyOf(stream)
        };
      }
      ```

      `left` tells the route that the reader stopped: without it a cancelled body leaves the route's stream open (checked).
   5. `bodyOf`, in place of `Readable.toWeb`:

      ```js
      function bodyOf(stream) {
        stream.on("error", () => {}); // the reader is told by its read; an error before the first read has no other listener
        const chunks = stream[Symbol.asyncIterator]();
        return new ReadableStream({
          async pull(controller) {
            const { done, value } = await chunks.next();
            if (done) controller.close();
            else controller.enqueue(value);
          },
          cancel() { stream.destroy(); }
        }, { highWaterMark: 0 });
      }
      ```

   6. The return type names what the handler uses: `status`, `headers`, `body`. The file comment says that a call may cross no
      connection and why `/stream` does. `onConnection` is not called for such an answer.
2. `services/transport/data-channel-handler.js`
   1. `createDataChannelHandler` takes `callInProcess = null` and passes it to `forwardToLoopback`. Its typedef says so.
   2. `LONGEST_BODY_MESSAGE_BYTES = 64 * 1024`, with its source: a read of the local connection gives at most this (libuv's
      stream read), so the messages the page gets keep their size (65 382 bytes, measured 2026-09-12).
   3. In `forwardRequest`, the loop over the body is as it was on 2026-12-26. The steps after `totalBytes += value.length`
      (reading `maxBuffered`, `body.push` with `sendMs2`, `waitForBufferDrain` with `drainTurns` and `drainMs`) run for each
      `value.subarray(at, at + LONGEST_BODY_MESSAGE_BYTES)`; before each, `if (signal.aborted) return;`.
      1. Abort: a cancellation ends `waitForBufferDrain`, the check before the next part returns, and the `finally` that is
         there cancels the reader. A send that throws reaches the `catch` that is there, which cancels the body.
      2. The `sent` line: `reads.add` stays around `reader.read()` alone, so `reads` and `read=[…]` keep their meaning;
         `drainTurns`, `drainMs` and `chanMs` are sums over the parts; `totalBytes` counts each read once.
      3. `bodySender` is not changed. With `--send-chunk-bytes` it joins the parts up to that size, which is then the bound
         of a message. The comments about reads passed untouched (`bodySender`, `sendChunkBytes`) are changed.
3. `bin/cli.js`: `callInProcess: (request) => started.app.inject(request)` in `createDataChannelHandler({…})`. No new dependency:
   light-my-request is Fastify's own, loaded at the first call.
4. Docs: `AGENTS.md` ("forwarded to the proxy's own Fastify routes over loopback"), `README.md` ("DataChannelHandler": "a
   loopback HTTP call", "before opening a connection"), `docs/component-architecture.md` (server, item 2),
   `docs/layout.md` (`services/transport/`), `docs/logs.md` (`connBytes`, and that `readMs` of such an answer is near 0),
   `docs/first-frame-wait-model.md` (3.4 "through loopback HTTP"; row "P12 + transfer": "local read", and that `http-end`
   of an in-process answer comes when its last bytes are taken from the server, before they are sent), the file comment of
   `data-channel-handler.js` ("each request triggers a local `fetch`"). The README's diagrams show no local connection and
   stay.
5. Changeset for `@torrent-tv/proxy`, minor or patch by the repository's practice, e.g. "Parts of a film that are already made reach the viewer faster when the
   proxy's computer is busy."

## 6. What stays the same, and what does not

Checked with Fastify 5.12.10, helmet and cors, 2026-12-26:

| | in process |
|---|---|
| answer's headers | the same but `keep-alive: timeout=72`, which describes the connection |
| request's header under two spellings | the values are joined, as over a connection: both ways get one `Headers` object |
| request without `user-agent` | light-my-request adds `user-agent: lightMyRequest`, `fetch` adds `node`. No route under `/transcode/` reads `user-agent`: a case-insensitive search for `user-agent` and `userAgent` in `server.js`, `routes/`, `services/`, `utils/` and `bin/` (2026-12-30) finds only the body field of `POST /api/playback-plan`, the planner it is passed to and the header the tunnel client sends |
| caller's address | `127.0.0.1`, as today; the allowlist is applied before the call |
| cancelled before the call | rejected with `AbortError`, the route is not called |
| cancelled while held | the route's response closes, the hold ends, the call is rejected |
| cancelled in the body, or the body cancelled | the response closes and the route's stream is destroyed |
| the route's stream breaks | `read()` is rejected after the bytes read before the break (bytes given in the same turn as the break are dropped), so the page gets one `http.cancel`, no last frame; its text is "response destroyed before completion" |
| the server is closing | rejected, answered 502 as a refused connection is |
| a route throws | 500, as today |

`holdResponse`, `holdResponseForKey` and the store's `holdRead` end when the last bytes leave the server, now before they
are sent. The bytes are then in memory and need no output. The process's shutdown no longer waits for a held fragment:
`app.close` has no connection to wait for, and `installFatalHttpClose` (`proxy-shutdown.js`) does not reach an in-process
call. Closing the data channels aborts it (`bin/cli.js`, `closeResources` disposes WebRTC before the server).

### One request, two ways

**The rule.** What decides about a request is what the server is given: the address and the headers are resolved and checked
once, before the way is chosen, and the same result goes either way. The first version judged the path as the page wrote it
when it chose the way, gave the unresolved text on, and checked the headers in one way only. It was the second time in this file that a
decision and the call read a path differently (the first: change `relayed-path-as-resolved`), so there is no second form any more.

Measured 2026-12-30 with Fastify 5.12.10, find-my-way 9.11.0, light-my-request 6.8.4 and undici 7.30.5 (the dispatcher), on Node 24.22.3
(musl) and 24.23.0 (macOS), both with undici 7.30.2 inside (`fetch`, `Headers`). The repository pins Node 24.22.2, which was not
at hand; the tests run on it in CI. The two Node versions gave the same results.

1. **Resolving again changes nothing.** 165 228 random addresses that passed (300 000 made of separators, dot segments,
   escapes, control characters and any UTF-16 unit) were resolved again as light-my-request does and as `fetch` does: 0 changed.
2. **The router gets one text.** 2 596 addresses under `/transcode/`, made of pairs of 36 such pieces, were called both ways: the same
   status, route, parameters and query each time, and no route outside `/transcode/`. The URL parser drops a tab, a line feed and
   a carriage return, turns `\` into `/`, and drops what follows `#`. What it leaves encoded the router does not resolve: `%2F` and
   an encoded dot after it become part of a parameter's value, `%252e` becomes the text `%2e`, `;` stays in the name, and an
   escape that is not valid is answered 400. So an address that starts with `/transcode/` reaches a route under it or none.
3. **The early check reads the path alone**, so a path that ends in a space or a control character can be refused there and
   not with its query. The check that decides reads both.
4. **Headers.** Every character from 0 to 299 inside a value, at its ends and inside a name, both ways. With `Headers` alone 58 cases
   differ: the control characters but NUL, tab, line feed and carriage return, and 127, are refused only when `fetch` sends. With
   `validateHeaderValue` 0 differ. A refused header is a `TypeError`, answered 502 as before, and neither way calls the server.

What still differs, with the reason it may:

| difference | over a connection | in process | why it stays |
|---|---|---|---|
| headers the call adds | `accept`, `accept-language`, `accept-encoding`, `user-agent: node`, `connection`; `sec-fetch-mode: cors` also over the page's own; `pragma` and `cache-control` beside a conditional header | `user-agent: lightMyRequest` | they are `fetch`'s own, not the page's. Nothing in `server.js`, `routes/transcode/`, `services/server/` and `utils/` reads one of them (search of 2026-12-30) |
| `Set-Cookie` of a request, in two spellings | both values | the last | it is an answer's header; no route reads it in a request |
| request line and headers longer than Node's parser takes (16 KiB) | 431 | answered by the route | the limit is the parser's, and there is none; a request is one message of at most 262 144 bytes (`MAX_MESSAGE_BYTES`) |
| an answer whose `Content-Length` is not its body's | the read waits, or the body is cut at the length | the body as the route gave it | no route under `/transcode/` states a length for a stream; Fastify states the true one for text and buffers |
| an answer with `Content-Encoding` | decoded by `fetch`, the header kept | as the route gave it | no route under `/transcode/` sets it |
| an answer's header value with a character above 127 or a space at its end | the bytes as the parser reads them | the value the route set, trimmed | the headers these routes set are constants in ASCII |
| the text of the error when a body breaks | `terminated` | `response destroyed before completion` | the page gets one `http.cancel` either way |

The same in both, measured: 204, 205 and 304 give no body; 302 is not followed; 416 with its body; an empty body; two `Set-Cookie` of
an answer stay two values, another repeated header is joined with `, `; an informational answer (103) is not seen; a parameter
longer than the router takes is 414. A `HEAD` and every other method keep the connection.

### The body

What is held while the first read of a fragment of 14 720 457 bytes is kept, as in a send (`arrayBuffers` after two collections,
less the value before the call, one process for each figure):

| way | Node 24.22.3 | Node 24.23.0 | cancelled before the first read | cancelled while a read waits |
|---|---|---|---|---|
| over a connection | 15.0 MB | 14.9 MB | the route's stream is destroyed | the same |
| `Readable.toWeb(stream)` | 29.4 MB: it copies each chunk while the route's own is held | 29.4 MB | the same | the same |
| `ReadableStream.from(stream)` | 14.7 MB | 14.7 MB | **the route's stream stays open**: an iterator that never began has nothing to end | **the cancellation waits** for the route's next bytes |
| `bodyOf(stream)` | 14.7 MB | 14.7 MB | the route's stream is destroyed | the same, at once |

`bodyOf` is chosen: one copy, and a cancellation reaches the route each time. Also measured with it: 225 chunks of 65 536 bytes
arrive in order; a route that can give without end stops after 3 chunks until the next read; 100 bytes and then an error are 100 bytes and a
rejected read; an abort before the first read rejects that read and nothing is uncaught, for which the empty `error` listener is there.

One limit: chunks that lie in the stream together are joined by one read, so a route that gives a second large chunk before
the first is read costs a copy of both. The routes under `/transcode/` give one buffer, or a file read in order.
No copy also means that the bytes must not change while they are sent. They do not: the pieces are read from disk for each answer
and the kept init segment is not written again; shared piece memory is served by `/stream` alone, which keeps the connection.

What a `GET /transcode/*` route and its hooks read of the request and the response, on `origin/main` ec161784
(`routes/transcode/`, `services/server/`, `utils/wait-trace.js`; light-my-request 6.8.4, the locked version):

| read | where | in process |
|---|---|---|
| `req.raw.socket.remoteAddress` and the forwarded id header | `direct-body-room.js`, `preParsing` | `127.0.0.1` and the id, so the hook steps aside as today. The request's stream is not read, which the abort depends on: light-my-request's `destroy` does nothing once the request has been read |
| `req.raw.rawHeaders` | `wait-trace.js`, `singleHeader` | built from the headers given |
| `reply.raw` `finish` and `close`, `writableFinished`, `reply.statusCode` | `wait-trace.js`, `onRequest`; `transcode-session-files.js`, `holdWhileSending`; `variant-file/get.js`, the stored piece | `finish` when the last bytes are taken into the answer's stream; on an abort `close` and no `finish` |
| `req.raw` `aborted` event, `req.raw.aborted` | `transcode-session-files.js`, `serveSessionFile` and `waitForRequestedFile` | never set: the cancellation is seen by `reply.raw` `close` and `reply.raw.destroyed`, which both functions also use |
| `reply.raw.writableEnded`, `destroyed` | the same file, `variant-file/get.js` | as over a connection |
| `request.ip` | `wait-trace.js`, `acceptScope`, for `POST /api/playback-plan` alone | not reached |
| `reply.raw`, method `POST` alone | `forwarded-response-log.js` | not reached |
| `request.raw.aborted`, `request.socket.destroyed` | Fastify, `lib/wrap-thenable.js` | both unset after a cancellation, so a handler that then returns nothing has Fastify end the destroyed response with an empty 200 that reaches nobody |

`isRequestOpen`, `onRequestCancelled`, the body room of a relayed body and the handling of the trace headers belong to the
handler and go by the request's id, which the route reads from the same header; none reads the HTTP request.

One difference in the wait trace, derived from the source and not measured: a fragment cancelled while its frames are sent
has already ended its HTTP response, so its `http-end` says `finished`, not `closed`, and `end` (`wait-trace.js`) does not
detach its demand. It is diagnostics only; the viewer's assignments go by `onRequestCancelled`.

## 7. Seen in the field

`[net-debug] sent /transcode/…` with `connBytes=n/a` and `read=[reads=2 … turns=0 …]`.

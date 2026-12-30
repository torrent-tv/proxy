# Tasks: fragment-answer-in-process (torrent-tv/meta#591)

Branch `perf/ttv-591-fragments-in-process`. Commit 1 of 3; `relayed-path-as-resolved` is on `main`. Commit header
`perf(transport): send made fragments without the local connection #ttv-591`.

## Pass/fail command

`npm test`, in CI on the pull request. Locally, under `timeout`:

```
npx biome lint . && node --require ./test/no-torrent/support/refuse-torrent.cjs --test \
  test/no-torrent/fragment-answer-in-process.test.js test/no-torrent/fragment-read-parts.test.js \
  test/no-torrent/data-channel-loopback.test.js test/no-torrent/data-channel-send-queue.test.js \
  test/no-torrent/data-channel-viewer-lifecycle.test.js test/no-torrent/loopback-forward.test.js \
  test/no-torrent/loopback-forward-source.test.js test/no-torrent/data-channel-body-room.test.js \
  test/no-torrent/contract-messages-data-channel.test.js test/no-torrent/send-chunk-bytes.test.js \
  test/no-torrent/data-channel-frame.test.js test/no-torrent/data-channel-tunnel-unseen.test.js \
  test/no-torrent/transport-log-levels.test.js test/no-torrent/viewing-advice.test.js \
  test/no-torrent/wedge-certainty.test.js test/no-torrent/cue-push-carries-what-the-walk-found.test.js
```

## Acceptance criteria

No torrent in any test. New file `fragment-answer-in-process.test.js`: the real handler, a fake channel (`QueueingChannel` of
`data-channel-send-queue.test.js`), a small real Fastify whose `inject` is the port and which also listens, to count connections.
It carries the proxy's own request hooks (`installDirectBodyRoom`, `SourceWaitTrace.install`, `installForwardedResponseLog`).

| id | criterion | check |
|---|---|---|
| AC-1 | `GET /transcode/…` opens no connection and gives the same status, body and headers (less `keep-alive`) as over one; the route sees the request id, the host and `127.0.0.1`, also when the page's headers name `Host` or `X-Ttv-Forwarded-Request-Id`. | test |
| AC-2 | `/stream`, `/api/*`, `/health`, a `POST` or `HEAD` under `/transcode/` and a `GET` with a body do not use the in-process call; without `callInProcess` everything uses a connection. | test |
| AC-3 | The path refusal comes before the in-process call. | test: `callInProcess` is not called |
| AC-4 | Cancelled before, while held, and in the body; body cancelled after a failed send: the route's response closes, its stream is destroyed, no further frame, no uncaught error. A held route that returns nothing after the close sends nothing. | test, one case each |
| AC-5 | The route's stream breaks after some bytes: one `http.cancel`, no last frame. A route that throws: 500. A closed server: 502. | test |
| AC-6 | A body read in one piece of 14 720 457 bytes is 225 messages of at most 65 536 bytes, equal to the body; one message per emptying of the queue; cancelled between two of them, none follows. | test, queueing channel |
| AC-7 | **Red before the fix**: a made fragment of 14 720 457 bytes, read with the real thread time, has `turns=0` and `connBytes=n/a`. Over a connection the body is more than one window, so `turns` is above 0. | test: the `sent` line |
| AC-8 | 204 has no body: the last frame follows the status. | test |
| AC-10 | The way and the address come from the resolved request: a path that resolves outside `/transcode/` is not called in process, and the route gets the address the URL parser gives, the same either way. | test |
| AC-11 | A header HTTP does not allow is answered 502 and calls the server in neither way; two spellings of one name are joined in both. | test |
| AC-12 | The body of an in-process answer is the route's own memory; a cancellation before the first read and while a read waits destroys the route's stream; the route is not read ahead. | test |
| AC-13 | An answer is the same in both ways: 204, 205 and 304 have no body, 302 is not followed, a repeated header keeps its values. | test |
| AC-9 | On the Home Assistant host all `/transcode/` sends have `connBytes=n/a`, and none is slow by the read. | the host run |

## Test plan

### Scope and risk

| file | covered by |
|---|---|
| `services/transport/loopback-forward.js` | `fragment-answer-in-process.test.js`; unchanged behaviour: `loopback-forward`, `loopback-forward-source`, `fragment-read-parts` |
| `services/transport/data-channel-handler.js` | `fragment-answer-in-process.test.js`; unchanged behaviour: `data-channel-loopback`, `data-channel-send-queue`, `data-channel-viewer-lifecycle`, `fragment-read-parts` |
| `bin/cli.js` | one source check in `fragment-answer-in-process.test.js`: it is the only check of the wiring before the host run |

Out of scope: `bodySender` (not changed,
`send-chunk-bytes.test.js`), the routes, `SegmentServing`, the docs and the changeset, torrent startup (nothing here starts a
client).

Depth: every relayed answer passes these two files, so the choice of the way, cancellation, failure and the message size
are high risk: each case below. The `sent` line is low risk: one made fragment and one answer over a connection.

### Levels and commands

`node --require ./test/no-torrent/support/refuse-torrent.cjs --test test/no-torrent/fragment-answer-in-process.test.js`; together, the pass/fail command above; exit:
`npm test`.

| AC | level |
|---|---|
| AC-1, AC-2, AC-4, AC-5, AC-7, AC-8, AC-10 to AC-13 | integration: the real handler, a fake channel, a real Fastify with `helmet`, `cors`, the proxy's own request hooks (`SourceWaitTrace.install`, `installForwardedResponseLog`, `installDirectBodyRoom`) and fake routes, listening on 127.0.0.1 so that connections are counted |
| AC-1 (wiring) | source text of the command line's call of `createDataChannelHandler` |
| AC-2 (a `GET` with a body), AC-3, AC-4 (before the call) | integration, `forwardToLoopback` with the same server |
| AC-6 | unit of the send loop: the real handler, a fake `fetch` that gives the pieces, a fake channel that holds its queue |
| AC-9 | end to end, the host run below |

### Cases

| AC | cases |
|---|---|
| AC-1 | request id, host, caller's address, query; `Host` and `X-Ttv-Forwarded-Request-Id` from the page, each beside the same name as the proxy writes it; status 206, headers (less `keep-alive` and `date`, which is the clock's) and a 200 000 byte body against the same request over a connection; the page's headers about a connection or framing (`Connection` and a name it lists, `Proxy-Connection`, `Keep-Alive`, `TE`, `Transfer-Encoding`, `Upgrade`, `Content-Length`, `Trailer`, `Expect`) do not reach the route, `Range` does; no headers given; no `?` for an empty query; the command line's call hands the whole request to `started.app.inject` |
| AC-2 | `GET /stream`, `/api/sources`, `/health`, `/healthz`, `POST` and `HEAD` under `/transcode/`, a `GET` with a body; no `callInProcess` at all |
| AC-3 | a refused path under `/transcode/` |
| AC-4 | cancelled before the call, while held, a held route that returns nothing after the close, while the body waits in the queue; the body cancelled after a failed frame send and after a failed status send |
| AC-5 | the stream breaks after 100 bytes; the route throws; the server is closed |
| AC-6 | 14 720 457 bytes in one piece; 65 536 (one message); 65 537 (two); pieces of 100 000, 10 and 65 536; cancelled between two messages of one piece; the `sent` line of three messages over a queue that is waited for: `chunks`, the highest `maxBuffered`, the sums `chanMs`, `drainMs`, `drainTurns` (a clock the test moves) |
| AC-7 | a made fragment in process; the same over a connection; an in-process answer asked with `onConnection` leaves no watch for its request id |
| AC-8 | 204 and 304: the frames, and the forwarder's `body` is `null` |
| AC-10 | a path whose text begins with `/transcode/` and that resolves to `/api/…`, to `/stream` and to `/health`: a connection, no in-process call; one that resolves to a route outside the set: refused, neither way; one that leaves `/transcode/` and comes back to it: in process, at the resolved address. Both ways give the route the same `url`, `params` and `query` for: an encoded dot segment inside `/transcode/`, `\`, a tab, a line feed, `%2F`, `%252e`, `;`, a space at the end with and without a query, `#` in the path and in the query, a tab and a quote in the query, a letter outside ASCII; an escape that is not valid is 400 in both. The options of the in-process call hold the resolved `url` |
| AC-11 | for a `GET` under `/transcode/` and for `/api/sources`, each: a name with a space, an empty name, a value with a line feed inside, with character 1, with character 127, with a character above 255: 502, no connection, no in-process call. A tab inside a value and characters 128 to 255 arrive unchanged; white space around a value is gone; `Range` and `range` are joined with `, `; each compared with the same request over a connection |
| AC-12 | the first read of a one-buffer answer has the `buffer` and `byteOffset` of the route's buffer (this decides; no memory figure in a test); cancelled before the first read; cancelled while a read waits, the cancellation settles and the read ends; a signal aborted between the answer and the first read: the read rejects, no uncaught error; a route that can give without end makes no more chunks while nothing is read; several chunks in order; an empty body; an error after 100 bytes (AC-5) and before the first byte (500) |
| AC-13 | 204, 205, 304, 302 with `location`, 416 with a body, two `Set-Cookie` values, a repeated other header: status, headers and body against the same request over a connection |

The spec scenarios are each in this table: `loopback-forward` in AC-1, AC-2, AC-4, AC-5, AC-6 and AC-10 to AC-12; `fragment-read-timing` in
AC-7 (a made fragment) and AC-2 (the `sent` lines of `/stream` and `/api/`).

Each test of AC-2 and AC-3 and the test of a cancellation before the call also makes one `GET` under `/transcode/` that
must use the in-process call. What those tests check holds today only because no in-process call exists; the second request
makes them fail until it is wired.

Not covered, with the reason: the text of the error of a broken stream (it is the library's); the differences that stay
(`design.md`, section 6, "What still differs"): no route under `/transcode/` meets them.

Unmarked, because they hold before the change and must hold after it: a `GET` under `/transcode/` without `callInProcess`
uses a connection; a piece of exactly 64 KiB is one message; the fragment over a connection takes turns of the event loop
and states the bytes carried.

No existing test is changed.

### Red before the code

At the test commit every `todo` test fails: the request crosses a connection (or the in-process call is never used), a body
read in one piece is one message of its whole size, the made fragment has `turns` above 0 and `connBytes=0`, and the command
line passes no `callInProcess`. The tests of a `GET` with a body and of a refused path fail at their second request, which
the in-process call never receives.

### Red before the code of AC-10 to AC-13

The same command. Each `todo` test of these AC fails: a path that resolves outside `/transcode/` is called in process;
the in-process call is asked for the address as the page wrote it; a refused header, white space around a value and a
name in two spellings reach the route as written; the first read gives a copy; the route's stream is read before the body
is; a 205 has a body; a repeated header of an answer is one value without the space, two `Set-Cookie` are one.

Unmarked, because they hold before the change: a path refused after resolving; `%2F`, `%252e`, `;` and an invalid
escape; the refusals on `/api/sources`; a tab and the characters 128 to 255; the cancellations before the first read,
while a read waits and between the answer and the first read; a route that can give without end; several chunks, an empty
body, a break before the first byte; 204, 304, 302 and 416. The cases of AC-13 compare the forwarder's answer both ways.

## Tasks

1. [x] Test writer: AC-1 to AC-8, `{ todo: 'fragment-answer-in-process/<AC id>' }`, each shown red for its reason; the test plan is added here.
2. [x] Implementer: `design.md`, section 5, in order; the changeset; archive.
   Text this change makes wrong, changed in the same commit: `AGENTS.md` (over loopback), `README.md`
   ("DataChannelHandler"), `docs/component-architecture.md` (server, item 2), `docs/layout.md` (`services/transport/`),
   `docs/logs.md` (`connBytes`, `readMs`), `docs/first-frame-wait-model.md` (3.4, row "P12 + transfer"), the file comments
   of `data-channel-handler.js` and `loopback-forward.js`, the comments of `bodySender` and `sendChunkBytes`. The standing
   spec `fragment-read-timing` is changed by the delta.
3. [x] Reviewer, round 1.
4. [x] Test writer: AC-10 to AC-13 in `fragment-answer-in-process.test.js`, marked `todo` as in task 1. Red on the code before task 5, by the
   design: the paths that resolve outside `/transcode/`, the refused headers and the joined spellings of the in-process call, the
   buffer's identity, 205. The other cases hold already and are not marked. `loopback-forward.test.js` and
   `loopback-forward-framing.test.js` stay as they are and pass.
5. [x] Implementer, `services/transport/loopback-forward.js`; the code is written out in `design.md`, section 5, item 1:
   1. Import `validateHeaderValue` from `node:http`; remove the import of `Readable`.
   2. Add `resolveAddress(path, query)`; `isValidRequestPath(path)` returns `resolveAddress(path) !== null`. The comment of the
      allowlist check says that the way is chosen on the address and that both ways are given it.
   3. Add `headersOfCall({ port, requestId, headers })` over `endToEndHeaders`, which stays.
   4. Add `NULL_BODY_STATUSES` and `bodyOf(stream)`.
   5. `answerInProcess({ address, headers, signal, callInProcess })` as written; the comment about two spellings goes.
   6. `forwardToLoopback`: `const address = resolveAddress(path, query)`, refusal on `null`; `const sent = headersOfCall(…)`; the condition reads
      `address.startsWith("/transcode/")`; `fetch` gets `` `http://127.0.0.1:${port}${address}` `` and `headers: sent`. Nothing after the first line
      reads `path` or `query`.
   7. The file comment: a request is resolved and its headers checked once, before the way is chosen.
6. [x] Implementer, `services/transport/data-channel-handler.js`, the comment of `ttfbMs` in `forwardRequest`: "time from body-read start to the
   first chunk with data", without "(loopback)": the bytes may come from the in-process call.
7. [x] The commits of tasks 4 to 6 are folded into the commit of this change before the push.
8. [ ] Reviewer, round 2.
9. [ ] Release, then the host run.

## Host run, for the four changes together (criterion 5 of the issue)

Steps, film, page and records are those of run 1: `openspec/changes/archive/2026-12-26-fragment-read-parts/tasks.md`, "Host run",
1 to 7. No profile: run 2 had a profiler thread of 0.13 core.

**What decides is the turns, not the time.** Between runs 1 and 2, before the fix:

| over all video sends of a run | run 1 | run 2 | standard deviation of the logarithm |
|---|---|---|---|
| read turns per MB, all sends | 3.5 | 2.9 | 0.12 |
| read turns per MB, slow sends on a used connection | 7.30 | 7.44 | 0.01 |
| (`readMs` + `drainMs`) per MB | 413 | 560 | 0.21 |
| `sendMs` per MB | 485 | 636 | 0.19 |
| `fetchMs` per MB | 184 | 300 | 0.35 |

1. Runs: two after the release; runs 1 and 2 are the two before. One decides the turns: 8 of the 15 second sends were slow
   before, so six second sends of which none is slow have a chance of 1 % without a fix ((7/15)^6, if the sends are independent,
   an **assumption**). The second run gives the times the same number of runs on both sides.
2. The times cannot be decided by so few runs: with a spread of 0.19 and the predicted fall of 0.18 to 0.32, about 6 to 19 runs on
   each side would be needed (two-sided 5 %, 80 %). They are reported with every send, as criterion 5 asks, and without a claim beyond
   their spread.
3. **Comparable load**, over the `host-load` lines from the seek back to the end; the ranges are those of runs 1 and 2: `system`
   97 to 99 %, `free-cores` 0.02 to 0.13, two encoders running on most lines. A run whose medians are outside is recorded and repeated once.
   `loop p99` is a result, not a condition: the fix may lower it.

| reading of the after runs | answer |
|---|---|
| every `/transcode/` send has `connBytes=n/a`, no send has 6.95 read turns per MB or more (the lowest slow send before) | the cause is removed |
| one has | it is not; the line and its neighbours are read |
| (`drainMs` + `chanMs`) per MB is above the slow sends' `sendMs` per MB before (616, 1009) | the wait moved into the queue: section 3 of the design is wrong |

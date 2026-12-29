# Design: a request body is taken by free memory

Issue torrent-tv/meta#588, criterion 8. Code references are to commit `546cdb7b`;
"handler" is `services/transport/data-channel-handler.js`. Fastify 5.12.10.

## How a body enters today

| Way in | Who holds the bytes, in order | Limit today |
|---|---|---|
| data channel | one copy of each frame in `partials` (handler:1119); joined by `Buffer.concat` (:1131); sent by `forwardToLoopback`; then as the next row | 32 MiB, by the stated `bodyBytes` (:1083) and again in `loopback-forward.js:93` |
| HTTP server, for the forwarded request or a direct one | Fastify's `rawBody`: the chunks, one joined buffer, one string, the parsed object; the route | 256 MiB, by `content-length`, then by the bytes received (`server.js:164`) |

A direct request can reach the server when it is bound to an address of the network
(`--host 0.0.0.0`, both images). The page never sends one: `ProxyTransport.fromHttp`
has no caller in the server repository. `ffmpeg`, `ffprobe` and the images' health
check send only `GET`.

What already ends a body on a channel stays as it is: more bytes than stated, or
the last frame before all stated bytes, is `400` (:1124); a body not complete 60 s
after its request is `408` (`PARTIAL_REQUEST_TTL_MS`). So a promise made for the
stated length is never exceeded by the received one.

## Measurements

Node 24.23.0 on this Mac, 2026-12-29, with no torrent client: the real registration
over loopback HTTP and the main thread's parses and lists in one process, the torrent
thread's parse and objects in another, each after five small torrents so that start-up
is not counted. A number is the median growth of the process's highest resident memory.
The two threads are added: nothing shows that the first is given back before the second
is taken. The received frames and the loopback copy are inside, so neither is added again.

What a body needs, `BODY_POINTS`. The first is the largest of 574 real `.torrent` files,
the others are built one-film torrents:

| Body, bytes | Torrent, bytes | Runs | Main thread | Torrent thread | Together | For a byte |
|---|---|---|---|---|---|---|
| 925 204 | 693 874 | 11 | 69 402 812 | 70 184 784 | 139 587 596 | 150.9 |
| 2 097 064 | 1 572 769 | 11 | 102 310 240 | 129 183 688 | 231 493 928 | 110.4 |
| 5 592 316 | 4 194 209 | 11 | 165 459 828 | 245 919 592 | 411 379 420 | 73.6 |
| 11 184 716 | 8 388 509 | 11 | 304 991 596 | 385 380 296 | 690 371 892 | 61.7 |
| 16 777 120 | 12 582 811 | 11 | 381 444 632 | 530 657 200 | 912 101 832 | 54.4 |
| 32 156 240 | 24 117 151 | 11 | 483 478 488 | 779 857 792 | 1 263 336 280 | 39.3 |

What a list of files needs besides, `FILE_POINTS`: the same sum less the need of the
body. The first two are the real torrents with the most files, both of images; the
others are built in their shape, which at 10 786 files gave 490 MB against 488 of the
real one:

| Files | Runs | Together, bytes | Less the body | For a file |
|---|---|---|---|---|
| 5 686 | 11 | 275 775 340 | 217 140 958 | 38 189 |
| 10 786 | 11 | 488 437 536 | 380 736 485 | 35 299 |
| 30 000 | 11 | 956 314 276 | 746 016 857 | 24 867 |
| 100 000 | 9 | 1 629 014 028 | 1 195 959 361 | 11 960 |
| 300 000 | 4 | 2 913 297 188 | 1 972 654 759 | 6 576 |

Both are read the same way, `needOf(points, x)`: below the first point its ratio;
between two points the straight line; above the last its ratio. The last ratio is above
the slope of the last line in both, so past the measured range the need is overstated,
not understated. Seven torrents of other shapes, one run each, against the two needs
added: names in order, 11 021 to 101 813 files, 349 to 1282 MB needed and 480 to 1614
foreseen; the shortest entries, 87 381 files, 1061 and 1382; long names, 514 and 913; as
many hashes as names, 748 and 1193; names in order, 306 413 files, 2995 and 2927, the only one foreseen
too low, by 2 %.

| Free memory | Largest body taken | Its torrent file |
|---|---|---|
| 133.2 MiB | 925 204 bytes | the largest real one |
| 1024 MiB | 23.9 MB | 17.9 MB |
| 2315 MiB, the least in the field log since 2.108.70 | 61.8 MB | 46.3 MB |
| 3172 MiB, the least of the run of 2026-12-29 | 84.7 MB | 63.5 MB |

The last two are past the last point. The real torrent with 10 786 files needs 466 MiB.

## 1. `BodyRoom`

New `services/transport/body-room.js`, one object for the process. It owns one fact:
what the requests in progress were promised. It keeps no copy of the free memory.

```js
/** How long the whole body of a request may take to arrive. */
export const PARTIAL_REQUEST_TTL_MS = 60_000;          // moved from the handler
const BODY_POINTS = [[925_204, 139_587_596], ...];     // the first table, with its source named
const FILE_POINTS = [[5_686, 217_140_958], ...];       // the second
export function needOf(points, x)                      // "Measurements"
export const bodyNeed = (bytes) => Math.ceil(needOf(BODY_POINTS, bytes));
export const filesNeed = (files) => Math.ceil(needOf(FILE_POINTS, files));

export class BodyRoom {
  /** How long a body may take to arrive, for the HTTP server's own check. */
  arrivalMs = PARTIAL_REQUEST_TTL_MS;
  #promises = new Set();
  constructor({ freeBytes, logger })
  /**
   * @param {number} bodyBytes  the stated length
   * @param {string} what       who asks, for the log, already escaped
   * @returns {(() => void) | null} gives the promise back; null when there is no room
   */
  take(bodyBytes, what)
  /** The same for the files a received torrent lists (section 6). */
  takeFiles(files, sourceBytes)
}
```

`take`:

1. `bodyBytes <= MAX_DC_MESSAGE_BYTES`: return a function that does nothing. No
   reading, no line.
2. `need = bodyNeed(bodyBytes)`; `free = freeBytes()`;
   `promised` = the sum of the needs in `#promises`.
3. `need <= free - promised`: keep a new object `{ need }`, write the `taken` line,
   return a function that removes it and writes the `ended` line. A second call does
   nothing.
4. Otherwise write the `refused` line as a warning and return `null`.

Steps 2 to 4 are one private method, which `takeFiles` uses too.

A promise stays whole until its request ends. While the bytes arrive they are also
missing from the free reading, so they count twice: at most one part in 39. Once
the body is being read, free memory falls by what it takes and the promise still
stands; another large body can then be refused for the milliseconds until the
answer. Both err towards a refusal and need no counting of frames.

### Why one message is always taken

`MAX_DC_MESSAGE_BYTES` (262 144, `webrtc-manager.js`, exported for this) is what the
proxy advertises as `a=max-message-size`: the channel hands a message of that length
to the process whole, before any code of ours sees it. A check of a body no longer
than that would guard nothing that is not already held.

It keeps the ordinary requests out of the rule. Since 2.108.70 the longest bodies in
the field log were: viewer report 59 960 bytes, browser log 20 331, seek 106. The
page sends at most 65 536 bytes of log in one body. Without this step a reading of 0
(the memory limit of a container reached, `machine-memory.js` `roomAt`) or one large
body in progress would refuse a seek. 546 of the 574 real torrent files are also
short enough.

### Log

```
[body] <what>: 904 KiB stated, needs 134 MiB; 3172 MiB free, 0 MiB promised to 0 other(s): taken
[body] <what>: 904 KiB stated, needs 134 MiB; 120 MiB free, 0 MiB promised to 0 other(s): refused
[body] <what>: ended, 3172 MiB free when taken, 3150 MiB now
[body] files of a torrent of 697 KiB: 10786 listed, needs 364 MiB; 300 MiB free, 0 MiB promised to 0 other(s): refused
```

A size in KiB is rounded to the nearest. The need and what is promised are rounded up and the free memory down, so a line never
contradicts its verdict. The size of a torrent is the length of its text as sent (base64),
the number the room was asked with. `<what>` is `Session <8 characters>: POST /api/sources` for a channel and
`direct POST /api/sources` otherwise; the path has no query; both parts go through
`escapeLogLine`.

## 2. The data channel

`startRequest`, in the place of the 32 MiB check, after the path check:

```js
if (bodyBytes === 0) { run(request, null, null); return; }
const giveBack = bodyRoom.take(bodyBytes, `Session ${escapeLogLine(tag)}: ${escapeLogLine(method)} ${escapeLogLine(path)}`);
if (!giveBack) { sendProblem(channel, requestId, 409, "This proxy has no memory for this request now.", NO_MEMORY); return; }
```

`NO_MEMORY = { outcome: "no-capacity", reason: "memory", figures: null }`. `sendProblem`
gets a fifth argument, extension members that it spreads into the problem body
(RFC 9457, section 3.2), so the page reads the same three fields as in the other
`no-capacity` answers. No figure of the proxy is in it.

`giveBack` is kept in the `partials` entry. Every end of a request:

| End | Where it is given back |
|---|---|
| the page cancels while the body arrives; more or fewer bytes than stated | `dropPartial` |
| not complete within `PARTIAL_REQUEST_TTL_MS`, also when the connection died without `onClosed` | the timer |
| the channel closes while the body arrives | `onClosed`, in its loop over `partials` |
| the body is complete | passes to `handleRequest`, whose `finally` calls `giveBack?.()` |
| answered; the local server cannot be reached; the page cancels; the channel closes; joining or sending throws | the same `finally` |

For the last two rows the body is joined inside the `try` of `handleRequest`:
`run(request, chunks, giveBack)` passes the chunks, and the last-frame branch removes
the entry without calling `dropPartial`. Write one helper `takePartial(requestId)`
that clears the timer, deletes the entry and returns it; `dropPartial` is
`takePartial(requestId)?.giveBack()`; the timer uses it too.

`bodyRoom` is a required option of `createDataChannelHandler`, without a default: a
default that lets everything pass would hide a missing wire.

`loopback-forward.js` loses `MAX_REQUEST_BODY_BYTES`, its check and the words about it
in the file header. The path rule stays.

## 3. A direct request

New `services/server/direct-body-room.js`, `installDirectBodyRoom(app, { bodyRoom })`,
one `onRequest` hook, installed in `server.js` after `installForwardedResponseLog`
(so after CORS, whose headers the refusal then has):

1. Return for a forwarded request: `isLoopbackAddress(req.raw.socket.remoteAddress)`
   and a header `x-ttv-forwarded-request-id`. The channel has already asked for it.
2. A `transfer-encoding` header: `411`, `connection: close`,
   `{ error: "The length of the body must be stated." }`.
3. `content-length` absent or 0: return.
4. `bodyRoom.take(length, ...)`. For `null`: `connection: close` and
   `replyNoCapacity(reply, { reason: "memory" })`.
5. `reply.raw.once("close", ...)` gives the promise back and clears the timer of
   step 6. `close` comes once after an answer and after a broken connection. When
   `reply.raw.destroyed` is already true, give it back at once and return.
6. A timer of `bodyRoom.arrivalMs`, `unref`ed: when `req.raw.complete` is false,
   `req.raw.destroy()`. Fastify's `requestTimeout` is 0, so without it a body that
   never ends would keep its promise.

Checked with Fastify 5.12.10 on loopback: the answer of step 4 reaches a client that
has sent one byte of 50 000 000; `close` came in each case (answered, refused,
destroyed by the timer, client gone in the middle of the body); more bytes than
stated never reach the route.

`isLoopbackAddress` is `utils/loopback-address.js`: the list that
`routes/encode-input/get.js:8` has inline moves there and both use it.

## 4. Fastify's limit

`bodyLimit: constants.MAX_STRING_LENGTH` of `node:buffer`, 536 870 888. Fastify needs a
number, and its default is 1 MiB. `rawBody` makes the body one string inside the
`end` event; above that length `toString` throws `ERR_STRING_TOO_LONG` (measured: the
length itself decodes, one byte more throws), outside any `try` of Fastify, and the
request would never be answered. It is the platform's limit, not a chosen one, and the
only size that refuses: with more than 19.6 GiB free (the need of 536 870 888 bytes) the
memory rule would take a longer body, and Fastify answers it `413`. Below that the
memory rule refuses first.

256 MiB also bounded every other `POST` route. They are now judged by the same rule.

## 5. Wiring

`bin/cli.js` makes `new BodyRoom({ freeBytes: availableMemoryBytes, logger })` before
`startProxyServer` and hands the same object to it (`bodyRoom`) and to
`createDataChannelHandler`. `server.js` hands it on to `createSourceRegistry(200, {
bodyRoom })` and to the hook. No import rule of `biome.json` changes: the transport is
handed the reading, as `health-collector.js` is.

## 6. The files a torrent lists

How many files a torrent has is not known from its length, and each costs memory in the
lists made of it. It is known when the bytes are here, before `parseTorrent` builds
anything.

**The one place.** Every registration, over a channel or direct, is `POST /api/sources`
and goes through `sourceRegistry.upsert`, which calls `deriveSourceKey`. That function
gets a third argument, `{ admitFiles }`; `upsert` alone passes it. For a `.torrent` it
decodes the base64 as today, counts, calls `admitFiles(files)`, then parses. The later
calls, for a source already registered, do not pass it. A magnet comes the same way and
lists no file, so nothing is asked.

**The count.** New `utils/listed-files.js`, `countListedFiles(bytes)`: one pass over the
tokens of the bencoded text (BEP 3) that builds nothing but the stack of open containers.
A string is stepped over by its stated length, so bytes inside a name or a hash are never
read as an entry. It counts the dictionaries and lists directly in the list `files` of the
top dictionary's `info`, by keeping whether a key or a value comes next; `files` elsewhere
and a `file tree` do not count. It ends with the top container, as `bencode` does. An
unknown byte, a length without digits or past the end, or a missing end throws, and
`deriveSourceKey` reports that as it reports a torrent that cannot be parsed. What
it lets through the parse still judges; it refuses a length with a sign or a point, which
BEP 3 does not have. The key `__proto__` throws too: the parser would find entries under
it that the count does not see, and no real torrent has it.

Prototype over the 574 real files, read as data: the count equals `info.files.length` in
all 574, none throws. Median of 15 runs: 0.035 ms for the largest file, 0.84 ms for
10 786 files, 8.4 ms for 100 000.

**The room.** `takeFiles(files, sourceBytes)`: a torrent that lists no files (`files` is 0)
is taken without a reading and without a line, whatever is promised: its body has been
judged. When `bodyNeed(sourceBytes) +
filesNeed(files)` is at most `bodyNeed(MAX_DC_MESSAGE_BYTES)`, 38 MiB, it is taken without
a reading: such a torrent needs no more than a body that is always taken. That is every
torrent of up to about 1000 files and little else. Otherwise `filesNeed(files)` is judged
as in section 1, beside the promise the body still has.

**Refused.** `upsert` throws an error with the code `NO_MEMORY`, registers nothing, and
`routes/api/sources/post.js` answers `replyNoCapacity(reply, { reason: "memory" })`, before
its `source refused` line: the `[body]` line has said it. Over a channel this reaches the
page as the local server's answer, `409` with the same three fields.

**Given back** by `upsert`, in a `finally` around the key and the entry of the registry,
so also when the parse fails.

```js
let giveBack = null;
try {
  const sourceKey = await deriveSourceKey(sourceType, source, { admitFiles: (files) => {
    giveBack = bodyRoom.takeFiles(files, source.length);
    if (!giveBack) throw Object.assign(new Error("No memory for the files of this torrent."), { code: "NO_MEMORY" });
  } });
  // ... as today
} finally { giveBack?.(); }
```

`admitFiles` is called outside the `try` that rewrites parse errors, so its error keeps
its code.

## What was considered

- One ratio for every body, that of the largest real torrent: at 32 MB it is four times
  what was measured.
- Counting `6:length` or every dictionary: a name can hold the first, and a `file tree`
  adds to the second.

- The machine budget's allowance instead of the free reading: it is what the stores
  may still take and can be 0 in normal playback.
- A formula with a constant part: a bare process grows by about 40 MB on each thread
  even for the smallest torrents measured. In a running proxy that is memory the
  young generation often has already (124 MiB in a field line of 2026-12-29), so below
  the first point the ratio is kept.
- A share of free memory, or a reserve: a chosen number.
- Counting received frames off the promise: section 1.

## Limits

- After the answer the promise ends, and what the torrent goes on to use is seen
  only as it leaves the free memory.
- The 60 s for a whole body stay, so a slow link bounds what can arrive.
- Where neither `/proc` nor a container limit can be read, the reading is
  `os.freemem()`, as for the other users of `machine-memory.js`.

## Files

| File | Change | Lines |
|---|---|---|
| `services/transport/body-room.js` (new) | section 1 | 100 |
| `services/transport/webrtc-manager.js` | `export` before `MAX_DC_MESSAGE_BYTES` | 1 |
| `services/transport/data-channel-handler.js` | section 2; the option in the typedef; the comments of `startRequest` and `handleRequest` that name the size | 40 |
| `services/transport/loopback-forward.js` | the cap goes | -8 |
| `services/server/direct-body-room.js` (new) | section 3 | 45 |
| `utils/loopback-address.js` (new), `routes/encode-input/get.js` | the shared list | 10 |
| `utils/listed-files.js` (new) | section 6, the count | 55 |
| `utils/torrent-source-key.js`, `store/source-registry.js`, `routes/api/sources/post.js` | section 6 | 30 |
| `server.js` | option `bodyRoom` with its typedef line, the hook, the registry's port, `bodyLimit` and its comment | 9 |
| `bin/cli.js` | section 5 | 5 |
| `README.md:97`, `docs/layout.md` (transport, server, `server.js`), `docs/logs.md` (new section "Request body lines"), `docs/browser-proxy-contract.md` (row `POST /api/sources`: `409` `no-capacity`, `reason: "memory"`, for the body or for the files listed) | the rule in words | 25 |
| `openspec/changes/chunked-request-bodies/` (`proposal.md:25`, `design.md:40` and `:48`, `tasks.md:12`, its spec's "per-body byte cap" and `413`) | the cap named there becomes "the memory rule of `request-body-room`" | 8 |
| `.changeset/` | patch: "A torrent file of any size is accepted when the proxy has the free memory for it." | 5 |

## Tests

`node:test`, `test/no-torrent/`. Nothing starts a torrent: fakes at each boundary, a
stand-in local server, or a bare Fastify with one route. No test allocates a large
body: the size is only stated, and a test that sends the body uses 262 145 bytes, the
shortest judged one (need 39 550 403 bytes). `freeBytes` is always a function of the
test.

`body-room.test.js`:
1. 1 MiB stated: taken with 143 MiB free, refused with 142 MiB; the exact edge, need
   equal to free, is taken, and one byte less is not.
2. 33 MiB and 300 MiB stated with 64 GiB free are taken: no size refuses.
3. Two bodies that fit alone and not together: the second is refused, and taken after
   the first is given back. Giving back twice frees it once (a third body still counts).
4. 262 144 bytes with 0 free, and while a promise takes everything: taken, `freeBytes`
   not called, no line. 262 145 bytes with 0 free: refused.
   `needOf`: each point gives its own value; half-way between two points, half-way
   between their values; half the first point, half its value; twice the last, twice its
   value; 0 gives 0.
5. The lines of a body and of files, with their numbers, and the levels (`info`, `warn`, `info`).

`data-channel-body-room.test.js` (the fakes of `contract-messages-data-channel.test.js`),
with room for exactly one body of 262 145 bytes. After each end below a second such body
is taken; before it, refused:
6. answered; `fetch` rejects; cancelled between frames; cancelled while running; too
   many bytes; last frame too early; the 60 s passed (mock timers); channel closed
   while the body arrives; channel closed while running.
7. The refusal: one `http.response` 409, `application/problem+json`, `outcome`
   `no-capacity`, `reason` `memory`, `figures` null, no digit in `detail`; no connection
   to the local server; later frames ignored; the id may be used again.
8. While the room is taken, a `seek` of 105 bytes and a viewer report of 59 960 bytes
   reach the local server.

`direct-body-room.test.js` (Fastify on 127.0.0.1 and a raw socket):
9. No room: 409 with the same three fields before the body is sent, `connection: close`;
   with room the route gets the body.
10. `transfer-encoding: chunked`: 411, the route is not run. `GET` without a body passes.
11. Given back after: the answer; the client gone in the middle of the body; a body
    that stops, with `arrivalMs` of the fake room set to 50.
12. A loopback request with `x-ttv-forwarded-request-id` does not ask the room; one
    without it does.
13. `isLoopbackAddress`: the three loopback forms, a network address, `undefined`.

`body-room-wiring.test.js` (source read as text, as the composition tests do):
14. `server.js` sets `bodyLimit` to `constants.MAX_STRING_LENGTH` and installs the hook;
    `bin/cli.js` hands one `BodyRoom` to both; `MAX_REQUEST_BODY_BYTES` is in no file of
    `services/`.

`listed-files.test.js`:
15. The count: two files; a name, and the hashes, that hold the bytes of entries;
    `files` outside `info` and in a nested `info`; a `file tree` beside `files`; a film
    without `files` (0); `files` twice (both, as each is built); bytes after the end.
    Throws for: empty, cut, a sign in a length, a length past the end, no bencode. A
    million nested lists end in an error, not in a full stack. For each accepted text the
    count is `info.files.length` of `parse-torrent`.
16. The registry with a fake room and built torrents of 2 and 5686 files: the numbers it
    asks with; refused: `NO_MEMORY`, nothing registered; given back after a success, after a
    parse that fails and once only; a magnet and a second `deriveSourceKey` ask nothing.
17. `takeFiles`: 300 files with 0 free are taken without a reading; 10 786 with 364 MiB
    free are taken and with 363 refused; beside a body's promise both count.
18. The route: 409 with the three fields over HTTP, and the same through a channel.

Changed tests: every caller of `createSourceRegistry` in the tests gets a room; `loopback-forward.test.js` (the three cap tests and the test of a body of
exactly the cap go, with the import and the header's sentence);
`contract-messages-data-channel.test.js` (`startHandler` passes a room with ample free
memory; the 413 test goes, test 7 replaces it; "is forgotten" uses a room without
memory in the place of `MAX_BODY + 1`); `data-channel-loopback.test.js` (the same option;
its 413 test goes). The other callers of `createDataChannelHandler` send no body and
stay.

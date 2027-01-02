# Logs — where to look

No browser console copy-paste is needed: the page forwards its own log. But it
lands in TWO places depending on the phase of the session — the registry server
and the proxy — see "Browser logs are in TWO places" below before concluding
anything from a half-session.

## Adding a torrent

`torrent-pool: [<infohash8>] added: files=<n> private=<yes|no> trackers=<n>
pieces=<n> held=<n> good=<n> checkMs=<n> addMs=<n>` (one line) is written when a
torrent is ready. `held` pieces were in memory, on disk or in files held whole
and were read and hashed; `good` of them agreed with their hash, so `held` above
`good` says that the others disagreed with their hash or could not be read. `checkMs` includes listing the held
pieces. `addMs` runs from the add to ready; for a link it includes the wait for
the description. `held`, `good` and `checkMs` are `n/a` when the check was
skipped or done by WebTorrent's own path.

A batch of startup verification (`W5`) counts the held pieces only.

## Proxy severity and loop delay

Tunnel, data-channel and WebRTC failures go to the console as warnings or
errors. In container output, these levels use standard error. The companion
proxy log file stores the same message text without a level field.

The `host-load:` line reports delay on the main thread over its own sampling
interval. The torrent thread measures delay over its own reporting interval.
A block is counted in the window in which it ends or is read, also when the
reading itself waited for it.
The `[net-debug] sent` line reports local response timings for reading from
the route, calling the data channel's send method and waiting for its queue.
Transport counters describe acceptance for the whole connection. The browser
log records what the viewer received.

The `[net-debug] sent` line also says where `readMs`, the time in the reads of
the body, went:

- `read=[reads= waited= turns= cpuMs= runqMs= idleMs= restMs=]`: the reads, those
  during which the event loop turned, the turns, the main thread's processor
  time, its time waiting on a run queue, the event loop's idle time, and
  `restMs`, which is `readMs` less the three times. `runqMs=n/a` means the kernel
  does not state it (not Linux, for one); that time is then in `restMs`.
- `drainTurns`: the turns of the event loop while waiting for the channel's
  queue.
- `connBytes`: the bytes the local connection had carried before this answer, 0
  for a new one, `n/a` when the HTTP client did not state it or the answer
  crossed no connection (a `GET` under `/transcode/`, answered in process; its
  `readMs` is near 0).

A `[fragment-file]` line is written for each media fragment that is read whole
before it is answered: the output, the file, `bytes` of the answer, and `lookMs`
with `look=[…]` for the check that the file is there and `readMs` with
`read=[…]` for its read, the parts as above. A piece is read with four requests
of the file system (open, length, read, close), so on a busy thread `turns` near 4
is the least.

The kernel adds processor time to a thread's counter at its ticks, so `cpuMs`
is off by at most `tick x reads`. The stated error is `E = tick x sqrt(reads)`,
two standard deviations, on the assumption that the errors are independent and
have a mean of zero. On the Home Assistant host the tick is 4 ms
(`CONFIG_HZ=250`). `idleMs` and `runqMs` both hold the wait for a processor after
an event, so `restMs` may be negative, down to `-min(idleMs, runqMs)`. A line that
misses this by more than `E` puts the assumption in doubt, and `tick x reads` is
then the error; by more than `tick x reads`, the code or a source is at fault. A `restMs`
above the error is time asleep outside the event loop, inside a callback; up to
`min(idleMs, runqMs)` more of it may be hidden by that wait.

## Where the proxy writes its log, by how it is started

The proxy is deployment-agnostic: the Home Assistant addon is one way to run it,
npm and Docker on Linux, macOS or Windows are others. Where its log goes is
decided by one start parameter, `--log-file <path>`, and nothing else:

- **With `--log-file`**: proxy lines go to the console and are appended to
  the file. The proxy rotates it to `<path>.1` before a line would pass 1 GiB.
  Browser lines go to files in the same directory (see "The files on the proxy"
  below). If either file cannot be rotated, the proxy warns and skips further
  appends to that file until a rotation succeeds. The directory must exist.
- **Without it**: everything goes to the console only, the browser's lines
  included, each prefixed `client <sessionId:8>`. Before torrent-tv/meta#96 the
  browser's lines were dropped in this case. The console is kept by whatever
  started the process, and only as long as that keeps it.

| How it is started | Log | Browser lines | Survives |
|---|---|---|---|
| Home Assistant addon | `/data/proxy.log` (`run.sh` passes `--log-file /data/proxy.log`) | `/data/client-*.log` | restarts and addon updates |
| npm / `npx`, any OS, no `--log-file` | the terminal | the terminal | nothing |
| npm under systemd, no `--log-file` | the unit's journal: `journalctl -u <unit>` | the same journal | restarts, within journald's limits |
| npm with `--log-file`, e.g. `/var/log/torrent-tv-proxy/proxy.log`, `~/Library/Logs/torrent-tv/proxy.log`, `%LOCALAPPDATA%\torrent-tv\proxy.log` | that file | `client-*.log` beside it | restarts and updates |
| Docker, no `--log-file` | `docker logs <container>` | the same | only the container's life: recreating it deletes the log |
| Docker with a volume and `--log-file`, e.g. `-v ttv-proxy-logs:/logs … --log-file /logs/proxy.log` | the file in the volume | `client-*.log` in the volume | recreating the container |

So on any host where the log matters, pass `--log-file` and point it at a
directory that outlives the process — which is what the addon does.

## Repeated lines and their counts

The logger folds a line that repeats verbatim (`utils/logger.js`, `REPEAT_FIRST_MS`, `REPEAT_MAX_MS`): after the first
print it holds the repeats back and says how many on the next print of the same text,
`<line> [said N more time(s) in the last Ts]`. The table of folded lines has `REPEAT_KEYS` entries. The count is also
written when its entry ends without a next print, as a line of the held line's text at its level:
`<line> [said N more time(s) in the last Ts, closed: <reason>]`, before the line that ended it. The reason is
`table full` (a new line met a full table and dropped the oldest entry), `not said again` (the entry's last print is
older than `REPEAT_MAX_MS`; found when the next line of any text is written) or `shutdown` (`closeRepeatCounts`, called
by the proxy's shutdown and by the torrent thread's exit). So for any line text, the lines printed plus the sum of every
`N` written for it is the number of times it was said. An entry with no held repeat writes nothing.

## What the text of a line cannot do

The text of a message can be a stranger's: a torrent's file name, a viewer's request path, a tracker's answer. The logger
(`utils/logger.js`, `neutralise` and `framed`) writes it so that it cannot forge a record or steer a terminal, in the
console and in the file alike, on the main thread and for the lines the torrent thread forwards:

- Every control character (`\p{Cc}`: C0, DEL and C1), line and paragraph separator (`\p{Zl}`, `\p{Zp}`) and
  bidirectional control (`\p{Bidi_Control}`) except tab and line feed is written as `\xHH` up to U+00FF (`\x1B`,
  `\x0D`, `\x7F`, `\x85`) and as `\u{H}` above it (`\u{2028}`, `\u{202E}`), upper-case hexadecimal. A backslash is
  not escaped, so a name that holds the characters `\x1b` reads like an escaped ESC.
- A line feed is kept, because a stack trace or ffmpeg's stderr is several lines on purpose. Every physical line of a
  message after the first starts with `| `, so only the first line of a message can begin with `[proxy-client] [`:
  `grep '^\[proxy-client\] \['` lists the records, and a line that begins with `| ` continues the record above it.
- The repeat table's key is the text after this rule, so the raw text and the text written for it fold as one line.

## HA proxy (aarch64, addon `b34a1737_torrent_tv_proxy`)

Image `b34a1737/aarch64-addon-torrent_tv_proxy:<version>` = `@torrent-tv/proxy` `<version>` (see `ha-addon/torrent_tv_proxy/config.yaml`).

- The proxy writes to the container console (standard output and standard
  error) and appends to `/data/proxy.log` (`logging to /data/proxy.log as well as the console`).
- **Since 2.71.0 that is true of the torrent thread too, and it was not before.**
  A worker thread loads its own instance of every module, so the logger's file
  handle — set once, on the main thread — was null in the worker for the life of
  the process. Measured over a whole 49 938-line file: zero lines from the piece
  reader (`read "…"`, `supply "…"`, every wait and its cause) and zero from the
  torrent pool, against 52 and 36 of them in `docker logs`, which every release
  destroys. The worker now sends its lines to the main thread, which is the only
  writer; a line from there reads `torrent-worker: …`.
- `torrent-worker: thread ended on its own with code …; shutting down (torrent-worker-ended).`
  marks an unplanned worker exit. While the proxy is shutting down, `/health`
  and `/healthz` answer 503 with that reason. The proxy closes the registry
  tunnel with WebSocket code 1011, closes active HTTP connections and local
  resources, and exits nonzero.
- Via container:
  ```bash
  ssh ha "sudo docker logs app_b34a1737_torrent_tv_proxy --tail 200"
  ssh ha "sudo docker exec app_b34a1737_torrent_tv_proxy cat /data/proxy.log | tail -n 300"
  ```
- Filter by session: every transcode session logs its id, e.g. `003ed2fd-7c9b-4cd5-9d05-ff875ff2be23`, `hold segment-00068.mp4 failed`, `encode-run failed`, `EXITED_*`.
- Host file `/data/proxy.log` survives `docker logs` rotation; `core dumps: 1 present` line shows kept dump under `/data`.

SSH to HA requires `MACs hmac-sha2-256-etm@openssh.com,hmac-sha2-512-etm@openssh.com,umac-128-etm@openssh.com` — server `OpenSSH_10.3` on `homeassistant.local` offers only `*-etm` (`Unable to negotiate` / `Corrupted MAC` otherwise). Already in `~/.ssh/config` `Host ha`.

## DO server (webauth.courses, `infra-server-1`)

- Server is `infra-server-1` (`ghcr.io/torrent-tv/server`) on `do` (`206.189.97.152`).
- Every container there logs to the host journal, and rsyslog writes one file per
  source to `/var/log/torrent-tv/`; the files and the journal survive the
  deployments that recreate the containers (`infra` README, "Logs";
  torrent-tv/meta#96):
  - `server.log` — the server's own lines;
  - `client.log` — browser lines the server received, prefixed
    `[client <tag> <id> sig=<webrtcSessionId>]`
    (`server/routes/api/client-logs/post.js`), where `sig` is the id of the page's offer;
  - `nginx.log`, `doco-cd.log`.
- Frontend logs reach the droplet only in the phases the proxy cannot be reached
  in — see "Browser logs are in TWO places" below.
- Reading:
  ```bash
  ssh do "tail -n 300 /var/log/torrent-tv/client.log"
  # filter a single viewing:
  ssh do "grep 003ed2fd /var/log/torrent-tv/client.log /var/log/torrent-tv/server.log"
  ssh do "journalctl -t torrent-tv-server --since '-1h' -o short-iso-precise"
  ```
- `docker logs infra-server-1` shows only the CURRENT container's lines — a
  deployment gives it a new container. Use the files or `journalctl -t`.
- No need to open eruda or copy the browser console on a phone — it is forwarded.

## Browser logs are in TWO places, split by phase — read both

Until 2026-09-13 the page's whole log went to the droplet's standard output,
which every release of the server destroys. A viewer reported a desync and a
frozen picture that day and the analysis ran on half the evidence, so the log
moved to the proxy — beside the proxy's own, on the same durable directory.

The split is by PHASE, and neither half is the whole session:

1. **Before a transport exists** — the page opening, the proxy being chosen, a
   connection failing — there is nowhere else to send it, so it goes to the
   SERVER (`/var/log/torrent-tv/client.log` on the droplet);
2. **From the moment the data channel is up**, the page's logger is given a
   proxy sink (`loading.js`, `setProxySink`) and every batch goes to the PROXY
   over that channel. This is the bulk of a viewing;
3. **At unload** it goes to the server again: `navigator.sendBeacon` is the only
   thing a page that is going away can use, and a data channel is not;
4. **A batch that cannot reach the proxy** falls back to the server.
5. **A batch nobody took** goes back into the page's queue and leaves with the
   next send. What the page lost — lines pushed out by its 500-line queue — and
   every refused send, by route and cause, are written into the log itself as
   one line, `[client-logger] since <time>: …`, which travels with the next
   batch that is delivered.

Every line carries the number of the page's send it came in, as `batch=<n>`,
on both sides: `[Windows/Chrome batch=12]` here, `[client Windows/Chrome
<sessionId> batch=12]` on the droplet. A number on neither side is a send no
route took: its lines went out again under a later number, and the report line
says why. A number on both is a batch the proxy took but whose answer never
reached the page — a connection wedged in the proxy-to-page direction still
carries requests the other way — which the page then sent to the server too.

So a session that failed while connecting is on the droplet, a session that
failed while playing is on the addon host, and a complete reading of a long
failure needs both.

### The files on the proxy

When the proxy was started with `--log-file`: one file per viewing session, in
the proxy log's own directory (`/data` on the addon host), named so the two
halves join without guessing. Without `--log-file` the same lines are in the
proxy's console, prefixed `client <sessionId:8>`.

```
client-<YYYYMMDD-HHMMSS UTC of the session start>-<sessionId:8>-<torrent name:60>-<infoHash:8>.log
```

When a page sends a batch before choosing a torrent, the file starts as
`…-no-torrent-yet.log`. The proxy tries to rename it when the first torrent
arrives, keeping the lines already written. A different torrent opened later
in the same page starts a file of its own under the same
`client-<start>-<sessionId:8>` prefix, so `ls /data/client-*-<sessionId:8>-*`
lists every file of one page. A `no-torrent-yet` name can also remain after a
failed rename (`cannot rename browser log to`) or on a file already rotated
before the first torrent was chosen. A batch that reaches or passes 16 MiB
stays together in the file rotated to `<name>.log.1`.

```bash
ssh ha "sudo docker exec app_b34a1737_torrent_tv_proxy sh -c 'ls -la /data/client-*.log'"
ssh ha "sudo docker exec app_b34a1737_torrent_tv_proxy sh -c 'cat /data/client-20260913-*.log'"
```

Implementation: `utils/client-log-file.js`, route `routes/api/client-logs/post.js`.

## Dropped messages and a shortened state

- `[contract] dropped type=<type> reason=<reason> path=<path> from=<session|server>`: a message of a page (`from` is
  the first 8 characters of the session) or of the server was refused and nothing was done with it. `reason` is
  `size`, `json`, `type`, `source` (another sender than the connection's first) or `schema`, with the path of
  the wrong field; `id` for a `*.sync` message whose request id is longer than TinyBase makes it; `duplicate` for an `http.request` with the id of one still open, `frame` for a binary message that
  is no body frame. The type and the path are the other side's text: escaped, at most 64 characters, `-` when
  there is none.
- `[contract] dropped type=<type> reason=<reason> path=<path> from=<main-thread|torrent-thread>`: a message between the
  proxy's own threads was refused, and whoever waited for it got an error (`from` is the thread that sent it; the lines
  with `main-thread` are written by the torrent thread, so they begin with `torrent-worker:`). A wrong `thread.sync` or
  `thread.fragment-done` is the exception: nobody waits for it, and nobody is told. Only a defect of the proxy writes
  one. `reason` is `json`, `type`, `source` or `schema`. At most 20 for each side in the life of the process, without a
  `more=` line.
- `[contract] dropped more=<n> from=<session|server>`: at the end of a connection that had more than 20
  (`MAX_DROP_LINES`), how many got no line.
- `[tunnel] state left out films=<n> bytes=<bytes before>`: the fact `state` was longer than its 65 536 bytes
  (`MAX_STATE_BYTES`, `contract/bounds.js`), and its last films were left out of it. A film left out is still held.
- `[sync] first store=<id> type=server.sync ms=<n> messages=<n> bytes=<n> rows=<n>`: the proxy has caught up with a
  server's store, which is the end of the wait for the server's facts after a connection. The server writes the same
  line with `type=proxy.sync` for the proxy's.
- `[sync] first store=<id> type=thread.sync ms=<n> messages=<n> bytes=<n> rows=0`: once after the start of the process, the
  main thread has the facts of the torrent thread: the whole files, their weight, the weight of the spilled pieces and
  the pieces' claim on memory.
- `torrent-worker: [sync] sent type=thread.sync messages=<n> bytes=<n>`: how often these facts changed. Written each
  minute with the report about the piece stores: the messages that the torrent thread sent of them since the report
  before, and the bytes of their `data` as JSON text. No line when it sent none. The first one has the first
  synchronization too; after it each message is a change, and all changes of one turn of the thread's loop are one.
- `[sync] refused type=thread.sync source=/threads/torrent fact=<fact> reason=<reason>`: one of these facts is not of the
  contract, a defect of the proxy. Until the process ends no file is whole on the main thread and the three numbers are
  0: films are read from the torrent, and the owner of the disk and memory counts nothing of the pieces and whole files.
- `torrent-worker: [sync] left out type=thread.sync fact=<fact> reason=<reason>`: the torrent thread did not write such a
  fact, and the main thread keeps the one before it.
- `torrent-worker: [torrent] whole files left out files=<n> of=<n>`: the list of whole files is above its 256 000 bytes
  (`MAX_WHOLE_FILES_BYTES`, `contract/bounds.js`), and those wanted longest ago are not on it. They are still held, and
  are read through the torrent thread. Not repeated while it says the same.
- `torrent-worker: whole files: removing <info hash>/<file index>: it has <n> byte(s) of <n>, so it is not whole; the
  torrent answers for it`: the size of a file on the disk is not the length that its manifest or its torrent states, as
  after a power cut, or is no longer the recorded one. The film is read from the torrent.
- `torrent-worker: whole files: <info hash>/<file index> is gone from the disk, and not by this proxy; the torrent
  answers for it`: the main thread could not open a file of the list, because there was none; it is off the list.
- `[sync] question failed id=<id8> error=<message>`: computing what this host could serve of a file a server asks
  about failed; the verdict written is null, which the server reads as "cannot say". `id8` is of the question.
- `[sync] refused type=server.sync source=<source> fact=<fact> reason=<reason>`: the server's store held a fact the
  contract does not take; every connection to that server is closed with 1008 and opened again. `source` is the
  sender's, escaped, at most 209 characters; `[sync] replaced type=<type> source=<source>` holds it the same way.
- `Tunnel disconnected (code=1013 reason=<text>)`, and the other lines about a closed connection with that code: the
  server is full. The text is the server's, escaped, at most 64 characters, `-` when there is none.

- `[sync] framed type=material.sync bytes=<n> frames=<n> ms=<n> queued=<n>`: an event longer than one data-channel
  message has been sent in frames. `bytes` is the length of its text, `ms` the time from the first frame to the last,
  `queued` the events and questions of this type still waiting on the channel. With ` ended=closed` the channel closed first:
  `frames` counts those sent, and `queued` the events and questions given up with it.
- `[sync] left out type=material.sync fact=question reason=<error>`: a question of a page to a file's store could not be
  answered when its turn came; the queue goes on. With `reason=bound` the question was dropped as it came: two questions
  of that store already waited on the channel, which is more than a page that keeps to the library has open.

## Offers of pages and their connections

In the lines `[webrtc] Session <id8>` and `[dc] Session <id8>` the tag is the first 8 characters of the id of the
page's offer: the media connection and the control connection of a page each have their own, and the page's lines
about a connection carry the same one.

- `[webrtc] Session <id8>: candidates left out predicted=<n> host=<n> other=<n>`: the answer was above its 4 000
  bytes (`MAX_SIGNAL_BYTES`, `contract/bounds.js`), so these candidates are not in it: predicted ports of a symmetric
  NAT, host addresses, others. Written once for a connection, when all candidates are gathered, and only when some
  were left out.
- `[webrtc] Session <id8>: answer left out reason=size|schema bytes=<n>`: the answer to this offer, of `n` bytes of
  JSON text, is not in `answers`, so its page gets none; the answers to the other offers are written. `schema`: the
  contract refuses a value of it, `size`: the contract says that a value is too long, or the answer is above 4 000
  bytes with every candidate left out that could be. An answer written before is removed from `answers`. Written
  once for an offer while a server lists it.
- `[webrtc] Session <id8>: failed to add candidate: <message>`: the library refused a candidate of the page's offer.
  Written for the first refused candidate of a connection.
- `[webrtc] Session <id8>: candidates refused more=<n>`: at the end of a connection that had refused more than one
  candidate, how many got no line.
- `[webrtc] Session <id8>: closed without a connection, its offer is gone (open=<n>)`: `n` connections were waiting
  for a connection, the most one server process's pages may have (`MAX_OPEN`), and this one, the oldest whose offer
  no server lists any more, was closed to make room for a new offer.

## Refused data channels

- `[webrtc] Session <id8>: channel refused name=<name> reason=name|open`: a page opened a channel that its connection
  does not keep, `name` for a name that the connection does not use and `open` for a name that has an open channel. It
  was closed and nothing was made for it. The name is the page's: escaped, at most 64 characters. Written for the first
  refused channel of a connection.
- `[webrtc] Session <id8>: channels refused more=<n>`: at the end of a connection that had refused more than one, how
  many got no line.

## Refused requests of a page

A request relayed over the data channel that is refused for its path, or for a
body that is not the stated size, writes one warning line and is answered `400`.
`<path>` includes `?<query>` when there is a query; control characters of the
page's text are written as escapes. The line has no request id, so the same
refusal repeated is counted (see "Repeated lines and their counts").

```
[dc] Session <id8>: <method> <path> → 400: Invalid request path.
[dc] Session <id8>: <method> <path> → 400: Request body size mismatch. (<received>B of <stated>B)
```

A body not received in time writes `dropped stale partial request <id>`, and a
failed call to the local server writes `[dc] <method> <path> requestId=<id> → error: <message>`.
For a body with no room see "Request body lines"; for a message that is dropped
unanswered see the `[contract] dropped` lines above.

## Error answer lines

The message of an error the proxy did not expect is written here and not in its answer. Only words the proxy stated
itself and marked where it made them (`utils/own-words.js`) reach an answer or a store of the page. `<url>` includes the
query; control characters of a message and of the page's text are written as escapes.

- `[http] <method> <url> → <status>: <message>`: an error no route answered, a body Fastify refused among them. A
  status of 500 or more is an `error` line followed by the stack.
- `source refused: <message>`: `POST /api/sources`, the source could not be registered.
- `source <source>: metadata not loaded: <message>`: the files of a source were asked for and its metadata could not be
  loaded.
- `playback-plan: <source>:<file> failed: <message>` and
  `playback-plan audio tracks: <source>:<file> failed: <message>`. A plan whose reading of the file failed writes no
  such line: its line is `media request=<id> terminal=media-read-failed: <message>`, also written for every other reading
  of a file that failed.
- `audio warm-up: <session> track <n> failed: <message>` and `quality warm-up: <session> <height>p failed: <message>`.
- `stream: torrent not loaded for file <n>: <message>`.
- `transcode-sessions: <source>:<file> failed to prepare: <message>`, followed by the stack.
- `transcode <id> could not prepare <quality, track or file>: <message>` and
  `transcode <id> could not serve <file>: <message>`, followed by the stack.
- `subtitle cues <source>:<file> track <n> could not be read: <message>` and
  `subtitle file <source>:<file> could not be read: <message>`.
- An encoder that failed is answered as `ffmpeg failed for this transcode session.`; what it printed is in the lines
  `ffmpeg #<first>..#<last> of <output>: <text>` and in the line of its end, `encode-run <ending> #<first>..#<last> ...`.

## Request body lines

Written by `BodyRoom` (`services/transport/body-room.js`) for a body longer than one data-channel message (262 144
bytes), and for what a torrent states when it adds to the need of its body and the two together need more than such a
message does (torrent-tv/meta#588):

- `[body] <what>: <n> KiB stated, needs <n> MiB; <n> MiB free, <n> MiB promised to <n> other(s): taken`, or the same
  ending in `refused` as a warning. `<what>` is `Session <8 characters>: <method> <path>` for a request of a data
  channel and `direct <method> <path>` for one sent straight to the HTTP server, with no query. `taken` comes when the
  body is whole. `refused` comes when its length is stated, while it arrives (then `<n> KiB stated, <n> KiB here`) or
  when it is whole.
- `[body] values of a torrent of <n> KiB: <n> stated, needs <n> MiB; <n> MiB free, <n> MiB promised to <n> other(s);
  <n> of <n> MiB of heap: taken` or `refused`. The KiB are of the torrent's text as sent (base64). `<n> stated` is the
  number of values, each `/` or `\` inside the name and the paths counted as one. It is followed by `, names copied to <n> MiB` (the
  names the parser copies into the files) only when that adds to the need. The heap is what the torrent needs of
  what is free of it less what is promised.
- `[body] <what>: ended, <n> MiB free when taken, <n> MiB now`: what a taken one was promised is given back.

The need and what is promised are rounded up and the free memory down, so a line never contradicts its verdict.

## Dial queue lines (torrent worker)

Measurement of the address queue WebTorrent dials from (`torrent._queue`), by
`services/torrent/dial-queue.js` (torrent-tv/meta#498, AC-1; how to read them:
`openspec/changes/archive/2026-12-17-dial-queue-age-measure/design.md`, D8).
They are in the proxy log beside the worker `memory:` line. The `window` and
`heap` lines are written when that line is; the `resume:` lines are not (see
below).

- `memory: ... queue dials: taken T (connected C, connect timeout O, error E, dropped D, unsettled U), repeat R, address records A`:
  counters summed over the torrents live in the client at that moment, each since it was
  added. A torrent removed from the client leaves the sum, so a counter can fall.
  `repeat` counts dials of an address dialled before; `unsettled` is a dial taken and
  not yet ended. `address records` counts the addresses in a retry round or connected: a re-add
  refused after a failed TCP fallback deletes the address's record (see the next entry), so
  `before` below counts the dials since the address's latest record was made.
- `memory: ... queue re-adds: admitted A, refused F`: re-adds that WebTorrent's close handler
  asked for (`lib/torrent.js:2122-2150`) and `limitReAddRounds` let through (`A`) or refused (`F`),
  summed over the live torrents. A re-add is refused when the address's TCP fallback timed out or
  failed and no source reported the address since (a report is any `addPeer` call: tracker, DHT,
  PEX, an address added by hand, the pool's rejoin); the next report starts a new round. A call
  WebTorrent would refuse itself (the address is already in its peers, the torrent is paused or
  destroyed) passes through and is not counted as refused. `F` rising while `queue` and `address records` stay flat shows the rule at work.
- `torrent-pool: [<infohash8>] refused a description from peer <address>: its infohash is <real>, the link's is <stated>; asked again`
  (or `not asked again on this connection`, also when the peer has withdrawn `ut_metadata`), a warning: a peer sent a torrent description whose
  SHA-1 is not the magnet link's infohash. The torrent goes on waiting for a description, and the
  peer's connection stays. At most two lines for a connection.
- `torrent-pool: closed the connection to peer <address>: it states a message of <length> bytes, the longest read is <longest>`
  (or `peer of unknown address`, for an incoming connection whose torrent is not found yet), a warning. One line
  for a connection.
- `torrent-pool: dropped an extended handshake from peer <address> that cannot be processed: <reason>; more of them on this connection are not logged`
  (or `peer of unknown address`), a warning: what was read of the handshake before that place stays and the peer's connection stays.
  One line for a connection.
- `torrent-pool: [<infohash8>] peer <address> states in <message> what names no piece of the torrent (pieces known: <N>): <number>; skipped, more of them on this connection are not logged`,
  a warning: `<message>` is `have`, `suggest`, `allowed fast`, `bitfield` (`<number>` is its length in bytes) or `an earlier message`
  (a number kept before the count was known), and `<N>` is 0 while it is not known. One line for a connection.
- `torrent-pool: [<infohash8>] took at most 100 added and 100 dropped addresses of a ut_pex message of peer <address>, which states <added> and <dropped>; more of them on this connection are not logged`,
  a warning: a longer list was cut and the peer's connection stays. One line for a connection.
- `torrent-pool: [<infohash8>] dropped a metadata message from peer <address> that cannot be processed: <reason>; more of them on this connection are not logged`,
  a warning: the message changes nothing and the peer's connection stays. One line for a connection.
- `torrent-pool: [<infohash8>] not contacted: <origin>: <reason>`, a warning: a web address of the link or of the torrent
  file is not public. `<origin>` is scheme, host and port of the named address. `<reason>` is `<address> is not public`,
  after a redirect `it leads to <origin>, and <address> is not public`. For a text that does not begin with `http://` or
  `https://`, or is no address, the line is `not contacted: not an http or https address`. `<origin>` and `<reason>` hold at most 126
  characters each, before escapes; a longer one ends with `...`. One line for a named address of a torrent.
- `torrent-pool: [<infohash8>] no description from <origin>: <reason>`, a warning: what a web address (`xs`) gave is not
  used, and the torrent goes on waiting. `<reason>` is `status <code>`, the check the answer failed,
  `needs <n> MiB of memory, <n> MiB free` (or `of heap`), or the code of the network error. One line for a named address
  of a torrent. A web seed whose server only fails is not logged.
- `torrent-pool: [<infohash8>] peer <address> repeated its extended handshake while its description is asked for: the <N> piece(s) are not asked for again; more repeats on this connection are not logged`,
  information: a repeat is allowed, and the pieces already asked for are still awaited. One line for a connection.
- `memory: ... descriptions: held by N wire(s), C with a copy of their own`: peers
  whose metadata exchange holds the torrent's complete description, summed over the live
  torrents, and how many of them hold bytes of their own instead of the torrent's
  (torrent-tv/meta#588). `C` stays 0 but for a wire that completed before its torrent
  had the metadata, and one whose bytes are not those the torrent encodes.
- `dial-queue: [<infohash8>] window <S>s: <N> dial(s) settled (...), <R> repeat; queue <Q>; ... dials <tokens>`:
  the dials that ended in the last `S` seconds. A token is `age.since.before.code.dur`:
  `age` ms in the queue, `since` ms since a source last reported the address (any `addPeer` call;
  `-` when none did), `before` earlier dials of the address, `code` =
  origin (`s` a source reported it, `r` WebTorrent re-added it after a close), transport
  (`U` uTP, `T` TCP), outcome (`c` connected, `o` connect timeout, `e` error, `d` dropped
  before any verdict), `dur` ms from the dial to its outcome. `resume +T s` marks a window
  while a resume burst is open.
- `dial-queue: [<infohash8>] resume: first piece after <G>s ...`, then `resume: connected count reached ...`
  (or `the previous burst never reached ...`): a verified piece after the longest gap
  between verified pieces so far, the connected count the torrent had before the gap, and
  the time until it is back. They are not written with the memory line:
  the pool's `verified` handler (the `first piece after` line and a `never reached` line);
  the `reached` line is written from the torrent's `_drain` wrapper, a dialled peer's
  `connect` event, the start of `noteVerifiedForDialQueue` and `openBurst`.
- `dial-queue: [<infohash8>] heap per queued entry: <M> queued entries cloned, heap +<B> B ... = <per> B per entry ...`:
  heap bytes of one queue entry from a controlled allocation, written at a memory-line
  write when all four hold: a piece was verified, the time since the last verified piece
  is longer than any earlier gap, the queue is not empty, and no viewer of any torrent of this worker waits for bytes
  (`anyUnmetDemand()` of `download/registry.js` is false; it is true while any live torrent
  has an urgent missing piece, as in the first-frame wait and a stall). Where the signal is absent the heap is not read; where it throws the line
  `heap per queued entry: failed, <message>` is written. `not measured` is written under
  the same four conditions, once per torrent, where no collection can be run.

## Soundtrack, refusal, hold and header lines

Written by the proxy while a viewer's session opens and its files are served
(torrent-tv/meta#500).

- `transcode <session> soundtrack <track> (<copy|aac>) opened with the session for <consumer> at <s>s: <output key>`:
  the open made (or joined) the output of the soundtrack that viewer is given and placed them on it,
  with no audio request. `not opened with the session for <consumer>: <reason>` instead means it could not
  (the error, or that the track cannot be served to this viewer); the player's first request for the
  soundtrack's files then opens it as before. `transcode <session> soundtrack not opened with the session for
  <consumer>: the picture carries its own audio` is written, with no track number, for a picture that has no
  separate soundtrack. Every open for a named, admitted viewer writes exactly one of these lines.
- `cold-start "<file>": media-info=<n>ms (<cached|planned>) keyframes=<skipped|<n>ms> create-total=<n>ms
  sound=<separate|muxed> (plan: <n> audio track(s), height <h>)`: an output was opened. The media is read through the
  playback planner before anything about the output is decided: `cached` when the plan was there when the request
  came, `planned` when the opening waited for it. `sound=separate` means the output's sound travels beside the picture
  (a rendition group), `muxed` that the picture carries it; the plan's soundtracks and source height are what that was
  decided from. A request that reached a proxy with no plan gets the same output as one made with it
  (torrent-tv/meta#247, item 11, step 5). A soundtrack opened beside the picture writes
  `cold-start soundtrack <n> of "<file>": media-info=<n>ms (<cached|planned>) create-total=<n>ms` instead.
- `encode: no encoder could be made for #<a>..#<b> of <key>: <reason>`: the plan placed a start and none was
  made. `its input is being prepared` is a wait (the next pass asks again); `its input failed here <n> time(s)` is
  a position or input that failed to start `n` times and is refused; `its input failed: <reason>` is an output with an input that failed for good (`EncodeInputs.failureOf`), never a wait; `no session serves it` is an output
  that has no session. A line without a reason comes from a builder that gave none.
- `encode input #<a>..#<b> of <key>: ready ...; packet input [...]`: a packet input was admitted. The JSON
  array gives each source's `fileIndex` and requested source `from` and `to` in seconds. For a copied picture,
  `copiedVideo` lists its track number (`trackId`), admitted packet `count`, and `firstPts` and `lastPts` in source
  presentation seconds, in decode order (not the minimum and maximum timestamps). This is written on the ready
  transition after the ranges are admitted, without another read of the source (torrent-tv/meta#604).
  The line of an input from an AVI with an OpenDML index, a packet input or an original one, ends with
  `, index parts <n> of <m>`: the input states `n` of the `m` parts of the picture and sound indexes (torrent-tv/meta#503).
- `encode input #<a>..#<b> of <key>: needs-memory <n> bytes (<owner> held <h> of <a> allowed; for #<piece>, ...)`: the input waits for
  memory, all figures in bytes. `<owner>` is who refused, by its name in the budget's own line: `media metadata` (the indexes and
  packet tables of the files) or `admitted encode inputs` (the inputs themselves). It is tried again when that memory changes.
  `terminal media-metadata-exceeds-memory-capacity <n> bytes` ends an urgent input whose file must hold `n` bytes of media
  metadata, more than the whole memory budget (torrent-tv/meta#503).
- `transcode <session> holding <file>: <reason> (runs from #<n>, ..., produced <p> at <speed> — <why>)`: a request for a
  segment is held. `<why>` is `the encoder has not moved, so it is waiting on its input` where an encoder runs and its
  position is 0. Where none runs it is `no encoder runs: ` and what the input of that segment waits for
  (`EncodeInputs.waitOf`, torrent-tv/meta#503): `its input waits for the file's index, <n> range(s) of <bytes> bytes, first <start>-<end>`,
  `its input waits for bytes of the film, ...` with the same figures, `its input waits for memory, <bytes> bytes`,
  `its input waits for the source file`, `its input is being prepared`, `its input is ready`,
  `its input has no answer: <reason>`, or `no input is asked for`. A file that is no numbered segment has `no encoder runs` alone.
- `[hold] <file> of <session> for <consumer> waits: <reason>`: a request for a file that is not answered at
  once. Written when its wait begins and each time the reason or the file changes (a `/warm` moves to the segment
  at the viewer's place), never on a wake-up with the same state. A consumer id is written with control characters as JSON escapes (here and in `not opened`, `opened with the session`, `is counted from` and `placed on`), one line per event. Reasons: `the segment is not made yet and no encoder is running for this output`,
  `the segment is not made yet; an encoder is making it (run from #<n>)`,
  `the segment is not made yet and no running encoder covers it`, `the encoder has not closed it yet`,
  `its input is being fetched again`, `no published piece carries the header yet`,
  `the header is not written yet`, `the playlist is not written yet`, and `the piece on disk was short of a track and was removed to be made again`.
- `viewer <consumer> on <session> is counted from #<n>, which their player waits for: their place <seconds>s is in #<m>`:
  the player's held request is for the segment just before the one that holds the viewer's place, and that segment is
  ranked as the place while the request is held. Written once per held request, however often the map is built
  (torrent-tv/meta#261).
- `viewer <consumer> placed on <session> at <seconds>s`: a start put the viewer on that output, at the place their
  record has: the adopted seek, or a report after it. A start that finds the viewer on the output already writes no line.
- `[viewing] seek adopted id=<id> position=<seconds> from=<seek|report> viewer=<consumer> outputs=<n> ms=<n>`: the
  proxy has taken a seek of the viewer's store, once for each. `from=report` is a place taken from a report that names
  that seek, as after a restart of the proxy; `outputs` is how many outputs the viewer was on; `ms` runs from the arrival
  of the last message of the page's store to the adoption (torrent-tv/meta#574).
- `[viewing] seek failed id=<id> reason=failed viewer=<consumer> error=<text>`: taking the seek threw. The page is
  answered `adopted: false`, and that seek is not tried again; the next one is.
- `[viewing] soundtrack track=<n> sent=<aac|copy> from=wish viewer=<consumer>`: the proxy had no record of the
  soundtrack it sends this viewer and made it from the `soundtrack` of their store, before the first file of a
  soundtrack or the first weighing of their link. The record stays when the store states another (torrent-tv/meta#574).
- `[viewing] soundtrack track=<n> not served reason=<no-track|unplayable> viewer=<consumer>`: the stated soundtrack
  has no effect and the output's own is used. `no-track`: the file has no track of that number; `unplayable`: the
  browser does not play it and this proxy does not re-encode. Once for each statement of the store. An output with
  its sound muxed in writes neither line.
- `[viewing] fact failed fact=<soundtrack|picture|report|subtitles> viewer=<consumer> error=<text>`: what that fact of the
  viewer's store does threw. The other facts of the change have done theirs, and this one is not tried again until it
  changes; the picture is, with the next report that is acted on (torrent-tv/meta#574).
- `transcode <session> <consumer>'s move to <output key> cancelled: the viewer opened another file`: a move to another
  bitrate limit or speed setting was being prepared when a seek named another file. The viewer leaves the output prepared
  for it (torrent-tv/meta#574).
- `transcode <session> soundtrack <track> for <consumer> not prepared: the viewer opened another file` and
  `transcode <session> warming <height>p for <consumer> not prepared: the viewer opened another file`: the output a
  `/warm` asked for was open only after the viewer had opened another file. Nothing is recorded as prepared for them and
  the request is answered `404` (torrent-tv/meta#574).
- `[assignment] stands until the next seek viewer=<consumer> address=<picture>#<height>:<segment> requests=64`: one address was
  asked for by more requests than the proxy keeps ids of, so their cancellations no longer end what it was given; the
  next seek does. Once for each address (torrent-tv/meta#574).
- `segment store: header of <key> kept from #<n> (<tracks> track(s))`: the output's header was derived from
  that one published piece and kept, once per output, before any file was asked for.
- `encode: read <n> stored piece(s) for the forecast in <ms>ms, in turns with other work`: pieces with no media
  ranges kept (left by an earlier process, or named by the `hls` muxer) were read after the progress answer that asked
  for them. `<n>` counts the pieces whose ranges were read and kept: not one that gave none, could not be read, or was
  removed or replaced meanwhile. `<ms>` is the wall time of the whole walk (torrent-tv/meta#574).
- `segment store: could not read piece <n> of <key>: <reason>` and `segment store: could not read the header of <key>: <reason>`:
  a read of a stored file failed (`EMFILE`, `EIO`). Nothing is kept of it, and the piece is read again when the next
  progress answer asks for it (torrent-tv/meta#574).

## Copied-video boundary proof

`encode: copy boundary piece #<index>` records whether an admitted exceptional
slice matched its closed fMP4 samples, its expected count, and the cut in
microseconds. Successful proof states the actual output clock, presentation
bounds and the proved before/after excursions in that clock's ticks. A
refusal states why it was not proved. `encode: copy boundary neighbors`
records the shared cut and explained overlap and residual on the product of
the two track clocks. It never writes the payload identities or hash.
A neighbor refusal names the neighboring index and shared cut.

## Request demand lines

Written by `Viewer` when the report of the viewer's store carries `requestDemand`
(torrent-tv/meta#259, `browser-proxy-contract.md`), once per request:
`request demand <session> consumer=<id>: opened <method> <path> #<attempt> releasedAgeMs=<n>` the first time a request
is in the report's `open` list, and `request demand <session> consumer=<id>: closed <method> <path> #<attempt>
outcome=<completed|cancelled|failed|replaced> bytes=<n> closedAgeMs=<n>` the first time it is in `closed`, how long
before the report it ended in `closedAgeMs`. The first used report of a page's `captureClockEpoch` and `appendEpoch`
writes its `closed` records too: the requests that opened and ended before it (the session create, the playlists, the first link probes) are in no
`opened` line. `Viewer` keeps the ids of the last used report and those two, apart from the stored report, so a
report with no `requestDemand` or a dropped one does not make the next report write its records again; a report
with another of the two is a first report. `<method> <path> #<attempt>` is the request's id: join it to the proxy's own lines for
that path and to the page's `FRAG_LOADING` of a `?waitTrace=1` session.

A report whose `requestDemand` the proxy does not use is dropped, and `Viewer` says so once, with a capture the
proxy uses (under an invalid capture nothing is written), on the edge when the
state turns from used to dropped or the reason changes (a report after it that is dropped for the same reason
writes nothing): `request demand <session> consumer=<id>: dropped reason=invalid`. The contract has checked its form
before; what is left is an entry whose `id` is not its method, path and attempt, or `stoppedFor` on a stream that is
not `STOPPED`. The forecast then reads `request-demand-unavailable`
(`no-report`) until a valid report arrives.

The `playback readiness` line carries the forecast's `demand`: `jobs` (per release class), `init`, `futureDemand`,
`unmodeled`, `tail`, and
- `report`: `{ open, closed, cut: { open, closed } }`, the sizes of the page's lists as the forecast read
  them (`forecastReportOf`: without the page's own `other` requests, such as its `POST /api/client-logs`, and with, of
  the closed requests, only the newest completed twin of each open `control` request of a route the proxy does not
  size itself (`release`, `warm`) and of each open `media` request of a session that is no output) and what the page cut from them. The `request demand ... opened/closed` lines of
  `Viewer` still log every request the page reported. A cut of `closed` leaves the forecast valid; a cut of `open`
  makes it unavailable (`request-demand-invalid`, `unavailableDemand.detail` `open-cut` with `entries`
  and `cut`). An open `other` request that reaches the forecast uncut, or one whose kind cannot be
  told, is `request-demand-invalid`, `unavailableDemand.detail` `other-in-report`, with its `id`; two open `other` requests of one route answer `open-route-twice`, which is checked first.
- `required`: one row per track, `{ track, index, source, state, sn, stoppedFor, heldTestIndex, heldShortBySeconds }`
  (`stoppedFor` only on a stream the page stopped for a seek, `seek-restatement`, released when the proxy
  adopted the seek). `index` is the
  fragment taken as the stream's next (null when the page holds the rest); `source` is `page` when the page's loader
  named it (the open media request's index, else the `sn` of a `FRAG_LOADING`, `PARSING` or `PARSED` stream) and
  `held-test` when the forecast's own test did because the page named none; `state` and `sn` are the page's stream as
  reported; `heldTestIndex` is the held test's reading, always computed; `heldShortBySeconds` is, when `source` is
  `page` and `heldTestIndex` is below `index`, how far the page's range that contains the start of the held test's
  fragment ends short of that fragment's served end (null when no range contains the start or the two agree).
- `overlap`: `[{ kind, route, open }]`, one row per `<method> <path with query>` of kind `control` or `probe`
  that the page has open more than once, with how many are open (the forecast read no `other` request).

`unavailableDemand` of `request-release-unavailable` names `track`, `state`, `sn`, `segment`, `openIndex` and `heldTestIndex`;
with detail `loader-disagrees` it names `pageSn` and `openIndex` and no segment (the open request and the stream's `sn`
name different fragments); with detail `loader-fragment-unknown` it names the `segment` the page names that the playlist
does not list or the forecast does not place (behind the near window); with detail `loader-ahead-of-page` it names
the first `segment` the loader has passed that is still ahead of the position and that none of the page's ranges
overlaps, with `pageSn` and `openIndex`. `competing-demand-size-unavailable` is said for an open `control`, `media`, `init`, `playlist` or `probe` request whose size
cannot be had (of the control routes, `release`, `warm` and `progress` before the proxy's first progress answer to the viewer;
`fragment-far` is sized by the proxy), never for an `other` request, and names `closedCut` when the page cut its `closed` list. The line is
written again when the page's cut, a `required` row's `index` or `source`, or the `overlap` changes; a change of the page's
`other` requests alone does not rewrite it, a `control` request coming or going does.

## Forecast run lines

Written by `ViewerRequests` for one viewer's start forecast on one output (torrent-tv/meta#539,
`playback-start-forecast.md`). A forecast is one RUN at a time for each viewer and output; the result of a run that is
`ready: false` with a stated wait is KEPT and answers later requests while it is still true. Five lines say what a
request found or what ended a run, and nothing is written for a run or a kept result that no request overlapped or
used; a sixth says a request was refused:

- `forecast run <session> consumer=<id>: running for <n>ms; a progress request that arrives meanwhile is answered
  "forecast-running" and starts no run`: the first request that found the run computing; `<n>` is how long the run had
  been running.
- `forecast run <session> consumer=<id>: ended after <n>ms; <k> progress request(s) were told to wait while it ran`:
  the run ended with `k` requests (one or more) answered `forecast-running`. A run with the first line and neither this
  line nor the next is still computing; a hung statistics call shows as a first line whose run stays computing.
- `forecast run <session> consumer=<id>: dropped after <n>ms; <k> progress request(s) were told to wait while it ran;
  <cause>`: a run that told `k` requests (one or more) to wait ended with no result of its own, at the event that ended
  it: `the action changed` (a seek began a run of its own), `the viewer left the waiting phase`, `the viewer left` (the
  viewer departed or left the output) or `the output ended`. The run's own late end says nothing; a run that told none
  says nothing at all.
- `forecast kept <session> consumer=<id>: answered from the run of <n>ms ago (reason <r>, wait <s>s)`: the first request
  answered from a kept result, `<n>` the age of the run that made it and `<s>` the wait that remains.
- `forecast kept <session> consumer=<id>: ended after <n>ms and <k> request(s) answered from it; <cause>`: a request
  found the kept result untrue, or its state ended after it had answered a request; `k` is the number of requests it
  answered, 0 included (a result no request used), `<n>` is the time after the run finished, and `<cause>` is
  `a mark changed: <name>` (`<name>` is the path of the first leaf of the forecast's input that differs, `[]` standing
  for an array entry: `bufferedAheadSeconds`, `requestDemand.report.open[]`, `tracks[].made.ready`; a list that gained or
  lost an entry is named by the list; or `subtitles`; or `sourceStorageBytes`, which means the proxy's room no longer
  holds the stock the kept result stored, with no figure: a mark that differs with it is named instead), `its stated wait passed`, `the action changed`, or the end of its
  state (`the viewer left`, `the viewer left the waiting phase`, `the output ended`; said only for a result that answered a
  request). A second request that finds the same untrue result writes nothing.
- `progress refused <session> consumer=<id>: no-capacity, the start's stock does not fit the room; the viewer stays on the
  output until the page releases it`: a request whose forecast found the stock the start holds larger than the room the
  proxy has for it; one line for each such request, answered `409` `no-capacity`. The `playback readiness` line before it
  carries the reason `cushion-exceeds-storage` and the figures (`storageBytes`, `cushionBytes`, `tail`), which only the
  log has.

`completion support <session> consumer=<id>: <n> scenarios in <ms>ms {...}` carries the support of the first required
fragments' completion or the `unsupported` services (`playback-start-forecast.md`, "Joint service observations"). The
request does not wait for the scenarios. 0 scenarios run for held fragments and where the forecast itself named an
unsupported service: that line can be written before the answer leaves, and is written when the action or the
unsupported services differ from the last line's or the last line had scenarios. Scenarios run for the first support of
an action on an output that has joint windows and then only for one with at least twice the windows of the last support begun, and
each such support that is still wanted at its end writes its line; so a missing line means no such growth, not a missing
observation. The time counts the scenarios with their turns of the event loop, which other work of the proxy shares; a
scenario holds the loop for less than one forecast (`start forecast` of `readiness parts`). `completion support failed`
says an error in it, which reaches no answer.

`[frame-forecast] consumer=<id> <reference>` records the selected file's
phase and availability transition for a frame action, with the action,
attempt, request order, source, file, seek id and missing reason. Repeated
identical contributions and an older reply of the same attempt do not reopen
the transition. The proxy's complete-frame point is always null; the line is
not a playback verdict or the independent fragment-completion support.

In `readiness parts`, `start forecast 0ms (kept)` is a request answered from a kept result. A request that finds a
kept result already ended calls the forecast and its `playback readiness` line is the fresh one. `marks <n>ms`, between
`start forecast` and `in all`, is the time `forecastMarks` took to read the facts of the forecast's input (torrent-tv/meta#247);
every request pays it, a kept one included, because the marks are what the kept result is compared with.
The readiness line's source entries carry `hasDeliveringPeer` (current observation;
null if unavailable) and the effective `downloadRateBytesPerSecond`: zero if
no peer delivers, independently of the historic `downloadRateSummaries`. `plannedBytes`
is the bytes still missing, at `forecastAt`, of the torrent's pieces with a planned
arrival, for every file and viewer: the forecast brings them at that rate before any
byte without a plan. Every source entry of one torrent carries the same value; null
when the torrent thread's arrival forecast was not valid.

The line carries `partlyPlanned: { intervals, largestMoveSeconds }` when a piece of the near window reads a range with
both planned bytes (the torrent's queues say when they come) and bytes neither held nor planned: `intervals` counts such
ranges, once per piece and range, and only with the first piece that reads the bytes; `largestMoveSeconds` is the most
seconds by which the latest plan of one piece with such a range comes after everything the piece reads that has no plan,
0 when none does. Held bytes are not planned ones, also when the torrent thread states a time for them; `plannedPieces` of
a source entry does count them, being every piece the thread listed.
No field means no such range, or a refused forecast, which states no `delaySeconds`. The page's answer does not
have it (torrent-tv/meta#263).

The line carries `linkReplay`, what the viewer's link was priced from: `{ transfers, open, heldBytes, busySeconds,
scheduledBytes, scheduledSeconds }`. `transfers` are the viewer's media transfers read, `open` those of them not finished;
`heldBytes` came in the `busySeconds` during which at least one was on the link; the transfers the schedule put on the link
are `scheduledBytes` and were priced at `scheduledSeconds`. Null means no media transfer is known and `link`, the
newest sample, was the price. No field means the forecast ended before that: a refusal that states no `delaySeconds`, or
`client-buffer-covers-end`. The page's answer does not have it.

The line carries `pageFull: { atSeconds, linkDelaySeconds }` when the page's forward limit made a delay smaller: the page
holds all it asks for before playback after `atSeconds` (the media of both tracks before the limit, without the pieces beyond it of the track that is ahead), and `linkDelaySeconds` is the largest delay made smaller,
as it was before: for the link, the encoder or the source of the media beyond the limit. No field means no delay was made smaller, or a refusal that states no `delaySeconds`.
The page's answer does not have it.

`playback readiness` and `readiness parts` carry `address=<id>` after `consumer=<id>` when the output the progress
request named (the address the page asks by) is not the output on screen: a quality move (a preset or limit move, a
height step) leaves the page on the picture's address while the viewer watches the move's target (torrent-tv/meta#247).
The page's buffer capture, appends and request paths are read by that address; the line's session is the output on
screen, whose runs, readings and segments the forecast reads. A line with no `address=` is a viewer on the output it
named.

Each track of the `playback readiness` line has `clock: { playerOffsetSeconds, segment, placedEndSeconds, pageEndSeconds }`:
the `timestampOffset` the page stated (null when it stated none), and the read piece and the page's buffered range of that
track whose ends lie nearest to each other, in seconds on the page's clock. Two ends apart by the same amount in line after
line mean that the proxy places the track on another clock than the page (42 ms for a picture with one reordered frame at 24
fps was torrent-tv/meta#263); ends that differ once are a piece the page holds in part. The last three are null when the page
holds nothing or no piece was read. The answer to the page has no `clock`.

`viewing advice <session> consumer=<id>: requested <h>p urgent=<b>, cushion <s>s, verdict <v>` is written by
`ViewerRequests` each time a judgement of the viewer's report writes another `advice` into the viewer's store
(`browser-proxy-contract.md`, "The advice and the sessions"). `<h>` is `0` when no quality is asked for. A viewer whose
page has no store gets neither the fact nor the line.

`[viewing] sessions viewer=<id> ids=<id,id|->` is written by `ViewerStores` each time a change of the viewers writes
another `sessions` into a viewer's store. `-` is none. What a new store begins with has no line.

## What is read of a file

- `[material] chapters file=<source, 8>:<index> state=<state> complete=<bool> records=<n> reason=<reason|->`: the
  reading of a file's chapters wrote something into its store. `records` counts the chapters.
- `[material] waits file=<source, 8>:<index> for=chapters`: the reading has begun and its bytes are not here. Its end is
  the line above, or `[material] forgotten file=<source, 8>:<index> for=chapters`: no viewer wants the file, or the
  source was forgotten.
- `[material] cues file=<source, 8>:<index> track=<n> new=<n> changed=<n> withdrawn=<n> records=<n>
  clusters=<read>/<indexed> from=walk|packets`: the lines of a text track, or what is said of them, changed in its
  store. `<n>` of `track` is the number the page knows; `records` counts the lines of the store, those taken back
  included; `<indexed>` is `-` while the walk has not read the track; `from` names the read that brought the change.
- `[material] cut file=<source, 8>:<index> track=<n> records=<n> bytes=<n> left=<n>`: the first time a line of a track
  is left out of its store (`browser-proxy-contract.md`, "Subtitles"). `records` and `bytes` are the lines the store
  holds and their size as JSON, `left` the lines left out at that moment.
- `[material] dropped file=<source, 8>:<index> track=<n> from=walk|packets reason=source-forgotten`: a read that ran
  while its source was forgotten handed over its lines, and they are dropped.

## Chosen subtitle lines

What a start waits for when the viewer chose a subtitle inside the file (torrent-tv/meta#261). `<track>` is the track's
declared index among the file's subtitles.

- `subtitle prerequisite <session> consumer=<id> track=<file>:<track>: step=<step> packets=<n|?> finish=<s|unknown>
  unknown=<name|none>`: written by `ViewerRequests` for an answer that carries a forecast, fresh or kept, when the step,
  the unknown fact or the measurement that prices the read changes. `<step>` is `not-started`, `tracks`, `media-info`,
  `packets` or `subtitle-cues`; `<n>` the packets not yet decoded, `?` while they are not known; `<s>` seconds from the
  moment the answer's delay counts from; `<name>` the names of `subtitles.unknown` in `browser-proxy-contract.md`. A
  finish that only comes nearer writes nothing.
- `subtitle prerequisite <session> consumer=<id> track=<file>:<track>: met after <n>ms, first stated finish <s|unknown>`:
  a request found the subtitle read or refused. `<n>` counts from the first request that found this wait and `<s>` is
  the first finish known during it. A wait that ends with another choice, a seek or the viewer leaving the waiting phase
  has no such line.
- `subtitle cues read <file>:<track>: packets=<n> bytes=<n> in <ms>ms`: written by `SubtitleOrchestrator` for each read
  that decoded at least one packet and was not stopped by missing bytes. These are the readings the finish is priced
  with.
- `subtitle window <file>:<track> viewer=<id>: <from>-<to> s, the viewer's piece ends at <s> s`: written by
  `PreparationReads` at the packet read of a window that reaches past two segments because the viewer's piece is long
  (torrent-tv/meta#588). The times are seconds of film, without the file's own start. While the film plays, consecutive
  windows of one viewer overlap; a gap between two is film whose lines were not read.

The `C3` wait event of the proxy carries `finishSeconds` and `unknown` beside `ready`.

## Picture rate and decode pricing lines

Written by the proxy while a viewer's session opens (torrent-tv/meta#520).

- `plan <key>:<file> torrent-ready=<ms>ms probe=<ms>ms total=<ms>ms <video codec>/<audio codec> picture <w>x<h> at <fps> fps (<source>)`:
  the plan line ends with the picture's size and rate (`fps` with three decimals) and where the rate came from:
  `codec header`, `container header`, `frame count`, `frame timestamps` or `ffprobe`
  (see `docs/container-architecture.md`, "Source declarations and indexing"). A file with no video track
  has no `picture` part.
- `plan <key>:<file> reads the complete packet index: <reason>`: the plan reads every packet of the file before it
  can state a fact, because `the picture states no rate in its headers or first frames` or `the file states no duration`
  (both, joined with `; `). Written each time the plan reads its declarations and needs the index, before the plan line.
- `encode choice: ... decoding <how>; ...`: `priced from the startup model at <x> Mpx/s and <y> Mbit/s` means the host's
  decode model priced the source, and `; decode family <family> for <codec>[ <depth>-bit]` follows: `<family>` is the
  one whose terms were used (`h264` where the codec's family was not measured), the depth is written when the file
  states it, and a source with no codec name is `unnamed codec`. `<y>` is the picture's own rate, as the opening
  line's `picture=<n>kbps`; `<s> s per second, measured on this file` means an observation of this file did;
  `unpriced: <reason>` means nothing did, and every size reads `=unpriced`.
- `transcode "<file>": no output suits this viewer — <reason>`: for a host that is calibrated and cannot price the decode,
  the reason is `this machine has no measurement of decoding` (the host has no decode model: its H.264 calibration clips did not fit,
without which there is no model for any codec, or it was started without transcoding) or
  `the source's decoding cost is unknown: it states no <size, bitrate>` (the file lacks the figure the model is
  priced on). The viewer is then sent to another proxy (`no-capacity`).

## Where a file's tracks start

Written once per file (its container, however many media-info objects that builds) by the container
orchestrator when a media-info answer holds a track that starts after 0 (torrent-tv/meta#502):
`media request=<id> file <n> (<format>): timeline starts at <s>s from <source>; track starts <type> #<track> <s>s (<source>), ...`.
`timeline starts at` is the start of the film's timeline, the video track's own start; the `<source>` after `from`
is that track's source, or `earlier-rule` when the file has no entry for its video track and its container's earlier rule
gives the start. A track's `<source>` is `edit-list` or `first-sample` (MP4), `first-block` (Matroska), `stream-header` (AVI), `first-packet` (MPEG-PS) or `probe-stream` (read through `ffprobe`).
The session line `start=<s>` of the output carries the same value. No line is written when every track starts at 0.

## Where a film's length is refused or lengthens its pieces

A file whose start, length or end is past 2^53 microseconds is not read (torrent-tv/meta#588):
`media request=<id> terminal=media-read-failed: the file states a length of <s> s from a start of <s> s, past the
largest countable time of <s> s; the file holds <n> bytes`.

A film with more pieces at the asked segment length than there are segment names is cut into longer pieces.
Written once when such a grid of the file is made:
`transcode "<file>": the file states a length of <s> s, <n> pieces of <s> s; cut at that it has more pieces than
there are segment names, so <n> pieces of <s> s are made`. The first count is the length over the asked segment
length; keyframes closer than a piece can make the cuts outnumber it.

## Where a file of another format, or one ffprobe cannot read, is refused

A file that has no native reader is read through `ffprobe`, which is given a list of picture and sound formats
(`services/media/ffprobe-formats.js`, torrent-tv/meta#588). A file whose bytes are of a format outside it:
`media request=<id> terminal=media-read-failed: the file's bytes are of format "<name>", which is none of the picture
and sound formats this proxy reads`. `<name>` is FFmpeg's name of the format; `of another format` stands in place of
`of format "<name>"` when the name holds anything but lower-case letters, digits, `_` and `,`.

Two other ends of ffprobe are statements about the file: it ended with an error and printed `Invalid data found when
processing input` after the address, or it read to the end (exit 0) and printed errors. Each is written twice:
`ffprobe could not read <url> (exit <code>): <what ffprobe printed>`, where `<url>` is the proxy's own address of the
file's bytes, and `media request=<id> terminal=media-read-failed: ffprobe could not read the file.`, whose sentence is
what the viewer is answered. The result is kept.

Any other end says nothing about the file: a signal, a start that failed, any other text after the address, an error
without a line of the address, and `Stream ends prematurely at <n>, should be <m>`, whatever is printed beside it.
Each reader that is answered with such an end writes `media request=<id> terminal=media-read-failed: <message>`, where
the message of an ffprobe that ran is `ffprobe did not read the file (<signal or exit code>): <what ffprobe printed>`.
That end answers every reader of the probe until a playback plan of the file is asked for or bytes of the file arrive;
each of the two begins one new ffprobe.

## Where a version 0 `ctts` holds negative composition offsets

Written once per track of a file by the container orchestrator when an MP4 or MOV `ctts` box of version 0 holds an
offset below 0, whichever reading (media info or packet index) meets the table first (torrent-tv/meta#504):
`mp4 "<file>": ctts version 0 holds negative composition offsets (smallest <n> ticks at <timescale>); read signed, as ffmpeg reads them`.
`<file>` is the label of `container: mp4 for "<file>"`, the file name escaped as a JSON string without its surrounding quotes (`JSON.stringify(name).slice(1, -1)`), so a
quote, a backslash and a control character (`\n`, `\r`, `\t`, `\uXXXX`) appear escaped; `<n>` is the smallest offset of the track and `<timescale>` its `mdhd`
timescale. The reader takes every offset signed, as ffmpeg's mov demuxer does, for version 0 and version 1. No line is
written for a version 1 `ctts` or for a version 0 `ctts` with no negative offset.

## Where a subtitle's Cues are not used

Written once per subtitle track of a Matroska file by the container orchestrator, at the first packet read that finds
that the Cues cannot tell where the track's lines are (torrent-tv/meta#261):
`matroska "<file>": Cues not used for subtitle track <n>: <reason>; read from the first cluster`.
`<file>` is escaped as in the line above and `<n>` is the file's track number. The line comes while the read still waits
for its bytes: reading from the first cluster may take minutes, and the `needs bytes=` lines after it are of that read. `<reason>` is one of:

1. of the whole table: `they have no stated size`, `the SeekHead names a place that holds none`,
   `they could not be read to their end`, `their last element is cut short`, `an entry could not be read whole`,
   `an entry is larger than one read`, `an entry holds another entry`, `they hold an element that is no entry`,
   `an entry names no track`;
2. of the track: `they have no entry of it`, `an entry has no CueTime`, `an entry has no CueClusterPosition`,
   `an entry has no CueDuration`, `an entry has a CueDuration of 0`, `an entry names a place outside the clusters`,
   `a block has no duration`;
3. of a stretch: `an entry names a place where no cluster starts`. The track's other stretches are still read from their own places.

A track with several reasons has the first one met. No line is written for a file without Cues,
one in which neither the elements before the first cluster nor the SeekHead name any.

## Where the index of an OpenDML AVI is read in parts

Written by the container orchestrator (torrent-tv/meta#503) when the parts read first cover an interval, and when the
index is whole; once each for a file's container, and one line alone when the first interval needs every part:
`AVI "<file>": index holds <n> of <m> parts, <bytes> bytes, covers <s> s of <d> s, <ms>ms after it was first asked for`.
`<file>` is escaped as in the lines above. `<m>` counts the parts of the picture and sound streams and `<n>` those read.
`<s>` is the time up to which each of these streams is read, and `<d>` the film's length.

A reading that lacks several ranges of the file writes one line for them,
`media request=<id> needs <n> ranges of <sum> bytes, <first start>-<last end>`; one range is `needs bytes=<start>-<end>`.

## Where a subtitle track's `TrackTimestampScale` is taken as 1

Written once per subtitle track of a Matroska file whose `TrackTimestampScale` is not a finite number above 0, by the
walk or by the packet read, whichever has the track table first; the track's lines are timed with 1, the format's default:
`subtitles "<file>": TrackTimestampScale of subtitle track <n> is not a finite number above 0; taken as 1`.
`<file>` is the file's name, escaped for a log line, and `<n>` is the file's track number.

## Where a text track of an MP4 is not read

Written once per text track of an MP4 or MOV file by the container orchestrator, when the packets are first read
(torrent-tv/meta#588): `mp4 "<file>": subtitle track <n> is not read: <reason>`.
`<file>` is escaped as in the lines above and `<n>` is the track's `tkhd` id. `<reason>` is
`it states <s> bytes of samples in <c> bytes of the file, more than 2 times them`, where `<c>` counts each byte the
samples cover once, or `it states samples up to byte <e> of a file of <f>`. The track stays in the list and gives no
cues; the film and its other subtitles are read.

The walk over the bytes held writes, once per track and reason, for a track of any file whose cues could not be read:
`subtitles: the cues of track <n> of "<file>" could not be read: <reason>`. `<file>` is at most the first 40 characters
of the name. The walk goes on to the file's next track. Bytes that have not arrived are no such reason.

## Host-load lines

Written by `HostLoad` (`services/encode/quality/HostLoad.js`), each from a reading of the machine and the one before it.

- `host-load: ffmpeg=<p> proxy=<p> system=<p> iowait=<p> cpu=<MHz> temp=<C> encoders=<n> running over=<s>s
  available=<p> for-encoders=<p> free=<p> ...`: the machine's reading over the interval, written while an encoder runs
  and, while nothing runs, while an output is watched. `ffmpeg`, `system` and `iowait` are shares of the whole machine
  over the seconds `/proc/stat` itself counted between the two readings (busy + idle + iowait of its `cpu` line), not the
  wall clock times the cores (`shareOfMachine`, `services/encode/host-load.js`); on a host without `/proc/stat`,
  `ffmpeg` is over the wall clock times the cores and `system` and `iowait` are `n/a`. `proxy` is the proxy's own CPU
  over the wall clock times the cores. `over` is the wall clock interval. `available` is the share other processes
  leave the proxy; unknown is `n/a`, never zero. `ffmpeg=at least <p> (a run was not read; availability kept)` means one
  run's counter could not be read and the previous availability stands. An encoder told to stop is read until its process ends;
  when it is gone and its time is not booked yet, the next reading covers both intervals, so its `over` is longer.
  `ffmpeg=n/a (refused; availability kept)` follows the warning below.
- `host-load: ignored a reading over <s>s that is not a share of the machine (<name>=<p> ...); availability is unknown
  until the next one` (warning): a share fell outside 0 to 1 beyond one clock tick over the wall interval. When only the encoders' share
  (`process`) did and an availability is known, it ends with `the last availability stands` instead. When only `iowait` did,
  the availability is computed all the same and the line ends after the bracket. With the
  divisor of `/proc/stat` a system or iowait share is refused only when its counter went back; a process share can
  still exceed the machine.

A tick with encoders running and a tick with none compare with the one previous reading, whichever path took it, so a
switch between them keeps the availability known. The availability's state (undetermined before the first share, then
unknown or known) is said once at each edge, never for a state that continues:

- `host-load: availability known`: the first determination, when it is known.
- `host-load: availability unknown (<why>)`: the availability became unknown; `<why>` is the refused shares as the
  warning above names them (`system=107%`), or, when no share was refused, `no reading of /proc/stat` (a sample has
  no reading: a host without `/proc/stat` says this once), `the readings' clock did not advance` (both read, no wall
  time between them) or `/proc/stat counters did not advance` (both read, no machine seconds between them).
  While it is unknown the processor input of the start forecast is unknown.
- `host-load: availability known again after <s>s`: the availability is known again, `<s>` seconds (one decimal) after
  the unknown line.

## Quick triage

- Rewind/seek bug (hold 0ms → 500): HA `hold ... failed after 0ms → 500` + `encode-run` lines for the same `<sessionId>`, and DO `client.log` `[client ...] fragLoadError / levelLoadError 500` for same `sn`.
- Cushion / link budget: HA `memory: rss=... anon=...` and `cushion` lines; DO `[eta]` / `[cushion]` from client.
- Update check: `ssh ha "sudo docker exec hassio_cli ha apps info b34a1737_torrent_tv_proxy | grep version"` and `ssh ha "sudo docker ps --filter name=app_b34a1737_torrent_tv_proxy"`.

## Related

- [`ha-addon/docs/host-update.md`](https://github.com/torrent-tv/ha-addon/blob/main/docs/host-update.md) — updating the add-on on a host through `hassio_cli`, and which encoder it chose.
- `docs/container-architecture.md` — what container/track classes log and where.
- `routes/api/client-logs/post.js` and `server/routes/api/client-logs/post.js` — the two receivers; both sanitize the same way (control chars → space, `MAX_LINES`, `MAX_MSG_LEN`).

### Actual first-frame action evidence (wait-trace version 2)

The opt-in `[wait-trace]` JSON record format extends the existing version 1
diagnostic. `contract/actual-trace.js` is shared with the browser; no playback
decision reads these records. Every record has `version: 2`, `producer`
(browser, proxy, worker or relay), opaque producer `incarnation`, positive safe
integer `sequence` and monotonic `at` (milliseconds in that producer).
The sequence is local evidence identity, not an application state revision.
A delayed terminal observation or owner-captured job start includes `observedAt` (the later same-clock
receipt); the stream's chronological checks use that receipt when present.
Forwarded worker records retain their original incarnation and sequence.

| Event | Fields and owner |
| --- | --- |
| stream | Exactly one `phase=begin` at sequence 1; exactly one `end` includes `highWater`, its inclusive last sequence. No record before first opt-in observation. |
| input | Browser `page` (equal to producer incarnation), opaque `input`, `kind` (open, playlist, seek, switch), `originAt` on browser clock, begin/end and terminal outcome. |
| action | Browser `page` (equal to producer incarnation), `action`, frame `revision`, original `originAt` in ms, begin/revise/end, terminal outcome for end (success, failed, cancelled, superseded, timeout, no-frame). A terminal outcome closes its revision. Only a strictly higher revision with `kind: retry` can reopen the same action and original origin after failed, timeout or no-frame. Every prior outcome remains part of the evidence; success, cancelled and superseded are final for the action. An old or duplicate terminal is invalid. Optional `endedAt` is actual end. If confirmation arrives later, `at` is the captured end and `observedAt` is the later emitter capture; both are on the same clock. |
| identity | Owning producer `page`, `action`, optional revision, a typed reference to input, source, file, output, wait, attempt, overlay, overlaySequence, consumer, request, transport, frameScope, parent or child. Either named fields or `relation` and `value` identify a relation; input and parent/child references must resolve. References are opaque strings or nonnegative safe integers. Text handles use only letters, digits, underscores and hyphens: address and filename separators are not admitted. The identity of a request can also carry `seekId`, the id of the seek under which the page sent it, or null when it had none; it is no relation. |
| job | Owning process `job`, `resource`, `process` (audit process code), `phase` (demand, queue, eligible, start (begin alias), suspend, resume, end, cache); end has a terminal outcome. Optional blocker, predecessor, jobOwner, competing are identities, not free-form descriptions. |
| dependency | Observing producer `jobOwner` incarnation, `job`, `page`, `action`, phase attach/detach/satisfy, optional revision, relation (demand/predecessor/envelope) and child. The job owner emits edges; every attachment is resolved. It neither starts nor cancels a job. |
| cache | Observing proxy or worker `page`, `action`, `resource`, `cache`; a retained source result creates no new job. |
| quantity | Job owner `job` (must resolve), `unit` from the finite vocabulary (bytes, pieces, segments, frames, items, requests, seconds, ms, packets, operations, count, samples, files), total/done/remaining, `activeMs`, `sampleStart`/ `sampleEnd` on owner's clock; `provenance` measured/derived/projected. Unavailable uses reason, inapplicable uses no invented values. |
| clock | `page`, `action`, `revision`, `seekId` (opaque text or null), `request`, `epoch`, `owner`; receivedAt, captureStart, captureEnd, preparedAt are monotonic ms on capture owner; sentAt and receiptAt are monotonic ms on requesting owner. These determine ageMinMs and ageMaxMs. Request joins match all five scope keys; an identity without `seekId` counts as null. Age minimum/maximum in ms are same-clock interval arithmetic, or both are absent with an explicit reason. |
| loss/discontinuity | Producer names a bounded reason and optional count or affected owner. Missing begin, end or intermediate sequence and conflicting duplicate observations make replay incomplete. |

The browser's `x-ttv-actual-context` header carries exactly page, action,
revision, consumer, seekId and request; `seekId` is the id of the seek present in
the page when the request is made, or null. The proxy checks consumer ownership
at the existing viewer boundary and transports only verified claims. A request
whose `seekId` differs from the viewer's adopted seek keeps its identity record
and is no demand of a job; when a seek is adopted, a demand that names another
seek is detached and the job goes on. No raw
media URLs, names, arbitrary error strings or query values are fields of a
version 2 record. A source or encoder resource is represented by an opaque
handle. The worker receives validated context across its RPC boundary and
records one W1 job per acquisition, independently of the number of requests
joined to the pending promise. Joining after instrumentation was initially
disabled reports lost initial evidence. Both main-thread and retained-worker
cache hits are observations, not acquisitions. Encode jobs use their actual
output's identity and the viewer owner's exact file/output membership; a
failed or stopped job does not satisfy the dependency.

The separate `x-ttv-opening-generation` value opts an accepted proxy request
into typed opening work. This value is not a seek ID and provides neither
playback authority nor a second request name. For example, `2` and `"2"`
name different diagnostic generations. A generation without a valid matching
actual request does not establish a remote scope.

The legacy wait can end while the browser still opts into delivery evidence.
The proxy checks the actual context independently of the legacy wait headers.
For a forwarded delivery, the current viewer and exact admitted forwarding
occurrence still establish ownership. Actual-only requests do not write
version 1 wait records or add a legacy wait or attempt to the typed identity.
Owned ordinary actual-only output requests do not enter the opening ledger;
their response operations are observed independently.

The header is capped at 1024 bytes and identities at 128 characters; JSON is
capped at 1900 bytes (below the browser log receiver's 2000-character cap).
Invalid or oversized version 2 log lines are represented by loss instead of
truncated JSON. Source subscriptions retain at most 64 sources, 64 demands per
source, and 128 tracked jobs per source; subscriptions expire after 30 minutes.
These bounds affect evidence only; overflow/expiry is reported as loss. The
reader uses the recorded identities and owner-local sequence, never nearest
timestamps. In closed-window replay, an unfinished or repeated stream
endpoint, unresolved action/job/cache/quantity/request reference, or attachment
without detach/satisfy cannot establish complete evidence. Loss or expiry
detaches evidence, not the underlying operation. A worker resource alias stays
stable until release; capacity refuses further aliases with explicit loss. A
late-traced acquisition uses the original owner-captured start and reports
missing earlier evidence.

#### Exact request clock witnesses

`clock-witness` names `page`, `action`, `revision`, `consumer`, `seekId` and
`request`, the native proxy incarnation `owner` and its performance time
origin `epoch`. Its phase is `accept` or `prepare` on the proxy and `send` or
`receipt` in the browser. `boundaryAt` is the captured mark on the emitting
clock; `at` is when the evidence was written. The proxy uses its route receive
and response preparation marks, even when the ordinary opening hook marks
occur at other instants. The browser may learn the native proxy identity on
the reply, so its captured send is published with receipt before the clock
observation, not backdated. These records do not replace or repeat an
`opening-witness`. Only a complete exact request quartet can place the remote
clock; an old role alias, missing identity or incompatible epoch cannot.

#### Readiness, subtitles, frames and display

The observation rows identify the browser `page`, `action`, `revision` and
`seekId` (null for an open); `consumer` and `request` join the view and the
request clock where available. A proxy row has an accepted request. An unresolved action, request, or reused result makes replay incomplete. Replay
exposes accepted, undisputed rows in `observations`, ordered by sequence
within each incarnation. Browser and proxy clocks are independent.

| Event and owner | Phases and evidence |
| --- | --- |
| `readiness-observation` (proxy) | `computed` has the readiness service interval `serviceStart` to `serviceEnd`, in proxy monotonic milliseconds. `running` points to the same `result`, with no new service. If the run serves a retained result, the retained row also names that run as `predecessor`. `retained` points to the kept result and carries the re-aged delay. `delayOrigin` is the proxy clock mark from which the response's `delaySeconds` counts. `stale`, `failed` and `skipped` preserve the observed disposition. A failed source read may still produce a fallback verdict with a stated delay origin. A verdict can carry required subtitle state, position, continuity horizon, buffer, reserve and required stock (seconds). |
| `readiness-observation` (browser) | Request, response, evaluation, scheduled and observed retry, release and end are page-side facts. Request locators and the existing request clock connect them to the proxy evidence. |
| `subtitle-observation` (proxy) | The chosen track's `list` names its selection, packet count and bounded prefix of exact packet table ordinals. `index-pending` names unavailable index ranges before the cue read. `missing` reports byte ranges; ranges are file-relative with exclusive ends. `rangeCount` gives the full range count and `truncated` marks a bounded prefix. `read` brackets a completed packet read; `published` counts changes accepted by the material store and gives its local `cueRevision` and native `material` writer identity when recorded. `unchanged` and `rejected` carry no accepted cue count. `stale` records an obsolete demand even if the shared file still gains cues. Publication precedes transport and browser installation. |
| `subtitle-publication` (proxy) | The actual material writer publishes accepted cue mutations with its native `material` UUID, `track`, `cueRevision`, `cueCount` and up to 32 exact `[row,stamp]` pairs. Each stamp is the immutable native cue-cell clock; it arrives atomically with the record in material synchronization. `truncated` marks missing or over-bound locators. The trace envelope alone names the proxy owner; publication can be shared across viewers. |
| `subtitle-observation` (browser) | Browser selection, installation and veto have browser-local selection identity. An installation may report `changedCues`, exact contributing `[material,row,stamp]` locators (up to 3, conservatively bounded for maximum-length identities) and `unlinkedCues`; removals without exact provenance remain unlinked. Replay resolves a locator to one undisputed native publication of the same track, preserving owner, revision and sequence in `subtitleLinks`. Ambiguous, absent or incomplete proof remains unresolved. The proxy selection alias and browser selection identifier are not a publication join. |
| `frame-observation` (browser) | Intent, report, hold, permission, play and frame evidence are tied to the action revision. `frameAt` and `confirmedAt` distinguish physical observation and confirmation. A decoder counter is evidence of decode. A terminal disposition stays associated with the action that produced it. |
| `display-observation` (browser) | Rendered, cleared, unshown and missed estimates keep the overlay sequence, forecast revision and visible label when observed. Text insertion and paint evidence have distinct meanings. |

#### Opening-work records and cuts

The opening records use the same version 2 envelope. `row` names the audited
operation, such as `P2` for the file statement, `P4.1` for segment input ranges
or `W5` for startup verification. Physical work has an opaque `op` scoped to
the owner's `incarnation` and tied to a `resource`. `scope` contains page,
action, revision, consumer and generation. A scoped witness also names its
`request`. Only the browser can supply its connection `attempt`.

| Event | Fields and meaning |
| --- | --- |
| `opening-op` | Owner, row, operation, resource and actual phase, including queue, acquire, dispatch, start, suspend, wake, release, end or discard. A predecessor or milestone is part of the actual owner operation, not a second service. |
| `opening-link` | Exact demand `edge` and scope with attach, detach, satisfy or retain. Multiple callers may share one operation; ending one edge does not end the others. |
| `opening-work` | Unit and provenance, and only the known parts of total, done or remaining. Active time and sample marks are on the owner clock when known. A known partial amount can coexist with an unknown total. |
| `opening-range` | Owner file and normalized half-open byte intervals `[start, end)`, with a kind (requested, completed, missing, raw-map or merged-map). Use the union of completed intervals for work done, not the sum of overlapping reads. Map revision, pass, segment and selection are included where observed. |
| `opening-cache` | Cache kind, result and kind-specific proof. `hit` needs the actual returned resource or answer. `joined` means pending promise, not hit. `miss` means absent; `unknown` names why the branch was not observed. |
| `opening-state` | Scoped state and bounded reason. The browser may report its own dependency on unknown or blocked remote work, not certify remote completion, a hit or byte ranges. |
| `opening-retry` | Actual arm, wake, dispatch, discard or end. A timer arm carries its schedule and due marks; a resource wake has no invented due mark. |
| `opening-witness` | Opaque `link` and actual request/worker/signal handoff phase. A native signal answer has no HTTP action scope. Proxy `reject`/`reject-reply` with `seek-not-adopted-at-intake` is attempted-only evidence for P3 (plan) or P1 (stats), not accepted work. |
| `opening-cut` | Browser marker with scope, attempt and original input time. The marker's sequence is the browser watermark. `intent` establishes the input origin, before state need be observed. The observation cuts are `early`, `first-dispatch`, `first-progress`, `plan` and `no-plan`; a direct no-plan cut needs adopted route evidence. |

A read-only playback-plan request may reach its authenticated source before
the requested viewer seek is adopted. The opt-in proxy records that fact at
intake and matches it to the finished successful HTTP reply by the original
attempted scope and request. Only the matching browser send, receipt and
adoption can use the pair at its plan cut: it marks missing P2, P3, P4, P4.1,
P5 and X1 evidence as unknown. It never grants ownership, sets work to zero,
displaces an independent observation or changes the ordinary reply.
Its attempted-only record expires with that native request. A complete
contrary P1 or P3 negative bracket for the same selected positive P3 request
leaves a gap; a different request does not. A P1 bracket is never proof of
a negative P3 plan intake.
The selected proxy PlanWait can supplement a browser cut without importing
unrelated proxy rows, but a reused operation or edge identity anywhere in
its admissible prefix invalidates that evidence.

The same-source, forwarded stats request (`A11`) also has an attempted-only
P1 intake when the viewer has not yet adopted the requested seek. For the
matched GET `/api/sources/:sourceKey/stats`, both positive and negative
ownership use the ordinary handler's normalized route `sourceKey` and
its literal query `consumer`. The ignored `sourceKey` and `consumerId`
query aliases can neither grant nor deny that ownership. At
first-dispatch the exact intake can enter the owner view, not browser
knowledge; replay does not use the later reply at that cut. First-progress
requires the same intake and actual successful terminal witness plus the
browser's matching send, receipt and adoption. An unmatched or conflicting
bracket leaves a gap. Neither a later plan nor a successful HTTP status by
itself can supply the missing witness.

At the actual source registration dispatch (`A4`), W2–W5 can be unknown
with `no-snapshot` until there is current worker evidence. The local
registration must have its own demand before attachment, then its dispatch
and matching send. The selected proxy intake must be A4, not another
request's row. When a selected A11 dispatch or progress still has an exact
current `A12` demand and matching browser `PlanWait`, otherwise absent P2,
P3, P4, P4.1, P5 and X1 can be unknown with `dependency-pending`. The
A12 demand and PlanWait suspension must each precede their own attachment.
An already dispatched A12 requires its exact send after dispatch; an
undispatched pending demand does not need that later witness. These are
limits on what is known at the cut, not claims that remote work has not
begun. They add no operations, known quantities or held metadata, and they
do not erase a missing owner bracket.

Use the shared package's `reconstructOpeningCut` for live prefix analysis or
run the offline command on sanitized, producer-separated newline-delimited
JSON (each line can instead start with `[wait-trace] `):

```sh
node scripts/replay-opening-trace.mjs --browser browser.ndjson --proxy proxy.ndjson --relay relay.ndjson
```

The proxy input includes worker records. Omit the relay input when there is
none. By default the command checks the early and plan cuts of a single
opening (or early and no-plan for a direct result). Use `--page`, `--action`,
`--revision`, `--attempt` or `--kind` to select an opening, and `--sequence`
with `--kind` to select its exact marker. The output separates `ownerFacts`
from `browserFacts`, names gaps and reports coverage against the scheduler's
33 immutable inputs. It exits 1 if coverage is incomplete, 2 for invalid
input or arguments. This does not start the proxy or contact a peer.

A matching current retained contents answer (`A6`), or a retained metadata
lookup (`P1`) with `metadata-accepted` cache proof, establishes that metadata
is held (`W4`). Without current worker evidence it leaves discovery (`W2`),
peer arrival (`W3`) and verification (`W5`) unknown with reason
`no-snapshot`. Replay returns the actual records supporting that limitation,
not an invented worker operation, timestamp or zero amount. A current worker
observation of one of those rows takes precedence.

Worker discovery, wire, metadata and verification facts include independent
physical operation identifiers and eligible current command demand edges.
Known checked-piece counts with mixed disk and CPU service keep
`activeMs` unknown. The whole-source fallback checks actual retained files
again and, if its accepted command is still eligible, records a new
retained-answer proof within the original IPC bracket. Retirement or source
forget does not grant that old command a new retain.

An accepted non-pending plan can record `branch-selected` and scoped
`not-released / not-reached` for `P4` and `P4.1` when the live output owner
counts no relevant outputs and the playback-map owner has no current
playback demand. Preparation and native-only maps do not count as playback
demand. A count of zero outputs is not a measurement of unfinished map work.
The branch observation creates no map pass.

`X1` can report `inapplicable / skipped-native` when accepted tracks, media
and any required index came from the same current native container, and the
accepted plan has no required probe. An extension, missing log or cached
base plan does not establish that fact. Actual partial maps and historical
range results remain observations, not proof of current full range
resolution or of a retained current cache answer.

Replay admits these logical branch dispositions within their exact request
bracket without inventing a physical attachment. Actual current map or probe
work takes precedence over a superseded earlier negative branch. A current
worker terminal and matching satisfied demand take precedence over their
earlier wait, while keeping the original wait among the facts. An actual
held-wire observation without a captured arrival and an actual verification
skip retain their scoped unknown or inapplicable states instead of a
fictitious service completion.

The owner prefix ends at the exact witnessed acceptance or preparation
record. Equal link identifiers do not bridge different owner epochs. A
resource-driven plan retry requires its earlier wake on the same operation;
explicit pending edge, link or request identities must agree where both are
observed. A files retry can change request and attempt only by preserving its
exact prior pending link and proving the actual timer wake. A retained cache
hit needs the owner's returned-answer proof, not an earlier successful read.
An adopted direct result must match the no-plan marker's locator and the
same current browser operation. Its unused proxy plan and probe prerequisites
are off-path; any separately observed real work remains evidence. A detached
native offer is not current Signal evidence. Overflow or capture loss in the
applicable prefix is a gap even if the remaining rows appear complete.


#### Shared work in the actual trace

Use the same opt-in, envelope, size limit, loss records and clock rules above.
`reconstructActualTrace(records).work` contains validated work events, ordered
inside each producer incarnation. A job reference is `job` and the optional
`jobOwner`, defaulting to the emitting incarnation. Only the proxy and worker
emit authoritative work records, and the primary job cannot name a foreign
incarnation. Related jobs and samples may be explicitly referenced across
owners. A sample belongs to its emitting incarnation too. Repeated delivery
of the same reading contributes once. Conflicting readings are compared even
if they use the same owner sequence. If they agree on the observation's
identity and bracket, replay keeps only an unavailable reading for that
bracket; otherwise it reports the conflict and omits the sample. Conflicting
duplicates and unresolved references make replay incomplete without discarding
independent observations.
Choose each owner's inclusive sequence cut before replay. For a time cut on one
clock, use `observedAt ?? at`. A later derived opening or measured rate cannot
supply an earlier cut. The same reader returns `quantities` separately from
`work`: validated job quantity snapshots in owner sequence order. Known
done and remaining amounts balance the known total, and their sample interval
and active duration fit the producer's own observation clock.

| Event | Fields and units |
| --- | --- |
| work-link | Job reference and `relation`. The `value` for source, output, run, claim, resource and sample is an opaque handle, for file, track and segment a nonnegative ordinal, for label a process code. A sample in another stream includes `sampleOwner`. Predecessor and envelope use `relatedJobOwner` and `relatedJob` instead of value. |
| work-range | Job reference, source, coordinate (file or piece), corresponding file or piece ordinal and half-open byte offsets `[from,to)`. Demand-add and demand-remove require `demand`. Worker W8 owns piece-coordinate requested, arrived, failed and cancelled with one `attempt` per accepted block request, and piece-coordinate verified. A block result fits its earlier request and precedes that job's terminal edge; a live cut can still have an open attempt. Worker W9 owns piece-coordinate written and write-failed, and gives readable or withdrawn edges in piece and file coordinates. W10 reports worker residence in file coordinates; proxy input-copy residence is separate. Only worker W7 file coordinates can report selected or deselected, which refer to the effective library coverage. The remaining phase is retained. Worker W10 may add `arrival-projected` on file byte ranges, with a finite nonnegative `availableAt` in Unix milliseconds, including fractions. |
| work-claim | Job reference, claim, resource, kind (memory, storage or slot), phase (requested, granted, held, refused, unknown, reused, withdrawn or released). An observed amount has a unit (bytes or count). Refused, unknown and withdrawn carry a bounded reason. |
| work-member | Job reference, resource, scope, kind (active or competing), phase (join or leave). Each edge changes membership at its own sequence. |
| work-service | Optional job reference, sample, resource, kind, provenance and `sampleStart` through `sampleEnd` in owner-local monotonic milliseconds. Measured and derived readings include scope, calibration and model (effective or intrinsic). Measured readings report observed work and timing. Derived or projected quantities retain their own provenance instead of claiming measurement. Include total, done, remaining, activeMs and blockedMs only when supported by that evidence, and name the unit for any work quantities. Omit unknown active or blocked timing and unobserved capacity rather than infer them from unrelated fields. Known progress must balance and known active or blocked durations must fit the sample interval. A measured proxy resource-only stretch-copy sample calibrated as `copy-busy-period` requires `unit: bytes`, finite positive and equal `total` and `done`, zero `remaining`, a positive `periodMs` (the original sizing elapsed time, not active time or the trace bracket) and an integer `participantCount` from 1 to 128. No other sample carries these fields. Capacity is paired with capacityUnit. Output readings identify the output and any known path (copy or encode), codec class and configuration. Unavailable carries an interval and reason. Inapplicable carries the interval alone. Projected W10 availability carries the bracket and optional comparable `ageMs`, not a service rate. |

`job` accepts a bounded reason, including paused, starved and stopped, and
the additional processes W10, Memory, Header, Stretch, Open, Stopped and
PacketWalk. Work identifiers exclude paths and raw hexadecimal torrent hashes.
Service kinds are download, storage-write, availability, header-copy,
stretch-copy, packet-lock, packet-walk, packet-read, open, processing,
publication and reconcile.

W7 keeps each output's resolved consumer ranges separate from the merged
swarm selection. A change in attribution alone does not reapply the map.
W8 queues one identity for each accepted request, including each retry; the
arrival is separate from the library's positive hash check. If a selection
call dispatches synchronously, W7 observes effective non-stream selection
(including the library's current piece offset) or reports a bounded gap.
Native collection can retire a prefix or the last, possibly short, piece.
Report the changed file bytes at observation; do not wait for a later no-op
deselect or infer a withdrawal of demand or readability. A conflicting
producer, process or resource for a job leaves its work and quantities out
of replay, without discarding independent jobs.

W9 separates the store callback from readable residence. A pending first
write establishes neither readability nor active storage membership.
Success records written bytes; a failure records a bounded outcome and
keeps the original error for the caller, not either trace. The callback
brackets the operation but does not measure active storage service. W10
links `capture-<revision>` to the same file. A requested forecast with no
usable arrival ranges is unavailable over its original bracket unless
the file is already observed readable. The typed subscription does not
turn on the worker's raw legacy logs.
A `capture-gap` marks missed or unavailable range attribution, including
a reattachment across a gap or native-map ranges already merged upstream.

```mermaid
flowchart LR
  Map[Priority map] --> Register[Worker demand] --> Selection[W7 effective selection]
  Collection[Native offset advance or removal] --> Selection
  Selection --> Ask[Block attempt] --> Arrival[Block result]
  Arrival --> Verified[Observed hash verification] --> Store[W9 write callback]
  Store -. Separately observed .-> Resident[Store reports readable bytes]
  Resident --> Stats[W10 file statistics]
  Stats --> Forecast[File arrival dates or unavailable]
  Resident --> Header[Header copy]
  Header --> Stretch[Deferred copy]
  Header --> Open[Run starts]
  Open --> Read[HTTP input read]
  Read -->|Already readable| Answer[Input answer]
  Read -->|Deferred range unresolved| Wait[Reader wait]
  Stretch --> Readable[Deferred range becomes readable]
  Wait --> Answer
  Readable --> Answer
  Open -. First-output bracket only .-> Safe[First safe closure]
  Answer --> Safe --> Publication[Segment publication]
```

- PriorityOrchestrator records changed publications. WorkerTorrentPool passes
  the actual posted W7 job reference to the worker. DownloadMaps carries the
  originating job through byte resolution and queued publication. The envelope
  links connect the viewer and output to the post, worker application, window
  changes and selection. DemandRegister records replacement, withdrawal and
  clear. Selection links each overlapping window to its original addition,
  including those added in earlier register revisions. Reattaching to a
  resident torrent snapshots the live windows under the current source alias.
  The worker's `revision-*` link names the source's register revision.
- W8 observes accepted wire queue entries and their callbacks. An attempt is
  a separate physical request even when its range overlaps another. Sum the
  requested lengths per attempt for traffic. For useful bytes, union the live
  W7 demand intervals per source and file and subtract readable file spans.
  A W9 put callback reports only the write. The worker observes verification
  and consults store location for readability. Withdrawal removes coverage.
  Piece and file coordinates describe the same bytes in different projections.
- W10 links `capture-*` to the source snapshot revision. Its quantities
  describe current resident bytes and, when known, supply sample count and
  worst wait in seconds. Projected dates keep the worker's sub-millisecond
  value for this file's byte ranges. That is not a byte counter for delivery.
  The speed counter exposes
  no service start, so the download interval is marked not-measured. Use W8
  for observed delivery. Repeated status is a snapshot, never new traffic.
- ViewerRequests and Renditions record P6 allocation and reuse. EncodeRuns
  links P7 picture and sound to one reconcile and labels each participant.
  P8 covers resolution retries, admission and preparation. PacketWalk keeps
  the lock wait, read byte counts and packet-table coverage separate. A table
  count can include previously retained packets; no active walk/read duration
  is inferred from asynchronous call time.
- Header and Stretch record requests for half-open file ranges and known byte
  counts at the batch boundaries. Pending reader calls are competing work, not
  measured active transfer. A complete batch records copied bytes and a
  separate unavailable service bracket. When the sizing busy period ends,
  `EncodeInputs` records one resource-only `stretch-copy` sample on
  `torrent-thread-reads` if the existing sizing reading qualifies: every
  admitted input's whole copy succeeded, the credited byte count is positive,
  and the sizing clock measured positive elapsed time. The observed
  `periodMs` is that sizing elapsed time; derive the effective rate as
  `done / periodMs` in bytes per millisecond. The separate monotonic
  `sampleStart`/`sampleEnd` bracket observes the period, not active or
  blocked time. The declared `participantCount` counts the distinct
  physical original-input jobs in the period, including header reads and
  failed or partial work that contributes nothing to the sizing byte count.
  If the observation misses contenders or exceeds the scope limit, the
  producer reports the aggregate unavailable. A replay cut exposes the rate
  only when its distinct authoritative Header and Stretch links on the same
  resource and proxy incarnation match the declared count. Cross-owner
  references do not count. A participant's lifecycle owner is omitted or
  matches the emitting incarnation. Its actual start `at` is no later than
  `sampleEnd` and its end `at`, if known, no earlier than `sampleStart`.
  Neither link time nor `observedAt` establishes participation. Missing links
  or contradictory participant evidence leave the bracket unavailable;
  later valid links can complete a genuine live prefix. A period the sizing
  policy did not use emits no aggregate.
  Neither a batch bracket nor that shared rate establishes exact overlap
  with the encoder's opening. OriginalInputStore
  traces the physical allocation once: an existing part first seen after
  opt-in is held (not newly granted), reuse and withdrawal name each lease's
  covered ranges, and the last release only withdraws readable coverage at
  actual discard.
- MachineBudget keeps a measured allowance claim open until replaced or
  withdrawn. Measured zero is a grant of zero; a missing free-space reading
  cannot turn the conservative applied limit into a measured allowance.
  A scheduler refusal is recorded at the capacity gate, even if nothing
  reaches the builder. Pending input under an allowed plan is not a refusal
  by that gate. The committed run-place claim ends when the scheduler no
  longer counts the run. Device slot visibility can remain unknown.
- The run token joins first input (F1), first safe closure (F2), and successful
  segment publication (P11). F1 and F2 starts observed within the existing
  bounded, opted-in source lifetime survive a gap between demand memberships.
  A later matching demand attaches to the already observed job, not a new
  start. The start uses the encoder owner's measured time, with the actual
  observation time preserved separately when it differs. A future capture
  claim is a loss, not a change to the observer's clock. The bounded output
  alias names the actual session object's lifetime through a weak reference,
  not a reused output name, and does not retain its media. The input file
  link names the physical file read, which can differ from the
  viewer's selected file on the demand identity. Only the matching owner
  terminal resolves the job; an unobserved start remains a loss.
  Open brackets the proxy's first safe output or
  the end without one; the decoder-ready instant remains unavailable. A
  derived opening residual carries milliseconds as a quantity and identifies
  its run/output/startup calibration, not as an observed service interval.
  An `/encode-input` read awaiting its original input's deferred lease starts
  its own `Stopped` job on `encode-input-read` with reason `starved`, linked
  to the run. This includes a read of a resident suffix when its lease still
  awaits adjoining bytes. It ends when the read can answer or the wait is
  abandoned. A read not awaiting a lease adds no blocker. These are known
  reader wait intervals, not active copy time or periods of device inactivity.
- A closed-piece processing sample reports produced media seconds in the slice,
  proxy-observed active and blocked milliseconds, and the commanded reference
  track's codec and bounded configuration. Copy uses the selected track
  (including sidecar audio); encoding uses the output codec in the command.
  These samples are effective, not intrinsic. An intervening competitor change,
  even a join followed by a leave or a same-output replacement, makes the
  slice's scope unavailable. Overlapping read waits, pause, starvation and
  stopping are separate blocker jobs. Their union removes the run from
  trace membership once without changing the run clock. A processing slice
  overlapping a deferred HTTP read has unavailable device timing.
  Instantaneous quantities for a finite original-input stretch track its safe
  prefix and remaining commanded media, not the service of the latest slice.
  At a changed readiness observation, the processor model link preserves the
  schedule's effective, intrinsic or mixed (`both`) choice. Use interval union
  only where the required boundaries are observed. Apply no further contention
  charge to a usable effective reading.

#### Delivery and browser processing in the actual trace

The version 2, opt-in `delivery-*` records distinguish which material is
ready, which bytes were actually read and sent, and which selected browser
buffers were updated. They do not feed the forecast, continuity gate or
transport policy. The shared dictionary is linked from the
[delivery evidence design](../openspec/changes/archive/2026-12-30-ttv-600-delivery-trace/design.md).

| Event | Measurement and proof |
| --- | --- |
| `delivery-edge` | A named owner and operation in an immutable viewing scope. Media and init serving distinguish the selected output's lifetime, retained header, actual file read/derive, matching publication or unproved recheck, local work, and response completion. Allocation/master checks are not production or delivery. Browser processing distinguishes accepted body, picture timing availability and consumption, parse bounds, and append queue, execution and acknowledgement. |
| `delivery-counter` | Cumulative bytes in one layer, direction and epoch. Local body bytes, application frame attempts, positively admitted frames, observed payload and accepted payload are alternatives, not amounts to add. A false native send is ambiguous; a true native return proves application admission, not a browser acknowledgement. A native association reading is aggregate and unassigned even if the channel carried one item. Queue backlog is a gauge, not payload or throughput. |
| `delivery-range` | Actual half-open media-second ranges of a matching browser buffer lifetime. Every declared slice is required. Missing range evidence is not an empty range. |
| `delivery-cut` | Exact browser operation, observation order and original input time. Cross-owner evidence is admitted through the actual request and response occurrence, not through equal timestamps, endpoint labels or apparent byte counts. |

Proxy `HTTP` distinguishes direct HTTP, in-process and loopback. Local
EOF measures the observed interval from request arrival to finish or early
close, not network delivery. The enclosing terminal records the outcome
without duplicating that interval. An early close cannot report an unseen
status. `Drain` records dispatch before entering native code and observes a
successful ordinary handoff only after a true return. The sampled
`native-send` edges distinguish the encoded header and ordinary binary
frames by `frameKind`; binary prefixes include exact framing overhead.
The measured encoded-header count fixes the receiving counter's side of the
receipt boundary for the request. At each sampled body receipt its own
cumulative application count must match a unique observed native handoff in
the same counter epoch. A neighboring or conflicting sample cannot prove the
occurrence. The actual handoff can be consulted to certify an earlier
dispatch; it does not admit its own later record into that cut. A browser
receipt proves the actual lane and causal dispatch prefix, not a later
native return. Transfer completion still needs the matching
final marker and the browser's accepted body. A cumulative sample at the full
byte count does not replace the final marker. Binary body frames and the
textual CloudEvent header have distinct counter epochs on the same lane.
The initial upstream receipt counts the actual encoded request. Body and
reader counters use initial, final and geometrically spaced samples;
intermediate callbacks are not a packet tape. A per-request cap records
overflow. Existing association heartbeat observations remain aggregate.
No separate sampling schedule is started.

An authenticated viewer report names one actual replica envelope and local
operation. It is observed only after the same native lane independently opts
in with a valid authenticated request for the replica owner's adopted seek.
Closure or replacement of the lane, store or seek retires that opt-in; the
report is still applied normally without it. The proxy does not borrow page scope from a preceding request,
infer full/reduced publication from the wire value, or send a per-report HTTP
acknowledgement. The actual report and demand dispositions are independent.
Allocation likewise distinguishes an observed current sound choice from an
unknown inventory or merely configurable route. A terminal refusal cut names
the current browser allocation's dispatch, response receipt and refusal in
that order, with one operation, request and attempt and the same native wire,
association and lane when present. A retryable refusal does
not witness this terminal; a refusal before media selection does not prove a
media item or buffer. A null read has no byte
quantity; a format judge can reject wholeness even when the product serves
that material. A previously held init releases when the owner actually
rechecks and obtains bytes, naming the matching publication when available
and otherwise marking it missing. Rejected or late traffic does not satisfy
a replacement body. Raw URLs, paths, labels, headers and payloads are not fields.

An explicit same-lifetime native buffer reattachment can cross a revision
without proving retained bytes. Each intermediate attachment must name
the same physical lifetime or an exact muxed logical membership; a discard
that marks the buffer superseded retires it. A complete retained sample outside the target
proves a seek miss. After a partial removal, replay uses only the intersection
with the earlier range; an unrelated surviving range cannot certify a missing
target. Completed separate sound must cover the known target if the picture
does. At a picture ACK, known current separate sound may still be executing:
its accepted body, matching parse, queue, live logical buffer membership,
release and dispatch establish an active append with no credited ACK or
range. The dispatch must belong to the acknowledged picture's viewing scope
and continuity and precede the cut. For a pending same-scope rebind to another
audio selection, the latest applicable owner observation must establish that
selection within the cut. The actual separate audio inventory may do so for
an automatic HLS switch, without a user-choice notification. A completed
append instead proves its own current membership, body, parser, ACK and
range; it does not require an earlier manual switch terminal. Stale native
membership, an unrelated pending item or an unobserved link cannot establish
that state. A playlist completes with its accepted body and successful parse,
not with an append. An init append can name a distinct parent media parse
on the same chunk; the init's own accepted or held map and physical
acknowledgement are still required. An init ACK never adds media time, even
if its native sample observes an already populated buffer.

Use paired, sanitized NDJSON logs (also accepts the existing `[wait-trace]`
line form). The replay command does not load the proxy, browser or media:

```sh
node scripts/replay-delivery-trace.mjs --browser browser.ndjson --proxy proxy.ndjson \
  --page PAGE --action ACTION --revision 1 --generation 0 --cut CUT
```

The result separates required item and buffer proof from physical competition
and unavailable internals. An accepted body can have zero link remainder and
still wait on the matching picture clock or be queued to append. Unknown
init size and unfinished parse work stay unknown. Same-clock wall envelopes,
queue spans, execution observations and contention have separate sum and union
figures; those figures are not processor time. Exit 1 is incomplete coverage;
exit 2 is an invalid input/selector.

The same ordinary live physical audio or video buffer can also be attached
to a different logical selection in the exact current action scope, as
when the viewer changes soundtrack groups. That attachment proves the
physical lifetime alone; its new logical selection requires its own exact
transfer, parse, append and range witnesses. Across scopes, for retained
pages, or for muxed logical membership, the selection remains strict.

#### Prediction cuts and outcomes (#265)

Four additive version 2 events record the model at its calculation, not a
later reconstruction of the wait. They use the existing bounded `[wait-trace]`
stream and its typed request ownership. The complete [record and replay
contract](forecast-prediction-trace.md) describes the fields and limits.

| Event | Evidence |
| --- | --- |
| `prediction-cut` | Begin and seal of one immutable `proxy-continuity`, `proxy-startup` or `browser-frame` cut, with original scope, native clock epoch, capture and origin marks, declared atom count and completeness. |
| `prediction-atom` | One bounded operation: original workload, predecessors, resource, service and projected release/start/finish, or explicit unavailable/inapplicable states. |
| `prediction-bind` | The physical owner's exact association from an opaque prediction target to a native operation and its applicable demand. A detached demand is not a successful completion. |
| `prediction-reference` | A running or retained proxy readiness reply's original result identity, without creating new computed work. |

`at` is the publication time; `captureAt` and `originAt` are separate native
monotonic marks. A cut has at most 128 atoms and each atom at most eight
predecessors. Rows must be no larger than 1900 UTF-8 bytes. Calculation
scope survives an unenumerable capture as an unknown `overflow` cut, loss
and incomplete seal. Missing scope, unjoinable physical identity, and unknown
service remain evidence of uncertainty, not inferred zero work.

Use the matching contract release to replay saved sanitized local records:

```sh
node scripts/replay-forecast-predictions.mjs --browser browser.ndjson --proxy proxy.ndjson \
  --page PAGE --action ACTION --revision 1
```

Either role file can be omitted. The report retains original cuts, demand
outcomes, distinct native executions, running/retained references, frame and
display observations, and signed error intervals. It allocates local versus
inherited error only when actual prerequisites and lane availability warrant
the original serial service model. Missing clock brackets or identity cannot
establish a number. This standalone command does not evaluate the #603 delivery
coverage checker, run playback, or read the network. Exit 0 means the selected
cuts are structurally complete, not that every outcome or error is known;
exit 1 is absent/incomplete/conflicted selected coverage, exit 2 invalid input.
See the [fixed two-owner report example](forecast-prediction-trace.md#reproduce-a-report-from-fixed-local-evidence).

#### Check a saved first-frame action

Run the offline checker on local, sanitized files. It does not start the
proxy, a player, or a network connection.

```sh
node scripts/check-first-frame-trace.mjs --scenario scenario.json \
  --browser browser.ndjson --proxy proxy.ndjson
```

Add `--relay relay.ndjson` when the capture includes relay evidence. The
proxy file may include worker records. Select an exact action with
`--page PAGE --action ACTION`; otherwise the checker reports every action

in the scenario. `--max-records N` may lower the total 36,000-record
ceiling; typed records retain a separate 4,096-record limit and the
1,900-byte wire bound. Each input file is limited to 8 MiB; historical
files have at most 12,000 physical lines of at most 65,536 bytes each.
`--max-traversal N` may lower the 100,000-visit critical-path budget.
Graph and report expansion are also bounded. The [version-1 manifest, report fields and evidence rules](../openspec/changes/ttv-603-first-frame-trace-check/design.md)
describe the inputs and output. A complete stream needs its original
begin and end; a bounded live window instead needs independent sequence

bounds and cross-role positive receipt evidence at both ends. A source
cannot certify its own trimmed or resequenced window. Historical selectors
use the original archived browser basename and exact action ID, not a
typed producer incarnation. The recognized archived wrapper and frame
endpoint observations retain their source-local line and reported revision.
Truncation or missing current capture bounds remains visible; historical
observations explain only the recorded facts, never a current typed
terminal.

The single JSON report distinguishes the playback outcome, what can be
measured, and whether the trace is complete. Exit 0 means the trace
evidence is complete, not necessarily that playback succeeded or an
estimate was possible. Exit 1 means missing or contradictory evidence;
exit 2 means invalid input, usage or a safety limit. Earlier cuts use only
browser observations and remote evidence available at that cut. The
retrospective action may use evidence that arrived later. The report keeps
the 179 audit rows and 117 historical work rows separate from actual
physical jobs and counts logging, measurement, calculation and integration
independently. A snapshot-age observation that names a producer role alone
does not identify the remote process or its clock epoch. It cannot place
arbitrary proxy jobs on the browser clock. The report leaves those times

unavailable unless the capture supplies an exact owner and epoch bracket.
Finishes on one uninterrupted owner clock can still be ordered without
placing that clock on the browser timeline. A completed parse in an old
attempt, consumer or seek scope cannot close the current parse. The
browser's allocation dispatch names its preceding seek answer; deleting
that answer does not remove the independently witnessed requirement.


For exactly contract 0.18.1 (proxy 2.123.2, server 0.79.7), the checker
also admits the published readiness, subtitle, frame and display observation
families. Earlier supported contract manifests keep their original dictionary;
unknown patch versions are refused. Computed readiness and completed subtitle
read brackets preserve owner-local measured milliseconds. Retained and running
readiness results do not repeat or price their originating run; a missing
request, result origin, or completion remains diagnostic. A retained result
must state a positive wait and cannot release a readiness gate. Browser request
receipts admit only their own exact remote watermark, not a time-matched
proxy suffix. Subtitle selection aliases are local to each owner. An explicit
current proxy selection cannot be satisfied by an obsolete alias on the same
track, and a browser cue installation does not certify proxy publication.
A seek report acknowledgement must name the actual dispatched position and
captured seek scope, without changing the action's original target.

An advancing frame needs eligible, increasing frame and media-time samples
and matching confirmation; audio is bypassed only when explicitly absent.
The canonical first frame and later publication of its confirmation and action
end are separate marks. A numeric display is reported from its own publication
cut through subsequent cuts (including the first second) until it is cleared,
replaced or expires. The originally stated raw seconds and display revision
are retained without recalculation, prediction scoring or evidence of paint. Permission, holds, readiness dispositions, and display changes do not
supply decoder or future service. Published observations do not make
unemitted historical inventory boundaries available. Paired installed-field
acceptance remains governed by the active #603 specification.


#### Audit a larger saved typed capture

Use explicit audit mode when the native input exceeds the ordinary inline
checker limits. It accepts one exact action and a fragment manifest:

```sh
node scripts/check-first-frame-trace.mjs --audit --scenario scenario.json \
  --page PAGE --action ACTION --output-dir audit-output
```

Each typed capture keeps its original `format`, `mode`, and `owners`, and
adds an ordered `fragments` array. Each descriptor contains `id`, `path`
(a unique safe relative filename beside the manifest), `bytes`, `records`,
`sha256` (the 64 lowercase hexadecimal hash of its actual bytes), and
`sourceLineStart` (the first original role-local source-line locator).
Partition the original native tape at record boundaries without changing
incarnations, sequences or records. A fragment boundary is not a trace
boundary. Except for the final fragment of each role, fill the 4,096-record
limit or the 8 MiB file limit. Audit keeps the 24 MiB aggregate byte limit
and the 50,000 existing graph-entry limit for all candidates, including
retransmissions. Actual content and descriptors must agree. Legacy captures
and arbitrary input path overrides are refused in audit mode.

The audit evaluates intent and the first-second cut when applicable, or
one exact cut named by `--cut-sequence N --cut-kind KIND`. It journals all
native and derived markers for the selected action, marking unselected
ones `not-replayed`. The journal revision comes from the action's valid
begin/revise sequence at the marker; `nativeRevision` and source preserve
the original observation even if that marker is unscoped. Its selected
prefixes are charged to the existing 80,000 prefix-record-pair limit, not
a replay of every earlier marker.
The audit indexes exact operation/scope, request and owner-slot witness
joins before expansion. It uses the existing 100,000 link-expansion and
100,000 clock-comparison ceilings for the requested audit, charging actual
binding joins and matched witness/prefix materialization before performing
them. A limit is reported explicitly, rather than producing a partial
operation or graph as complete. The global graph retains independently
witnessed shared work and validated demand history even when an earlier viewer detached; `currentDependants`
retains the ordinary graph's current set. A missing focused proof stays
unknown (`focused-cut-proof-not-evaluated`). Neither a partial capture nor
an unperformed proof is upgraded to complete evidence.

The JSON summary names bounded NDJSON parts in the empty output directory,
with section, row count, byte count and SHA-256 for each part. Every part is
at most 16 MiB. The input digest covers the ordered role digests independently
of how the same native bytes are fragmented. The `locators` section maps
native slots to role line, fragment, physical fragment line and original
source line. The one retrospective graph is emitted as `jobs`, `nodes`,
`edges`, and `resources`; selected cut graph membership and changed earlier
values are in `cut-graph`, keyed by cut sequence/kind, section and graph key.
An unchanged membership key refers to the identical global row; a supplied
value is the earlier assertion. `cuts` contains the admitted-prefix facts
and estimate without embedding another copy of the full graph. Resource
limits are explicit invalid results, never a partial graph represented as
complete. Standard mode and its inline report retain their existing limits.

For a complete, checkpointed offline replay of the selected action, use
`--audit --all-cuts` instead of the selected-cut options. For example:

```sh
node scripts/check-first-frame-trace.mjs --audit --all-cuts --scenario scenario.json \
  --page PAGE --action ACTION --output-dir audit-session --chunk-markers 8 --chunk-ms 15000
```

Each invocation evaluates at most eight tasks by default, stopping sooner
when the soft 15-second chunk budget has elapsed between completed tasks.
Use the same arguments with `--resume` to continue an existing session.
Count and duration options may be changed without changing the evidence
semantics. No background replay or network request is started. Exit 1
with `runStatus: pending` means more checkpointed work remains, not that
the entire evidence verdict is known. Stop on `blocked` (exit 2). A
`finished` session may still have incomplete evidence (exit 1).

The initialization identity is sealed before global analysis; the immutable
session manifest binds the analyzer bytes, exact raw manifest, validated
capture digests, selectors and query limits. If initialization was interrupted
before global publication, resume can restart that uncommitted phase using
its initialization identity or a verified dead checker lock. Unrelated files
are refused. Every committed cut or retrospective native proof has its own
checked descriptor and parts;
resume validates their integrity and reconstructs admission indexes, not
previous expensive cut or proof results. `session.json` contains the global
graph and planned marker journal; committed cut/proof descriptors establish
which marks were evaluated. `final.json` provides retrospective operations
and the final evidence verdict. Interrupted unpublished staging does not
count as a completed task. Keep the entire private output directory intact.

The checker reuses physical, operation and coverage results when their
proven dependency tokens and marker context are unchanged. The first
implementation still invokes the released batch reducers on affected or
conservatively invalidated input groups, including distinct native focused
proof selectors; it does not claim complete differential graph processing.
A reused physical graph starts each affected cut query with its original
construction comparison budget and diagnostics, never the previous cut's
consumed budget or query failures.
Native sequence proof reuse follows the ordinary inspector's first proof
at that sequence. The retrospective proof phase is separate. An admitted
native selector whose contract reducer returns no proof has status
`proof-omitted` and `proofCoverage: false`; it cannot produce a complete
session verdict. A missing native marker, source loss or unknown physical
observation remains missing or unknown; finishing replay is not evidence
that these gaps are fixed.
The summary reports actual task throughput, peak resident memory, NDJSON
part bytes, free disk space and batch/reuse counters. The soft chunk timer
is not a hard bound on an individual synchronous contract proof.

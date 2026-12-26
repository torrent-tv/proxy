# Design: fragment-read-parts

Anchors are proxy `origin/main` 4fab7cf7. "Run 4" is `logs/session-logs-2026-12-25-ttv263-run4/proxy-window.log` (UTC).
"Probe" is a scratch script of 2026-12-26 without proxy code and without a torrent: Fastify answers with
`Readable.from([buffer of 14 720 457 bytes])`, `fetch` with an undici `Agent` reads it in the same thread. It ran on the
idle Home Assistant host inside the add-on container (Node 24.22.3, kernel 6.18.59) and in a Linux container here.

## 1. Facts

1. **The fragment is in memory before the read that `readMs` measures.** The host runs `--segment-format fmp4` (its
   command line), `needsSegmentRewrite` is true (`segment-formats/fmp4.js:291`), so `SegmentServing.#getFileStream`
   reads the file whole (`readFile`, `SegmentServing.js:357`), rewrites it and answers `Readable.from([prepared])`.
   `createReadStream` serves MPEG-TS only. `forwardRequest` reads the body after the headers, so the file read is in
   `fetchMs`. Run 4: `[hold] segment-00001.mp4 file after 1445ms` at 20:16:36.930; the read of the body began at
   20:16:36.988 (20:16:50.666 less `sendMs=13678`).
2. **Server and client are one thread.** Fastify (`server.js:160`) and the data channel handler (`bin/cli.js:664`) run on the
   main thread; the only worker thread is the torrent's (`services/torrent/worker/client.js`).
3. **The chain.** `access` and `readFile` (libuv pool, one request after the other: `access` is 1; `readFile` is `open`,
   `fstat`, one read per 512 KiB and `close`, so 32 with 29 reads for this fragment and 26 for the one of 11 647 973 bytes;
   Node 24.22.3, `lib/internal/fs/promises.js`), rewrite, `payload.pipe(res)`, one `write` of the whole buffer, the kernel's socket buffers,
   the client's socket (at most 32 reads of 64 KiB in one turn, libuv `uv__read`), undici's parser, a `Readable`, a
   `ReadableStream`, `reader.read()`. What the kernel does not take is written in a later turn of the same loop.
4. **How many turns depends on the connection.** Probe on the host, the same 14 720 457 bytes:

   | connection | other work per turn | chunks | turns | time |
   |---|---|---|---|---|
   | used before | none | 225 | 15 | 217 ms |
   | used before | 30 ms | 225 | 7 | 387 ms |
   | new | none | 266 | 57 | 262 ms |
   | new | 10 ms | 308 | 153 | 1826 ms |
   | new | 30 ms | 308 | 153 | 4856 ms |

   The slow read of `segment-00001.mp4` in run 4 has `chunks=308`; the fast one 211. A new connection whose reader is
   late carries about 96 KB a turn (the host's initial receive buffer is 131 072 bytes, `tcp_rmem`). That run 4 took
   153 turns is an **assumption**; `turns` and `connBytes` settle it.
5. **`readMs` and `drainMs` hide each other.** After each chunk the loop waits until the channel's queue is empty
   (`waitForBufferDrain`, `:1544`), and that event arrives in a later turn. The next chunk arrives in the same turn,
   so the following `read()` returns at once. When the queue is empty at the first look there is no such wait, and
   `read()` waits for the turn itself. Probe: with one turn of waiting after each chunk every read takes 0 turns. Run 4,
   (`readMs` + `drainMs`) per chunk: 15.0 and 21.4 ms in the two fast sends, 39.2 and 59.9 ms in the two slow ones. By this
   sum the slow sends are 2.6 and 2.8 times slower per chunk, not 14.7 and 5.7 times.
6. **The layers' own work is small.** Probe on the idle host: 205 to 453 ms of processor for the fragment, 14 to 31 ms per
   MB; 453 ms is 3.8 % of 12 043 ms.
7. The libuv pool has 64 threads (`bin/thread-pool.js:29`; 64 `libuv-worker` threads in the container), shared by the main
   and the torrent thread.
8. The host's kernel has `CONFIG_SCHED_INFO=y`, `CONFIG_HZ=250` (`/proc/config.gz`), and `/proc/<pid>/schedstat` counts.

## 2. What each source measures

| part | source | meaning, checked in |
|---|---|---|
| time | `performance.now()` | |
| `turns` | `performance.nodeTiming.uvMetricsInfo.loopCount` | iterations of the event loop (Node `perf_hooks`, since 22.8) |
| `idleMs` | `idle` of `performance.eventLoopUtilization()` | time inside `epoll_pwait`; it ends when the thread runs again, so it includes the wait for a processor after the event (libuv `src/unix/linux.c`, `uv__metrics_update_idle_time`) |
| `cpuMs` | `process.threadCpuUsage()`, user + system | processor time of the calling thread (Node `process`, since 23.9) |
| `runqMs` | second number of `/proc/thread-self/schedstat` | time the thread was ready and waited on a run queue, also after it was pre-empted (Linux `Documentation/scheduler/sched-stats.rst`, `sched_info_depart`) |
| `restMs` | `readMs` - `cpuMs` - `runqMs` - `idleMs` | sleep inside a callback less the wait for a processor after an event, which `idleMs` and `runqMs` both count (section 3, question 1) |

`/proc/thread-self` names the thread that opens the file, so it is opened and read synchronously: `fs.promises` would open it
on a pool thread and measure that one. No thread id is needed.

Not used: context switch counts (a number without a time; `runqMs` has it), async hooks (cost on every operation).

**Clock error.** The kernel adds running time to a thread's counter at a tick, 4 ms on the host, so `cpuMs` of one read
is off by at most 4 ms either way, and that of `reads` reads by at most `4 ms x reads`. The stated error is smaller:
`E = 4 ms x sqrt(reads)` (70 ms for 309 reads), two standard deviations of at most 2 ms each. All 18 probe runs on the host
were inside it (largest 54 ms at 309 reads). `runqMs` is added when the thread gets the processor and has no such error.

`E` rests on an **assumption**: the errors are independent and have a mean of zero. The probe ran without proxy code. In the
proxy a read begins after a chunk was handed over and often ends after a wake-up, so the errors may have one sign and
grow with `reads`. The host run settles it. The parts add up when `restMs >= -min(idleMs, runqMs)`; let `short` be the
amount by which a line misses that.

| `short`, over all sends | meaning |
|---|---|
| at most `E` in each | the assumption is not contradicted |
| above `E` in one, at most `4 ms x reads` in each | the assumption is not relied on: `4 ms x reads` replaces `E` for the whole run. The error is systematic if `short / reads` is alike in the sends; a single line may be chance |
| above `4 ms x reads` in one | no clock error is that large: a fault in the code or in a source. A smaller fault does not show here; AC-1 and AC-3 check the sums with fakes |

`short` does not show a `cpuMs` that is too small. So question 1 is also answered with `4 ms x reads` in place of `E`; an
answer that changes is reported as resting on the assumption.

**Cost**, probe on the host: one reading of all sources 18.4 us, of it `schedstat` 12.3 us. Two readings per `read()`: 11.4 ms for a
fragment of 309 reads, 0.09 % of the slow read and 0.3 % of the fast send.

## 3. Hypotheses and readings, written before the run

The reading is that of a slow send: a video fragment sent for the second time whose `readMs` is larger than `chanMs` and
`drainMs` together (both slow sends of run 4 are, both fast ones are not).

**Question 1: where did the time go?** Five amounts share `readMs`: `own`, `other`, `runqMs`, `S` and `B`. `w`, the wait
for a processor after an event, is counted in both `idleMs` and `runqMs`. With `S` the sleep in the event loop and `B` the
sleep inside a callback, `idleMs = S + w` and `restMs = B - w`. So `runqMs` is exact, `S + B = idleMs + restMs` is known
within `E`, and only the split of `S` and `B` is open:

- `w` is from `w0 = max(0, -restMs - E)` to `w1 = min(idleMs, runqMs)`;
- `S` is from `idleMs - w1` to `idleMs - w0`;
- `B` is from `restMs - E` to `restMs + E + w1`;
- `own`, the layers' own work, is from 14 to 31 ms per MB of the fragment (fact 6), at most `cpuMs + E`. That it costs the same
  on a busy host is an **assumption**; the profile below settles it if hypothesis 1 is named;
- `other`, the rest of the processor time, is `cpuMs - own`, within `E`.

No amount is below 0. **An amount is the main cause when its lowest value is above the highest value of each other
amount.** Then its hypothesis is confirmed and the others are refuted as the main cause. If no amount is, the answer is
"undecided" between the amounts whose highest value reaches the greatest lowest value; the others are refuted. Each
amount is reported with its range. With `runqMs=n/a` the question is not answered.

| # | hypothesis | amount |
|---|---|---|
| 1 | the main thread runs other work between the turns of the read | `other` |
| 2 | the main thread is ready and the host gives it no processor | `runqMs` |
| 3 | the file read waits for a thread of the libuv pool | not in `readMs`: refuted by fact 1, judged below |
| 4 | the disk is slow | not in `readMs`: refuted by fact 1, judged below |
| 5 | the HTTP and stream layers use the time themselves | `own` |
| 6 (added) | both ends of the socket sleep and wait for the kernel | `S` |
| 7 (added) | the thread is blocked inside a callback (a lock, a synchronous call) | `B` |

Fact 1 is proven again by the run: the `[fragment-file]` line with the same `bytes` stands before the `sent` line, and its
time is before the `sent` time less `sendMs`. If it does not, hypotheses 3 and 4 are open again.

**Question 2: what made the turns many?** `readMs` = `turns` x the length of a turn; question 1 explains the length. Let
`M = bytes / 131 072`, the turns needed when each carries the initial receive buffer (fact 4). A turn of queue wait
(`drainTurns`) also carries bytes, at most 2 097 152 (32 socket reads of 64 KiB, fact 3): the wait can end early in a
turn, and the read then goes on in it. One chunk is not the limit: a probe of 234 sends (plain HTTP, Linux container,
Node 24.22.3, a wait after every 1st to 32nd chunk) had up to 327 680 bytes in one such turn. **Assumption**: a turn of
queue wait costs the read at most one further turn, because the socket was paused meanwhile; in that probe no send
reached the third row. The first row that applies is the answer.

| reading | answer |
|---|---|
| `turns = 0` | the number of turns explains nothing of `readMs`; 8 and 9 are not judged |
| `(bytes - 2 097 152 x drainTurns) / turns` is above 131 072 | 8 and 9 are refuted: a turn of the read carried more on average; the length of a turn alone explains the read |
| `turns - drainTurns >= M` | the connection carries little per turn: `connBytes=0` confirms 8 (added: a new connection) and refutes 9; `connBytes` above 0 confirms 9 (added: a used connection) and refutes 8; `n/a` leaves the two undecided |
| any other | undecided between the connection and the queue wait |

The queue wait is never confirmed as the cause: the line does not say what its turns carried.

Prediction for the first fragment after the seek back, if it has 14 720 457 bytes and `chunks=308`: `turns` 153, `connBytes=0`;
with `M` = 112.3 this confirms 8 when `drainTurns` is at most 40.

**Before the answer** (`fetchMs`: 2519 and 4206 ms in the slow sends, though the files were made two minutes before), from the
`[fragment-file]` line. Hypotheses 3 and 4 can explain at most its `lookMs + readMs`.

1. The amounts of `read` are ranked as in question 1, with `E` = 4 ms (one read) and `cpuMs` as one amount. If `S` is refuted
   as the main cause, so are 3 and 4: a completion that came while the thread was busy waited for the thread. If `S` is among
   several open amounts, the answer is "undecided".
2. If `S` is the main cause, it is split by length. `access` is one pool request and needs no data from the disk; `readFile`
   makes `N` requests: 3 + `bytes` / 524 288 rounded up (fact 3; the file is larger than `bytes` by its header, which can
   add one).

| answer | when | what fits it |
|---|---|---|
| wait per request | `N` x the lowest `S` of `look` is above half the highest `S` of `read` | no free pool thread (3), or a pool thread that gets no processor |
| time beyond that | `N` x the highest `S` of `look` is below half the lowest `S` of `read` | the disk (4), or a pool thread that gets no processor while it copies |
| undecided | neither | |

Half, because the two share `S` of `read`. **Neither answer confirms 3 or 4**: the line measures the main thread only. A
`lookMs` of at most 4 ms is within the clock error: its parts are not read, and its `S` is taken as 0 to `lookMs`.
**Assumption**: the requests of `readFile` waited as long as that of `access` just before. The lines of the two slow
fragments settle it: if they give different answers, the answer is "undecided".

A further reading separates the causes. It is taken only if `readMs` of the `[fragment-file]` line is more than half of
`fetchMs`: over the same interval, for each pool thread, the wait for a processor (`/proc/self/task/<tid>/schedstat`) and the
block I/O delay (field 42 of `/proc/self/task/<tid>/stat`; counted only when `kernel.task_delayacct` is 1). The wait for a
processor names the pool thread without one, the I/O delay the disk, and neither the wait for a free thread. The
torrent's requests use the same threads, so a sum over the threads is an upper bound: a small one refutes its cause, a
large one needs the thread that served the read.

**Worked examples** (constructed; ms). Question 1, 309 reads, 14.72 MB, `E` = 70, `own` at most 206 to 456:

| `cpuMs` | `runqMs` | `idleMs` | `restMs` | `own` | `other` | `S` | `B` | answer |
|---|---|---|---|---|---|---|---|---|
| 10000 | 1000 | 900 | 143 | 206-456 | 9473-9864 | 0-900 | 73-1113 | 1 |
| 2000 | 9000 | 1500 | -457 | 206-456 | 1473-1864 | 0-1113 | 0-1113 | 2 |
| 300 | 40 | 120 | 20 | 206-370 | 0-164 | 80-120 | 0-130 | 5 |
| 700 | 1000 | 10500 | -157 | 206-456 | 173-564 | 9500-10413 | 0-913 | 6 |
| 700 | 500 | 600 | 10243 | 206-456 | 173-564 | 100-600 | 10173-10813 | 7 |
| 500 | 3000 | 3000 | 1000 | 206-456 | 0-364 | 0-3000 | 930-4070 | undecided: 2, 6, 7 |

Question 2; the first four rows are the probe of fact 4, which had no queue wait; "at least" is the second row's value:

| bytes | `M` | `turns` | `drainTurns` | `connBytes` | at least per turn | answer |
|---|---|---|---|---|---|---|
| 14 720 457 | 112.3 | 15 | 0 | above 0 | 981 364 | 8 and 9 refuted |
| 14 720 457 | 112.3 | 7 | 0 | above 0 | 2 102 922 | 8 and 9 refuted |
| 14 720 457 | 112.3 | 57 | 0 | 0 | 258 254 | 8 and 9 refuted |
| 14 720 457 | 112.3 | 153 | 0 | 0 | 96 212 | 8, new connection (both rows of 153 turns) |
| 11 647 973 | 88.9 | 173 | 14 | above 0 | 0 | 9, used connection |
| 11 647 973 | 88.9 | 15 | 2 | above 0 | 496 911 | 8 and 9 refuted |
| 11 647 973 | 88.9 | 15 | 100 | above 0 | 0 | undecided |
| 11 647 973 | 88.9 | 80 | 85 | above 0 | 0 | undecided |
| 11 647 973 | 88.9 | 0 | 185 | above 0 | none | turns explain nothing |

Before the answer, `N` = 32, `S` the main cause of `read`:

| constructed cause | `S` of `look` | `N` x that | `S` of `read` | answer |
|---|---|---|---|---|
| no free pool thread | 116-118 | 3712-3776 | 3750-3800 | wait per request |
| each request waits 100 ms for a processor | 100 | 3200 | 3200 | wait per request |
| the disk | 5 | 160 | 4000 | time beyond that |
| pool threads pre-empted while they copy (`lookMs=3`) | 0-3 | 0-96 | 3200 | time beyond that |
| any | 30-70 | 960-2240 | 3000-3100 | undecided |

If hypothesis 1 is confirmed, a second run with the add-on option `profile_start` names the functions (`tasks.md`, "Host run").

## 4. Changes, in order (one commit)

1. `utils/thread-time.js`, new, beside `utils/perf.js`, imports only `node:` modules:
   - `createThreadTime({ now, loopCount, loopIdle, cpuMs, runDelay } = {})` returns `{ read(), turns() }`. The defaults are
     the sources of section 2; a test passes fakes. `read()` returns `{ atMs, turns, idleMs, cpuMs, runqMs }`, always in the
     same order, so its own cost shifts both ends of an interval alike. `turns()` returns the loop count alone.
   - `createRunDelay({ openSync, readSync } = fs)` returns the default `runDelay()`. It opens
     `/proc/thread-self/schedstat` at its first call, keeps the descriptor for the life of the thread and reads with `readSync(fd, buffer, 0, length, 0)`. It returns milliseconds, or `null`: the file
     cannot be opened (not Linux), a read fails, the text is not three numbers, or the first number is 0 (`0 0 0`: the
     kernel does not count). After the first `null` it does not try again. It never throws and starts no timer.
   - `createReadParts()` returns `{ add(before, after), wallMs, text() }`. `add` sums the differences and counts `reads` and
     `waited` (those with at least one turn). One `null` `runqMs` makes the sum `null`.
   - `text()`: `[reads=N waited=N turns=N cpuMs=N runqMs=N|n/a idleMs=N restMs=N]`, milliseconds with one decimal. With
     `n/a` the time on the run queue is in `restMs`.
2. `services/transport/loopback-forward.js`: `forwardToLoopback` takes an optional `onConnection(bytesBefore)`. One
   subscription to undici's `undici:client:sendHeaders` (made when the module loads) finds the call by its
   `x-ttv-forwarded-request-id` line in the published `headers` among the calls in flight and gives it `socket.bytesRead`.
   Checked with this `fetch` and `Agent`: 0, then 1 000 128 for the second answer of a connection. The call leaves the table when `fetch` settles, also on an error. A thrown callback does not reach undici.
3. `services/transport/data-channel-handler.js`, `forwardRequest`: `createDataChannelHandler` takes `threadTime`, by default
   `createThreadTime()`. A reading before and after `reader.read()` replaces the two `performance.now()` calls: `readMs`
   is the parts' `wallMs`. `turns()` before and after `waitForBufferDrain` sums `drainTurns`. The last `read()` (done) counts.
4. `services/server/SegmentServing.js`: `SegmentServing` takes `host.threadTime ?? createThreadTime()` once, in its constructor. In `#getFileStream`: readings around
   `access(filePath)` and around `readFile(filePath)` of the branch that rewrites; one line just before that branch
   returns its file. No line for a playlist, an init, a held request, a short piece or MPEG-TS (its file is read while
   it is sent, so the time is in `readMs`, and hypotheses 3 and 4 would apply there).
5. `docs/logs.md`, "Proxy severity and loop delay": what the added fields and the new line say, with `E`.
6. `docs/first-frame-wait-model.md:521`: the fields added to the `[net-debug] sent` record.
7. A changeset (patch): "The proxy log now shows why reading a finished piece of video takes long on a busy computer."

## 5. The log lines

The present line keeps every field and its order; three fields follow `rate=`:

```
[net-debug] sent <path> requestId=<id> bytes=14720457 fetchMs=2519 ttfbMs=1 sendMs=13678 chunks=308 msgBytes=asread maxBuffered=0 bufferedAtEnd=0 readMs=12043 chanMs=1564 drainMs=46 rate=8.6Mbps read=[reads=309 waited=153 turns=153 cpuMs=N runqMs=N idleMs=N restMs=N] drainTurns=N connBytes=0
[fragment-file] transcode <output id> segment-00001.mp4 bytes=14720457 lookMs=N look=[...] readMs=N read=[...]
```

`connBytes=n/a` when undici published nothing for the call. `bytes` of `[fragment-file]` is the length of the prepared
answer, so it equals `bytes` of the `sent` line.

## 6. Failure paths

| path | what happens |
|---|---|
| no `/proc/thread-self/schedstat`, or the kernel does not count | `runqMs=n/a`; the other parts stand |
| the send is aborted or fails | as today: no `sent` line; the readings are dropped |
| the answer has no body | as today: no `sent` line |
| `forwardToLoopback` refuses or `fetch` rejects | the table of calls has no entry left |
| two calls at once | each gets its own connection's bytes, by its request id |
| `readFile` or `access` fails | as today; no `[fragment-file]` line |

## 7. Alternatives

| option | what it tells | why not |
|---|---|---|
| more `performance.now()` calls | the wait, not its reason | the present state |
| only `eventLoopUtilization` | busy or idle | busy includes no processor: hypotheses 1 and 2 are one reading |
| a CPU profile alone | functions | samples by wall time, so it cannot tell a function that works from one that waits for a processor; costs every run |
| skip the socket now | nothing | a fix without a measured cause |

Candidates of the later fix, not designed here: hand the prepared fragment to the channel without the socket; a local
connection that carries more per turn; shorter or fewer pieces of other work on the main thread; the share of the
processor between the proxy and the encoders.

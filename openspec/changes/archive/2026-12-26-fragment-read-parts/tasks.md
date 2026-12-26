# Tasks: fragment-read-parts (torrent-tv/meta#591)

Branch `perf/ttv-591-fragment-read-parts`, from `origin/main` 4fab7cf7. Spec `fragment-read-timing`, `design.md`.

## Pass/fail command

`npm test`, in CI on the pull request. Locally only the files of this change, under `timeout`:

```
npx biome lint . && node --require ./test/no-torrent/support/refuse-torrent.cjs --test \
  test/no-torrent/thread-time.test.js test/no-torrent/fragment-read-parts.test.js \
  test/no-torrent/data-channel-loopback.test.js test/no-torrent/data-channel-send-queue.test.js \
  test/no-torrent/loopback-forward.test.js test/no-torrent/loopback-forward-source.test.js \
  test/no-torrent/segment-serve-wiring.test.js
```

## Acceptance criteria

This change covers criterion 1 of the issue and gives the reading for criterion 2.

| id | criterion | check |
|---|---|---|
| AC-1 | `createReadParts` sums the differences of its readings; `cpuMs + runqMs + idleMs + restMs` is `wallMs`; `waited` counts the reads with a turn; one `null` gives `n/a` and the rest takes it. | `thread-time.test.js` |
| AC-2 | The default run delay is `null`, without a throw and without a second try, for a missing file, a failing read, text that is not three numbers, and `0 0 0`; `12 3000000 4` is 3 ms. File functions are fakes. | `thread-time.test.js` |
| AC-3 | The `sent` line has the parts of the reads only, with fake sources that also move during the hand-over and the queue wait; `drainTurns` has the turns of the queue wait; the earlier fields keep name and order. | `fragment-read-parts.test.js`, fake channel, stand-in local server |
| AC-4 | `connBytes` is 0 for the first answer of a connection and the bytes carried for the next; two calls at once get their own; a refused, aborted or failed call leaves the table empty. | `fragment-read-parts.test.js` |
| AC-5 | One `[fragment-file]` line per answered fragment, `bytes` equal to the body; none in the cases the specification names. | `fragment-read-parts.test.js`, a file in a temporary folder and fake host ports |
| AC-6 | The scheduler's file fails to read during a send (`createRunDelay` with a `readSync` that throws): the body arrives whole, with its last frame, and the line has `runqMs=n/a`. | `fragment-read-parts.test.js` |
| AC-7 | On the Home Assistant host every sent fragment has the parts, `runqMs` is a number, and `restMs` misses `-min(idleMs, runqMs)` by at most `4 ms x reads`: more is a fault in the code or a source. A miss above `E` but within that is a clock error that may be systematic, not a fault: it is recorded, and the readings use `4 ms x reads` (`design.md`, section 2). | the host run below, all sends of the run |

## Test plan

### Scope and risk

| file | covered by |
|---|---|
| `utils/thread-time.js` (new) | `thread-time.test.js` |
| `services/transport/data-channel-handler.js` | `fragment-read-parts.test.js`; unchanged behaviour: `data-channel-loopback`, `data-channel-send-queue` |
| `services/transport/loopback-forward.js` | `fragment-read-parts.test.js`; unchanged behaviour: `loopback-forward`, `loopback-forward-source` |
| `services/server/SegmentServing.js` | `fragment-read-parts.test.js`; unchanged behaviour: `segment-serve-wiring` |

Out of scope: `server.js` and `wire-outputs.js` (both owners default their thread time), the docs and the changeset
(text), the routes (no change), torrent startup (not touched: nothing in these files starts a client).

Depth: the data channel send and the answer of a fragment are high risk (every answer passes them): each case below.
The text of the lines is low risk: the main case and the negatives.

### Levels and commands

`node --require ./test/no-torrent/support/refuse-torrent.cjs --test test/no-torrent/<name>.test.js`; together, the
pass/fail command above; exit: `npm test`.

| AC | level |
|---|---|
| AC-1, AC-2 | unit, `thread-time.test.js`: fake sources and file functions |
| AC-3 | integration, the real handler: fake channel and a fake `fetch`; once a stand-in server on 127.0.0.1 |
| AC-4 | integration, `forwardToLoopback`: a stand-in server; a fake `fetch` with messages published on `undici:client:sendHeaders`; the handler's two lines |
| AC-5 | integration, `SegmentServing` over fake host ports and files in a temporary directory |
| AC-6 | integration, the real handler with `createRunDelay` over throwing file functions |
| AC-7 | end to end, the host run below |

### Cases, and every input varied

| unit | inputs and the cases that vary them |
|---|---|
| `createReadParts` | none, one and several reads; a turn or none; a negative rest; decimals; `runqMs` null before, after, both, numbers after |
| `createThreadTime` | every source faked; no source given (each default reading lies between two the test takes itself; the default run delay reads a faked schedstat); `turns()` alone |
| `createRunDelay` | missing, unreadable, two or four numbers, a word, empty, `0 0 0`, a first 0; a failure after an answer; a shorter second text; large numbers; no timer |
| `sent` line | sources moving during the read, the hand-over and the queue wait; no wait; an empty body; two answers |
| `forwardToLoopback` | new and used connection; two calls at once, one id a prefix of the other; answered, failed, aborted, refused, dropped; a throwing callback; a repeated request id (a settled call leaves the later one in the table) |
| `[fragment-file]` | made (the thread time given and not), answered again; playlist, variants, init, not made, not closed, short of a track, failing read, streamed format |

Not covered, with the reason: the real `/proc/thread-self/schedstat` (no `/proc` on macOS; AC-7); a send aborted or
failed writes no `sent` line, and a body-less answer none (unchanged, the existing handler checks); the order of the
two lines in time (AC-7).

The fakes rest on `design.md`, section 4: the sources of `createThreadTime` are functions without arguments; the
handler reads before and after `reader.read()`; `SegmentServing` takes four readings, before and after `access` and
before and after `readFile`; undici publishes `{ request, headers, socket }` with `headers` as one text.

### Red before the code

At the test commit every test of the two new files is `todo` and fails: those that load `utils/thread-time.js` with
`ERR_MODULE_NOT_FOUND`. With a temporary stub of that module (readings of 0, a run delay of 0, an empty text; not
committed) every one of them fails at an assertion: no parts after `rate=`, no `[fragment-file]` line, `onConnection`
never called, wrong sums and values.

## Tasks

1. [x] Planner: this change.
2. [x] Test writer: AC-1 to AC-6 marked `{ todo: '<AC id>' }`, each shown red for its reason; the test plan is added here.
3. [x] Implementer: `design.md`, section 4, in that order; `todo` marks removed; one commit
       `feat(transport): say where the time of a local read goes #ttv-591` with the archived change and its changeset.
4. [ ] Reviewer.
5. [ ] Release, then the host run.

## Host run (skill `ha-field-check`)

The steps repeat run 4 (`timeline.log` of its folder). The film is `Alien.Romulus.1080p.rus.LostFilm.TV.mkv.torrent`
(picture copied, sound encoded). One tab in Chrome Canary, muted, nobody else on the proxy.

1. Record the proxy and add-on versions, the encoder settings and `profile_start` (0), and the health of the container.
2. Set the torrent file in the page. Wait for the picture and play to 41 s. This makes the first fragments and sends them.
3. Seek to 5000 s. Play until the page has played 38 s from there; two encoders run meanwhile (`host-load ... encoders=2`).
4. Seek back to 12.4 s, where the fragments are made already. Play until `segment-00001.mp4` and `segment-00002.mp4` of
   `/v/1080/` have been sent a second time, then 30 s more.
5. If neither is slow by the rule of `design.md`, section 3, repeat steps 3 and 4 in the same session with another place the
   run has not played yet (3000 s, then 6500 s). If it is still not slow, the run has not reproduced the fault, and that is the result.
6. Copy the proxy log, the page log and the add-on's health before reading them; close the tab and clean up.
7. Record: every `[net-debug] sent` line of `/transcode/` (all sends, not a selection) with (`readMs` + `drainMs`) per MB,
   `bytes / 131 072` beside `turns` and `drainTurns`, and `readMs / turns`; every `[fragment-file]` line; the `host-load` lines from the seek back to the
   end; for each hypothesis the numbers that confirm or refute it.
8. Only if hypothesis 1 is confirmed: the same steps with `profile_start` set to cover the seek back (run 4: 200 s from the
   opened file to the end of the second slow send), and the functions in the slow windows. The option is set back to 0.

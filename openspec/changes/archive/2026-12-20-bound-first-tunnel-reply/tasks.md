# Tasks: bound the first reply of a tunnel connection

Issue torrent-tv/meta#541 (proxy part, a defect of `reconnect-dead-tunnel`). Acceptance criteria
AC-17 to AC-22 are tests and docs, AC-23 is the field check at the next server Deploy.

- [x] 1. `services/transport/tunnel-liveness.js`: `createReplyWatch` takes `intervalMs`;
      `deadlineMs()` is `intervalMs` until a reply is measured and `max(handshake, slowest reply)`
      after; `replyArrived()` also says whether the reply was the first and whether it raised the
      deadline; the header comment ("never falls") is rewritten. AC-17 to AC-19.
- [x] 2. `services/transport/tunnel-client.js`: the watch gets `intervalMs: KEEPALIVE_INTERVAL_MS`;
      the verdict line names its bound; the first-reply line and the deadline-raise line; the comments
      of the file header and of `judgeDead`. AC-17 to AC-21.
- [x] 3. `docs/layout.md` (the sentence on the deadline), a patch changeset for
      `@torrent-tv/proxy`. AC-22.
- [x] 4. Update the tests of `reconnect-dead-tunnel` that pin the handshake as the first deadline
      (the test writer finds them: `tunnel-dead-replaced.test.js`, `tunnel-hint.test.js`) in the
      commit of the tests. AC-22.
- [ ] 5. After the release and the add-on release: the field check AC-23 at the next server Deploy
      (the coordinator).

## Acceptance criteria (issue torrent-tv/meta#541, proxy part of the fix)

- AC-17: A first ping is not judged dead by the handshake. A connection with a handshake of 116 ms
  whose first reply comes 235 ms after its ping (handshake + 118 ms: the case of 18:01:25) is alive:
  no verdict, no late line, no replacement, and the reply is measured. Check: the new test
  "first reply slower than the handshake" in `tunnel-dead-replaced.test.js` (watch and client).
- AC-18: A really dead connection is still replaced: a first ping with no `rtt-probe` once one
  keepalive interval has passed is judged dead, once, and replaced make-before-break as before (a
  keyed and an unkeyed proxy); a replacement that stays silent is judged by its own first-ping
  bound while the earlier dead connections stay open. Check: `tunnel-dead-replaced.test.js`.
- AC-19: After the first measured reply the deadline is `max(handshake, slowest reply)` unchanged:
  a reply exactly at the deadline is alive, a slower one raises it and it never falls, a reply after
  the verdict is not learned from, a replacement connection starts with no reply measured. Check:
  `tunnel-dead-replaced.test.js`.
- AC-20: The hint does not shorten a deadline: a hint while the first ping waits joins it and the
  interval verdict decides; a hint-started first ping of a proxy without a key has the interval as
  deadline; a hint on a connection that has measured a reply is judged as before. Check:
  `tunnel-hint.test.js`.
- AC-21: The log shows each edge once: the verdict line names its bound; one first-reply line per
  connection; one line when a reply raises the deadline; a hundred healthy pings write no other
  line. Check: `tunnel-dead-replaced.test.js`.
- AC-22: `docs/layout.md` and the header comments say the new rule; a changeset for
  `"@torrent-tv/proxy"`; the tunnel tests (`tunnel-dead-replaced`, `tunnel-hint`,
  `tunnel-renewal`, `tunnel-move`, `tunnel-identity`, `data-channel-tunnel-unseen`) pass. Check: the
  commands of part 2.4.
- AC-23 (field, Home Assistant host): at the next server Deploy (the Deploy of AC-16) the proxy log
  shows, for the successor connection, `Tunnel: the first reply of this connection came <r>ms
  after its ping (handshake <h>ms)` and no `judging this connection dead` line for a connection
  with no measured reply. It is conclusive when `<r>` is larger than `<h>`; otherwise it shows no
  regression and the same line at the next 90-minute renewal adds a sample. Check: read the log
  slice of the Deploy; the first-reply line is also written at every renewal and every start.

## Test plan (proxy)

Procedure: skill `writing-tests`. Tests are marked `{ todo: "AC-n" }` until the code exists.
The reply watch is tested on `createReplyWatch` with the fake `timing`; the client through
`createTunnelClient` on the real `ws` registry of `127.0.0.1` with the fake clock, as in the
helper `test/no-torrent/helpers/tunnel-bench.js` (`fakeTiming`, `startBench`). The bench is not
changed. No torrent, no sleep.

### 1. Scope and risk

1. In scope, with the tests that cover each file:
   1. `services/transport/tunnel-liveness.js` (the deadline of a first ping, `replyArrived()`):
      the watch tests of `test/no-torrent/tunnel-dead-replaced.test.js`.
   2. `services/transport/tunnel-client.js` (the bound passed to the watch, the verdict line, the
      first-reply and raise lines, the hint outcome line): the client tests of
      `tunnel-dead-replaced.test.js`, and `tunnel-hint.test.js`.
   3. `test/no-torrent/data-channel-tunnel-unseen.test.js` only where two of its tests pin the first
      ping at the handshake time (4 below).
2. Out of scope, with the reason:
   1. `bin/cli.js` (unchanged) and the server (unchanged): no code there changes.
   2. WebRTC and the data-channel handler: the hint reaches the client unchanged; only the two tests
      that wait for a verdict after a hint change their clock step.
   3. `docs/layout.md` and the changeset: the implementer's task 3, not testable code. A test that
      reads docs would mirror the sentence it checks.
   4. `tunnel-renewal`, `tunnel-move`, `tunnel-identity`, `tunnel-request-ignored`,
      `proxy-worker-shutdown`: they must pass unchanged. None of them moves the clock to a verdict
      (checked: none calls `advance(` on the tunnel clock).
3. Depth per risk area:
   1. The verdict on a connection with no measured reply (high risk: a wrong verdict replaces a
      healthy tunnel, a missing one leaves a dead tunnel for a whole interval more than the design
      says): every case of part 3.
   2. The deadline after the first measured reply (high risk, behaviour unchanged): the boundaries
      are pinned (exactly at the deadline, one under, one over, never falls, late reply not learned).
   3. The log lines (medium): each edge once; text fixed exactly; the repeat of a line is counted.
   4. The hint (medium): the interval bound on a first ping, join, and the unchanged hint on a
      connection that has measured a reply.
   5. Torrent startup: not touched; every command runs under `refuse-torrent.cjs`.

### 2. Types and levels

1. Unit, one module with the fake `timing`: `createReplyWatch`. Level of AC-17, AC-18, AC-19 and
   AC-21 for the watch: the boundaries.
2. Integration, the real client on the real `ws` registry of `127.0.0.1` with the fake clock: the
   registry can delay (`replyMs`), withhold (`autoAnswer: false`, `silent`, `deaf`) or hand-send
   (`probe`) the `rtt-probe` per connection, count registrations and hold the proof of a keyed
   connection. Level of AC-17 to AC-21 for the client; it alone shows the lines, the replacement
   and the order of termination.
3. No end-to-end level: the field check (AC-23) is the coordinator's, on the Home Assistant host.
4. Mutation: the test writer runs it on the new and changed tests only.
5. Commands, in the worktree, each under `timeout 120 caffeinate -i`:
   1. `node --require ./test/no-torrent/support/refuse-torrent.cjs --test test/no-torrent/tunnel-dead-replaced.test.js`
   2. the same with `test/no-torrent/tunnel-hint.test.js`
   3. the same with `test/no-torrent/data-channel-tunnel-unseen.test.js`
   4. the same with each of `tunnel-renewal`, `tunnel-move`, `tunnel-identity`,
      `tunnel-request-ignored`, `proxy-worker-shutdown` (AC-22)
   5. the guards that scan test files, with the files above:
      `test/no-torrent/shared-test-helpers-guard.test.js` (timers in a helper carry CHOSEN or
      BACKSTOP; this change adds no timer to a helper) and `node scripts/check-tests-start-no-torrent.mjs`.

### 3. Case coverage

The values: handshake 116 ms and a reply 235 ms after its ping are the field case of 18:01:25. The
watch tests hand the watch their own `intervalMs` (30000; 20000 where a test must show the watch
does not assume the keepalive's value). The client tests use the real `KEEPALIVE_MS` of the bench.

The tests fix two names the spec leaves open (the implementer takes them as given): `replyArrived()`
returns `{ replyMs, deadlineMs, first, raisedDeadline }`; `first` is true for the first reply
measured on the connection, `raisedDeadline` is true when the reply is longer than both the
handshake and every earlier reply (a reply equal to either does not raise). The tests do not pin
whether a first reply longer than the handshake also writes the raise line (the spec scenario
"A reply raises the deadline" read literally says it does; the design says only "when the deadline
changes"); every raise-line check uses a reply that is not the first.

Watch (`createReplyWatch`, handshake 116, `intervalMs` given by the test):
1. No reply measured: `deadlineMs()` is `intervalMs`, not the handshake, and `slowestReplyMs()` is
   null; also with an interval other than the keepalive's. AC-17. Tests "a connection that has
   measured no reply has the interval it was given as deadline" and "the deadline of a first ping is
   the interval the watch was given".
2. The reply at 235 ms after the ping (handshake + 118) with the timer not yet fired: no `onDead`, no
   `onLate`, `replyMs` 235, `deadlineMs` of the details the interval, `slowestReplyMs()` 235. AC-17.
   Test "a first reply 235 ms after its ping ... is alive".
3. Boundary: a first reply at `intervalMs` exactly is alive (AC-18, "a first reply exactly at the
   interval is alive"); a first ping with no reply is not judged at `intervalMs` minus 1 ms and is
   judged dead at `intervalMs`, once, with `waitedMs` and `deadlineMs` equal to the interval,
   `handshakeMs` 116 and `slowestReplyMs` null, and not again after ten more intervals (AC-18, "a
   first ping with no reply is judged dead exactly when the interval has passed").
4. A first reply already received when the timer fires is read before the verdict (the `defer`
   order): test "a first reply read after the interval's timer fired and before the deferred check
   is alive". It passes on the current code too (the order is unchanged); it stays as the guard of
   the order at the new bound. Negative: nothing received when the timer fires is judged dead
   after `defer` (the existing test "the verdict is not taken inside the timer").
5. After the first reply of 35 ms: `deadlineMs()` is 116 and the next ping is judged at 116, not at
   35 (passes on the current code too: the rule after the first reply is unchanged); of 235 ms:
   235, the next ping judged at 235 (AC-19, "the first reply sets the deadline of the next ping").
6. After a first reply: a reply exactly at the deadline is alive; a slower reply read before the verdict
   raises it and a missing reply is then judged at the new time; a fast reply after a slow one does not
   lower it; a reply after the verdict is reported late once, a second reply is not reported again, and
   neither is learned from; a deadline of zero (handshake 0) is a real deadline once a reply is
   measured; one ping at a time. AC-19. These are the existing watch tests, moved onto a connection
   that has measured a reply (helpers `watchAfterFirstReply`, `watchRaisedTo`); they pass on the
   current code and pin that the rule after the first reply did not change. The same two rules on a
   first ping: a reply after its verdict is late once and not learned (`slowestReplyMs()` stays null).
   Not covered, with the reason: a reply with no ping waiting (existing test, unchanged: it asserts the
   deadline is the same before and after).
7. `replyArrived()` marks the first reply and a reply that raised the deadline: 35 ms first (first,
   not raised), 35 ms again (not first, not raised), 116 ms equal to the deadline (not raised), 235 ms
   (raised, not first), 235 ms again (equal: not raised). AC-21. Test "an answered ping says
   whether it was the connection's first reply and whether it raised the deadline".
8. A second watch (a replacement) starts with no reply measured: deadline the interval while the
   predecessor's is 55, and after its own first reply its floor is its own handshake (25), not 55.
   AC-19.

Client (`startBench`, the registry of `127.0.0.1`):
9. The regression of 18:01:25: handshake 116 ms, the registry answers the first ping 235 ms after it
   (the clock is moved 116 ms, which is the old verdict time, then 119 ms more, then the probe is
   sent): no verdict line, no late line, no second connection, the connection stays open, the
   first-reply line with 235 and 116. For a proxy with a key (the ping goes out with the proof) and
   a proxy without (the ping goes out at the first keepalive tick). AC-17, AC-21.
10. The registry never answers the first ping: one millisecond before the interval no verdict;
    at the interval the verdict line names the interval as the bound, the handshake and that no reply
    was measured, a replacement connects first and the dead one is terminated: for a proxy without a
    key when the replacement is open (the `established` line), for a proxy with a key at the
    replacement's first probe (order: verdict, connecting, connected, "answered a ping (registered)").
    A first reply exactly at the interval is alive and measured. A first ping's reply after its
    verdict is logged late, names the interval as the deadline and is not measured (AC-19).
    A connection that is not the live one is terminated at the interval of its first ping and opens
    nothing (verdict text with "handshake 40ms"). AC-18.
11. A replacement that stays silent: judged by its own first-ping bound (one millisecond before the
    interval nothing, at the interval the verdict line of the first ping), a further replacement
    opens, both earlier dead connections stay open until a probe on the live one. A replacement does
    not inherit its predecessor's measured 100 ms: its first ping is judged at the interval and the
    line names its own handshake time. AC-18, AC-19.
12. The interval tick that falls while the first ping waits (a keyed proxy whose proof comes 10 s
    after the open, tick at 30 s) sends no second ping and does not move the verdict, which falls one
    interval after the ping. AC-18.
13. After the first reply the old rule: a first reply of 235 ms, then a second ping with no reply is
    judged at 235 ms (not at the interval, not at the handshake): verdict text with `max(handshake
    116ms, slowest reply 235ms)`. Also: a second ping is judged at the handshake (40) measured from the
    open call to the open event; the larger of handshake and slowest reply; a reply read after the
    timer fired and before the deferred verdict is learned from (the deadline becomes its time); a
    reply exactly at the deadline is alive. These pass on the current code (unchanged rule). AC-19.
14. Hint: a hint on a proxy without a key starts the first ping, and with no answer it is judged one
    interval after the hint (`tunnel-hint.test.js`), its answered outcome line carries the interval as
    the deadline; a hint before the first reply of a proxy with a key joins the ping its proof started
    ("joined the ping already waiting", no second ping) and the interval verdict decides; a hint while
    an unkeyed proxy's first keepalive ping waits joins it, same bound; a hint on a connection that has
    measured a reply is judged at its handshake time, before the next keepalive (passes on the current
    code: unchanged). AC-20. Not covered: hint floods and the one-line-per-interval rule (existing
    tests, unchanged, they do not depend on the deadline).
15. Lines: a hundred healthy pings of 35 ms against a handshake of 116 write exactly the connecting
    line, the connected line and the first-reply line "came 35ms ... (handshake 116ms)": no raise line;
    replies of 35, 35, 235, 235, 100, 300 write the raise line only for 235 (the first time) and 300,
    with the exact text; each connection (a replacement too) writes its own first-reply line with its
    own handshake. The existing hint outcome line still carries reply and deadline. AC-21.
16. The verdict of a connection with a measured reply keeps the existing text (the existing test
    "the verdict line names the time waited, the deadline, the handshake, the slowest reply ...").
    AC-21.

Negative and failing-dependency cases: a refused replacement, a refused proof, a replacement
that closes, shutdown while a dead connection waits, a connection that closes while its ping waits:
the existing tests of these keep their assertions and change only the clock step that reaches the
verdict (the interval instead of 40 ms). A case deliberately not covered: a clock that runs backwards
(the clock is monotonic by contract of `timing.now`).

### 4. Existing tests to change

The tests that pin "the first ping uses the handshake" or the verdict text "slowest reply none"
move to the interval. Each is listed in the commit message of the tests.

1. `tunnel-dead-replaced.test.js`, watch: the tests of an unanswered first ping at 40 ms ("judged
   once", the late reply and the second reply after it, "not taken inside the timer", "a reply read
   after the timer fired") now step the watch's own `intervalMs` or start from a connection that has
   measured a reply; "a handshake time of zero" waits for a measured reply before asserting its deadline;
   "a replacement's watch starts from its own handshake time" is replaced by case 8; "a reply that no
   ping waits for" compares the deadline before and after instead of asserting 40.
2. `tunnel-dead-replaced.test.js`, client: `judgeFirstDead` and every test that steps 40 ms to the
   verdict of a first ping step `KEEPALIVE_MS`; `moveWithDeadLive` answers its keyed old connection's
   first ping by hand, so the old connection's long handshake is its deadline and the interval that
   judges the live connection does not judge it; "a hundred answered pings" expects the first-reply
   line; "an unanswered ping is judged at the connection's handshake time" now starts from a connection
   that has measured a reply and a new test covers the first ping; "a reply that arrives exactly at the
   deadline" likewise; the silent replacement, the not-live connection and the late-reply tests expect
   the interval verdict text.
3. `tunnel-hint.test.js`: the outcome line of a first ping names the interval; the hint on a dead
   tunnel is split into the first-ping form (interval) and the form on a connection that has measured
   a reply (handshake); the join test waits for the interval.
4. `data-channel-tunnel-unseen.test.js`: two tests step `KEEPALIVE_MS` and the first no longer asserts
   the clock is below the next keepalive.

### 5. Rules and exit

1. Every new or changed test whose behaviour changes is marked `{ todo: "AC-n" }` and fails on the
   current code for the reason of its AC: 25 tests, 21 in `tunnel-dead-replaced.test.js` (20 marked
   entries; the regression of case 9 is one entry that makes two tests, keyed and unkeyed) and 4 in
   `tunnel-hint.test.js`. The failing command is the one of part 2.5.1 to 2.5.3; `node:test` runs a
   `todo` test and reports its failure as `todo` under "failing tests". Expected failure by kind: a deadline equal to the handshake where the interval is
   expected, a verdict line at the handshake time, a missing first-reply or raise line, a missing
   `first` or `raisedDeadline` on `replyArrived()`. A new test that passes on the current code
   (cases 4, 5 first form, 6, 13) is not marked: it pins behaviour that does not change, and it
   passes before and after.
2. Determinism: no real timers and no sleeps; the clock is the bench's; the only real timer is the
   bench's backstop of 3 s in `waitFor`, which only rejects. A check that something did not happen moves
   the clock past the point where it would have happened (one millisecond before and at the bound).
   No test depends on another or on a file outside its own registry.
3. Each test has the runner's `timeout` (`BOUND`), a backstop only.
4. No test is skipped, retried or marked flaky; `todo` marks only the tests whose code is not
   written.
5. One test asserts one behaviour; its name states it.
6. A mutant of the new code that survives the tests is a defect in the tests: the test writer runs
   mutants of the reference behaviour of this change on the new and changed tests only.
7. Exit command of the repository, the one CI runs: `npm test` (`biome lint .` and every
   `test/no-torrent/**/*.test.js`). Locally only the files of part 2.5 are run (owner rule: no full
   suite).

# Tasks: The proxy replaces a tunnel that no longer answers

Issue torrent-tv/meta#541 (proxy part). Acceptance criteria AC-1 to AC-10 are the proxy
criteria of the issue's plan (AC-11 to AC-14 belong to the server change, AC-15 and AC-16 are
the field checks on the Home Assistant host, run after both changes are live). The server
change merges after the add-on release that carries this one.

- [x] 1. `services/transport/tunnel-liveness.js` (new): `createReplyWatch` as in `design.md`
      ("Module layout"): one outstanding ping, the derived deadline, the verdict taken through
      `timing.defer`, the late reply. AC-1, AC-2, AC-3.
- [x] 2. `services/transport/tunnel-client.js`: the `timing` option; a watch per connection made at
      `open` with `handshakeMs`; the keepalive and the hint send through one `sendPing`; the
      `rtt-probe` branch calls `replyArrived`; no ping and no verdict on a connection that is
      not established; `judgeDead` (a dead connection that is not the live one is terminated at
      once) and `awaitingReplacement` (the live one is terminated, for a proxy with a key, on the first
      `rtt-probe` of a connection that is not dead (task 8; task 9 narrows it to the live
      connection), for a proxy without a key at `open`);
      `verify(tag)` with the one-per-keepalive-interval bound; the log lines. AC-1 to AC-9.
- [x] 3. `services/transport/data-channel-handler.js`: the `tunnel-unseen` branch and the
      `onTunnelUnseen` option (default no-op); `bin/cli.js`: `onTunnelUnseen: (tag) =>
      tunnelClient?.verify(tag)`. AC-6, AC-7.
- [x] 4. `README.md` (wire table: `tunnel-unseen`, Browser to Proxy, no fields read), `docs/layout.md`
      (the keepalive sentence of `services/transport/`), a changeset for `@torrent-tv/proxy`. AC-10.
- [x] 5. Remove the `todo` markers of the new tests in the commit that makes them pass (the
      unmark patch of the test writer).
- [x] 6. Review round 2 (F1 to F4, F6): the ignored hint lines bounded by one timestamp and counted;
      the dead connection terminated when the replacement is established (replaced by task 8:
      the first probe of the replacement); `disconnect()` terminates
      a connection awaiting its replacement; the names of this change agree with the code; the
      session tag is left as the precedent of `data-channel-handler.js` (no helper for escaping log
      text exists on `origin/main`, only the inline `JSON.stringify(...).slice(1, -1)` of the
      consumer id). AC-5, AC-7, AC-9.
- [ ] 7. After release and the add-on release: the field checks AC-15 and AC-16 (the coordinator).
- [x] 8. Review round 3, the keyed replacement ends on the first probe of the replacement
      (`design.md`, "The replacement" item 4; `specs/tunnel-liveness/spec.md`). The code of
      `services/transport/tunnel-client.js` changes after the tests of "Test plan, round 3":
      1. The `identity-challenge` branch (the proof branch): after the proof is sent, `established`
         is set and `onConnect()` has run, it sends an immediate ping on that connection through
         `sendPing` and no longer calls `terminateUnanswered()`. AC-4, AC-5.
      2. The `rtt-probe` branch: after `noteReply(connection)`, when the connection is not dead
         (`liveness.get(connection).dead` is false) it terminates every connection in
         `awaitingReplacement`; a probe on a dead connection terminates nothing. AC-5. Done; task 9
         narrows the condition.
      3. The `open` listener keeps `terminateUnanswered()` for a proxy without a key, after
         `onConnect()`.
      4. Log line 2 for the keyed case: `Tunnel: the unanswered connection is terminated; the
         replacement answered a ping (registered)`; the unkeyed line is unchanged. AC-9.
      5. The comments of `tunnel-client.js` (the header paragraph "A connection that stops
         answering is replaced", the comment of `judgeDead`, the comment of `terminateUnanswered`)
         drop the sentence that the server sends no acknowledgement of a registration and a gap of
         about one transit remains, and say that the first `rtt-probe` of the replacement is the
         acknowledgement, because the server answers a ping only on a registered connection.
- [ ] 9. Review round 4, the probe on the live connection ends the dead one (`design.md`, "The
      replacement" item 4; `specs/tunnel-liveness/spec.md`). In the `rtt-probe` branch of
      `services/transport/tunnel-client.js` the termination counts only a probe on the live
      connection, `connection === socket`, that is not dead; a probe on an older connection that
      is not dead and is not the live one (one left open by a server move) terminates nothing, for
      a proxy with and without a key. The comment of the branch and the log line follow: the line
      "the replacement answered a ping (registered)" is written only for a probe on the live
      connection. The tests of "Test plan, round 4" pass after it. AC-5, AC-9.

## Test plan (proxy)

Procedure: skill `writing-tests`. Tests are marked `{ todo: "AC-n" }` until the code exists.
The tunnel client and the data-channel handler are tested through their public factories,
`createTunnelClient` and `createDataChannelHandler`. The reply watch is the one place the deadline
lives (`design.md`, "Module layout": "tested with fake timing alone"), so its boundaries are
tested directly on `createReplyWatch` from the new `services/transport/tunnel-liveness.js`, and
the client's own tests then show the watch wired in. The shared helper
`test/no-torrent/helpers/tunnel-bench.js` holds the fake clock (`fakeTiming`) and the `ws`
registry with the client (`startBench`).

### 1. Scope and risk

1. In scope and the tests covering each:
   1. `services/transport/tunnel-client.js` and `tunnel-liveness.js` (verdict, derived deadline,
      replacement, hint, bounds, logs): `test/no-torrent/tunnel-dead-replaced.test.js`
      (AC-1 to AC-5, AC-9; 43 tests: 17 on the watch, 26 on the client) and
      `test/no-torrent/tunnel-hint.test.js` (AC-6, AC-7, AC-9; 18 tests). High
      risk: a wrong verdict closes a healthy tunnel (one extra connection) and a missing one
      leaves the proxy out of the pool.
   2. `services/transport/data-channel-handler.js` (`tunnel-unseen` branch): in
      `test/no-torrent/data-channel-tunnel-unseen.test.js` (6 tests), with the tunnel client wired
      as `bin/cli.js` wires it (AC-6, AC-7, AC-8). Medium risk: the message comes from a viewer.
   3. `bin/cli.js` (the callback line): not tested directly; the test wires the same two
      callbacks (see out of scope 2).
   4. AC-10 (docs, changeset): commands in part 2.4.
2. Out of scope:
   1. `services/transport/webrtc-manager.js` and every other component: unchanged. AC-8 shows
      through the handler that an open channel survives; nothing of WebRTC is started here.
   2. `bin/cli.js`: it is the entry point; running it can reach torrent startup
      (`meta/AGENTS.md`, safety requirement), so no test imports or runs it. Its one new line is
      read by the reviewer.
   3. The planned renewal after 90 min, the `server-moving` move and the identity proof: covered
      by `tunnel-renewal.test.js`, `tunnel-move.test.js`, `tunnel-identity.test.js`, which keep
      passing unchanged (part 2.4 runs them).
   4. Real timing of Node's event loop (the order timers, poll, check): not testable without
      blocking the loop for real time; the test pins the verdict's use of `timing.defer` with a
      fake that holds it back (AC-3), the field check shows the real one.
3. Depth: the verdict and the deadline get every case of part 3 (high); the hint and its bounds
   get every case (high, untrusted input); the logs get one line each plus one negative; the
   handler branch gets the main case, the bound and the unknown-type case.

### 2. Types and levels

1. Unit (the tunnel client against its fakes): the registry is a real `ws` `WebSocketServer` on
   `127.0.0.1` port 0, as in `tunnel-renewal.test.js`; it can answer a ping with `rtt-probe`,
   stop answering, hold the upgrade behind a gate the test opens, and count registrations. The
   client gets a fake `timing` (`now`, `setTimeout`, `clearTimeout`, `setInterval`,
   `clearInterval`, `defer`) that the test advances. Nothing sleeps. The gate makes the handshake
   exact: the test sets the fake clock, opens the gate after advancing it by the intended
   handshake time, and the client then reads that value at `open`.
   Commands, one file each:
   - `node --require ./test/no-torrent/support/refuse-torrent.cjs --test test/no-torrent/tunnel-dead-replaced.test.js`
   - `node --require ./test/no-torrent/support/refuse-torrent.cjs --test test/no-torrent/tunnel-hint.test.js`

   The registry's 127.0.0.1 port is 0 (the system picks it). The client's renewal timer and its
   reconnect delay are not on the injected clock (`design.md`, "The timing seam"): the renewal
   timer is armed with `connectionLifetimeMs` (60 s in the helper) and is cleared by `disconnect`
   when the test ends, long before it could fire; the one test that needs the 5 s reconnect delay
   moves it with `t.mock.timers`.
2. Integration: `test/no-torrent/data-channel-tunnel-unseen.test.js`: the real
   `createDataChannelHandler` with a fake channel (the shape of `data-channel-viewer-lifecycle.test.js`
   and `data-channel-loopback.test.js`) and the real tunnel client with the registry above, wired
   as `bin/cli.js` does (`onTunnelUnseen: (tag) => client.verify(tag)`). Same command form.
   The lowest level that shows a viewer's message reaching the tunnel and a channel surviving a
   replacement.
3. End-to-end: not at this level; AC-15 and AC-16 are the field checks on the Home Assistant host
   (`ha-field-check`, steps in the issue plan). No test here needs a torrent.
4. Checks that are not durable tests (AC-10), run by the reviewer once:
   1. `grep -n "tunnel-unseen" README.md` finds the wire-table row.
   2. The front matter of a `.changeset/*.md` names `"@torrent-tv/proxy"`.
   3. `node --require ./test/no-torrent/support/refuse-torrent.cjs --test test/no-torrent/tunnel-renewal.test.js test/no-torrent/tunnel-move.test.js test/no-torrent/tunnel-identity.test.js test/no-torrent/tunnel-request-ignored.test.js` still passes.
   4. `gh pr checks <n> -R torrent-tv/proxy` shows `Required checks` passed.
5. No torrent anywhere: loopback and fakes only. `refuse-torrent.cjs` is on every command.

### 3. Case coverage

Times below are the fake clock's. KEEPALIVE = 30 000 ms, the constant of the file.

1. AC-1 (replacement), `tunnel-dead-replaced.test.js`:
   1. positive: connect, registry answers the first ping, then stops; the next ping gets no
      reply; advance past the deadline; a second connection opens and registers, the first is
      terminated (the registry sees the first close with code 1006) after the second is open
      for a proxy without a key, and on the first `rtt-probe` of the second for a proxy with a
      key (`onConnect` ran for both).
   2. negative: the registry answers 100 consecutive pings (the "hundred healthy pings" of AC-9):
      one connection, no verdict, and no verdict, replacement, hint or late line in the log.
      A tunnel that answers is never replaced by this code.
   3. negative: the second connection cannot open (the registry refuses the next upgrade):
      the first is kept, a new attempt follows at `RECONNECT_DELAY_MS`, the first is terminated
      only when an attempt opens (a proxy without a key) or has answered a ping (a proxy with a
      key); there is one verdict, not one per keepalive.
   4. a connection that is not the live one (opened by `server-moving`) that stops answering is
      terminated and no connection is opened for it.
   5. a connection that closes while its ping waits is never judged (its watch is stopped).
   6. a dead connection that answers late is not pinged again and not judged a second time.
2. AC-2 (deadline), same file:
   1. handshake 40 ms, first ping unanswered: the verdict falls at 40 ms after the ping, not at
      39 (boundary below), and a reply at exactly 40 ms is alive (boundary: exactly at the deadline).
   2. a reply of 55 ms with handshake 40: the next deadline is 55; a reply at 55 is alive, a
      missing one is judged at 55 and not at 40.
   3. a reply of 10 ms after handshake 40: the deadline stays 40 (the larger).
   4. the deadline never falls on one connection (a 55 then a 12 ms reply: still 55).
   5. a reply that comes after the verdict leaves the deadline as it was (not learned) and logs
      "the reply came late".
   6. the replacement connection starts from its own handshake (handshake 25): deadline 25.
   7. zero: handshake 0 on the fake clock is a real value; the verdict then falls at the first
      moment the deferred check runs after a missing reply, not before the ping is sent.
   8. a reply that no ping waits for (none sent, or the one for it already answered late) is not
      learned from and is not reported late twice.
3. AC-3 (verdict after queued reads), same file: the deadline timer fires, the fake `defer` holds
   the verdict, the registry's `rtt-probe` is delivered and read, then `defer` runs: alive. A second
   case: nothing arrives before `defer` runs: dead.
4. AC-4 (established connection), same file: a proxy with a key whose server sends a challenge
   late: no ping goes out on the connection and no verdict falls until the proof was sent; after
   it, a ping goes out at once and verdicts are as usual. A proxy without a key is established at `open`: every other
   client test is that case, and no test of its own is written for it.
5. AC-5 (seamless), same file: the old connection is alive when it is judged (the registry answers
   late, after the deadline); the registry, which supersedes the old one when the new one registers
   as the real server does, is never without a registered connection (the `everEmpty` check of
   `tunnel-renewal.test.js`). For a keyed proxy ("Test plan, round 3"): a registry that registers
   a keyed connection only after its proof and answers a ping only on a registered connection (the
   keyed registry of `test/no-torrent/helpers/tunnel-bench.js`); with the old connection alive at
   the verdict, `everEmpty` stays false across the replacement, also when the proof of the
   replacement is refused.
6. AC-6 (hint), `tunnel-hint.test.js` and `data-channel-tunnel-unseen.test.js`:
   1. a `tunnel-unseen` on a data channel starts a ping at once, not at the next keepalive; the
      registry answers: no replacement, one line "the server answers this proxy".
   2. the registry does not answer: after the deadline the tunnel is replaced, before the next
      keepalive.
   3. the hint alone never replaces: with an answering registry any number of hints (inside the
      bound) leaves one connection.
7. AC-7 (bounds):
   1. 1 000 hints from 1 000 fake sessions in one keepalive interval start one ping and write one
      hint line (a hint that starts nothing writes no line of its own: `design.md`, "The hint",
      step 3, "count it and return"). The count appears on the hint line of the next hint-started
      ping, which names the earlier hints that started nothing, and starts again after it
      (AC-9: "the hint and its count of earlier ignored hints"). At exactly KEEPALIVE after the
      previous hint-started ping a hint starts the next ping; at KEEPALIVE minus 1 ms it does not.
      Contradictions of the specification that this resolves: `design.md`, "Log lines" 3 speaks of
      "the three ignored forms" as lines, but "The hint" step 3 counts the third form without a
      line; and `specs/tunnel-liveness/spec.md`, scenario "Many hints", puts the count "with the
      outcome of that ping", but "The hint" step 4 and `spec.md`, "The recovery is logged", put it
      on the hint line. The tests follow "The hint" steps 3 and 4 and AC-9.
   2. a hint while a ping is outstanding starts no second ping and joins it.
   3. a hint while no live connection exists (before the first open, after a `disconnect`, on a
      keyed connection before its proof, while the live connection is judged dead and its
      replacement is not open) sends nothing and logs why; no exception; such a hint does not use
      up the interval.
   4. a hint with extra fields (`{ type, consumerId, anything }`), a hint with the wrong type of
      `type`, and a message type the handler does not know: only the first is a hint, the
      others are ignored as before; the callback receives the session tag and nothing else (its
      arguments are asserted).
   5. the handler keeps nothing per hint: after the 1 000 hints the number of sessions and
      viewers it holds is what it was.
8. AC-8 (viewers untouched), `data-channel-tunnel-unseen.test.js`: a fake channel is open with a
   request in flight; the tunnel is replaced (dead verdict); the channel's close handler never
   runs, the request is answered, a viewer on it is still present.
9. AC-9 (logs): the exact lines of `design.md` for a verdict (live and not live), the replacement,
   a hint (with its count), the two ignored hints that write a line, the outcome of a hint ping
   (written for a hint's ping only, not for the keepalive ping after it), a late reply (once);
   a line is written once per edge, not per ping (a hundred healthy pings write none of them).
10. Not covered, with the reason: the handler's default `onTunnelUnseen` (a no-op when no callback
    is handed in): a test of it passes before the code exists too, because the old handler ignores
    the type, so it cannot follow the rule that every new test fails first, and `bin/cli.js` always
    hands the callback in; real Cloudflare behaviour, a real half-open socket and the real
    event-loop order (AC-15 and AC-16 on the Home Assistant host); the WebRTC session itself (out
    of scope 1).

### 4. Rules and exit

1. Before the code exists every test fails for its AC's reason, and each appears under "failing
   tests" with its `# AC-n` when the three commands of part 2 are run. Measured on the worktree
   head, 53 tests, 53 failing, none passing (a `todo` test that fails does not change the exit
   code, which stays 0):
   1. The 17 watch tests of `tunnel-dead-replaced.test.js` fail with `ERR_MODULE_NOT_FOUND` for
      `services/transport/tunnel-liveness.js`: the module that the design names as the home of
      the derivation does not exist yet.
   2. The 17 client tests of that file fail with `gave up after 3000 ms waiting for 1 ping(s)`
      (or `1 echo(es)`) `on connection 0`: the client ignores the `timing` option, so its
      keepalive is not on the fake clock and no ping goes out when the clock moves. That is the
      missing seam of AC-1 to AC-5 and AC-9, not a typo.
   3. In `tunnel-hint.test.js`, 10 tests fail with `bench.client.verify is not a function` or
      `Got unwanted exception` for the same call, and 3 fail on the keepalive wait as above.
   4. In `data-channel-tunnel-unseen.test.js`, the 3 handler tests fail on their assertion that
      the callback received the session tag (it is never called), and the 3 tests with a tunnel
      fail on the keepalive wait as above.
   A failing run is slower than a passing one only because each wait on a missing event ends on
   its backstop (3 s): measured 56 s, 10 s and 9 s; the same files pass against a reference in
   under 1 s each.
2. No real timers in the cases above (the fake `timing`); the registry is on `127.0.0.1`; a test
   waits for the event it is about (a registration, a close, a log line) and shows that something
   did NOT happen by advancing the fake clock past the moment it would have happened. Two
   backstops, chosen and not measured, only turn a wait that never ends into a failure that names
   it and are never waited for: the runner's `timeout` of 10 000 ms on each test and a limit of
   3 000 ms in the helper's `waitFor`.
3. Test tasks:
   - [ ] AC-1 to AC-5 and AC-9 tests written, each failing for its AC's reason, mutation tested.
   - [ ] AC-6 to AC-8 tests written, each failing for its AC's reason, mutation tested.
   - [ ] AC-10 checks of part 2.4, run by the reviewer on the pull request.
4. Exit: `npm test` (lint plus every `no-torrent` test), run by CI as `Required checks`. The test
   writer runs only the three files above and `npm run lint`.

## Test plan, round 2 (review findings F1, F2, F3, F5)

Supersedes part 3, item 9 (the line of an ignored hint) and part 3, item 1.1 (the text of the line
of the terminated connection). Same files, same commands as part 2.1 and 2.2. The decisions are in
`design.md`, "The replacement" and "The hint", and in `specs/tunnel-liveness/spec.md`. Items 1.3
and 1.4 below, which end the keyed dead connection when the proof was sent, are superseded by
"Test plan, round 3".

1. Changed and new tests, each with its AC. A test the PR-head code fails is marked `todo` with
   its AC (measured on the PR head 67d30353, the head reviewed in round 1, with the test files of this round):
   1. F1, AC-7, `tunnel-hint.test.js`, `todo`:
      1. a thousand hints with no live tunnel write one line: fails with 1000 lines written.
      2. a thousand hints while a ping waits write one line and start no second ping: fails with
         1000 lines written.
      3. an ignored hint writes its line again exactly at one keepalive interval after the previous
         such line, not one millisecond before: fails with a second line inside the interval.
      4. the two ignored forms share one timestamp: fails with a "joined" line written inside the
         interval of the "no live tunnel" line.
   2. F1, AC-9, `tunnel-hint.test.js`, `todo`: the hints that wrote no line are counted and the
      count is on the next hint-started ping's line, then starts again: fails because that line
      carries no count (1000 hints before the tunnel opens: "999 earlier hint(s) started nothing").
   3. F2, AC-9, `tunnel-dead-replaced.test.js`, `todo`: the line of the terminated connection reads
      "...the replacement is established": fails with "...the replacement is open".
   4. F2, AC-5, `tunnel-dead-replaced.test.js`, `todo`: a keyed proxy whose replacement is open and
      has sent no proof: the dead connection is still open, and is terminated (code 1006) once the
      proof was sent: fails because the dead connection is terminated at `open`.
   5. The AC-1 replacement test keeps its order of lines (verdict, connecting, connected,
      terminated) and no longer fixes the text of the last one (item 3 does): it passes before and
      after, so it is not marked.
   6. F3, AC-5, `tunnel-dead-replaced.test.js`, not marked (the PR head already does it):
      `disconnect()` with a dead connection awaiting its replacement, whose peer does not read,
      resolves and the connection ends with 1006; a `close()` would wait for the 30 s bound of ws and
      fail on the test's own `timeout`.
   7. F5, AC-3, `tunnel-dead-replaced.test.js`, not marked (the PR head already does it): a reply
      read after the timer fired and before the deferred verdict is alive and the next verdict
      names deadline 55 ms and slowest reply 55 ms. The reply watch's own test of this case
      (`watchRaisedTo`) already exists and is unchanged.
2. Case reasons: the boundary of item 1.3 uses a flood of hints with no tunnel, since the clock
   moves without a connection; the flood while a ping waits uses a deaf registry; the count of
   item 1.2 uses a hint count of 1000, the number of the flood scenario of the spec.
3. Not covered, with the reason: the ignored line carries no count (spec "Log lines" 3 puts the
   count on the hint line only), so no test fixes whether an ignored line may carry one.
4. Mutation testing of the new and changed tests, with a scratch reference of the code of that round:
   13 mutants, 13 killed (listed in the test writer's report).

## Test plan, round 3 (the keyed replacement ends on the first probe of the replacement)

Supersedes part 3, item 5 (AC-5) where it speaks of the registry superseding at the upgrade, and
the round 2 items 1.3 (the text of log line 2) and 1.4 (the keyed dead connection terminated when
the proof was sent). The decision is in `design.md`, "The replacement" items 4 and 5 and fact 8,
and in `specs/tunnel-liveness/spec.md`. Same files and commands as part 2.1 and 2.2. Every test
below failed on the code before task 8 and was marked `todo` with its AC; the markers are gone,
task 8 is done and the tests pass. The test writer mutation-tested only these new and changed tests.

1. Test bench change (`test/no-torrent/helpers/tunnel-bench.js`): a keyed registry registers a
   connection only after it has received its `identity-proof` (and accepted it), and answers a
   `ping` with `rtt-probe` only on a registered connection, as the server does (`get.js:109-131`,
   `proxy-tunnel-server.js:196-199, 280`). An unkeyed connection is registered at the upgrade, as
   now. The registry can hold a proof for a time the test sets, and can refuse a proof by closing
   with code 1008. `everEmpty` keeps its meaning. Names, all options of `startBench`, none changes an
   unkeyed bench: `keyed: true` (the client gets an identity, a connection is listed at its proof,
   a ping is answered only on a listed connection), `autoChallenge` (default the value of `keyed`:
   the challenge goes at the upgrade; false: the test sends it with `challenge`), `refuseProof(index)`
   (close with 1008 when that connection's proof is processed), `silent(index)` (that connection
   never answers a ping), `registry.holdProofs` (a connection accepted while it is true keeps what it
   receives, the proof and the ping behind it, unprocessed until `release(connection)`: the proof is
   still on its way, and a ping cannot overtake it on one TCP stream), `listed(connection)`,
   `proved(connection)`, and the events `register:<i>` and `refuse-proof:<i>` of a keyed registry.
   The tests get the first connection to an unanswered ping through a viewer's hint (`verify`,
   which starts a ping now, or joins the ping a keyed proxy sends at once after its proof), so
   each reaches the assertion about the dead connection on
   either code and fails there, not on a wait for the ping of AC-4.
2. AC-5, keyed `everEmpty`: with the registry of item 1, the old connection alive at the verdict;
   the replacement's proof is held, then released; `everEmpty` stays false across the whole
   replacement, and the old connection closes (code 1006) only after the replacement answered a
   ping.
3. AC-5, refused proof: the replacement's proof is refused (1008); the dead connection stays open
   and the registry is never empty; the survivor rule makes it `socket` again, and the reconnect
   retries at `RECONNECT_DELAY_MS` (the 5 s retry, moved with `t.mock.timers`).
4. AC-5, delayed proof (changed test of round 2, item 1.4): the dead connection stays open when the
   proof was sent and the registry has not yet answered the immediate ping; it is terminated when
   the first `rtt-probe` of the replacement is read, not at the proof.
5. AC-1, AC-5, silent replacement chain: the replacement is open, its proof sent and registered, and
   the registry answers nothing; its own watch judges it dead after its handshake time (its own
   deadline), a further replacement opens, and the earlier dead connections stay open until a probe
   arrives on a later connection, when all are terminated.
6. AC-5, late probe on a dead connection: a probe read on a connection judged dead, while the
   replacement has not answered, terminates nothing.
7. AC-4: a keyed proxy sends a ping at once after the proof (not at the next keepalive) and none
   before it (the test of part 3, item 4 changes to check the ping at once).
8. AC-9, log line 2: for a keyed proxy the text is `Tunnel: the unanswered connection is
   terminated; the replacement answered a ping (registered)` (the test of round 2, item 1.3,
   changes); for a proxy without a key it stays `... the replacement is established`.
9. Unchanged and still passing: the unkeyed replacement terminated at `open` (the test of part 3,
   item 1.1 for a proxy without a key), `disconnect()` with a dead connection awaiting its
   replacement, the reply read after the timer and before the deferred verdict.
10. Not covered, with the reason: the race between the proof and the registration in the real
    server (a 3000-connection run reported by the coordinator showed none dropped); the field
    verdict lines settle assumption 4 of `design.md`, "The deadline (derivation)".
11. Measured on the head of round 2 with the test files of this round (7 tests marked `todo`, each
    failing for its AC's reason, 76 passing, exit 0). The command is the one of part 2.1 for
    `tunnel-dead-replaced.test.js`; the failure of each:
    1. AC-5, the dead connection stays open when the proof is sent and ends at the first probe:
       fails with "the dead connection was terminated when the proof was sent, before the server
       answered on the replacement" (the connection is closed with 1006 at the proof).
    2. AC-5, the registry never without a registered connection: fails with "the registry was left
       without a registered connection of this proxy" (`everEmpty` is true: the old connection closed
       while the replacement's proof was unprocessed).
    3. AC-5, the refused proof: fails with "the dead connection was terminated although the
       replacement's proof was refused" (the old connection closed at the proof, the refusal came after).
    4. AC-1 and AC-5, the silent replacement chain: fails with "the dead connection was terminated
       although the replacement answered nothing".
    5. AC-5, the probe on a dead connection: fails with "the dead connection was terminated when the
       replacement's proof was sent".
    6. AC-4, a keyed proxy pings at once after its proof: fails with `gave up after 3000 ms waiting
       for 1 ping(s) on connection 0` (no ping goes out until the keepalive).
    7. AC-9, log line 2 of a keyed proxy: fails with the text "...the replacement is established"
       where "...the replacement answered a ping (registered)" is expected.
12. One existing test file changes because of the rule, not marked (it passes on both codes):
    `tunnel-identity.test.js` runs the client against a fake server that answers no ping, on the real
    clock. A keyed proxy pings at once after its proof, so that silent
    server gets the connection judged dead after its handshake time (a few milliseconds) and the
    client reconnects: two of its tests fail with 6 and 4 connect actions where 2 are expected.
    The file now gives its client the bench's `fakeTiming()`, a clock no check moves, so the ping is
    never judged; the file's assertions are unchanged. The fake server of that file still answers no
    ping, which the real server does.
13. Mutation testing of the new and changed tests, with a scratch reference of the code of
    task 8 that passes all 83 tests of the seven files, 30 runs in a row and 48 runs on six
    parallel loops: 12 mutants, 12 killed, no survivor: the termination at the proof kept beside the
    ping; no ping after the proof; a probe on a dead connection terminates; the keyed proxy terminating
    at `open`; the keyed line saying "established"; one dead connection terminated per probe; a silent
    live replacement not kept for termination; a refused replacement terminating the dead connection;
    established from `open`; `close()` for `terminate()`; the probe not noted before the termination;
    the termination at the ping's send.
14. The text of task 8.2 ("terminates every connection in `awaitingReplacement`") says "a connection
    that is not dead", and the code of task 8 follows it for a proxy with a key and one without:
    a probe on any connection that is not dead terminates the dead connections, so a probe on an
    older connection that is not the live one (a connection of an earlier move) terminates a dead
    connection before its replacement has answered. The rule narrows it: only a probe on the live
    connection (`connection === socket`) that is not dead terminates, keyed and unkeyed alike
    (task 9). The tests of "Test plan, round 4" fix it.

## Test plan, round 4 (the probe on the live connection ends the dead one)

Same files and commands as part 2.1 and 2.2, same bench (`test/no-torrent/helpers/tunnel-bench.js`:
`supersede`, `keyed`, `silent(index)`, `registry.probe(connection)`, `everEmpty`). The decision is in
`design.md`, "The replacement" item 4.1, and in `specs/tunnel-liveness/spec.md`, requirement 1 and
the scenario "An older connection that is not dead answers". Tests are in `tunnel-dead-replaced.test.js`.

1. The state of items 2 to 4, in the test file's helper `moveWithDeadLive(t, keyed)`: a bench with no
   `supersede`; connection 0 is open, answers only by hand (`silent`), and its handshake time is 1000 ms
   so its own watch judges nothing; a server move makes connection 1 the live one; it is judged dead
   (handshake 40 ms, silent); its replacement 2 is refused (keyed: its proof is refused with 1008;
   unkeyed: the upgrade is refused with 503), so connection 1 carries the tunnel again, dead and
   awaiting a replacement that has not answered. The events are `["accept:0", "accept:1", "refuse:2"]`
   (keyed: `["accept:0", "register:0", "accept:1", "register:1", "accept:2", "refuse-proof:2",
   "close:2:1008"]`). The reconnect delay is moved with `t.mock.timers`, the keepalive and the watch
   with the bench clock. Keyed and unkeyed run the same cases.
2. AC-5, an older connection that is not dead answers: the test sends a manual `rtt-probe` on
   connection 0. No "unanswered connection is terminated" line is written, connection 1 stays open (the
   bench answers a barrier on it), connection 0 stays open. The retry (5 s later) is the replacement:
   connection 1 is terminated (1006) when it is open for a proxy without a key (the line "the replacement
   is established") and when it has answered a ping for a proxy with a key. Marked `todo: "AC-5"`.
3. AC-9, the same state and probe: no line "the replacement answered a ping (registered)" is written.
   Marked `todo: "AC-9"`.
4. AC-5, a late probe on the connection that is dead and carries the tunnel again (the survivor rule):
   it terminates nothing, keyed and unkeyed. It passes on the code of task 8 and is not marked; it fixes
   the second half of the rule, "that is not dead", which `connection === socket` alone does not give.
5. AC-5, keyed, `supersede: true`: the server closes the old connection at the registration of the
   replacement, as the real server does. The replacement's proof is held and then released while the
   answer to its ping is held back, so the close of the old connection reaches the client before any
   probe: `everEmpty` stays false, the registry sees the close code 1000 (the client had not terminated
   the connection), the client logs "Tunnel handed over (code=1000); the replacement is already carrying
   it.", and the probe that follows on the live connection finds nothing to terminate and writes no
   "terminated" line. The close frame and the probe travel on two sockets, so the protocol does not fix their
   order at the client (not measured); the test holds the answer so that the close comes first. It passes on the code of task 8 and is not marked.
6. Unchanged and still passing: the tests of "Test plan, round 3".
7. Measured on the code of task 8 with the test file of this round (4 tests marked `todo`, each failing
   for its AC's reason, 46 passing, exit 0; the seven files of part 2.1 with the markers removed: 90 tests,
   86 pass, the four fail). The command is the one of part 2.1 for `tunnel-dead-replaced.test.js`; the
   failure of each (the same text keyed and unkeyed):
   1. AC-5 (two tests): fails with "the probe of the older connection terminated the dead live connection"
      and the log shows "Tunnel: the unanswered connection is terminated; the replacement answered a ping
      (registered)" right after the manual probe on connection 0.
   2. AC-9 (two tests): fails with "the log says the replacement answered a ping that no replacement
      answered", the line being the one above.
8. Mutation testing of the new tests, with a scratch reference of the code of task 9 (the probe branch
   counts only a probe on `connection === socket` that is not dead) that passes all 90 tests of the seven
   files, 30 runs in a row and 48 runs on six parallel loops: 8 mutants, 8 killed, no survivor: the live
   connection check dropped (the code of task 8; the four marked tests); the dead check dropped while the
   live check stays (the two tests of item 4 and two older tests); no termination on any probe; the live
   check inverted; the unkeyed termination at `open` removed; the termination at the proof kept beside the
   ping (the test of item 5 among others); the "registered" line written for a probe on a connection that
   is not the live one while nothing is terminated (the two tests of item 3 only); the termination of every
   connection that is not the live one.
9. Not covered, with the reason: the unkeyed termination at `open` has no `socket === connection` check
   (a connection that opens while a later one has been started would terminate the dead connections); it
   is not a probe and the spec's rule for a proxy without a key names only the probe.

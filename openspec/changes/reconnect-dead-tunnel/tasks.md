# Tasks: The proxy replaces a tunnel that no longer answers

Issue torrent-tv/meta#541 (proxy part). Acceptance criteria AC-1 to AC-10 are the proxy
criteria of the issue's plan (AC-11 to AC-14 belong to the server change, AC-15 and AC-16 are
the field checks on the Home Assistant host, run after both changes are live). The server
change merges after the add-on release that carries this one.

- [ ] 1. `services/transport/tunnel-liveness.js` (new): `createReplyWatch` as in `design.md`
      ("Module layout"): one outstanding ping, the derived deadline, the verdict taken through
      `timing.defer`, the late reply. AC-1, AC-2, AC-3.
- [ ] 2. `services/transport/tunnel-client.js`: the `timing` option; a watch per connection made at
      `open` with `handshakeMs`; the keepalive and the hint send through one `sendPing`; the
      `rtt-probe` branch calls `replyArrived`; no ping and no verdict on a connection that is
      not established; `replaceDead` and the termination of dead connections in the `open`
      listener; `verify(tag)` with the one-per-keepalive-interval bound; the log lines. AC-1 to
      AC-9.
- [ ] 3. `services/transport/data-channel-handler.js`: the `tunnel-unseen` branch and the
      `onTunnelUnseen` option (default no-op); `bin/cli.js`: `onTunnelUnseen: (tag) =>
      tunnelClient?.verify(tag)`. AC-6, AC-7.
- [ ] 4. `README.md` (wire table: `tunnel-unseen`, Browser to Proxy, no fields read), `docs/layout.md`
      (the keepalive sentence of `services/transport/`), a changeset for `@torrent-tv/proxy`. AC-10.
- [ ] 5. Remove the `todo` markers of the new tests in the commit that makes them pass (the
      unmark patch of the test writer).
- [ ] 6. After release and the add-on release: the field checks AC-15 and AC-16 (the coordinator).

## Test plan (proxy)

Procedure: skill `writing-tests`. Tests are marked `{ todo: "AC-n" }` until the code exists.
Every test goes through the two public factories, `createTunnelClient` and
`createDataChannelHandler`, so the new module `tunnel-liveness.js` is an implementation detail
that no test names.

### 1. Scope and risk

1. In scope and the tests covering each:
   1. `services/transport/tunnel-client.js` and `tunnel-liveness.js` (verdict, derived deadline,
      replacement, hint, bounds, logs): `test/no-torrent/tunnel-dead-replaced.test.js`
      (AC-1 to AC-5, AC-9) and `test/no-torrent/tunnel-hint.test.js` (AC-6, AC-7, AC-9). High
      risk: a wrong verdict closes a healthy tunnel (one extra connection) and a missing one
      leaves the proxy out of the pool.
   2. `services/transport/data-channel-handler.js` (`tunnel-unseen` branch): in
      `test/no-torrent/data-channel-tunnel-unseen.test.js`, with the tunnel client wired as
      `bin/cli.js` wires it (AC-6, AC-7, AC-8). Medium risk: the message comes from a viewer.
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
      terminated after the second is open (the registry sees the first close with code 1006),
      `onConnect` ran for both.
   2. negative: the registry answers every ping for one whole connection lifetime
      (`connectionLifetimeMs / KEEPALIVE` = 180 pings with a reply time under the deadline):
      one connection, no verdict. A tunnel that answers is never replaced by this code.
   3. negative: the second connection cannot open (the registry refuses the next upgrade):
      the first is kept, a new attempt follows at `RECONNECT_DELAY_MS`, the first is terminated
      only when an attempt opens; there is one verdict, not one per keepalive.
   4. a connection that is not the live one (opened by `server-moving`) that stops answering is
      terminated and no connection is opened for it.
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
3. AC-3 (verdict after queued reads), same file: the deadline timer fires, the fake `defer` holds
   the verdict, the registry's `rtt-probe` is delivered and read, then `defer` runs: alive. A second
   case: nothing arrives before `defer` runs: dead.
4. AC-4 (established connection), same file: a proxy with a key whose server sends a challenge
   late: no ping goes out on the connection and no verdict falls until the proof was sent; after
   it, pings and verdicts as usual. A proxy without a key is established at `open`.
5. AC-5 (seamless), same file: the old connection is alive when it is judged (the registry answers
   late, after the deadline); the registry, which supersedes the old one when the new one registers
   as the real server does, is never without a registered connection (the `everEmpty` check of
   `tunnel-renewal.test.js`).
6. AC-6 (hint), `tunnel-hint.test.js` and `data-channel-tunnel-unseen.test.js`:
   1. a `tunnel-unseen` on a data channel starts a ping at once, not at the next keepalive; the
      registry answers: no replacement, one line "the server answers this proxy".
   2. the registry does not answer: after the deadline the tunnel is replaced, before the next
      keepalive.
   3. the hint alone never replaces: with an answering registry any number of hints (inside the
      bound) leaves one connection.
7. AC-7 (bounds):
   1. 1 000 hints from 1 000 fake sessions in one keepalive interval start one ping; the line of
      its outcome says 999 started nothing. At exactly KEEPALIVE after the first hint-ping a
      hint starts the next ping; at KEEPALIVE minus 1 ms it does not.
   2. a hint while a ping is outstanding starts no second ping and joins it.
   3. a hint while no live connection exists (before the first open, after a `disconnect`) sends
      nothing and logs why; no exception.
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
   a hint (with its count), the three ignored hints, the outcome of a hint ping, a late reply;
   a line is written once per edge, not per ping (a hundred healthy pings write none of them).
10. Not covered, with the reason: real Cloudflare behaviour, a real half-open socket and the real
    event-loop order (AC-15 and AC-16 on the Home Assistant host); the WebRTC session itself (out
    of scope 1).

### 4. Rules and exit

1. Before the code exists every test fails for its AC's reason: the client ignores `timing` and
   replaces nothing, so the tests of AC-1 to AC-5 end on their bound with `gave up waiting for the
   replacement connection`; `client.verify` is not a function (AC-6, AC-7: assertion on the missing
   ping, before it is called); the handler ignores `tunnel-unseen` (AC-6, AC-7, AC-8: the callback
   is never called); the log lines are absent (AC-9). Each appears under "failing tests" with
   its `# AC-n`, with the three commands of part 2.
2. No real timers in the cases above (the fake `timing`); the registry is on `127.0.0.1`; a test
   waits for the event it is about (a registration, a close) and shows that something did NOT
   happen by advancing the fake clock past the moment it would have happened; every test has a
   `timeout` bound as a backstop (5 s).
3. Test tasks:
   - [ ] AC-1 to AC-5 and AC-9 tests written, each failing for its AC's reason, mutation tested.
   - [ ] AC-6 to AC-8 tests written, each failing for its AC's reason, mutation tested.
   - [ ] AC-10 checks of part 2.4, run by the reviewer on the pull request.
4. Exit: `npm test` (lint plus every `no-torrent` test), run by CI as `Required checks`. The test
   writer runs only the three files above and `npm run lint`.

# Design: replace a tunnel that no longer answers

## Facts this rests on

Read on the merge base `origin/main` 102c8eb7 of this branch (2026-12-20); `server/` paths are
read on the server repository's `origin/main` bf8d405. A line number is that of `git show
origin/main:<file>`; where a line cannot be pinned the symbol is named.

1. The proxy pings every `KEEPALIVE_INTERVAL_MS` = 30 s (`services/transport/tunnel-client.js:84`,
   the interval at `:210-214`, started in the `open` listener (`:207`), cleared in the `close`
   listener at `:309-312`).
   The ping is the JSON message `{ type: "ping" }`, not a WebSocket ping frame.
2. The server answers each `ping` with `{ type: "rtt-probe", sentAt }` at once, only on an open
   socket (`server/services/proxy-tunnel-server.js:196-201`). It sends no probe of its own. The
   proxy echoes the probe (`tunnel-client.js:282-283`, the `rtt-probe` branch); the server stores
   the last round trip per proxy (`proxy-tunnel-server.js:102, 204-210`) and never tells the proxy.
3. The tunnel client reads no reply to its ping: nothing in the file measures the time between
   a ping and a probe, and no timer is armed by a ping. Only `disconnect` (`:412-436`) makes the proxy close a
   connection. The planned renewal after `CONNECTION_LIFETIME_MS` = 90 min (`:106`, the timer
   `:219-225`, armed in the `open` listener) and the `server-moving` branch (`:245-251`) open a
   new connection and the server closes the old one.
4. `ws` 8.23.4 (`package-lock.json:4560-4562`) has no dead-peer detection; its README shows the
   application heartbeat as the way (`README.md:445-505`). `close()` waits `CLOSE_TIMEOUT` =
   30000 ms (`lib/constants.js:10`, `lib/websocket.js:1400-1403`) before it destroys the socket;
   `terminate()` destroys it at once (`lib/websocket.js:513-528`). (Read from the 8.23.4
   tarball; the repository's lock names that version.)
5. The close listener already knows a connection that was replaced: `socket !== connection`
   logs "handed over" and reconnects nothing (`tunnel-client.js:331-334`); the survivor rule
   keeps an older open connection when the newest fails (`:339-345`).
6. The tunnel client imports `ws` and `proxy-key.js` only (`:20-21`) and holds no WebRTC
   object. The WebRTC manager reaches the tunnel through `sendSignal` and receives signals
   through `onSignal` (`bin/cli.js:705-707, 636-638`). Established data channels are peer to peer.
7. The data-channel handler routes JSON messages by `type`: `request`, `request-start`,
   `request-cancel`, `ping`, `viewer`, `probe-echo` (`services/transport/data-channel-handler.js:1071-1136`);
   any other type falls through and is ignored. A callback for a viewer fact is handed in at
   construction (`onViewerPresent`, `:711`; wired in `bin/cli.js:685`). That is the pattern
   the hint follows (`docs/component-architecture.md`, "How components talk", 3 and 5).
8. A `k1-` server registers a tunnel only after a valid identity proof, and discards every
   message before it except the proof (`server/routes/ws/proxy-tunnel/get.js:96-140`). So a
   ping sent before the proof is never answered. It registers synchronously inside the proof
   handler (`register(true)`, `get.js:109-131`), and the registration attaches the connection's
   message listener (`proxy-tunnel-server.js:280`), which answers the ping (`:196-199`). So a
   ping sent straight after the proof is answered with `rtt-probe` once the connection is
   registered, never dropped. The first `rtt-probe` on a connection is therefore the acknowledgement
   of its registration.
   (Reported by the coordinator, not re-run here: a 3000-connection race run, the ping sent
   straight after the proof, none dropped.) A proof the server refuses is answered by closing with
   code 1008 (`get.js:109-131`). A proxy without a key is registered at the upgrade
   (`register(false)`, `get.js:92`).
9. The precedent of a threshold derived from measurements on the connection, not chosen:
   `wedgeIsCertain` (`data-channel-handler.js:94-131`) declares a wedge only after the largest of
   quantities measured on that connection has passed.

## The deadline (derivation)

On one connection, on the monotonic clock (`performance.now()`):

- `handshakeMs`: from the call `new WebSocket(...)` to its `open` event. It holds name
  resolution, the TCP connect, the TLS handshake and the HTTP upgrade: several sequential
  round trips of the path the ping then uses.
- `slowestReplyMs`: the largest `rtt-probe` arrival time minus the ping's send time among
  replies on this connection that were read before the verdict on their ping (a reply read after
  the deadline timer fired but before the deferred verdict is such a reply, AC-3).
- `deadlineMs = max(handshakeMs, slowestReplyMs)`.

A reply later than everything this connection has shown while healthy is the evidence of a
dead path, and the verdict waits for no less. There is no factor and no margin.

Why the two parts: the handshake is the only measurement a connection has before its first
ping, and it is taken on the same path; the replies replace it as the connection shows its
own worst case. Why per connection: a replacement may run over another path, and one
outlier would otherwise keep a long deadline for the whole process. A late reply (after its
verdict) is not learned from: it would let a dead tunnel raise its own deadline.

Assumptions, each with the measurement that settles it (nothing is built on them beyond what
the logs then show):

1. `handshakeMs` exceeds a typical ping-to-probe time on the same path (it holds several round
   trips). Settled by the field line of each verdict and of each hint outcome, which carry both
   numbers; the first field measurement is part of the field check.
2. A healthy reply slower than the deadline is rare and costs one seamless extra connection when
   it happens. Settled by counting the lines "the reply came late" in the proxy log over a week.
3. On the proxy's own clock a ping-to-probe time includes the server's event-loop delay and the
   proxy's own. That is wanted: it is what the keepalive actually experiences.
4. A registered replacement answers its first ping within its own handshake time (the handshake
   is about three round trips, the ping one). Not measured. It decides only how soon a silent
   replacement is judged (item 4 of "The replacement"); the field verdict lines settle it.

The server also measures this round trip (`roundTrips`), but on its clock and without telling
the proxy; the proxy measures the same quantity itself, so no new message is needed.

## Where a timer is used, and why

A missing answer is not an event. One timer per outstanding ping is armed when the ping is sent
and cleared by the probe: its duration is the derived deadline, not a period. The keepalive
interval stays as it is. At most one ping is outstanding on a connection, so a probe pairs with
the ping before it (a TCP connection delivers in order; the server sends one probe per ping).

When the timer fires, the verdict is taken in a `setImmediate` callback, not in the timer
callback. Reason: after the event loop was blocked, Node runs expired timers before it reads
the sockets (the event-loop phases: timers, poll, check), so a probe that arrived during the
block would be read after the timer. The check phase follows the poll phase, so the probe has
been read when the verdict is taken. This is documented Node behaviour (Node.js guide "The
Node.js Event Loop"; not yet confirmed by a run in this repository: the test pins the
ordering with a fake `defer`, and the first field verdict line shows the waited time).

## The replacement

Sentences about code that stays as it is are true of the present code. A sentence marked
"intended (code changes in round 3)" says what the code will do after the change of this round;
the present code terminates the dead connection when the replacement is established (item 4).

`judgeDead(connection, ...)` in the tunnel client, called by the verdict of a connection:

1. Mark the connection dead (no second verdict, no more pings on it).
2. If it is not the live `socket`: terminate it at once, as AC-5 says: the connection that
   replaced it carries the tunnel. Stop (the server of a move closes its connections itself; a
   dead one never will). A dead connection that is not `socket` only because a renewal's
   replacement is pending is terminated at once too: accepted.
3. Otherwise `connect()`, which makes the new connection the live `socket`. The dead one
   stays in `connections` and is put in the set `awaitingReplacement`.
4. The termination of the dead connections in `awaitingReplacement` (intended, code changes in
   round 3; the present code terminates at establishment, after the proof for a keyed proxy):
   1. For a proxy with a key (every production proxy): when the replacement's proof has been sent
      (it is established, `onConnect()` has run), the proxy sends an immediate ping on the
      replacement and does not terminate the dead connection then. The dead connections are
      terminated on the first `rtt-probe` read on a connection that is not itself dead, because
      the server answers a ping only on a registered connection (fact 8): the probe is the
      acknowledgement of the registration. The log line says so (log line 2). A late probe of a
      dead connection terminates nothing.
   2. For a proxy without a key (tests only; the server registers at the upgrade, fact 8) the
      termination stays at `open`, after `onConnect()`.
   3. With the old connection alive at the verdict, the registry is never without a registered
      connection, also for a keyed proxy and also when the proof is refused (AC-5): the old one
      is terminated only after the server answered on the new one.
5. No probe comes (intended, code changes in round 3):
   1. The replacement closes (its proof refused with code 1008, or the network drops) before any
      probe: the dead connection stays open. The existing survivor rule (fact 5) keeps it as
      `socket` (it is still `OPEN`) and `scheduleReconnect()` retries every 5 s
      (`RECONNECT_DELAY_MS`, `:82`). It is never pinged again, so there is one
      verdict per connection.
   2. The replacement stays open but silent: its own watch judges it dead after its own deadline
      (its handshake time; assumption 4). It is then the live connection, so it is put in
      `awaitingReplacement` and a further replacement is opened. All earlier dead connections
      stay until a probe arrives on any later connection.

The new connection is opened before the old one is terminated, as the planned renewal opens
its replacement first (`:99-104`). When the verdict was right the old connection is terminated,
not closed: `close()` would wait 30 s (fact 4). `disconnect()` also terminates the connections in
`awaitingReplacement` instead of closing them, so a shutdown does not wait for that bound.

An established connection is one that is open and, for a proxy with a key, has sent its proof
(fact 8). No ping goes out and no verdict is taken before that.

Known limit: a keyed connection that opens but never receives the challenge is not judged: AC-4
forbids a ping or a verdict before the proof. When the path works, the server closes such a
connection itself after `IDENTITY_PROOF_TIMEOUT_MS` = 10 s (`server/routes/ws/proxy-tunnel/get.js:4-5,
134-139`). When the path is dead, the planned renewal (`CONNECTION_LIFETIME_MS`, armed at `open`,
fact 3) replaces it, so the bound is the 90 minutes. The same holds on `origin/main`, which judged
no connection. A derived deadline exists (the connection's own `handshakeMs`), but using it needs
AC-4 changed and is not part of this task.

## The hint

`data-channel-handler.js`: one more branch, `message.type === "tunnel-unseen"`, calls
`onTunnelUnseen(tag)` handed in at construction (default a no-op; `tag` is the session tag
already used in its log lines). It reads no other field and keeps nothing.

`bin/cli.js` (composition root): `onTunnelUnseen: (tag) => tunnelClient?.verify(tag)`.

`tunnel-client.js`: `verify(tag)` (a new method of the client object):

1. No live established connection: a hint that starts nothing (see below), return.
2. A ping is outstanding on it: a hint that starts nothing, return.
3. A hint-started ping was sent less than `KEEPALIVE_INTERVAL_MS` ago: a hint that starts nothing, return.
   One value (`lastHintPingAt`) for the whole proxy; nothing per viewer. The interval is the
   keepalive's own period, so hints can at most double the ping rate; it is not a new number.
4. Otherwise send a ping now through the same path as the keepalive (so the same timer and
   deadline) and log the hint, the session tag and the count of hints that started nothing.

A hint that starts nothing is counted in `hintsStartedNothing`, except that the first one after
`KEEPALIVE_INTERVAL_MS` since the previous line about such a hint writes its line ("hint ignored: no
live tunnel" or "hint joined the ping already waiting"; the rate-limited form has no line) and is
not counted. One timestamp (`lastIgnoredLineAt`) for the whole proxy, nothing per viewer, so the
log lines written for hints are at most one per `KEEPALIVE_INTERVAL_MS` plus one per started ping,
whatever a viewer sends. The count is reported on the next hint line (log line 3).

The verdict of that ping is the same function as the keepalive's. The outcome is logged at its
edge: reply (time, deadline) or the verdict.

Bounds (security): the message carries no field that is read, so there is nothing to validate
beyond its `type`; it is parsed by the handler's existing `JSON.parse`, as every other message.
State per viewer: none. Total state added: one timestamp, one counter, one timer per
connection. A viewer can start at most one ping per 30 s for the proxy, and cannot make the
proxy close anything: only a missing reply does.

## The timing seam

`createTunnelClient` gets one option, `timing`, `{ now, setTimeout, clearTimeout, setInterval,
clearInterval, defer }`, defaulting to the globals (`performance.now`, `setImmediate`). It
serves the keepalive and the reply watch only; the renewal and reconnect timers are unchanged
(`connectionLifetimeMs` is the existing precedent of an injected value). A test advances the
fakes and never sleeps.

## Module layout

- `services/transport/tunnel-liveness.js` (new): `createReplyWatch({ handshakeMs, timing, onDead,
  onLate })`: `pingSent()` returns false when a ping is outstanding, else arms the timer;
  `replyArrived()` clears it, measures, learns; `deadlineMs()`, `slowestReplyMs()`; `stop()`.
  It does not use `ws`: it is tested with fake timing alone. It is the unit the derivation lives in.
- `services/transport/tunnel-client.js`: one watch per connection, created at `open`; the
  keepalive sends through `sendPing(connection)`; the `rtt-probe` branch calls `replyArrived()` (intended,
  code changes in round 3: and terminates the connections in `awaitingReplacement` when its own
  connection is not dead); `judgeDead` and `awaitingReplacement` (a dead connection that is not the
  live one is terminated at once; the live one is terminated, for a keyed proxy, on the first
  `rtt-probe` of a connection that is not dead, for a proxy without a key when the replacement
  is open: intended, code changes in round 3; the present code terminates it when the replacement
  is established); the proof branch (intended: it sends an immediate ping on the replacement and
  no longer terminates); `verify`; the log lines of the spec.
- `services/transport/data-channel-handler.js`: the branch and the option above.
- `bin/cli.js`: the callback.
- Docs: the `tunnel-unseen` row of the wire table in `README.md`, the keepalive sentence in
  `docs/layout.md` ("`services/transport/`"), a changeset for `@torrent-tv/proxy`.

## Log lines (the field proof; the tests fix the exact text)

1. `Tunnel: no rtt-probe for <waited>ms (deadline <d>ms = max(handshake <h>ms, slowest reply <s>ms)); judging this connection dead[, it is the live one: connecting a replacement first]`
2. `Tunnel: the unanswered connection is terminated; the replacement answered a ping (registered)`
   (intended, code changes in round 3; the present text ends "the replacement is established").
   For a proxy without a key, which terminates at `open` with no probe to name, the line stays as
   the present code writes it: `Tunnel: the unanswered connection is terminated; the replacement is
   established`.
3. `Tunnel: a viewer says the server does not list this proxy (session <tag>); pinging now[, <n> earlier hint(s) started nothing]` and the two ignored forms (`Tunnel: hint ignored: no live tunnel`, `Tunnel: hint joined the ping already waiting`), the two ignored forms together written at most once per `KEEPALIVE_INTERVAL_MS` for the whole proxy; every other hint that starts nothing writes no line and is counted for the next hint line
4. `Tunnel: the server answers this proxy (reply <r>ms, deadline <d>ms); the viewer's hint did not find a dead tunnel`
5. `Tunnel: the reply came <r>ms after its verdict (deadline was <d>ms); the verdict was late`

## Alternatives compared

1. The server tells the proxy its measured round trip and the proxy multiplies it: needs a new
   server message and a factor that must be chosen. Rejected: the proxy measures the same
   quantity itself, and a factor is a chosen number.
2. Close the dead connection with `close()` and reconnect on its close event: waits 30 s for the
   close timer (fact 4). Rejected.
3. A fixed reply timeout: a chosen number, excluded by the owner's decision.
4. Terminate the dead connection when the replacement's proof is sent (the rule of round 2):
   rejected, the registration is not confirmed at that moment and the first `rtt-probe` confirms it
   (fact 8).
5. The proxy asks the server over HTTP whether it is listed: no viewer involved, but it is not
   what the owner chose (variant 1) and adds a second path to the server. Not done here.

## Overlap with other open work

- meta#538 (no display name) edits `tunnel-client.js` (the `name` option and header, 9 lines),
  `bin/cli.js` (3 lines) and `README.md` (1 line) on its branch. This change touches other lines of
  the same files; a rebase may need a manual step in the `createTunnelClient` parameter list and
  the `createTunnelClient({...})` call, nothing else. Nothing here reads the name or the header.
- meta#524, #539, #520 do not touch the tunnel client, the data-channel handler or `bin/cli.js`
  on their open branches (`git diff --stat origin/main...<branch>`, 2026-12-19; #539 has no
  remote branch yet, so it is not checked).

## Merge and release order

1. The proxy change merges first, then the proxy release (changeset), then the add-on release
   that carries it (install commits of `dependencies.yml`; `ha-addon` has no change of its own).
2. The server change (route and page) merges after the add-on release (`../AGENTS.md`,
   "Process" 3), although the page needs no answer from the proxy: against an old proxy the hint is
   ignored (fact 7) and nothing else changes.
3. The field check runs on the Home Assistant host after both are live.

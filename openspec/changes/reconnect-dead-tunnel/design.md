# Design: replace a tunnel that no longer answers

## Facts this rests on (read on `origin/main`, 2026-12-19)

1. The proxy pings every `KEEPALIVE_INTERVAL_MS` = 30 s (`services/transport/tunnel-client.js:87`,
   the interval at `:215-219`, started in the `open` listener, cleared in `close` at `:313-317`).
   The ping is the JSON message `{ type: "ping" }`, not a WebSocket ping frame.
2. The server answers each `ping` with `{ type: "rtt-probe", sentAt }` at once, only on an open
   socket (`server/services/proxy-tunnel-server.js:196-201`). It sends no probe of its own. The
   proxy echoes the probe (`tunnel-client.js:287-290`); the server stores the last round trip
   per proxy (`proxy-tunnel-server.js:102, 204-210`) and never tells the proxy.
3. The tunnel client reads no reply to its ping: nothing in the file measures the time between
   a ping and a probe, and no timer is armed by a ping. A connection is closed only by
   `disconnect` (`:417-441`), by the planned renewal after `CONNECTION_LIFETIME_MS` = 90 min
   (`:109, 224-230`) or by a `server-moving` message (`:250-256`).
4. `ws` 8.23.4 (`package-lock.json:4560-4562`) has no dead-peer detection; its README shows the
   application heartbeat as the way (`README.md:445-505`). `close()` waits `CLOSE_TIMEOUT` =
   30000 ms (`lib/constants.js:10`, `lib/websocket.js:1400-1403`) before it destroys the socket;
   `terminate()` destroys it at once (`lib/websocket.js:513-528`). (Read from the 8.23.4
   tarball; the repository's lock names that version.)
5. The close listener already knows a connection that was replaced: `socket !== connection`
   logs "handed over" and reconnects nothing (`tunnel-client.js:336-339`); the survivor rule
   keeps an older open connection when the newest fails (`:344-350`).
6. The tunnel client imports `ws` and `proxy-key.js` only (`:20-21`) and holds no WebRTC
   object. The WebRTC manager reaches the tunnel through `sendSignal` and receives signals
   through `onSignal` (`bin/cli.js:632-640, 706-708`). Established data channels are peer to peer.
7. The data-channel handler routes JSON messages by `type`: `request`, `request-start`,
   `request-cancel`, `ping`, `viewer`, `probe-echo` (`services/transport/data-channel-handler.js:1071-1134`);
   any other type falls through and is ignored. A callback for a viewer fact is handed in at
   construction (`onViewerPresent`, `:711`; wired in `bin/cli.js:688`). That is the pattern
   the hint follows (`docs/component-architecture.md`, "How components talk", 3 and 5).
8. A `k1-` server registers a tunnel only after a valid identity proof, and discards every
   message before it except the proof (`server/routes/ws/proxy-tunnel/get.js:100-149`). So a
   ping sent before the proof is never answered.
9. The precedent of a threshold derived from measurements on the connection, not chosen:
   `wedgeIsCertain` (`data-channel-handler.js:98-130`) declares a wedge only after the largest of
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

`judgeDead(connection, ...)` in the tunnel client, called by the verdict of a connection:

1. Mark the connection dead (no second verdict, no more pings on it).
2. If it is not the live `socket`: terminate it at once and stop (the server of a move closes its
   connections itself; a dead one never will).
3. Otherwise `connect()`, which makes the new connection the live `socket`. The dead one
   stays in `connections` and is put in the set `awaitingReplacement`.
4. When a connection becomes established (the `open` listener for a proxy without a key; for a
   proxy with a key, the moment its proof has been sent), after `onConnect()`: terminate every
   connection in `awaitingReplacement`, logging that the unanswered connection is terminated
   because the replacement is established. The server sends no acknowledgement of a
   registration, so the proof sent is the latest event the proxy can see; a gap of about one
   transit of the proof remains between the termination and the registration of the new
   connection (the planned renewal has none because the server closes the old connection
   itself when the new one registers). A proof the server refuses ends the replacement as in
   item 5 and the dead connection is already gone.
5. If the new connection closes before it opens, the existing survivor rule keeps the dead one
   as `socket` (it is still `OPEN`) and `scheduleReconnect()` retries every 5 s
   (`RECONNECT_DELAY_MS`, `:85`). A dead connection is never pinged again, so there is one
   verdict per connection.

The new connection is opened before the old one is terminated, as the planned renewal opens
its replacement first (`:99-104`). When the verdict was right the old connection is terminated,
not closed: `close()` would wait 30 s (fact 4). `disconnect()` also terminates the connections in
`awaitingReplacement` instead of closing them, so a shutdown does not wait for that bound.

An established connection is one that is open and, for a proxy with a key, has sent its proof
(fact 8). No ping goes out and no verdict is taken before that.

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
  keepalive sends through `sendPing(connection)`; the `rtt-probe` branch calls `replyArrived()`;
  `judgeDead` and `awaitingReplacement` (a dead connection that is not the live one is terminated at once;
  the live one is terminated when a replacement is established); `verify`; the log lines of the spec.
- `services/transport/data-channel-handler.js`: the branch and the option above.
- `bin/cli.js`: the callback.
- Docs: the `tunnel-unseen` row of the wire table in `README.md`, the keepalive sentence in
  `docs/layout.md` ("`services/transport/`"), a changeset for `@torrent-tv/proxy`.

## Log lines (the field proof; the tests fix the exact text)

1. `Tunnel: no rtt-probe for <waited>ms (deadline <d>ms = max(handshake <h>ms, slowest reply <s>ms)); judging this connection dead[, it is the live one: connecting a replacement first]`
2. `Tunnel: the unanswered connection is terminated; the replacement is established`
3. `Tunnel: a viewer says the server does not list this proxy (session <tag>); pinging now[, <n> earlier hint(s) started nothing]` and the two ignored forms (`Tunnel: hint ignored: no live tunnel`, `Tunnel: hint joined the ping already waiting`), each written at most once per `KEEPALIVE_INTERVAL_MS` for the whole proxy; every other hint that starts nothing writes no line and is counted for the next hint line
4. `Tunnel: the server answers this proxy (reply <r>ms, deadline <d>ms); the viewer's hint did not find a dead tunnel`
5. `Tunnel: the reply came <r>ms after its verdict (deadline was <d>ms); the verdict was late`

## Alternatives compared

1. The server tells the proxy its measured round trip and the proxy multiplies it: needs a new
   server message and a factor that must be chosen. Rejected: the proxy measures the same
   quantity itself, and a factor is a chosen number.
2. Close the dead connection with `close()` and reconnect on its close event: waits 30 s for the
   close timer (fact 4). Rejected.
3. A fixed reply timeout: a chosen number, excluded by the owner's decision.
4. The proxy asks the server over HTTP whether it is listed: no viewer involved, but it is not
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

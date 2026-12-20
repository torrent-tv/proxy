# Design: bound the first reply of a tunnel connection

All times are Amsterdam time (UTC+1 on 2026-12-20). Logs: the proxy's `docker logs -t` and
`/data/proxy.log` (copied whole), the droplet's `server.log`, `server.log.1`, `nginx.log`
(`~/Work/torrent-tv/logs/session-logs-2026-12-20-ttv541-first-reply/`, not published); the
droplet's `doco-cd.log` was read there, not copied. Code is read
on proxy `origin/main` 09fc2629 and server `origin/main` fetched 2026-12-20.

## Facts

1. `tunnel-liveness.js` `deadlineMs()` is `Math.max(handshakeMs, slowestReplyMs ?? 0)`. With no
   reply measured the deadline is the handshake alone. `slowestReplyMs` takes only replies read
   before their verdict; a reply after the verdict only fires `onLate`.
2. The ping of a keyed proxy is sent in the `identity-challenge` branch right after the proof and
   `onConnect()` (`tunnel-client.js`, `sendPing(connection)`); its reply is the first
   `rtt-probe` and is also the acknowledgement of the registration. The keepalive timer
   (`KEEPALIVE_INTERVAL_MS` = 30 s) is armed at `open`; a tick while a ping is outstanding sends
   nothing (`pingSent()` is false).
3. The proxy logs no reply time of a healthy connection: reply times appear only in a verdict
   line, a late line and a hint outcome line.
4. Server, between the proof and the first reply (`routes/ws/proxy-tunnel/get.js`,
   `services/proxy-tunnel-server.js`): the proof handler checks the signature
   (`proofFailure`, `crypto.verify`), `register(true)` runs `upsertClient` (an in-memory `Map`
   write), `registerConnection` (synchronous, attaches the message listener) and `onConnectionChange`
   (`role.onProxyConnection`, a message to the peer). The ping is answered synchronously by that
   listener. The server sends nothing to the proxy between the proof and the first reply, so there
   is no acknowledgement the proxy could time apart from the first reply itself. No step waits
   for a file, a network answer or a timer.
5. The proxy's own event loop was not blocked: the verdict timer of 116 ms fired at 116.9 ms.
6. The logger holds back a line identical to one written within the previous second
   (`utils/logger.js`, `REPEAT_FIRST_MS`), so the third connection of 18:01:25 wrote no
   "Connecting tunnel", "Tunnel connected" or "identity proof sent" line.

## Measurements

Connections of 2026-12-20 in the proxy log, with the droplet's `[tunnel] Proxy connected` line.
"Registered after proof" is the server's stamp minus the proxy's proof stamp (two clocks, both
synchronised by NTP; read as about, not exact).

| Connection starts | Why | Handshake | Registered after proof | First reply | Verdict |
|---|---|---|---|---|---|
| 15:05:36 | renewal | 171 ms | 11 ms | not logged | none (before the watch) |
| 15:15:53 | start after update | 315 ms | 12 ms | not logged, below the deadline | none |
| 15:19:54.927 | replacement after a real drop (AC-15) | 129 ms | 14 ms | about 35 ms (probe read 15:19:55.096) | none |
| 16:31:14.651 | process start (2.108.33) | 393 ms | 11 ms | not logged, below the deadline | none |
| 18:01:15.050 | renewal | 215 ms | 19 ms | not logged, below the deadline | none |
| 18:01:24.769 | server move, successor | 116 ms | 41 ms | about 235 ms after the ping | false, at 116.9 ms; reply 118.1 ms later |
| 18:01:25.006 | replacement of the row above | not logged (repeat rule) | 278 ms from the call to registration | probe read 30 ms after the server's stamp | none |

Over `/data/proxy.log` (rotated 2026-12-13 05:57; the lines carry no date), pairing each
"Connecting tunnel" with the next "Tunnel connected." line: 169 handshakes, minimum 116 ms,
median 199 ms, 90th percentile 384 ms, maximum 734 ms; 59 of the 169 are 235 ms or more. The
connection of the false verdict has the shortest handshake of the 169. Pairs are read from
log lines at 1 ms resolution; a connection whose lines the repeat rule held back is not counted.

The droplet in the minutes of the false verdict (`server.log`, `doco-cd.log`): image pull from
18:01:12 to 18:01:22, old instance `SIGTERM` 18:01:21.589, new instance listening 18:01:24.667,
proxy registered 18:01:24.929, the dial-back probe of that registration took 309 ms. Over the 525
dial-back probes of 2026-12-19 and 2026-12-20 (server to the proxy host, not the tunnel path) the
median of 2026-12-20 is 40 ms (n=219), and 15 of the 525 took 235 ms or more. The droplet has
1 vCPU and 961 MB of memory with 85 MB free (read at 18:10, after the event).

## What is not settled

The 200 ms between the registration (18:01:24.929 on the server's clock) and the read of the
reply (18:01:25.123 on the proxy's) is not explained by any code on either side (facts 4, 5).
The measurements that coincide with it are the busy droplet in a Deploy and the 309 ms dial-back
probe of the same instance. Which of the droplet's load, the path, or Cloudflare it was is not
known from these logs. The fix does not depend on it: whatever the cause, a first reply that is
slower than the handshake is a measurement of that connection, not evidence of death.

## Root cause (5 whys)

1. Why a false verdict at 18:01:25? The first ping had no probe for 116.9 ms against a deadline
   of 116 ms; the probe came at about 235 ms.
2. Why a deadline of 116 ms? No reply was measured on the connection, and `deadlineMs()` falls
   back to the handshake, 116 ms (fact 1).
3. Why did the reply take twice the handshake? The handshake measures name resolution, TCP, TLS
   and the upgrade; the first reply is measured from the ping on a connection the server has just
   registered, on a server instance 0.3 s old in a Deploy. The server's own work in that step is
   microseconds (fact 4), the proxy's loop was free (fact 5); the delay lies outside both (see
   "What is not settled").
4. Why was the handshake the only measure? The rule's premise is "longer than the connection has
   ever needed"; before the first reply that premise is empty, and the design filled it with the
   nearest measurement of a different quantity, one sample, here the lowest of 169.
   Assumption 1 of the earlier design (the handshake exceeds a typical ping-to-probe time) was
   checked only on connections that already had replies.
5. Why was an empty premise filled? The spec fixed it: the scenario "The first ping" says the
   deadline is the handshake time, and no test had a first reply slower than the handshake.
   "No measurement" was treated as "use the closest number" and not as "no evidence, no verdict".

Root cause: the deadline of a connection with no measured reply is the handshake, which does not
bound the first reply, so a first reply that is slower than the handshake is judged dead.

## The rule (no number chosen)

1. A connection with no measured reply is not judged by the handshake. Its first ping is judged
   dead only when one keepalive interval, the moment the next ping falls due, has passed with no
   `rtt-probe`. `KEEPALIVE_INTERVAL_MS` is the existing period of the keepalive; it is not a
   number chosen here, and no factor or margin is added.
2. From the first measured reply on, the deadline is `max(handshake, slowest reply)`, unchanged.
3. A reply after a verdict is not learned from, unchanged (see "The late reply").

Why the first ping needs no tighter bound: nothing the proxy measures before the first reply
describes the time of that reply (the handshake is a different quantity; fact 4 excludes a
registration step to time; the server sends no acknowledgement of the proof). With no measured
worst case the only evidence of death the connection can give is that a whole keepalive interval
passed and the connection was still not answered; the interval is the keepalive's own unit of time.

### Cost

A connection that is dead from its first ping is found within one keepalive interval instead of
within its handshake time. The make-before-break guarantee is kept by the connections that
already carry the tunnel: a renewal's old connection is closed by the server only when the new
one registers; in a move the old server closes its connection after the successor is registered;
a connection judged dead stays open until its replacement answered. A tunnel is left without a
carrier for up to one interval only if the successor stops answering right after the server has
registered it and the old connection is gone: two faults in a row, not seen in the logs.
For a proxy without a key the first ping itself goes out at the first keepalive tick, so a
connection dead from open is found two keepalive intervals after open, which is one interval
after its first ping (`tunnel-dead-replaced.test.js` line 885 covers it).
A connection with a measured reply, the one the verdict of AC-15 concerned, is judged as before.

### Checks against the existing design

1. The hint (`verify`): a keyed connection pings at its proof, so a hint before its first reply
   joins that ping ("hint joined the ping already waiting"); a hint never shortens a deadline. Only
   a proxy without a key can have a hint-started first ping, its verdict then comes one interval
   after the hint. The hint requirement of the spec says so ("A hint before the first reply"); the
   sentence "without waiting for the next keepalive" holds for a connection that has measured a reply.
2. The chain (a replacement that stays silent): its own watch judges its first ping after one
   interval, not after its handshake; the earlier dead connections stay open meanwhile
   (`awaitingReplacement`), so the tunnel is not left empty by the chain. The spec scenario
   "The replacement stays open but answers nothing" changes from "its handshake time".
3. The survivor rule and the 5 s retry act on the `close` event, not on the deadline; unchanged.
4. One verdict per connection: unchanged (`judged`).
5. The interval tick that falls while the first ping is outstanding sends nothing (fact 2), so
   no second ping and no second timer.

### The late reply

The rule "a reply after the verdict is not learned from" does not change. It protects a connection
from raising its own deadline after it was condemned, and it holds for the first ping too: a
first reply that comes after the verdict is one interval late. What changes is that the false
verdict no longer happens, so the 235 ms reply arrives before any verdict and is measured: it
becomes the slowest reply of that connection and the deadline of its next ping.

## Module layout (what changes)

1. `tunnel-liveness.js`: `createReplyWatch` takes `intervalMs`; `deadlineMs()` returns
   `intervalMs` while `slowestReplyMs` is null and `Math.max(handshakeMs, slowestReplyMs)` after;
   `replyArrived()` also says whether the reply was the first and whether it raised the
   deadline (so the client writes the two lines); `DeadDetails` keeps `handshakeMs` and
   `slowestReplyMs` (null before a reply). The header comment ("The deadline", "never falls") is
   rewritten: the deadline never falls after the first measured reply.
2. `tunnel-client.js`: the watch is created with `intervalMs: KEEPALIVE_INTERVAL_MS`; the verdict
   line and the two reply lines; the header comment of the file and of `judgeDead`.
3. Docs: `docs/layout.md` (the sentence "the larger of the connection's handshake time and its
   slowest reply so far"), a changeset for `@torrent-tv/proxy` (patch).

## Log lines (the tests fix the exact text)

1. Verdict, no reply measured: `Tunnel: no rtt-probe for <w>ms (deadline <d>ms = the keepalive
   interval, no reply measured on this connection yet; handshake <h>ms); judging this connection
   dead[, it is the live one: connecting a replacement first]`
2. Verdict, replies measured: the existing line `(deadline <d>ms = max(handshake <h>ms, slowest
   reply <s>ms))`.
3. First reply, once per connection: `Tunnel: the first reply of this connection came <r>ms after
   its ping (handshake <h>ms)`.
4. A reply that raises the deadline (slower than the handshake and than every earlier reply):
   `Tunnel: a reply of <r>ms is the slowest of this connection and longer than its handshake
   (<h>ms); its deadline is now <r>ms`.

Line 3 gives the measurement the logs lack today (fact 3): the first reply time of every
connection, at every renewal (every 90 minutes), move and start. Line 4 is written only when the
deadline changes.

## Alternatives compared

1. Carry the process's slowest reply or first-reply time across connections for the first ping:
   rejected. The log holds no reply time of a healthy connection (fact 3), so there is no
   evidence that the process had measured a reply of 235 ms or more before 18:01:24; the memory
   is empty after every proxy start (the first connection of 16:31:14 would have only its
   handshake); and learning from this incident would need the late reply to be learned, a change
   of the rule that protects a condemned connection.
2. Carry the process's slowest handshake: rejected. It would have covered this case (393 ms at
   16:31) only because handshakes happen to be longer than replies; it is the same substitution
   of a different quantity.
3. Time the registration (an acknowledgement of the proof): rejected. The server does no timed
   work between the proof and the first reply (fact 4); a new acknowledgement message would face
   the same question of how long to wait for it.
4. Keep the handshake and only change the log wording: rejected, the false verdict and the extra
   connection remain.
5. Drop the handshake from the deadline after the first reply: rejected. After one reply
   (about 35 ms in the one case measured) a deadline equal to it would be tighter than the
   handshake the design already found necessary as a floor.
6. Chosen: the first ping is bounded by the keepalive interval.

## Residual risk and its measurement

After the first reply the deadline is `max(handshake, slowest reply)`. A connection whose handshake
is short (the lowest of 169 is 116 ms) keeps a short floor, and a later reply slower than
everything that connection showed is judged dead as designed. How often that happens is not
known: replies of healthy connections were not logged. Lines 3 and 4 produce that data; revisit
the floor when a week of them is read (assumption 2 of `reconnect-dead-tunnel`: count "the verdict was
late" lines).

## Merge and release order

1. The proxy change merges, then the proxy release (changeset), then the add-on release carrying it.
2. The field check (AC-23) is the next server Deploy, the same Deploy as AC-16.

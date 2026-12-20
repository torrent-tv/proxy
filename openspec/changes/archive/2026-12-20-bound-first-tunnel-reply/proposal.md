# Proposal: A tunnel connection is not judged dead before it has measured a reply

Issue: torrent-tv/meta#541 (proxy part, a defect of the change `reconnect-dead-tunnel`).

## Why

`reconnect-dead-tunnel` (proxy 2.108.32, archived 2026-12-20) judges a tunnel connection dead when
its ping gets no `rtt-probe` within `deadline = max(handshake, slowest reply)` measured on that
connection. A connection with no measured reply has only its handshake as deadline.

At the server Deploy on 2026-12-20 the proxy log (Amsterdam time) shows a false verdict:

    18:01:24.885 Tunnel connected.            (handshake 116 ms)
    18:01:24.888 identity proof sent
    18:01:25.006 no rtt-probe for 116.9ms (deadline 116ms = max(handshake 116ms, slowest reply none));
                 judging this connection dead, it is the live one: connecting a replacement first
    18:01:25.123 the reply came 118.1ms after its verdict (deadline was 116ms); the verdict was late

The first reply took about 235 ms after its ping, twice the handshake, on a path whose round trip
is about 31 ms. The connection was alive. The cost was one extra make-before-break connection,
invisible to a viewer, but the verdict, and its log line, were false. Of the 169 handshakes in the
proxy log (2026-12-13 to 2026-12-20) this one, 116 ms, is the shortest (median 199 ms), and the
handshake measures name resolution, TCP, TLS and the upgrade, not the time a ping takes to be
answered on a registered connection. The proxy has no measurement that bounds its first reply.

## What changes

1. A ping on a connection that has measured no reply is judged dead only when one keepalive
   interval (`KEEPALIVE_INTERVAL_MS`, the moment the next ping falls due) has passed with no
   `rtt-probe`. No new number: the interval is the keepalive's own period.
2. From the first measured reply on, the deadline is `max(handshake, slowest reply)` as before.
   A reply after a verdict is still not learned from.
3. Two log lines show the field result: the first reply of each connection (with its handshake)
   and each rise of a connection's deadline; the verdict line names which bound applied.

Cost, stated: a connection that is dead from its first ping is found within one keepalive
interval instead of within its handshake time.

## Out of scope

The server (it sends nothing between the proof and the first reply and does only in-memory work in
that step: `design.md`, fact 4); the make-before-break replacement; the hint message; the
cause of the 200 ms on the droplet or the path (not settled, `design.md` "What is not settled").

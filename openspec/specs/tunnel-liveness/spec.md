# tunnel-liveness Specification

## Purpose
TBD - created by archiving change reconnect-dead-tunnel. Update Purpose after archive.

## Requirements

### Requirement: A tunnel connection that stops answering is replaced

The tunnel client SHALL, for each open tunnel connection that is established, wait
for the server's `rtt-probe` after every ping it sends on that connection. A
connection is established when it is open and, when the proxy has a key, when its
identity proof has been sent. When no `rtt-probe` has arrived once the deadline of
that connection has passed, the client SHALL judge the connection dead. For the
live connection (the one the tunnel is using) it SHALL open a new connection first
and keep the dead connection open until the server has answered on the live connection.
For a proxy with a key, the client SHALL send a ping on the replacement as soon as
its identity proof has been sent, and SHALL terminate every connection judged dead on
the first `rtt-probe` read on the live connection when that connection is not itself
dead: the server answers a ping only on a registered connection, so the probe shows
that the replacement is registered. For a proxy without a key (the server registers
it at the upgrade) it SHALL terminate every connection judged dead as soon as the new
connection is open, and the probe rule applies to it as well. A `rtt-probe` of a
connection judged dead, and one of an older connection that is not dead and is not the
live one, SHALL terminate nothing. For a connection that is no longer the live one it SHALL terminate
it and open nothing. The client SHALL send at most one ping at a time on a
connection: a ping is not sent while the previous one is unanswered and inside its
deadline.

#### Scenario: The server stops answering
- **WHEN** a live connection's ping gets no `rtt-probe` for longer than its deadline
- **THEN** a new connection is opened and the log states the verdict; the old one is terminated
  on the first `rtt-probe` of the new, live connection for a proxy with a key (after its proof was
  sent and a ping went out on it), and when the new connection is open for a proxy without a key

#### Scenario: The server answers in time
- **WHEN** the `rtt-probe` arrives exactly at the deadline
- **THEN** the connection is alive and nothing is replaced

#### Scenario: A reply is already waiting when the deadline passes
- **WHEN** the deadline timer fires while the proxy's event loop was busy and the
  `rtt-probe` is already received but not yet read
- **THEN** the verdict is taken after that message was read, and the connection is
  judged alive

#### Scenario: A connection that is not yet established
- **WHEN** a connection is open but its identity proof has not been sent
- **THEN** no ping is sent on it and no verdict is taken on it

#### Scenario: The new connection cannot open
- **WHEN** a connection was judged dead and the new connection closes before it opens
- **THEN** the dead connection is kept, the existing reconnect retries every 5 s,
  and the dead connection is terminated when a new connection is open (a proxy without a key) or
  has answered a ping (a proxy with a key)

#### Scenario: The replacement of a keyed proxy is not yet established
- **WHEN** a connection was judged dead and the new connection is open but its identity proof has
  not been sent
- **THEN** the dead connection is still open and no ping goes out on the new connection; the
  dead connection is not terminated by the proof either (see the next scenarios)

#### Scenario: A keyed proxy whose proof is delayed
- **WHEN** a connection was judged dead and the new connection's proof is still on its way to
  the server, so the server has not registered the new connection and a ping on it is not answered
- **THEN** the dead connection stays open, and the server's registry is never without a
  registered connection of this proxy; the dead connection is terminated on the first
  `rtt-probe` read on the new connection

#### Scenario: The proof of the replacement is refused
- **WHEN** a connection was judged dead and the server refuses the new connection's proof (the
  new connection closes with code 1008 before any `rtt-probe`)
- **THEN** the dead connection is kept and carries the tunnel again, the existing reconnect
  retries every 5 s, and the registry is never without a registered connection of this proxy

#### Scenario: The replacement stays open but answers nothing
- **WHEN** a connection was judged dead, the new connection is open and its proof sent, and it
  gets no `rtt-probe` for longer than its own deadline (its handshake time)
- **THEN** the new connection is judged dead by its own watch; as the live connection it is
  kept open while a further replacement is opened; every earlier dead connection stays open until
  an `rtt-probe` is read on the live connection

#### Scenario: A dead connection answers late
- **WHEN** an `rtt-probe` is read on a connection that was judged dead while a replacement has
  not answered yet
- **THEN** no connection is terminated

#### Scenario: An older connection that is not dead answers
- **WHEN** an `rtt-probe` is read on a connection that is not dead and is not the live one (an older
  connection left open by a server move) while the live connection was judged dead and its replacement
  has not answered
- **THEN** no connection is terminated

#### Scenario: Shutdown while a dead connection awaits its replacement
- **WHEN** the client is disconnected while a connection judged dead is not yet terminated
- **THEN** that connection is terminated, not closed, and the shutdown does not wait for a close
  handshake

#### Scenario: A superseded connection stops answering
- **WHEN** a connection that is not the live one has no `rtt-probe` for longer than its deadline
- **THEN** it is terminated and no new connection is opened for it

### Requirement: The reply deadline is derived from what the connection measured

The deadline of a connection SHALL be the larger of two measured times, both on
the proxy's own monotonic clock: the handshake time of that connection (from the
call that opened the WebSocket to its `open` event) and the longest time from a
ping to its `rtt-probe` seen on that connection, counting only replies
read before the verdict on their ping. No constant, factor or margin is added. The deadline
SHALL start at the handshake time and SHALL be recomputed after every reply.

#### Scenario: The first ping
- **WHEN** a connection has measured no reply yet
- **THEN** its deadline is its handshake time

#### Scenario: A slower reply raises the deadline
- **WHEN** a reply takes longer than the handshake time and arrives within the deadline
- **THEN** the deadline becomes that reply time, and it never falls on that connection

#### Scenario: A late reply is not learned from
- **WHEN** a reply arrives after the connection was judged dead
- **THEN** the deadline is unchanged and the log says the verdict was late

#### Scenario: A new connection starts again
- **WHEN** a replacement connection opens
- **THEN** its deadline starts at its own handshake time, not at its predecessor's

### Requirement: A viewer's hint starts a check and is never taken as a fact

The data-channel handler SHALL accept the message `{ type: "tunnel-unseen" }` from
a viewer's channel and call the callback handed to it at construction; it SHALL read
no other field and keep nothing per viewer, per channel or per session. The tunnel
client SHALL answer the callback by sending a ping at once on the live connection,
unless a ping is unanswered (then it waits for that one) or the connection is not
established or no live connection exists (then it does nothing but log). The
client SHALL start at most one ping for hints in each keepalive interval, counted
for the whole proxy; further hints in that interval start nothing and are counted.
A connection is replaced only by the deadline of the first requirement, never by a hint.

#### Scenario: A hint on a healthy tunnel
- **WHEN** a viewer sends `tunnel-unseen` and the server answers the ping within the deadline
- **THEN** nothing is replaced, and the log says the server answers this proxy

#### Scenario: A hint on a dead tunnel
- **WHEN** a viewer sends `tunnel-unseen` and the ping gets no reply within the deadline
- **THEN** the connection is replaced as in "A tunnel connection that stops answering is replaced", without waiting for the next keepalive

#### Scenario: Many hints
- **WHEN** many viewers, or one viewer many times, send `tunnel-unseen` in one keepalive interval
- **THEN** one ping is started; the others write no more than one line per keepalive interval for the whole proxy and are counted, and the count is logged on the hint line of the next hint-started ping

#### Scenario: A flood of hints that start nothing
- **WHEN** a viewer sends a hint every millisecond while no live tunnel exists, or while a ping waits
- **THEN** at most one line per keepalive interval is written for the whole proxy, whatever the number
  of hints, and the others are counted

#### Scenario: A hint while a ping waits
- **WHEN** a hint arrives while a ping is unanswered
- **THEN** no second ping is sent and the verdict of the waiting ping decides

#### Scenario: A hint with no live tunnel
- **WHEN** a hint arrives while the tunnel is reconnecting
- **THEN** nothing is sent and the log says why

#### Scenario: An old page, an unknown message
- **WHEN** a data channel carries a message type the handler does not know
- **THEN** it is ignored as before

### Requirement: Replacing a tunnel connection leaves the viewers' connections alone

Replacing or terminating a tunnel connection SHALL NOT close, reset or re-offer any
WebRTC peer connection or data channel, and SHALL NOT change any viewer's state.
The tunnel client SHALL hold no reference to a peer connection, a session or a
viewer. The connect actions (`onConnect`: the proxy's state and its mapped endpoint)
SHALL run for the replacement as for any new connection.

#### Scenario: A viewer is watching while the tunnel is replaced
- **WHEN** the tunnel is replaced while a data channel is open and a request is in flight on it
- **THEN** the channel stays open and the request is answered as before

### Requirement: The recovery is logged

Each of these SHALL be one log line of the proxy, written once at the edge it
describes and never per ping: a connection judged dead (the time waited, the
deadline, the handshake time, the slowest reply, and whether it is the live
connection); the replacement opening and the dead connection terminated; a hint
received (with the session tag of the channel) and what it started; the outcome of
a hint-started ping (reply time and deadline, or the verdict); the number of hints
that started nothing since the previous line; a late reply after a verdict.

#### Scenario: A dead tunnel recovers
- **WHEN** a tunnel is judged dead and replaced
- **THEN** the log has, in order: the verdict line, the replacement connecting, the
  replacement connected, the dead connection terminated

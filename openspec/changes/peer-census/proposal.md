# Proposal: The torrent thread's memory line counts its peers by state

Issue: torrent-tv/meta#477 (round 2: comments 7663543152, 7664390281).

## Why

With `utp-native` 2.5.3-ttv.10 a connected, paused page still grows the proxy's small anonymous
mappings by about 84 an hour (meta#477, comment 7663272949). The growth is held by live uTP
connections in the torrent thread: "uTP 27 socket(s), 32 connection(s)" at 22:02:43 rose to 252/257
by the end of a 3 h pause (`proxy-ac3.log`), while the torrent held about 24 wires; `leaveSwarm`
let go of 262 entries of `torrent._peers` and 55 s later uTP read 1 socket, 0 connections. So the
connections belong to peers WebTorrent still lists that have a connection and no wire. WebTorrent
2.8.5's connect timeout (5 s) and handshake timeout (25 s) should destroy such a peer
(`lib/peer.js:8-10, 252-274`), and reading the code found no path that keeps one alive. No line
the proxy prints says which state those peers are in, so the defect cannot be named.

## What changes

- `services/torrent/worker/held-objects.js` gains a census of every live torrent's peers, by
  transport and by state, printed in the torrent thread's `memory (torrent worker)` line beside the
  uTP count (`worker.js:788`). It only reads WebTorrent's objects; it calls no method on them.
- No behaviour of the swarm changes.

## Field signal

On the Home Assistant host, one paused session: the census says which state holds the extra uTP
connections and whether their age passes the 25 s handshake timeout. That reading chooses the fix.

## Out of scope

The fix itself (it depends on the reading); the encode planner churn (meta#478).

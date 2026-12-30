# Proposal: A made fragment reaches the channel without the local socket

Issue: torrent-tv/meta#591. Code anchors are proxy `origin/main` ec161784.

## Why

A fragment that is already in memory crosses a TCP connection whose two ends are on one thread, the main thread. One
turn of the event loop moves one window of it. On the busy Home Assistant host 18 of 54 video fragments moved 89 to
144 KB a turn, needed 47 to 166 turns, and a turn took up to 176 ms on average: `segment-00001.mp4`, 14 720 457 bytes, 109 turns,
`readMs=14142` (run 2, 19:19:00 UTC, 2026-12-26). The viewer's picture waits for it. `design.md`, section 1, has the chain.

## What changes

1. A `GET` of `/transcode/…` with no body that came over the data channel is given to the web server by its own in-process call
   (`app.inject`, Fastify's standard function), not by `fetch` to 127.0.0.1. Same routes, hooks, statuses, headers and
   path allowlist. Every other request keeps the connection.
2. The send loop cuts a body read into messages of at most 64 KiB, the size a read of the connection has today, and
   waits for the channel's queue after each. So a fragment that arrives in one piece does not enter the queue at once. A size set by
   `--send-chunk-bytes` stays the size of a message.
3. `[net-debug] sent` says `connBytes=n/a` for such an answer.

## What the viewer gets

Predicted for the host, `design.md`, section 4: the slow third of the fragments is sent in the time of the others.
Slow sends took 616 and 1009 ms per MB (runs 1 and 2), the others 407 and 463. `segment-00001.mp4` after the seek back:
15.7 s before, at most 6.8 s after.

## Can it be undone

Yes: one commit, no stored data, no message between components changes.

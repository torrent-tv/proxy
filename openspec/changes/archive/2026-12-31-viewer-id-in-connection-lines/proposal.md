# Proposal: the lines about a viewer's connection hold a bounded id (proxy)

Issue: torrent-tv/meta#574, a fault found during stage 6.

## Why

A viewer's id is what the page sends, and only the length of a message, 262 144 bytes, bounds it. `noteViewer` and `connectionGone` of `services/transport/data-channel-handler.js` escape it and do not cut it, so one page can write lines of that length into the log of somebody's proxy.

## What changes

- The three lines hold at most 64 characters of the id. An id a page makes is a UUID of 36 and stays whole.
- `message-contract` named `log-lines`, a spec of the server repository, as the source of a length. The sentence states the length itself; no behaviour changes.

## Impact

- Code: `services/transport/data-channel-handler.js`. New requirement in `proxy-log-lines`. Modified requirement "A line about a store holds a bounded source" in `message-contract`.

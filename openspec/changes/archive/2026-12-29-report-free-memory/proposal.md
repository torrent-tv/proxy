# Proposal: the proxy states the largest torrent it takes now

Issue: torrent-tv/meta#588, acceptance criterion 10, the proxy's part.

## Why

The server chooses a proxy before the torrent is sent to it. Whether a proxy takes a
torrent is decided by that proxy, from its free memory and its measured points
(change `body-by-free-memory`). The server knows neither, so it can choose a proxy that
will refuse the torrent while another one has the memory for it.

## What changes

- `proxy-state` gets two numbers in `metrics`: the longest request body and the most
  values of a torrent's text this proxy would take at that moment.
- Both are computed by `BodyRoom`, the owner of the rule, from the same points, the same
  free reading and the same promises as its own decision. The server compares and holds no
  formula.

## Not changed

What the proxy takes or refuses, when the state is sent, and the other metrics.

# Observe opening and seek boundaries

A proxy readiness response can reuse prior work. A separate subtitle selection
or first-frame criterion can delay the viewer after the proxy answers. Ticket
[torrent-tv/meta#601](https://github.com/torrent-tv/meta/issues/601) calls for
the observed boundaries needed to reconstruct that wait.

## Changes

Extend the version 2 actual trace with readiness, subtitle, frame and display
observations. Reuse accepted request identity and the existing clock evidence.
Record packet reads and cue publication in their current owners. Keep tracing
separate from the playback decision and continuity forecast.

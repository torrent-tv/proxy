# The segment a player waits for beside its place is made first (torrent-tv/meta#261, AC10)

## Why

On Home Assistant on 2026-12-25 a seek to 780 s in Drifters episode 11 never played. The player asked for the picture's segment #103; the
proxy put the viewer in #104, which starts at 779.947 s, made #104 to #194 and ranked #103 with the film behind the viewer. The request
was held for the 150 s of the check.

## What

While a player waits for the segment just before the one that holds its viewer's place, that output is made from that segment on.

## Not changed

A request steers no encoder in any other case, and the viewer's place keeps its one writer.

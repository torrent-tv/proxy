# A subtitle counts as read while the viewer stands in the window read (torrent-tv/meta#634)

## Why

On Home Assistant on 2027-01-02 (proxy 2.125.7) a seek to 54.04 s with an embedded subtitle chosen never ended. The
subtitle was read in 2 s. Then the page showed the first picture and reported 54.039999 s in place of 54.03999999999999 s,
and from then on the proxy answered `subtitles-pending` until the watch ended after 120 s.

The proxy took the read as one for another place, and nothing asked for a new one.

## What

1. A read of a chosen embedded subtitle counts while its window holds the viewer: they stand in it, and it reaches a segment
   past the end of their piece. An exact match of two positions is no longer asked for.
2. A report that puts the viewer in another piece starts the source preparation again, also when it leaves the priority
   map as it was.

## Not changed

How long a window is, when a viewer enters the next piece, and sidecar subtitle files.

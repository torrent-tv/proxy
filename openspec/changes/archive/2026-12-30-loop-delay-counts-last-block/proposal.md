# Proposal: the loop delay counts the block just before a reading

Issue: torrent-tv/meta#588.

## Why

The log states how late the event loop of the torrent thread (`its loop late p99= max=`) and
of the main thread (`host-load: ... loop p99= max=`) ran. Both can leave out a block of the
loop completely. On 2026-12-30 the torrent thread was busy for 35.2 s adding a torrent, and
the line over those 37.1 s said `max=137ms` (Home Assistant, proxy 2.114.1).

## What changes

`utils/perf.js` samples the loop itself, and one call both reads a window and begins the
next. Time is in one window or the other, never in none. Both threads use that call.

## Out of scope

The format of the log lines, the 20 ms sampling interval, what is done with the numbers.

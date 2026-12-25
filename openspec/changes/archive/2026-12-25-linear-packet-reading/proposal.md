# Proposal: linear packet reading

Issue: torrent-tv/meta#582.

## Why

The MP4, MPEG-TS, MPEG-PS, ASF, AVI and ffprobe readers scan or copy what they
already hold for every packet, box or line, which is quadratic on files a
torrent can hold (`design.md`).

## What changes

Lookups by key, binary search, rollback of only what was touched, and a
readiness question that builds no answer. Same packets, same errors.

## Out of scope

New limits on what a file may state, thread moves, new dependencies.

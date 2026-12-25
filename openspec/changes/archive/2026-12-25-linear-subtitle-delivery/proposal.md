# Proposal: linear subtitle delivery

Issue: torrent-tv/meta#582.

## Why

A read of subtitle packets looks up every held packet for every cue whose end
changed, and every verified piece reads every file of the torrent
(`design.md`).

## What changes

A map by cue number and a binary search over the files. Same cues, same
entries.

## Out of scope

New limits on what a file may state, thread moves, new dependencies. The sorting and
finalizing of held cues, linear per read.

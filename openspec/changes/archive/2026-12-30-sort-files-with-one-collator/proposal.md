# Proposal: the file list is sorted with one collator

Issue: torrent-tv/meta#588.

## Why

The file list and the list of pictures of a torrent are put in reading order with a collator made
at every comparison. On Home Assistant, 2026-12-30, proxy 2.117.10, `TorrentContents.files()`
sorted 10 786 files in 6753 ms on the proxy's main thread, and the list was answered after 13.6 s.

## What changes

One collator is made for the module and every comparison uses it. The order stays as it was.

## Out of scope

The order itself and what the list holds.

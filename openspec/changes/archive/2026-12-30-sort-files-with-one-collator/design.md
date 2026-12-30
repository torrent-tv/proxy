# Design: the file list is sorted with one collator

Issue torrent-tv/meta#588.

## Fault and cause

`inReadingOrder` (`services/torrent/Contents.js`) calls `localeCompare` with options, which makes
a collator at every comparison. `files()` and the list of pictures both sort with it.

## Measurement

With the list of the torrent of 10 786 files, on Home Assistant, 2026-12-30: 6753 ms as it is,
233 ms with one `Intl.Collator`, same order.

## The change

One module-level `Intl.Collator(undefined, { numeric: true, sensitivity: "base" })`, whose
`compare` `inReadingOrder` uses. Nothing else changes.

## Alternative

Sorting once and keeping the sorted list: not needed. With one collator the sort takes 233 ms,
within the 500 ms of AC18, and a kept list would be a second copy of what the class holds, to be
made again at every change of classification.

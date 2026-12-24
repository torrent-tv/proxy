# Proposal: Bound container text normalization

Issue: torrent-tv/meta#581.

## Why

An opened file's untrusted chapter, track, tag and attachment text is processed
in the media layer on the proxy main thread. Chapter numbering recognition ran
before the presentation text limit, and multiple string readers removed NUL
padding with an unanchored suffix search. Work must stay proportional to the
text being read, independent of its contents.

## What changes

- Recognize chapter numbering by sequentially consuming the optional label and
  mark, then validating the remaining token. Retain the existing vocabulary,
  whitespace and numbering grammar, without truncating values first.
- Share a pure suffix-only NUL removal function across Matroska, AVI, ASF and MP4
  readers, including chapter readers. No new size or time limits.

## Out of scope

Thread moves, new dependencies, changes to byte requests, metadata response
shape, navigation or presentation limits.

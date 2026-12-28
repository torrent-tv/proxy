# Proposal: a film's length is countable, and its pieces have names

Issue: torrent-tv/meta#588, table rows 1 and 2.

## Why

The length a file states decides how many pieces its output is cut into and how
far the priority map walks. A segment is named by a number of five digits, so
today a film longer than 400 000 s (4.6 days) at 4 s a piece has pieces that
cannot be asked for, and the work follows the stated number instead of what can
be served (`design.md`).

## What changes

- A file's start and length are checked once, where every container's answer
  passes: they must be countable in microseconds. A file that states more gets
  the existing answer for a file that cannot be read.
- "Length unknown" is read as unknown: an MP4 movie header of all ones and a
  Matroska length that is not a finite number. The length then comes from the
  packet index, for an MP4 with whole sample tables too.
- A cut grid never has more pieces than there are segment names: a longer film
  is cut into longer pieces. Films up to 400 000 s are cut exactly as today.

## Out of scope

The counts stated in sample tables and indexes (torrent-tv/meta#588, other
rows), the length of a segment name, and what a piece costs to encode.

# Design: a gap is read where it costs less than a range of its own

Issue torrent-tv/meta#588. It stands on "the encoder's input is read packet by packet" (`encoder-input`).

## The rule

A gap is taken into one range only when it is no longer than what a separate range costs in memory. Joining then never takes more
memory than it saves, and ranges that stay apart lie further from each other than their cost. The cost is one constant,
`RANGE_COST_BYTES = 458` (`utils/byte-ranges.js`): a gap of 458 bytes or less is inside a range, a gap of 459 leaves two.

## What a range costs

Node 24.23.0, Apple M5 Pro, 2026-12-30. An input of packets of 192 bytes one byte apart, a range each, against the same packets
adjoining, one range: `heapUsed` after a collection, and the bytes `heap -s` states as allocated, the payload taken off; the
buffers are moved to the thread as the torrent thread moves them (`structuredClone` with transfer). Bytes of each range:

| ranges, lists of them held | planned, heap | admitted: heap | admitted: outside the heap | admitted, together |
|---|---|---|---|---|
| 20 000 to 500 000, one list (one track, no codec bytes), 7 runs | 71 to 74 | 281 to 283 | 177 to 197 | 458 to 479 |
| 50 000 and 200 000, two lists (codec bytes, or two tracks) | 144 to 149 | 353 to 357 | 181 to 193 | 537 to 548 |
| 50 000 and 200 000, three lists (two tracks, one with codec bytes) | 221 | 429 to 430 | 188 to 194 | 617 to 624 |

"Admitted" holds "planned" in it. The constant is the smallest cost measured, so that joining takes no more than it saves in any
input.

## Where it is applied

- **The index.** `inputFor` states `packetRanges` and `ranges`, and `SegmentInputs.forInterval` the ranges of several tracks, with
  every gap of at most `RANGE_COST_BYTES` inside a range, for every container and whatever the pieces of the torrent. No
  container states anything to its index for this. `unionInclusive` takes a reach, how far after the end of a range the next may
  begin and still be one with it (1, where none is given: they touch); `RangeUnion` makes the same union of ranges added one at a
  time and holds at most twice the union of those added so far, so no list with an element for each packet is built.
- **The reservation** (`AdmittedInput.js`): the larger of the bytes of the ranges and of the packets together, 17 bytes for each
  copied picture, and `RANGE_COST_BYTES` for each range of each source. The evidence that stays after the input is released
  keeps the pictures' records alone.
- **The download map** joins by the piece length as before (`joinedWithinPieces`): what is downloaded is the same.

## What the claim of the forecast and the reservation are

The start forecast claims the bytes of an input's ranges joined within pieces. The reservation is the bytes of the ranges, `458`
for each, and the records. The claim holds every gap between pieces' ranges that the ranges leave out, each longer than 458
bytes. So the reservation is over the claim by no more than 458 bytes for each range of the claim, at most one for each piece the
input touches, and by the records of copied pictures and the bytes packets share, which the claim did not hold before either.
An input of one stretch of 4 MB is reserved 458 bytes over its claim.

## What follows from it

- A range list of an interval holds the gaps inside it: the check `packets-exceed-their-bytes`, the fingerprint (compared within
  one process) and the log's byte counts are of the ranges as stated.
- The cue reads of subtitles take the same ranges: what is left of one holds the gap bytes, which lie in the pieces of the packets
  beside them. With no packet left, the bytes are not read by the forecast (`finishOf`).

## Measured on films

4 s inputs, the largest of each film, ranges and bytes reserved. "Before" is main, "piece" joins gaps shorter than a piece (torrent-tv/proxy#211
as first reviewed), "cost" is this rule. Neither "before" nor "piece" counts a range in what it reserves. The bytes written to
FFmpeg are the same in all three for every film.

Films made by FFmpeg (pieces of 256 KiB; the one at 8 Mbit/s pieces of 4 MiB):

| film, tracks | before | piece | cost |
|---|---|---|---|
| MPEG-TS at 8 Mbit/s, picture and sound | 24 978 ranges, 4 555 698 B | 1, 4 875 429 | 10, 4 680 250 |
| the same, picture | 24 625, 4 520 641 | 1, 4 678 542 | 20, 4 646 100 |
| the same, sound | 361, 35 252 | 1, 3 996 811 | 13, 43 648 |
| MPEG-TS, H.264 and AAC, picture and sound | 5 129, 892 728 | 1, 1 008 401 | 24, 957 685 |
| the same, sound | 543, 65 266 | 1, 675 861 | 25, 82 656 |
| MP4, H.264 and AAC, picture and sound | 54, 813 028 | 2, 869 632 | 52, 837 512 |
| the same, sound | 100, 65 328 | 2, 700 705 | 100, 111 128 |
| Matroska, H.264 and AAC, picture and sound | 338, 813 259 | 2, 989 070 | 51, 839 344 |
| the same, sound | 192, 65 337 | 2, 586 872 | 100, 111 815 |
| MPEG-PS, MPEG-2 and AC-3, picture and sound | 149, 292 991 | 1, 340 783 | 27, 306 715 |
| ASF, picture and sound | 257, 245 111 | 1, 262 383 | 15, 256 981 |

Tables of AC-3 at 640 kbit/s in turn with a picture that fills the film's rate, 125 packets each, pieces of 16 MiB:

| film, tracks | before | piece | cost |
|---|---|---|---|
| 8 Mbit/s, sound | 125, 320 000 | 1, 3 970 560 | 125, 377 250 |
| 40 Mbit/s, sound | 125, 320 000 | 1, 19 842 560 | 125, 377 250 |
| 80 Mbit/s, sound | 125, 320 000 | 1, 39 682 560 | 125, 377 250 |
| 80 Mbit/s, picture | 125, 39 680 000 | 1, 39 997 440 | 125, 39 737 250 |
| 80 Mbit/s, picture and sound | 1, 40 000 000 | 1, 40 000 000 | 1, 40 000 458 |

The memory held is what is reserved and, for "before" and "piece", 458 bytes for each range over it; where two or three lists of
the ranges are held it is up to 166 bytes a range more, in all three ("What a range costs"). By that measure this rule
holds no more than either in any row. It has more ranges than the piece rule where packets lie further apart than 458 bytes, up
to 146 in these films, where main has up to 24 978.

## Other ways, compared

| way | why not |
|---|---|
| gaps shorter than a piece | a track read alone takes the other tracks between its packets, tens of megabytes for a sound in a large film |
| no joining, each range counted | 25 000 ranges for 4 s of a TS picture: 11 MB of memory for 4 MB of picture |
| ranges read and written one after another, with no list | the download map, the check that all is held and the forecast need all of them before the first is read |
| a largest number of ranges | a chosen number, and valid TS has tens of thousands |

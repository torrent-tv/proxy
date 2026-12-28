# Design: an AVI's child index is read once, an ASF packet by portions

Issue torrent-tv/meta#588, rows 10 and 12. Code references are to commit
`1be6d95e` (merged as torrent-tv/proxy#164); paths without a directory
are under `services/media/container/`.

## Measurements

Node 24.23.0, Apple M5 Pro, 2026-12-25, one run each, pure modules over buffers.
"Prototype" is this design written in a copy of `1be6d95e` outside the
repository.

| input | today | prototype |
|---|---|---|
| super index of 5000 entries that name one child of 10 000 packets, 160 056 bytes | 50 000 000 packets, 1.05 GB, 564 ms | refused before a child is read |
| ASF with a stated packet length of 32 MiB, pieces of 4 MiB | one read of 2 147 483 648 bytes | one read of 4 194 304 bytes |
| ASF with packets of 3200 bytes, the same pieces | one read of 204 800 bytes | the same |

Equality: 300 generated OpenDML files (two streams, one to eight children each,
both entry widths, children named out of file order, empty entries), 54 371
packets; and a 60 s WMV made by FFmpeg with packets of 3200 and of 32 000 bytes,
every 4 s interval at six portions from 512 bytes to none stated, 336 inputs. All
were equal. The existing ASF and AVI tests pass unchanged.

## Where the numbers go

| stated | bound today |
|---|---|
| `idx1` entries | 16 held bytes each (`avi-index.js`, `readIdx1`) |
| super index entries (`indx`) | 16 held bytes each (`:221`) |
| child index (`ix##`) size and address | inside the file (`:226`) |
| child index entries | 8 or 12 bytes each inside the child (`:242`); **the children may be the same bytes** |
| `strh` rate, scale, sample size, start | arithmetic only (`clockOf`) |
| ASF header objects, counts and names | the header object, which is held |
| ASF data packets | the smaller of the stated count and what the Data Object holds (`AsfContainer.js:284`) |
| **ASF packet length** | only by the Data Object |
| ASF payload, replica, object and compressed frame sizes | the packet; each frame has a length byte of its own |

## 1. Child indexes are different bytes

Owner: `readOpenDml` (`avi-index.js:213`), where the super index entries enter,
before a child's header is read. A child index is a chunk of the file
(`readOpenDml` reads its chunk header), and two chunks share no byte. The children of
all streams are sorted by address and walked once; if one begins before the
furthest end so far, the index is refused:

`AVI OpenDML super index states 5000 child indexes of 400160000 bytes in 80032
bytes of the file: two share byte 0.`

The bytes of the file are counted from the first child's beginning to the furthest
end of all of them, and the byte named is where the first such child begins.

With that, the packets listed are at most the bytes of the children divided by
eight, and those bytes are read before their packets are listed. Entries of
address and size 0 are passed over first, as today. Order of the entries does not matter.

FFmpeg n8.1 has the same rule in a weaker form (`avidec.c:227-232`: more index
bytes read than the furthest position reached means that something was read
twice). It does not serve here: one child near the end of the file would allow the
file's whole length to be repeated from a few held bytes.

Not refused, because real files have them and FFmpeg accepts them: an index entry
that repeats the packet before it, packets out of file order, and streams that
are not interleaved.

What the viewer gets: the answer for any damaged AVI index today. The error
reaches `ContainerOrchestrator.#inspectRead`, the request ends as
`media-read-failed`, and its warning carries the message with both numbers.

## 2. One read of an ASF window

Owner: `readAsfWindow` (`asf-packets.js:116`), which turns the stated length into
a read. Its bound is `Container.portionBytes`, "the largest read one step may
make", which `server.js:356` states as the torrent's piece length and Matroska, AVI
and MPEG-PS already keep to. `AsfContainer.#readWindow` passes it.

- A packet fits a portion: one read takes as many whole packets as fit, 64 at
  most as today.
- A packet is longer than a portion: one read takes a portion from the packet's
  start; a field beyond it is read with the portion that begins at that field,
  or by itself when that portion is not held. Payloads are passed over, not read.
- Bytes that are not held are said missing as today: the packet and what the rest
  of the window is estimated to take. The range said missing always holds the
  bytes that were asked for, also where a packet states a length above the fixed one.

A length is not refused: the format states no largest one, FFmpeg n8.1 refuses
only from 2^29 (`asfdec_f.c`, `min_pktsize`), and a length beyond the Data Object
already leaves no fixed packets (`#dataLayout`).

The cost is more reads where pieces are small. The 60 s film above, all intervals:

| packets of | pieces of | reads today | reads, prototype |
|---|---|---|---|
| 3200 | 16 384 | 211 | 1809 |
| 3200 | 1 048 576 | 211 | 211 |
| 32 000 | 16 384 | 88 | 1790 |
| 32 000 | 1 048 576 | 88 | 102 |

## The thread

The check sorts the super index entries, sixteen held bytes each. Listing the
packets gives the thread back at each read of 1 MiB of index (`READ_BYTES`,
131 072 entries of 8 bytes), as today. `AviContainer.#soundPacketsOf` gives it back at each
portion of the file that the packets reach, and does the work of the entries
held; it stays.

## Tests

Each of the first two fails on `43f04f07`. No test starts a torrent.

| row | input | asserted |
|---|---|---|
| 10 | a super index that names one child twice; two children that share one byte; one child named by two streams | refusal with both numbers; no read of a child; no memory asked for |
| 12 | a stated length above the portion, and one that fits it 3 times | the largest read asked for is at most the portion |
| 10 | children out of file order, empty entries, children that touch, an entry that repeats the packet before it | the same packets as today |
| 12 | intervals at portions below, at and above the packet length; a portion that is not held | the same inputs as without a portion; the same missing range |

## Files

`avi-index.js`, `asf-packets.js`, `AsfContainer.js`,
`docs/container-architecture.md` (the paragraph on the AVI index).

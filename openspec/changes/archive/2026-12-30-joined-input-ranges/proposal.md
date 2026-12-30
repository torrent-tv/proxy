# Proposal: a gap is read where it costs less than a range of its own

Issue: torrent-tv/meta#588. It stands on the change "the encoder's input is read packet by packet" (`encoder-input`).

## Why

An input names the bytes of its packets as ranges. A range apart costs memory of its own: a list element in planning, and a
buffer with its objects in the admission, 458 bytes measured. Interleaved files have a range for every packet or for every
188 bytes: 4 s of a picture at 8 Mbit/s in MPEG-TS are 25 000 ranges. The reservation counts none of this memory.

## What changes

1. Two ranges of an input are stated as one where the gap between them is at most 458 bytes (`RANGE_COST_BYTES`). Reading such a
   gap takes no more memory than the range it replaces; ranges that stay apart lie further from each other than a range costs.
2. The reservation of an input counts 458 bytes for each range it keeps, beside the bytes of the ranges or of the packets and the
   records of copied pictures.

FFmpeg is given the same bytes as before.

The piece length of the torrent has no part in the ranges. A gap shorter than a piece asks for no further download, but joined
by it a soundtrack read alone takes the picture between its packets into memory: 4 s of AC-3 at 640 kbit/s are 0.32 MB of
packets, and 4, 20 and 40 MB of bytes read in films of 8, 40 and 80 Mbit/s with pieces of 16 MiB.

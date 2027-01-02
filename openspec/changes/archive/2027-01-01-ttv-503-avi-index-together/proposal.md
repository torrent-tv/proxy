# An OpenDML AVI starts from the first parts of its index

Issue torrent-tv/meta#503.

## Why

An OpenDML AVI keeps its index in parts (`ix##`) spread over the file; the super index in the header names them all. The proxy reads
every part, one after another, before the first encoder starts. On Home Assistant on 2027-01-01 a film of 1.43 GB had its index in 78
pieces, 163.6 MB: the encoder started 184 s and the first picture came 202 s after the file was chosen. All the pieces asked for together would take 118 s at
the 1.38 MB/s that swarm gave. The first part of each stream and the film's first piece are 3 pieces, 4.6 s.

## What changes

- The index grows from its first part. A piece of the film waits only for the parts up to the one that covers it, asked for together.
- FFmpeg is given a super index that states only the parts its input holds, so it never asks for another.
- The other parts are asked for together by the download map, behind the film near the viewer.
- The soundtrack's packet table grows with the index. The keyframe table of an OpenDML AVI is no longer read: its picture is always re-encoded.
- "Bytes are not here yet" may name several ranges.
- The line about a held segment says what the input waits for when no encoder runs, and the log says from how many parts an encoder started.
- A damaged part is refused when the film reaches it, not before the first picture.

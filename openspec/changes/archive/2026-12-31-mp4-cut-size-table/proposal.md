# Proposal: An MP4 cut inside a size table is refused as a damaged file (proxy)

Issue: torrent-tv/meta#574, what was left of stage 6.

## Why

`trackBitrateKbps` of `services/media/container/Mp4Container.js` holds the count of `stsz` against the end its box states and not against the bytes of the `moov` that are there. For a `moov` cut inside the table the read ends in Node's `RangeError`, which no reader stated, so it counts as unexpected and the viewer is offered Retry for a file that never reads.

## What changes

- The table's stated length is compared with the bytes there before they are read, and the cut file is refused with a `Statement`.
- The same holds for every other read of a box's or table's bytes: no reading of a cut `moov` ends in another error than a `Statement`.

## Impact

- Code: `services/media/container/Mp4Container.js` and the new `mp4-movie-bytes.js`, the one view through which every reader takes a number of the `moov`. A comment in `services/torrent/PlaybackResolution.js`. No message changes.

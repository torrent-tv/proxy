# Tasks: An MP4 cut inside a size table is refused as a damaged file (proxy)

Issue torrent-tv/meta#574. One commit (changeset: proxy `patch`).

- [x] 1.1 `services/media/container/Mp4Container.js`, `trackBitrateKbps`: the stated length against the bytes there, refused with a `Statement`. AC 6.
- [x] 1.2 `services/torrent/PlaybackResolution.js`, the comment above `waiting.add` for `needs-memory` and an unexpected `packets` answer: "for no reason of the file" holds only for ffprobe; say what `isUnexpected` of a packet read means in the code. No test.
- [x] 1.3 Every read of a box's or table's bytes in `services/media/container/Mp4Container.js` and `mp4-sample-table.js`: no reading of a `moov` cut at any byte ends in another error than a `Statement`. AC 6.
- [x] 1.4 Archive this change in the same commit.

## Acceptance

| AC 6 | Check |
|---|---|
| An MP4 cut inside a size table | refused with the reader's statement, no `isUnexpected` |
| A size table held to its last byte | the rate as before |

# Test plan: An MP4 cut inside a size table (proxy)

Issue torrent-tv/meta#574, AC 6. New tests that need the code are marked `todo: "AC 6"`.

Scope: the rate that the track table counts from `stsz`, picture and sound. Risk: the boundary between a whole and a cut table.

`test/no-torrent/mp4-sample-table-refusals.test.js`, files built byte by byte: the `moov` ends after the last size (rate, as before), after a one-size table's header (rate, as before), one byte short, after 100 of 1000 sizes, inside the header; and the answer of `ContainerOrchestrator.inspect` for the tracks.

Each marked test fails before the code exists: the read ends in `RangeError`, and the answer has `isUnexpected`. Not covered: a `stsz` whose own box is shorter than its count, which gives no rate as before.

## Every cut of the moov

`test/no-torrent/mp4-cut-movie.test.js`: movies of a picture (H.264 and MPEG-4), a PCM soundtrack, an MP3 soundtrack, an Opus soundtrack with and without a channel mapping and a text track, with 32-bit and 64-bit chunk addresses, whole and fragmented; the media lie before the `moov`. Each is built with its boxes in 14 orders (every turn of the written order and of its reverse), since a box cut away is absent to a reader, and cut at every byte of the `moov`. One test per movie and reading: the first cut of each order that ends in another error is listed, and the list is empty. The readings are the track table, media info, packet index, keyframes, subtitle plan with every sample, work tags, cover and chapters. Tests that fail before the code exists are marked `todo: "AC 6"`: they end in `RangeError`. Not covered: a `moov` whose bytes are whole and whose boxes state wrong lengths, more than one track in a movie, version 1 boxes.

`test/no-torrent/mp4-movie-bytes.test.js`: the view of the `moov`. Each read of a number that it covers, at the last whole place and one byte past it; a negative, NaN or non-number offset ends in Node's own error; the view reads the same memory and a part cut out of it is a plain `Buffer`. The case of a text offset whose sum with the width reads as a number past the end is marked `todo: "AC 6"`: the view states it as damage of the file.

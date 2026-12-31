# Viewers who wait at different places of one output are served in turn

Issue torrent-tv/meta#574, AC 5.12.

## Why

`planEncoders` (`services/encode/EncodePlan.js`) compares arrangements by the waits of each rank, walked through the
film by one clock: a wait moves every later deadline by its own length. That holds for one viewer. With two, a piece
the first one never gets also excuses every piece of the second. Where the input of a start ends before the second
viewer's piece, the arrangement with the encoder scores as the one without, and the plan places none, or starts one
and stops it by turns. The question whether the film is worse off without an encoder is asked of each one with all the
others in place, so encoders that cover each other are stopped together.

Played over 1 500 s with the real map, timeline and plan (film of 600 s, one encoder, a start of 5 s to its first
piece, 1.6x, pieces of 10 s, an input of four pieces, viewers at 2 s and 163 s): 47 pieces never made, 458 plans that
leave a waiting viewer without an encoder, 470 encoders stopped before their first piece, and waits of 1 376 s and
1 373 s. With an input that reaches the film's end the second viewer waited until the first one's encoder came to
them: 303 s for a viewer at 305 s with pieces of 4 s.

One viewer with two encoders allowed shows the same: with pieces of 4 s, an input of four pieces and 1.6x, 106 encoders
are stopped before their first piece.

## What changes

Every viewer's piece counts, one encoder goes on where several cover each other, and an encoder that was started is
left to make its first piece. The requirement states the result; what one viewer with one encoder gets does not
change.

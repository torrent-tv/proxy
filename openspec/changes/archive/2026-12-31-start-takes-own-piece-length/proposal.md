# A start counts the output's own pieces

Issue torrent-tv/meta#574, AC 5.13.

## Why

The reserve a start keeps is one piece and the longest wait of the source's supply (`minimumBufferFrom`,
`services/torrent/supply-margin.js`). The time to a first piece on another output is the measured start or one piece at
the output's speed, whichever is longer (`computedPreparationSec`, `services/server/wire-outputs.js`). Both take the
length a cut is asked for, 4 s. The pieces of a picture that is copied end at the film's keyframes: about 10.4 s in
the film of 2026-12-30. The reserve then does not hold the piece being played, and a viewer whose buffer runs dry is
moved to a smaller picture too late.

## What changes

Both take the length of the output's own pieces, as its timeline publishes them. Where the pieces are 4 s long nothing
changes. An output that has no timeline and no length of a cut states no reserve, as before.

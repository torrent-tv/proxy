# A film opened again starts although most of its pieces were made before

Issue torrent-tv/meta#574, AC 5.9.

## Why

`planEncoders` (`services/encode/EncodePlan.js`) counts every piece of an output as 4 s
(`DEFAULT_SEGMENT_DURATION_SEC`, `services/server/wire-outputs.js`). The pieces of a picture that is copied end at the
film's keyframes and are longer. From that length the plan takes the moment at which a piece nobody makes counts as
made (`neverSec`). Where that moment comes before the piece's deadline, the piece is never late, an arrangement with an
encoder scores as one without, and the plan places none.

Field, 2026-12-30 (`proxy-tail.log`, line 26879): 691 pieces over 01:59:54, about 10.4 s each, 442 made, the first
missing one #425. That moment was about 2 800 s, the deadline of #425 about 4 200 s. No encoder was placed on the
picture. Without a start the forecast learns neither the way the source is read nor a copy rate; it answered
`encoder-input-path-unknown` with 125 s buffered, and the page waited for ever.

## What changes

Every time the plan computes is taken from the times of the output's own pieces, as its timeline publishes them. A
piece nobody makes is later than every deadline the windows state. An encoder is then placed at #425, its preparation
names the path and measures the copy, and the forecast has both.

## What an output knows before it has a timeline

`OutputOpening` makes the timeline before the output exists. Where the film's length is not known the timeline has no
boundaries: the output knows no number of pieces and no length of any. `Timeline.inSegments` then states no window, and
the plan places nothing. So no plan with a window is ever made of an output whose pieces have no times.

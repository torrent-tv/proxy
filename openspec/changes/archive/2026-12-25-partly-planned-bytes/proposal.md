# Proposal: partly planned bytes

Issue: torrent-tv/meta#263 (parent torrent-tv/meta#185).

## Why

The start forecast knows two kinds of source bytes still to come: planned ones, whose torrent piece has every missing
block asked for and a time from the peers' queues, and the rest, priced at the torrent's measured rate. When one range
that a piece of the film reads has both, the forecast takes the time of the rest and drops the planned time. A piece
whose planned bytes come in 10 s is then forecast as if its input were here in 0.5 s, and the viewer can be told to
start before the bytes can be there (`design.md`, section 1).

## What changes

- A piece waits for the latest of its plans and for the download of its other bytes, whichever comes later.
- No plan delays a download. Before, the time of a wholly planned range moved the start of every later download of the
  same torrent, although a plan is the queue of one peer only (`design.md`, section 3). One rule now holds for a range
  planned whole or in part, in the near window and in the tail.
- The bytes still missing of a torrent's planned pieces take its capacity: the torrent thread states them
  (`plannedBytes`), and the downloads without a plan begin after them (`design.md`, section 9).
- A plan is named where it holds the start (`holdingBy.sourcePlanned`) and among the services the completion rests on
  (`planned-arrival`), with the pieces that read its bytes and with no other piece.
- Bytes the residence holds are never read as planned.
- The `playback readiness` line says how many ranges had both parts and how far a plan moved a piece (`partlyPlanned`).

## Impact

- Code: `services/viewer/playback-readiness.js`, `services/server/ViewerRequests.js` (one field kept out of the answer, one passed
  on), `services/viewer/stored-forecast.js`, and in the torrent thread `FutureDownload.js`, `registry.js`, `worker.js`.
- Specifications: `playback-start-forecast` (added; one requirement names the new progress values), `playback-readiness` (one requirement changed; it no longer says that
  bytes queue behind the planned bytes of an earlier piece).
- A forecast without planned bytes is unchanged. Nothing changes in the page or in what is downloaded.

# Proposal: The start forecast reads the page's evidence by the address the page named

Issue: torrent-tv/meta#247 ("How it is solved", item 8), found by AC-14 on the
Home Assistant host (plan: issue comment 7981657022; run: issue comment
7981541228).

## Why

The quality controller moves a waiting viewer onto another output of its
picture: a preset step, a limit move or a height step
(`services/encode/quality/QualityController.js` lines 300, 314, 535 and 544
call `Renditions.prepareSameHeightSwitch` and `preparePresetSwitch`). The
address does not change (`Renditions.js` line 496, "THE ADDRESS DOES NOT
CHANGE"): the page goes on asking under the picture's id
(`/transcode/<picture id>/…`) and reports its buffer capture, its appends and
its requests under that id.

`ViewerRequests.getSessionProgress` answers about the output on screen
(`activeOutputFor`), and `#playbackReadinessFor` checks everything the page
states against that output's id: the buffer capture (`bufferCaptureValid`,
`ViewerRequests.js` line 1163), the `appendSessionId` checks and the
`demandOutputs[].sessionId` the page's request paths are read by (line 1376).
After a move none matches, the capture is labelled `viewer-session-replaced`,
the page's report is replaced by `{ available: false }` and the forecast
answers `request-demand-unavailable` for as long as the viewer stays on the
moved output.

## What changes

- `#forecastFor` and `#playbackReadinessFor` take the output the request named
  beside the output on screen. Everything the page states is matched against
  the named id: `bufferCaptureValid`, the `appendSessionId` checks, the
  `viewer-session-replaced` label and `demandOutputs[].sessionId`.
- Producer facts stay on the output on screen: encoder runs, readings,
  segments, the storage key and `rateState`.
- The `playback readiness` and `readiness parts` lines carry
  `address=<named id>` when the named output is not the output on screen.

The server does not change.

Out of scope: the move itself (`Renditions`, `QualityController`), the page's
reports and what the forecast computes from a report it reads.

# Proposal for the first advancing frame across proxy responses (torrent-tv/meta#264)

## Why

File discovery, source statistics and active playback report different parts of a viewer's wait. A late source reply can describe a previous action, and a fragment completion cannot predict the browser's first advancing audio-ready frame by itself.

## What Changes

- Carry a single revisioned frame forecast context through the existing file, statistics and progress responses. State the missing prerequisite when a complete forecast is unavailable.
- Bind each response to the requested viewer action and the measurement's original clock interval.
- Preserve the existing readiness decision, subtitle timing and independent log of joint fragment service observations.

## Capabilities

### New Capabilities

### Modified Capabilities

- `playback-readiness` — report the scope, validity and timing of the proxy's contribution to the first advancing frame.

## Impact

`ViewerRequests`, the source and progress routes and the browser contract change together. The paired page completes the calculation with browser facts. Publish the proxy and its Home Assistant add-on before merging the server change.

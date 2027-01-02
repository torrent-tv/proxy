# The rest of the index keeps its place in the download

Issue torrent-tv/meta#503. Second of the two commits of this pull request, after `ttv-503-refused-memory-asks-again`.

## Why

The parts of an OpenDML AVI's index that the film near the viewer does not need are asked for at the priority of the first segment they do not
cover. Each part that arrives moves that segment on by about 200 s of film, so the parts still missing fall behind more film each time. In the
field check of 2.125.0 (Home Assistant, 2027-01-02) the first ask had priority 95, and by 12:07 it was 92; the index was whole 788 to 795 s after the start, against
183 s on 2027-01-01 before the change. A far seek 200 s after the start then waited 45 s for index parts.

## What changes

- The rest of the index is asked for at a fixed distance ahead of the viewer: as many seconds of film as one part of the index has covered so far. Film of a higher priority than the film at that distance goes before the rest, film of the same priority is fetched together with it, and film of a lower one after it.
- The parts that the asking segment itself needs are asked for at that segment's own priority, when it is higher.
- `docs/download-architecture.md` states this, and that an output is not asked again in a pass only when the index is what is missing.

## Impact

Code: `services/media/container/avi-index.js`, `services/media/ContainerOrchestrator.js`, `services/server/MediaReadParams.js`, `services/viewer/DownloadMaps.js`. Document: `docs/download-architecture.md`. No change for the page.

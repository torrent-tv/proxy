# Proposal: The soundtrack is a fact of the page's store (proxy)

Issue: torrent-tv/meta#574, stage 3, acceptance criterion 3.6. The page is the change of the same name in the server repository.

## Why

The proxy forgets a viewer when their last connection closes, and a new process never knew them. The page therefore states its
soundtrack again by `GET /transcode/<id>/a/<track>/warm?position=`, and loads nothing before the answer. That answer comes only when the
segment at the named place exists. In the logs of 2026-12-29 the picture went past the place while the proxy restarted, the plan
moved on, the segment was never made and the loading never started.

A second wait has the same cause: a step or a soundtrack that is prepared waits for the segment of one place, which the viewer can leave.

## What changes

1. `viewer.sync` gains `soundtrack`: the track the viewer listens to and whether their browser plays it as it is.
2. The proxy reads it before every other fact but the seek. While it has no record of what it sends this viewer, it makes the record from it.
3. `/warm` waits for the segment at the viewer's present place, not at the place the request named.

No route is added, none goes, and nothing waits on a timer. A page that writes the fact is refused by a proxy of the contract 0.3.0, so the proxy is released first.

## Impact

`contract/` (`minor`), `services/viewer/`, `services/server/{viewer-intents,transcode-session-files}.js`,
`server.js`, `services/encode/Renditions.js`, `routes/transcode/{audio,variant}-warm/get.js`, `docs/logs.md`,
`docs/browser-proxy-contract.md`. No new dependency.

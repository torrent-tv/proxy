# Proposal: A refused relayed request is named in the log

Issue: torrent-tv/meta#591, criterion 9. Code anchors are proxy `origin/main` ec161784.

## Why

Two refusals of a relayed request are answered 400 and write nothing: a path outside the browser routes
(`services/transport/data-channel-handler.js:1189-1192`) and a body that is not the stated size (`:1238-1243`). The log of
the proxy then has no trace of a request the page saw fail.

## What changes

Each of the two writes one warning line with the request's method and path, the status and the reason. The other refusals
keep the lines they write today (`design.md`, section 1).

## What the viewer gets

Nothing changes on the screen. A request that failed can be found in the proxy's log with its reason.

## Can it be undone

Yes: one commit, one function.

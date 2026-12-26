# Proposal: The path allowlist judges the path the server gets

Issue: torrent-tv/meta#591 (found while planning it). Code anchors are proxy `origin/main` 0826bac0.

## Why

`isValidRequestPath` (`services/transport/loopback-forward.js`) keeps a page to the browser's routes, because routes such as
`/encode-input/*` and `/media` trust a caller from 127.0.0.1. It refuses `..` in the text as it came. The call then parses the
address, and the URL standard reads `%2e%2e` as `..`. Checked on 2026-12-26 with a stand-in server:

| path from the page | allowlist | path the server got |
|---|---|---|
| `/transcode/%2e%2e/media` | passes | `/media` |
| `/api/%2E%2e/encode-input/1/0` | passes | `/encode-input/1/0` |

So a page can reach a route that is closed to it. The change `fragment-answer-in-process` also decides by this path, so the check comes first.

## What changes

The allowlist is applied to the path as the address parser resolves it, beside today's check of the text.

## Can it be undone

Yes: one commit, one condition.

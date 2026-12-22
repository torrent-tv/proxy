# Proposal: the page's identity cut is no longer a refusal of the forecast

Issue: torrent-tv/meta#239, field check of 2026-12-22 (AC-9, round 3). Paired server change:
`server/openspec/changes/live-request-key-kept` (it stops reporting the cut; it merges after the add-on release carrying
this change). Diagnosis: meta `research/diagnosis-ttv239-ac9-round3-2026-12-22.md` (fact F2.4, analysis A2.4). Code anchors
are proxy `origin/main` 080e1e5c.

## Why

Field check of 2026-12-22: two `playback readiness` lines at 11:40:30.252 and 11:40:31.724 say `delaySeconds: null`,
reason `request-demand-invalid`, detail `identity-cut`. The page numbers requests per `method path` key and kept at most
64 keys (server `public/domain/request-demand.js:13` `MAX_ENTRIES`); when every key was live it dropped one and reported
`cut.identity: true` (client log 2: 11:40:16.691 `closed list cut: dropped=1 kept=64`, 11:40:29.478 `ids may repeat: a live
key was dropped`). The proxy refuses such a report (`services/viewer/request-demand.js:405`).

The cap of 64 keys is a chosen number below the page's own bound: the 30 s window holds more live keys at a start (segment
file names are distinct keys, two per piece). The server change removes the cap; the report then never says an id could
repeat. The proxy keeps a field it no longer needs: its `cutOf` requires `cut.identity` to be a boolean, so a report
without it is malformed and dropped whole (`request-demand.js:50-52`, `:115`).

## What changes

- `services/viewer/request-demand.js`: `cutOf` reads `open` and `closed` only and ignores any `identity`; the
  `identity-cut` refusal (`:405`) is removed. A repeated id is still refused by the `duplicate-id` check (`:407-411`).
- The snapshot's `cut` is `{ open, closed }`.
- Documentation: `docs/browser-proxy-contract.md` (net-report row), `docs/playback-start-forecast.md`,
  `docs/logs.md`; and a changeset (`fix`).

## Order (differs from the diagnosis)

The diagnosis says this commit follows the server's. The code says the other order: until this commit is live, a page that
sends no `cut.identity` is dropped whole by `cutOf` (`:50-52`). So this commit ships first, in the add-on; the server change
merges after it. This commit accepts a report with and without the field, so it is safe against the page of either release.

## Out of scope

- The page's key map (server change).
- The `open-cut` refusal: a cut of the open list may hide a live request and stays a refusal.

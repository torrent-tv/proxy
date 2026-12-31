# Proposal: The delivery trace has no row `SessionRetry` (proxy)

Issue: torrent-tv/meta#574, what was left of stage 6.

## Why

No program writes the row `SessionRetry` of the delivery trace: the page of server `origin/main` has no use of it.

## What changes

- The row is removed from `contract/delivery-trace.js`. A trace that names it is refused as one of an unknown row. `PlaylistRetry` and `HlsCancel` stay.

## Impact

- Code: `contract/delivery-trace.js`. `contract/asyncapi.json` and the documents do not name the row.

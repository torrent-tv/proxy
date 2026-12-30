# Proposal: The lines about a store hold a bounded source (proxy)

Issue: torrent-tv/meta#574, stage 5, acceptance criterion 5.1. Found by the review of stage 5.

## Why

`contract/replica.js` writes the sender's `source` whole into `[sync] refused` and `[sync] replaced`. A page's `source` of 250 000 characters makes one line of that length.

## What changes

- Both lines hold at most 209 characters of `source`, as one word.

## Impact

- Code: `contract/replica.js`. No message changes.

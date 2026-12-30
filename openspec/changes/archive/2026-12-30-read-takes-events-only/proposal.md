# Proposal: `read` takes events only (contract)

Issue: torrent-tv/meta#574, stage 5, acceptance criterion 5.5.

## Why

The option `legacy` of `read` (`contract/envelope.js:110-122`) let a kind that had not moved yet pass unchecked. With `questions-in-stores` the last one has moved.

What the viewer gets: nothing they see. Every message between the three sides is checked by one description.

## What changes

- `read` has no option `legacy` and returns no `{ legacy }`.

## Impact

- Code: `contract/envelope.js`. The server uses the option until its own change `questions-in-stores`, which pins this version; its commits before pin the version of the proxy's `questions-in-stores`.

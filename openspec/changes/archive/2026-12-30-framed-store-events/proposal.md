# Proposal: A long event of a file's store goes in frames (proxy)

Issue: torrent-tv/meta#574, stage 4, AC 4.1. The page is the change `framed-store-events` in the server repository.

## Why

A message has at most 262 144 bytes (`contract/envelope.js`, `MAX_MESSAGE_BYTES`). The first answer of a store holds all of it, and 3 000 cues of 60 characters are one message of 531 313 bytes (issue, AC 4.1,
measured). The contract already lets a `material.sync` store grow to 4 194 304 bytes (`contract/replica.js:244`), and nothing can send it.

What the viewer gets: every subtitle line of a long track after a reconnect, and a seek that is answered while they are on their way.

## What changes

1. `contract/envelope.js` exports the two frame flags, and `read` takes `framed: true`, with which the bound is `MAX_FRAMED_EVENT_BYTES`.
2. The data channel sends `material.sync`. An event above 262 144 bytes goes as binary frames under its own id. The events of this type go one after another on each connection.

No store of this type exists yet, so nothing on the wire changes with this change alone.

## Impact

`contract/envelope.js` (`minor`), `services/transport/data-channel-handler.js`, `docs/browser-proxy-contract.md`, `docs/logs.md`. No new dependency, route or timer.

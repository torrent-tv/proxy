## Why

When the only delivering peer disappears, a source's missing bytes are still priced by historical service and old queued times. A viewer can be told an arrival time for data nobody can currently deliver (#497).

## What Changes

- Read whether a connected peer has delivered data from the torrent worker's source statistics.
- Treat the absence of all delivering peers as zero available source service and ignore their old queued arrival times. A locally held byte is still held.
- Make the supply transition a forecast mark; preserve the source's measured history.

## Impact

Playback start forecast and its stored result. No changes to encoding, swarm selection or buffer policy.

# A refused reservation asks again and is woken when it fits

Issue torrent-tv/meta#503. First of the two commits of this pull request; the second is `ttv-503-index-keeps-its-place`.

## Why

In the field check of proxy 2.125.0 (Home Assistant, 2027-01-02) a seek in an OpenDML AVI never played. The sound table's growth was
refused memory at 12:10:46 UTC, the index was whole at 12:10:55, and the sound piece #1439 was never made, with 32 of 32 MiB of media
metadata in use and 3.8 GB of the machine free. The need of the sound was stated once. Parts of the index admitted afterwards used it up,
and the kept refusal then only asked whether it would fit, which states nothing. The budget never learned that more was wanted.

## What changes

- A reader that keeps a refusal and asks whether it fits now states its need again while it does not fit. Nothing is counted or built anew.
- A refusal is also woken when other holders release enough under an unchanged allowance.
- Reads that give memory back when they are refused run one at a time while their file is short, so that two files do not refuse and wake each other for ever. Chapter walks and FFprobe scans do not wait and hold nobody up.
- A need larger than the whole budget ends an urgent input with a reason, in place of an endless wait.
- The `encode input` line for a refusal names who refused, and that owner's figures.

## Impact

Code: `services/storage/IndexMemory.js`, `services/media/ContainerOrchestrator.js`, `services/encode/EncodeInputs.js`;
`services/storage/wire.js` and `server.js` take the claimant's name from `IndexMemory.js`. Document: `docs/logs.md`.
`AviContainer.js` and `Mp4Container.js` state that they give memory back, and `direct-segment-input.js` states where a read begins and ends. No change for the page.

# Test plan: linear subtitle delivery

Issue torrent-tv/meta#582. Unit level only: `SubtitleOrchestrator` with a fake container and publisher,
`demand/pieces.js` with a fake torrent object. No torrent.

```
node --require ./test/no-torrent/support/refuse-torrent.cjs --test test/no-torrent/subtitle-packet-demand.test.js test/no-torrent/pieces-spans.test.js
```

Exit: `npm test`.

## Scope and risk

- In scope: `services/media/SubtitleOrchestrator.js` (`subtitle-packet-demand.test.js`), `services/torrent/demand/pieces.js`
  (`pieces-spans.test.js`), `test/no-torrent/helpers/delivery-growth.js`.
- Out of scope: `services/torrent/worker/worker.js`. Loading it starts the torrent thread, so no test reads its use of
  `bytesOfPiece`; review checks that the old scan is removed there and the function is imported.
- High risk: the cue numbers a browser is asked to take back; the byte ranges that wake a waiting read.

## Time rule

`n` and `16n`, the least of several runs, ratio below 64. The time measured is the processor time of the test's own
thread (`process.threadCpuUsage()`), not the wall clock: other work on the machine does not lengthen it.

## AC1 and AC4: time, `todo`

| Place (`design.md`) | Test input, sizes `n` / `16n` | Fails on `2a9c2e02` |
| --- | --- | --- |
| section 1, AC4: a held packet looked up per withdrawn cue | `n` open-ended cues held, `n` read between them, 1000 / 16000 | ratio |
| section 2, AC1: every file read per piece | `n` files of one piece each, every piece asked, 1000 / 16000 | `bytesOfPiece` is not in `pieces.js`; with the old scan exported there, ratio |

## AC2: same results

| Test | State |
| --- | --- |
| generated reads publish and hold the same cues, numbers and withdrawals as the old loop, copied into the test | passes on `2a9c2e02` |
| a piece over several small and empty files, and a file over several pieces: exact entries | `todo`, function not in `pieces.js` |
| no usable geometry, no files: nothing | `todo`, the same |
| generated torrents (empty files, files smaller than a piece, a piece over many files, pieces outside the torrent) against the old scan, copied into the test | `todo`, the same |
| the existing tests of both files | pass on `2a9c2e02` |

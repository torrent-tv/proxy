# Test plan: warm a torrent's files once

Issue torrent-tv/meta#582. Unit level only, `services/viewer/SourcePreparation.js` with fake ports and no torrent.

```
node --require ./test/no-torrent/support/refuse-torrent.cjs --test test/no-torrent/source-preparation.test.js
```

Exit: `npm test`.

## Scope and risk

- In scope: `services/viewer/SourcePreparation.js`, `test/no-torrent/source-preparation.test.js`,
  `test/no-torrent/helpers/delivery-growth.js`. `source-playback-handoff.test.js` and
  `progress-subtitle-prerequisite.test.js` also build the preparation and stay as they are.
- Out of scope: `server.js` (ports unchanged) and `services/server/PreparationReads.js` (the fake `inspect` states its
  result inside the pass the way it does).
- High risk: the order and demand of reads, and the index of works across every path that deletes one.

## Time rule

`n` and `16n`, the least of several runs, ratio below 64. The time measured is the processor time of the test's own
thread (`process.threadCpuUsage()`), not the wall clock: other work on the machine does not lengthen it. A
measurement repeats the step until its time is several steps of the clock (`test/no-torrent/helpers/thread-time.js`).

## AC1: time, one test per shape, each `todo`, each failing on `2a9c2e02`

| Place (`design.md`, section 1) | Test input, sizes `n` / `16n` | Fails on |
| --- | --- | --- |
| a result restarts the pass | videos whose reads answer inside the pass, 40 / 640 | ratio |
| line 260-261, `related.some`, with restarts | chosen subtitle and audio sidecars, answers inside the pass, 32 / 512 | ratio |
| line 260, `files.includes` | one late result among videos, a third of packet reads unanswered, 2000 / 32000 | ratio |
| line 261, `related.some` | one late result among sidecars, the same third, 1000 / 16000 | ratio |
| `ownsFile`, `bytesChanged`, `subtitleReadyFor`, `urgentReadyFor`, `subtitleReadOf` | one test each, asked once per file, 200 / 3200 | ratio |
| line 111, `visibleFileIndices.includes` | `accepts` for every read, 2000 / 32000 | ratio |

`design.md` lists "a third of the results later, one by one" as a shape for `n` and `16n` videos. Its total is late
results times files also after the change (`design.md`, "Not changed"), so the total cannot pass a linear bound. The
test times one late result while a third are unanswered.

## AC1: passes, `todo`

| Test | Fails on `2a9c2e02` |
| --- | --- |
| reads answering during their pass lead to one more pass, each read repriced once | 16 passes, not 2 |
| what a result changes is applied when the running pass has ended | the removed video is withdrawn before it is read |

## AC2: same results, not `todo`, pass on `2a9c2e02`

- Order, priority, urgency and place of every read: a chosen embedded subtitle with sidecars; a chosen subtitle file;
  a late result; a refused declaration; another film opened (withdrawn reads, and the same sidecar read again after
  returning).
- A media report that adds a video: every read once. One that removes a video: not owned, its reads withdrawn. The order
  here differs by design, so it is not compared.
- `needs-ranges` and `needs-memory` inside a pass start no pass.
- Per-file questions: two sources with the same file indices, a forgotten source, a subtitle file read for another film,
  `bytesChanged` weighing only that file of that source.
- The existing tests of the file.

Not covered: a failed pass (`failed` port), unchanged by this task.

## A result while another torrent's candidates are awaited

The rule: a result ends a wait for candidates that is going on, and the preparation starts again from its first torrent;
a pass that is reading goes to its end and is followed by one more.

| Test | Today (`622f8d3f`) |
| --- | --- |
| two torrents, the second's candidates pending: late results of the first are followed at once by the opened film's selected packets; the second's candidates are asked for again, its files read once they come, nothing read twice (`todo: 'AC2'`) | fails: nothing is asked until the second's candidates come |
| several results together during such a wait, and one while the pass is reading: one more pass each time, not one per result, and a reading pass is not broken off | passes |

### A result that waits when the pass comes to another torrent

The rule, amended: a pass that is reading a torrent goes to the end of that torrent. A result that waits when the pass
comes to another torrent starts the preparation again from its first torrent before that one's candidates are waited
for, whenever that happens; results that wait together cause one such start. No read is asked twice, so the results of
the earlier torrents are finite and the next torrent is reached. With no other torrent to come, the pass ends and one
more follows.

| Test | Today (`f044e84b`) |
| --- | --- |
| a sidecar's tracks answer while a later sidecar's are read, the second torrent's candidates never come: its packets are asked (`todo: 'AC2'`) | fails: never asked |
| several results wait at the next torrent: one more request for the first torrent's candidates, one for the second's (`todo: 'AC2'`) | fails: the first torrent is not read again |
| a result in every reading of the first torrent, a finite number of them: the second is reached, its files read once, nothing read twice | passes |
| sidecar 2's late tracks cause the start, sidecar 1's answer in the reading that follows: sidecar 1's packets are asked while the second torrent's candidates never come (`todo: 'AC2'`; today is `54ea158b`) | fails: never asked |

### Added by the mutation pass

| Test | Mutant it kills |
| --- | --- |
| a read answering after its pass reprices each read there is once | a result outside a pass also marks one as waiting |
| forgetting a torrent whose files are awaited ends the wait, the next torrent is read | `forget` does not restart the pass |

### A pass that `refresh` or `forget` has made out of date

The rule: such a pass waits for no torrent's candidates; it starts again from the first torrent.

| Test | Today (`62f7efbf`) |
| --- | --- |
| a read of the first torrent answers, then `refresh` during the reading, the second torrent's candidates never come: what the answer allows is asked (`todo: 'AC2'`) | fails: never asked |
| `forget` of a third torrent during the reading of the first, the second's candidates never come: the first's remaining reads are asked (`todo: 'AC2'`) | fails: never asked |

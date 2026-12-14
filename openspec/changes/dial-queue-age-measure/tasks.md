# Tasks: dial-queue measurement

Parent: torrent-tv/meta#498, AC-1. Branch `ttv-498-dial-queue-measure`. Spec: `specs/torrent-dial-queue/spec.md` and
`specs/worker-memory-line/spec.md`; decisions D1-D8 in `design.md`.

No step starts, joins or touches a real torrent. Every test uses fakes at every boundary (a fake torrent, fake peers that are
`EventEmitter`s, a fake clock, fake `collect` and `heapUsed`). The new module imports no WebTorrent.

## 1. Test plan (test writer)

Test files (new): `test/no-torrent/dial-queue-measure.test.js` (stamps, dials, outcomes, window line, no change of behaviour),
`test/no-torrent/dial-queue-resume.test.js` (resume burst), `test/no-torrent/dial-queue-heap.test.js` (heap method and trigger),
`test/no-torrent/dial-queue-memory-clause.test.js` (clause, worker and pool wiring by source text). All marked `todo: 'AC-1'`;
the implementation commit removes the marks.

### 1.1 Units and contract the tests fix

The module is `services/torrent/dial-queue.js`; exports `measureDialQueue(torrent, { log, now })`,
`noteVerifiedForDialQueue(torrent, { askedAgoMs })`, `reportDialQueue(torrent)`, `describeQueueDials(torrents)`,
`measureQueuedEntryHeap(torrent, { collect, heapUsed, now })`. `log` and `now` default to a no-op and `performance.now`.

The fake torrent has `_queue` (array), `_peers` (Map), `_numConns`, `infoHash`, `client.throttleGroups`, `addPeer(addr, source)` and `_addPeer(...)`
copied from `lib/torrent.js:1076-1117` (create a fake peer, `_peers.set`, `_queue.push`, `_drain()`), `_drain` copied from `2090-2113` (shift the head,
set `conn`), `removePeer` as in the existing `removed-peers-leave-queue.test.js`, and `_registerPeer(peer)` that does `_peers.set` and `_peersLength += 1`.
The fake peer is an `EventEmitter` with `addr`, `id`, `type`, `source`, `conn`, `connected`, `destroyed`, `destroy(err)` (sets `destroyed`, emits nothing
before a connect) and a static factory on its class.

### 1.2 Cases

Stamps and origin (`dial-queue-measure.test.js`):
1. A push through `addPeer` is stamped with origin `s` and the clock; the address has a report time.
2. A push outside `addPeer` is stamped `r`; the report time is unchanged.
3. A duplicate `addPeer` of an address already in `_peers` updates the report time and queues nothing.
4. Queue order and the return values of `push`, `addPeer`, `_drain` and `removePeer` equal those of an uninstrumented twin torrent over the same script.
5. `measureDialQueue` twice: one stamp per push, one report per `addPeer`.

Dials taken:
6. Drain with a free slot: one dial, queue age = clock at take minus stamp, `before` 0.
7. Drain held back by the limit (with `limitDialsToConnectionLimit` installed first): no dial, the head keeps its stamp.
8. Empty queue, destroyed head: no dial, no throw.
9. The same address twice (re-added): `before` 1 on the second; `since` is the time since the last report, or `-` when never reported.
10. Without a stamp (a peer pushed before install): age `-`.

Outcomes:
11. `connect` event: `c`, with the time from take to connect.
12. `destroy(new Error('connect timeout'))` before connect: `o`.
13. `destroy(Object.assign(new Error('x'), { code: 'ECONNREFUSED' }))`: `e`, code `ECONNREFUSED`; an error without `code` keeps its message.
14. `destroy()` with no argument: `d`.
15. `destroy(err)` after `connect`: still `c`, nothing new recorded. `destroy` twice: one outcome.
16. The record exists before the original `destroy` runs (the original sees the outcome already recorded) and its arguments are passed unchanged.

Window line:
17. The exact line of the spec scenario "Two dials settled"; `error codes` only when errors above 0, in first-seen order.
18. `resume +<T>s` present while a burst is open, absent after it reaches its target or after no burst.
19. A second call with nothing new writes nothing; tokens are emptied after each line.

Resume burst (`dial-queue-resume.test.js`), fake clock:
20. The first verified piece starts nothing; the second after the first gap starts a burst (the gap is longer than the earlier 0).
21. A later gap not longer than the longest so far starts nothing; equal is not longer.
22. The exact `first piece after` line; start = `max(last verified, now - askedAgoMs)`; `askedAgoMs` larger than the gap is clamped to the last verified time.
23. Target = `_numConns` at the last verified piece before the gap (not at the burst piece).
24. `reached` line at start when `_numConns` is already at the target (`after 0.0s`), else from the `_drain` wrapper and from a dialled peer's `connect`, once.
25. Replacing an open burst writes the `never reached` line first, with the highest `_numConns` seen.

Heap (`dial-queue-heap.test.js`), fake `collect`, scripted `heapUsed`:
26. Arithmetic of the spec scenario (M, `c - b`, per entry, noise).
27. Clones: one per queue entry, by the entry's own transport (`utpOutgoing`, `tcpOutgoing`), a fresh address string, `torrent._registerPeer` called with the scratch as `this`; `_drain` never called; the queue, `_peers`, `_numConns` unchanged; clones released.
28. Empty queue: null, `collect` not called.
29. `reportDialQueue` runs it only after a verified piece and only when the open gap is longer than the longest so far; not with an empty queue; the exact heap line.
30. No collector: the `not measured` line once per torrent.

Memory clause and wiring (`dial-queue-memory-clause.test.js`):
31. The two scenarios of `worker-memory-line` (two torrents summed; no torrent).
32. Source checks: `torrent-pool.js` calls `measureDialQueue(` after `dropRemovedPeersFromQueue(` at both `client.add` sites and `noteVerifiedForDialQueue(` in the `verified` handler; `worker.js` calls `reportDialQueue(` and `describeQueueDials(` in `readExtra`; `dial-queue.js` has no `import` from `webtorrent`.

Not covered (host reading checks them): the real WebTorrent classes, the real bytes per entry, the real `gc`.

### 1.3 Run

`timeout <T> node --require ./test/no-torrent/support/refuse-torrent.cjs --test test/no-torrent/dial-queue-measure.test.js test/no-torrent/dial-queue-resume.test.js test/no-torrent/dial-queue-heap.test.js test/no-torrent/dial-queue-memory-clause.test.js`,
`T` = the longest passing local run of these files plus its start, taken from the test writer's own first run. Exit: `npm test`; the full suite only with the owner's permission given in chat for that run (torrent-tv AGENTS.md rule).
Before the code exists each test fails with the import of `services/torrent/dial-queue.js` or `... is not a function`.

### 1.4 What the written tests fix beyond 1.2 (test writer)

1. Files: the four test files of the plan and `test/no-torrent/helpers/dial-queue-fakes.js` (the fake torrent copied from the cited WebTorrent lines,
   a fake peer class with the outgoing factories as statics, a hand-moved clock; the module is loaded by a dynamic import, so while it is missing each
   test fails on its own assertion and the file still loads). 59 tests: the 32 cases of 1.2, some split where a case holds two behaviours, and these
   added: the origin flag is cleared when `addPeer` throws; an address `addPeer` refuses is still a report; a peer pushed by hand is stamped `r`;
   the readings and the clones come in the order of D6; the heap reading starts no timer; the clones are released; the window counts and error
   codes belong to their own window; an error that only mentions a timeout is `e`; `describeQueueDials` writes nothing and measures no heap.
2. Where the specification was silent the tests fix this reading; the coordinator confirmed 1-3 into the specs and design (2026-12-14):
   1. `measureDialQueue(torrent, { log, now, collect, heapUsed })` also takes `collect` and `heapUsed`, which `reportDialQueue` hands to
      `measureQueuedEntryHeap`; `collect: null` means no collection function can be obtained (the `not measured` line); `undefined` means the default
      collector of D6. Without this the heap line and its triggers cannot be checked with fakes.
   2. The transport letter of a token is printed `U` or `T`, as in the scenario "Two dials settled" and in D4 (the prose of the requirement says `u` and `t`);
      only the exact-line case pins the letter's case, the others compare it lower-cased.
   3. In the scenario "Two dials settled" the first dial has origin `s`, so its queue age and its time since the report are equal (the push and the
      report happen at one clock reading); the test uses `93412.93412.0.sUc.412`. A time since the report longer than the queue age is checked with origin `r`.
   4. Not pinned, because the specification gives no rule: the `<S>` of `window <S>s`, the origin letter of a dial taken from an entry without a stamp,
      the names of the fields `measureQueuedEntryHeap` returns (the test reads the four values), and `<T>` of the `never reached` line.
3. Not covered: that the address string of a clone is a fresh copy (a string value cannot be told from its copy), and the real `gc`, the real
   `_registerPeer` and the real classes (host reading).

## 2. Implementation (implementer)

- [x] 1. `services/torrent/dial-queue.js` as D1-D6: state per torrent in a `WeakMap`; `measureDialQueue` installs the three wrappers of D2, observes outcomes as D3;
   `reportDialQueue` writes the window line, the heap line and the `not measured` line; `noteVerifiedForDialQueue` is D5; `describeQueueDials` is the clause.
   Strings exactly as in the specs. JSDoc on every export, with the WebTorrent file and line it depends on.
- [x] 2. `services/torrent/torrent-pool.js`: `import` the module; at both sites after `dropRemovedPeersFromQueue(...)` add `measureDialQueue(<torrent>, { log: (line) => logger.info(line) })`;
   in the `verified` handler (`torrent.on("verified", ...)`, near line 2026) call `noteVerifiedForDialQueue(torrent, { askedAgoMs: pieceTiming?.askedAgoMs ?? 0 })`.
- [x] 3. `services/torrent/worker/worker.js`: in `readExtra`, before the returned string, `for (const torrent of pool.client?.torrents ?? []) reportDialQueue(torrent);`; append `describeQueueDials(pool.client?.torrents ?? [])` after `describeDials(...)`.
- [x] 4. `docs/logs.md`: a short entry for the four line kinds (where to look, what each number is).
- [x] 5. A changeset `.changeset/<name>.md` in the same commit: front matter `"@torrent-tv/proxy": patch`, one plain sentence, for example
   `The torrent worker logs how long each dialled address waited in the dial queue, how its dial ended, a line per resume after a pause, and the heap bytes a queued entry costs.`
   (`scripts/check.sh changeset-format` refuses a list, heading, bold label or a second paragraph.) The commit header ends with `#ttv-498` (`commitlint.config.mjs`).
- [ ] 6. Checks: `bash scripts/check.sh guard` and `bash scripts/check.sh test` (lint plus the `no-torrent` tests; the guard refuses a test that names WebTorrent or the torrent worker).

## 3. Field run (coordinator; only after the release path has put this version on the Home Assistant host)

1. The AC-1 check of meta#498: Firefly S01E01 on the host, played until the file's first minutes are in, paused 3 h 5 min, played. Keep the proxy log of the run.
2. Read the log with D8 and post the three numbers (and the rates of D8 step 5) on the issue.
3. Success is a log that contains: the `queue dials:` clause on the memory lines with `taken` rising; `dial-queue: ... window` lines; at least one `resume: first piece after` line
   with a `G` of the pause length and its `reached` or `never reached` line; and `heap per queued entry` lines during the pause. A missing kind is a defect of this change, not a result.

# Tasks: end WebTorrent's endless re-add of a failed address

Parent: torrent-tv/meta#498, AC-2 and AC-3. Branch `feat/ttv-498-end-re-add-rounds`. Spec: `specs/torrent-dial-queue/spec.md`,
`specs/worker-memory-line/spec.md`; decisions D1-D3 and the AC reasoning in `design.md`.

No step starts, joins or touches a real torrent. Every test uses fakes at every boundary: the fake torrent and peers of
`test/no-torrent/helpers/dial-queue-fakes.js`, a hand-moved clock, no client, socket, DHT or tracker.

## 1. Tests (test writer)

Test file (new): `test/no-torrent/dial-queue-re-add-rounds.test.js`; the clause and pool wiring cases go into the existing
`test/no-torrent/dial-queue-memory-clause.test.js`. New tests are marked `todo: 'AC-3'` (the rule that bounds the queue) or
`todo: 'AC-2'` (dials stay inside a reported round); the implementation commit removes the marks. The test plan goes into this
file as section 1.4, by skill `writing-tests`.

### 1.1 Fakes

Extend `dial-queue-fakes.js`:

1. Export `limitReAddRounds` and `describeQueueReAdds` the same way as the other exports (no-op until the module has them).
2. Give the fake torrent the close handler of `lib/torrent.js:2122-2150`, copied: on a dialled peer's `conn` `close`, if
   `retries >= 3` and `client.utp`, call `this._addPeer(addr, 'tcp', source)` and set `retries = 0` on the result; else after
   `RECONNECT_WAIT[retries]` (a fake timer the test fires by hand, no real timer) call `this._addPeer(addr, type, source)` with
   `type` as `2146` and set `retries = retries + 1` on the result. The fake peer's `destroy` makes its `conn` emit `close`.
3. The fake `Peer` starts with `retries = 0` (`peer.js:59`).

### 1.2 Cases (`dial-queue-re-add-rounds.test.js`)

1. One reported address that never answers: report, four uTP timeouts, the TCP fallback times out; the next re-add returns
   `null`, nothing is pushed, `_peers` has no entry, the record is gone, `refused` 1, `admitted` 4.
2. Same, but a refused `addPeer` of the address (a duplicate report) after the fallback was taken and before it timed out: the
   re-add reaches the original.
3. After case 1, `addPeer` of the address queues it with origin `s`, a record with no dials and no round end; its round runs again.
4. A peer that connects, closes, and is re-added across more than one round (its `retries` pass 3 and the fallback): every
   re-add reaches the original while each dial connects; a fallback that times out after an earlier connect still ends the round.
5. A fallback that settles as dropped (`destroy()` with no argument) ends nothing.
6. `retries` is read at the settle: a fallback dialled synchronously inside `_addPeer`, before the close handler sets `retries = 0`,
   still ends the round when it times out.
7. An IPv6 address (`[::1]:6881`, `type` `tcp` throughout): the round ends at its fallback the same way.
8. `addPeer` calls, non-string `_addPeer` calls and re-adds with no round end reach the original with the same arguments and
   return its result; the same script with and without the wrapper gives the same queue, dials and return values when no
   fallback fails.
9. `limitReAddRounds` twice: one refusal counted per refused re-add. On a torrent not measured: `_addPeer` is unchanged.
10. Queue bound (AC-3 at unit level): 200 distinct addresses reported once each, every dial times out, all rounds run to the end:
    the queue is empty and `address records` is 0; with the wrapper removed the same script leaves addresses cycling in the queue.
11. The installed WebTorrent: read `node_modules/webtorrent/lib/torrent.js` and `lib/peer.js` as text and assert the three
    properties of the spec requirement "The round this rule ends is the one WebTorrent defines".

In `dial-queue-memory-clause.test.js`: the clause scenarios of `specs/worker-memory-line/spec.md`; `worker.js` appends
`describeQueueReAdds(...)` straight after `describeQueueDials(...)`; at both `client.add` sites `limitReAddRounds(<name>)` follows
`measureDialQueue(<name>, ...)`.

### 1.3 Run

`timeout <T> node --require ./test/no-torrent/support/refuse-torrent.cjs --test test/no-torrent/dial-queue-re-add-rounds.test.js test/no-torrent/dial-queue-measure.test.js test/no-torrent/dial-queue-memory-clause.test.js`,
`T` = the longest passing local run of these files plus its start, from the test writer's first run. The full suite only with the
owner's permission given in chat for that run. Mutation testing on the new and changed tests only (test writer).

## 2. Implementation (implementer)

- [ ] 1. `services/torrent/dial-queue.js`:
   1. Address record gains `roundEndedAt` (null). State gains `reAdds: { admitted: 0, refused: 0 }` and `limitingReAdds` (false).
   2. In `recordDial`, keep the push origin; in `settle`, for outcome `o` or `e`, when `origin === "r"` and `peer.retries === 0`
      at that moment, set `record.roundEndedAt = takenAt`; for `c`, set it to `null`. Look the record up again at the settle
      (`state.addresses.get(addr)`); if it was deleted meanwhile, do nothing.
   3. `export function limitReAddRounds(torrent)`: no-op when `states` has no state for it or `limitingReAdds` is set; else wrap
      the torrent's own `_addPeer` as D1 (refuse: `state.addresses.delete(addr)`, `refused += 1`, return `null`; pass: call the
      original, `admitted += 1` when a re-add returned a peer).
   4. `export function describeQueueReAdds(torrents)`: the clause of `specs/worker-memory-line/spec.md`.
   5. The file header and the JSDoc of `measureDialQueue` stop saying the module only reads: say that `limitReAddRounds` changes
      behaviour and cite `lib/torrent.js:2122-2150` and `lib/peer.js:59,231`.
- [ ] 2. `services/torrent/torrent-pool.js`: import `limitReAddRounds`; at both sites call `limitReAddRounds(<torrent>)` on the line after
   `measureDialQueue(<torrent>, ...)`, with a one-line comment pointing to meta#498 and this change.
- [ ] 3. `services/torrent/worker/worker.js`: append `describeQueueReAdds(pool.client?.torrents ?? [])` after `describeQueueDials(...)`.
- [ ] 4. `docs/logs.md`: the new clause, and that `address records` and the token `before` now count from the address's latest record
   (design D2).
- [ ] 5. `openspec/changes/dial-queue-age-measure/`: where its spec and design say a record lives for the life of the torrent or `before`
   counts every earlier dial, add that a refused re-add deletes the record (this change, D2). Search every repository for
   `address records` and `before` of the token and change each use.
- [ ] 6. A changeset `.changeset/<name>.md`, `"@torrent-tv/proxy": patch`, one plain sentence, for example
   `The torrent worker stops re-dialling an address that failed a whole retry round until a tracker, DHT or PEX reports it again, so the dial queue no longer grows during a pause.`
- [ ] 7. Checks: `bash scripts/check.sh guard`, `biome lint .`, `node scripts/check-tests-start-no-torrent.mjs`,
   `bash scripts/check.sh changeset-format`, the run of 1.3 and the other `test/no-torrent` files importing `dial-queue.js`,
   `torrent-pool.js` or `worker.js`, each under `timeout`.

## 3. Field run (coordinator; after the release path has put this version on the Home Assistant host)

1. Firefly S01E01 on the host, muted, played until the first minutes are in, paused 3 h 5 min, played. Keep the proxy log.
   The pause is read as in the AC-1 comment: last `verified piece` before the pause to the resume.
2. AC-2: split the tokens of the pause at the lower median of `age` (design D8 of `dial-queue-age-measure`, step 2); the older
   half's `c/(c+o+e)` is not below 0.0386. Give `n`, both halves and `se`.
3. AC-3: `queue N` of the last memory line of the pause is not above the highest `queue N` of the memory lines in its first 30 min.
   Give the series of `queue N` by hour beside the verdict.
4. The field line: `queue re-adds: admitted <A>, refused <F>` with `F` rising, and `address records` flat over the pause
   (AC-1: 146 to 587).
5. Risk 1 of the design: the median `numConns` of the pause against AC-1's 18, and, when a resume burst occurs, its
   `resume: connected count reached ... after <T>s` line.

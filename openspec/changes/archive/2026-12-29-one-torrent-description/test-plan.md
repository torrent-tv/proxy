# Test plan: one description of a torrent for all its peers

Issue torrent-tv/meta#588, criterion 9 (`AC9`). The scenarios are those of `specs/`.

## Scope and risk

| File | Tests | Depth |
|---|---|---|
| `worker/WebTorrentTailRepeatAdapter.js`, `shareDescription` | `torrent-description.test.js` | high: what a peer is answered with |
| `torrent-pool.js`, the two places a torrent is added | the same file, read as source | torrent startup: nothing is run |
| `worker/held-objects.js`, `worker/worker.js`, the clause | `held-objects.test.js`; `worker.js` read as source | low |

Out of scope: `ut_metadata`, `parse-torrent` and `webtorrent` themselves (not changed; `ut_metadata` and
`parse-torrent` run for real), and the source key of `design.md`.

## Names the tests use

- `shareDescription(torrent)`, exported by the adapter (`design.md`, section 1).
- `describeDescriptions(torrents)`, exported by `held-objects.js`, returns the clause; `worker.js` calls it with
  `pool.client?.torrents ?? []` inside `readExtra`.

## Level and command

Unit, `node:test`, in `test/no-torrent/`:

`node --require ./test/no-torrent/support/refuse-torrent.cjs --test test/no-torrent/torrent-description.test.js test/no-torrent/held-objects.test.js`

The files import the adapter, which loads `parse-torrent` and no torrent client. `ut_metadata` runs over a stand-in
wire, the torrent is an `EventEmitter`. The field check is criterion 9's release task (`tasks.md`, 4).

## Cases

| Case | Before the code |
|---|---|
| Two peers after the metadata; fetched before the torrent had it; completes after; given when ready; key `info` | fails: no `shareDescription` |
| Data message and `fetch()` on a complete wire | fails: no `shareDescription` |
| Both places in `torrent-pool.js` | fails: no call |
| Clause: shared, copy, two torrents, none, wire without the extension | fails: no `describeDescriptions` |
| `memory:` line carries the clause | fails: no import |
| Same messages for each piece and one past the last, plain and key `info` | passes before and after, no marker |
| Bytes that are not canonical; wire without the extension; extension without the completeness field | passes before and after, no marker |

Inputs of `shareDescription`: the torrent's `infoBuffer` (there, absent until learned), its `wires`, the events
`wire` and `metadata`, each wire's `ut_metadata` (absent, without the completeness field, incomplete, complete, equal
or different bytes). Not covered: a torrent that ends (the change does nothing then, `design.md`, section 3).

## Rules and exit

Every new test fails before the code exists, except those marked above as passing. No timers and no network. Exit:
`npm test`.

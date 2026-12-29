# Test plan: Matroska clusters on the edges of arrived pieces

Issue torrent-tv/meta#582, AC6. `todo` marks a test that fails until the change.

## Scope and risk

1. In scope: `searchForClusters` in `services/media/container/matroska-clusters.js`, reached through `walkHeldClusters`.
2. High risk, the cluster walk: a cluster not found, a line given twice, a search whose cost grows with the number of
   short stretches.
3. Out of scope: the check of a found position, the walk of a cluster's children, files with Cues.

## Level and runner

Unit, `node:test`, files built in the test, held ranges stated by the test. Nothing starts a torrent.

```sh
T=test/no-torrent
timeout 120 node --require ./$T/support/refuse-torrent.cjs --test $T/matroska-cluster-discovery.test.js
```

Exit: `npm test`.

## Cases

All in `test/no-torrent/matroska-cluster-discovery.test.js`. "Fails" is on `80dbdac7`.

| Test | Varied | Today |
|---|---|---|
| Bytes of a cluster's id before the downloaded run, the ones behind arriving first | 1, 2, 3 bytes; stated and unknown size | fails: "b" is not found |
| The largest read ends in the 3 bytes behind the unsearched stretch | 1, 2, 3 bytes of the id; read ending 0, 1, 2 bytes past the stretch | fails: "b" is not found |
| An unsearched stretch shorter than an id before a later cluster | 1, 2, 3 bytes; later cluster of stated and unknown size | fails: "d" is not found |
| A header cut by the end of a run | every cut behind the id; stated and unknown size | passes |
| The last 11 bytes of a run are not finished with where the stretch ends before the run does (bytes no longer held behind a known cluster) | | fails: finished up to the cluster |
| Pieces over 300 clusters with bytes between them | stated sizes, stated and unknown; ascending, descending, shuffled (seed 59100); pieces of 256, 64, 40, 16 bytes | fails at 256 bytes: 219, 298, 298 and 21, 299, 287 clusters of 300 |
| 250 and 4 000 short stretches: the bytes read grow less than 64 times | stretches of 1, 2, 3 bytes | passes: the search ends at the first one |
| The search reads no finished byte again (changed: the oracle reads 3 bytes past a stretch, goes on past a short one, and leaves the last 11 bytes of an open run) | seeds 58500 to 58699 | fails |
| A stretch where no whole id fits before the end of the file is left unsearched | 1, 2, 3 bytes | added after the change: passes |
| The bytes of a known cluster, read with the stretch before it, are not marked as searched | | added after the change: passes |

The oracle of "The search reads no finished byte again" also leaves the last 11 bytes of an open run unfinished where a
portion ends among them. It also covers a run that ends the file, where nothing is left unfinished.

The test of 250 and 4 000 stretches guards the change: a search that read to the end of the run for every stretch would
fail it.

# Test plan: a `.torrent` file answers who waits for a magnet link

Issue torrent-tv/meta#588, AC6. Unit and integration level. No torrent, client or worker is started: the pool's
`getTorrent` runs on a plain object over a stand-in client, and the adapter over a fake worker.

```
node --require ./test/no-torrent/support/refuse-torrent.cjs --test test/no-torrent/torrent-over-magnet.test.js \
  test/no-torrent/metadata-refusal.test.js test/no-torrent/added-magnet.test.js \
  test/no-torrent/source-registry.test.js test/no-torrent/source-handle-lifetime.test.js \
  test/no-torrent/dead-torrent-handle.test.js test/no-torrent/dials-against-limit.test.js \
  test/no-torrent/removed-peers-leave-queue.test.js test/no-torrent/dial-queue-memory-clause.test.js
```

Exit: `npm test`.

## Scope and risk

- In scope: the files of `design.md`, "Files".
- High risk: the order of events in `getTorrent`. Every row of the table of "Measurements" that concerns the pool has a
  test, and so has each way a torrent ends.
- The stand-in client is one helper, `helpers/torrent-client.js`. It copies from WebTorrent 2.8.5, with the lines named
  beside each part: an infohash known only after `add` returned, a duplicate refused after parsing, a file that is its
  own metadata, a destroyed torrent that leaves the client at once, an error given to the client only when nobody listens
  on the torrent.
- Everything the stand-ins wait for runs in microtasks. So one turn of the loop shows that a request is not answered; no
  test waits for a time. The `timeout` of a test is a backstop.
- `worker.js` cannot be loaded. The tests fix the form of its step as
  `addOrJoin(handles, { sourceKey, sourceType }, add)`: `handles` is the map of promises by source key, `add` asks the
  pool and gives its promise, and the promise in the map is returned.

## `todo`, each failing on `1d40d111`

| Test file | Cases | Fails today because |
| --- | --- | --- |
| `torrent-over-magnet` | requests for a link wait, then: a file; a file in the same turn, in either order; a file before the link is parsed; several files | none is answered |
| `torrent-over-magnet` | metadata of the link parsed while the file takes its place builds nothing | none is answered |
| `torrent-over-magnet` | the replacement is added with the options of a first add, `skipVerify` included; the replaced torrent is destroyed, counted, in no map, without demand, its wires unwatched | one torrent is added, not two |
| `torrent-over-magnet` | the file's torrent ends with an error, or is closed: all get the error; after an error the next request adds it again | one torrent is added, not two |
| `torrent-over-magnet` | the client throws at the file's add; `destroy` of the link's torrent throws | none is answered |
| `torrent-over-magnet` | the client throws at a first add: the next request adds again | the refused promise is kept and answers it |
| `torrent-over-magnet` | a link's torrent is closed without an error: the answer; no demand and no watched wire | not answered; the wire is watched |
| `torrent-over-magnet` | the uTP server fails: the link waits on; a link and a file asked for later get the file's torrent | the link is refused with that error |
| `torrent-over-magnet` | a torrent the client holds and the pool did not add: refused as a duplicate, for a link and a file | that torrent, without files, is the answer |
| `torrent-over-magnet` | no listener of the client is left | none is answered |
| `torrent-over-magnet` | the log line, once, and `added: files=1` after it | there is no line |
| `torrent-over-magnet` | adapter, `addOrJoin` and pool together: a link, then a file | `addOrJoin` does not exist |
| `added-magnet` | a file over each form of a link, added from its bytes | the client is given only the link |
| `source-handle-lifetime` | a link, two files, a link: two are sent; a file that cannot be sent; both refused; the source forgotten between | the file is not sent |
| `dead-torrent-handle` | `addOrJoin`: a file over a link, joins, refusals, a newer promise in the map | it does not exist |
| `source-registry` | a link after a file keeps the file and renews its time | the source is the link |
| `dials-against-limit`, `removed-peers-leave-queue`, `dial-queue-memory-clause` (3) | one `client.add` | there are two |

## Not `todo`, pass on `1d40d111`

- `torrent-over-magnet`: two files over nothing; a link while a file is added, and the error of that file; a link and a
  file after either torrent is ready; metadata that came before the file; a file of another infohash; a file that disagrees
  with its hashes; an error that destroys the client; no log line for a join; no unhandled rejection.
- `metadata-refusal`: a second request for a link that waits. `added-magnet`: each form of a link joins one that waits.
- `source-handle-lifetime`: after a file, a link and a file send nothing. `source-registry`: a file after a link.

## Added after the code

- `source-handle-lifetime`: after a file that could not be sent, the next file is sent again while the link still waits;
  every request gets the one handle of the source, and the joined ones are observed as joined.
- `torrent-over-magnet`: the seconds of the log line count from the add of the link's torrent, with one decimal; the
  file's torrent is on the idle clock once it is ready; an answered request listens to the torrent no more; the store of a
  traced torrent is traced, though it is made after the add.
- `source-registry`: a newer file takes the place of a registered file.
- `torrent-over-magnet`, through the worker's source jobs (`createSourceAddJobs(...).add`): a file over a waiting link
  answers both viewers with the file's torrent in one job; a second file and a later link add nothing more; a refused add
  of the file answers both and the next file is added again; the file is acquired under the observation of the link; an
  acquisition that throws for the file leaves the link to wait; a late failure keeps the newer resource.
- `torrent-over-magnet`: the file's torrent that takes a link's place gets each wrapper and listener of an added torrent.
- `source-handle-lifetime`: the link and the file are both sent as traced; the file's own opening ends as failed when it
  cannot be sent, under the resource of the link; the late end of a forgotten request leaves the newer one to be joined.

Mutation: each changed line of logic in `torrent-pool.js`, `handle-state.js`, `pool-adapter.js` and `source-registry.js`
was changed or removed, one at a time. The options of `client.add` and the trace
`W5` moved with it unchanged and were left out. Three changes in `onEnded` of `#startAdd` are equivalent: without either `off`,
or without `add.torrent = null`, a second call finds nothing left to forget and nobody to answer.

## Tests that go or change

- `duplicate-add` goes. Its cases are now, in order: the two tests after a torrent is ready and the first test of
  `torrent-over-magnet`, and the second request of `metadata-refusal`.
- `HoldingClient` of `added-magnet` goes, with its four tests; the tests of a link that waits take their place.
- `metadata-refusal`: the stand-ins moved to the helper. "A torrent added from its file is built from itself" no longer
  gives the file its metadata by hand: the stand-in does.
- `dial-queue-memory-clause` is not in the table of `design.md`, section 4: three of its tests count the `client.add`
  sites.

## Not covered

- `worker.js`, which cannot be loaded: that its source jobs ask the pool, that only a first add begins the trace `W1`, and
  that an add of a wait-traced source is traced. These changed places are left to the reader of the code.
- The order in which a tracker takes "stopped" and "started" (`design.md`, "What it costs").
- The whole path with a real torrent: on Home Assistant (`tasks.md`, 6).

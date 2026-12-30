# Design: a `.torrent` file answers who waits for a magnet link

Issue torrent-tv/meta#588, AC6. Code references are to commit `1d40d111`; paths
without a directory are under `services/torrent/`. Libraries: `webtorrent` 2.8.5
(`index.js`, `lib/`), `utp-native` (our fork). "Read" marks what was only read.

## Where the file stops today

The registry takes the file (`store/source-registry.js`), then its bytes meet
three maps, each by the key `torrent:<infohash>`, which a link and a file share:

1. `worker/pool-adapter.js:69`, main thread: a request that waits is joined. The
   file's bytes do not leave the main thread.
2. `worker/worker.js:348`, `ADD_SOURCE`: the same, on the torrent thread.
3. `torrent-pool.js:2180`, `getTorrent`: the same.

So in the first case of the fault the bytes never reach `getTorrent`, and a change
of the pool alone would change nothing.

## How the client comes to hold a torrent the pool does not know

`getTorrent` listens for one `error` of the client and ends its add with it
(`torrent-pool.js:2194`, `:2292`). The client has two kinds of errors (read):

- One that destroys the client, and with it every torrent (`index.js`, `_destroy`).
- One of its uTP server: `lib/conn-pool.js:45-49` turns uTP off, emits `error` and
  goes on. `utp-native/index.js:266` gives it when a read of the socket fails.

After the second kind every request that waits is refused, while its torrent stays
in the client. The next add of the same infohash is a duplicate; WebTorrent calls
back with the torrent it holds, without files, and the pool keeps that as the
answer for the source. Every other way out of the pool destroys the torrent, which
takes it out of the client at once (`lib/torrent.js:959`, `index.js:412-417`), and
the pool is the only caller of `client.add` (searched).

## Measurements

Node 24, this Mac, 2026-12-29. No torrent was started: the pool ran with a
stand-in client that copies WebTorrent's treatment of duplicates, errors and
metadata. "Before" is `1d40d111`, "after" a prototype of this design.

| Case | Before | After |
|---|---|---|
| Two requests for a link wait, a file comes | all three wait | all three get the file's torrent, 1 file |
| The file comes in the same turn as the link | both wait | both get the file's torrent |
| Two files at once, over nothing / over a link | 1 add / all wait | 1 add / 1 add after the link's |
| A link while a file is added | joins, 1 add | the same |
| The link's metadata came before the file | link's torrent, 1 add | the same |
| The link's metadata is parsed while it is replaced | link's torrent | file's torrent; the link's makes no store |
| The file's torrent ends with an error | all get the error | the same; the next request adds again |
| The client throws at the file's add | all wait | all get the error |
| A waiting torrent is closed without an error | waits | answered with an error |
| The uTP server fails, then link and file are asked for | error, then a torrent with 0 files for both | the link waits on, the file's torrent answers both |
| The worker's map: a link, then a file | not run: `worker.js` cannot be loaded | both get the file's torrent, the promise in the map is the first |
| Main thread: a link, two files, a link | 1 request to the worker | 2: the link and one file |
| Registry: link, file, link | keeps the link | keeps the file |

After the first case the link's torrent is destroyed and counted so, is in no map
of the pool, has no demand and no tail repeat, and the client holds one torrent.

## 1. Replace the torrent, not its metadata

Two ways were compared.

| | Close the link's torrent, add the file | Give the file's metadata to the link's torrent |
|---|---|---|
| WebTorrent calls | `destroy`, `add`: public | `_onMetadata`: private; there is no public one (read: `README.md`, the methods of `lib/torrent.js`) |
| Trackers of the file | asked | not asked: discovery runs with the link's trackers and does not start twice (`lib/torrent.js:381`). It would have to be closed by hand, with its timer (`:449`) |
| When it can be done | at any time | only once the link is parsed and the client listens |
| Peers the link has found | dropped, found again | kept |
| Trackers and peers named only in the link | dropped | trackers kept only without the restart above |

The first is chosen. It uses public calls, does not depend on how far the link has
come, and ends in the state of a film opened from its file alone. The second does
not help in the case of the fault, a link whose trackers do not answer, unless
discovery is rebuilt from private parts.

## 2. The pool

`#pending` holds, by key, one record per source that is not ready: the promise all
who wait share, the torrent it waits for now, and whether that comes from a file.

`getTorrent`, with a record there:

- a link joins;
- a file joins when the record is from a file, or when the link's torrent has
  `metadata`. From then on it needs only a check of its own store, not a peer;
- otherwise the file replaces: the record lets go of the link's torrent, that
  torrent is destroyed, the file is added under the same record.

All of this runs in one turn, so no request sees a state between. `destroy` takes
the torrent out of the client before it returns, so the file is no duplicate and
the add does not wait for the trackers of the link to close. A torrent without
metadata has no store (`lib/torrent.js:590`), so there is nothing on disk to
remove, and metadata that is still being parsed is dropped by the check of
`destroyed` in `wrapOnMetadata` and `_onMetadata`.

One private method adds a torrent for a record; the first add and the replacement
both use it, so there is one `client.add`. The torrent answers the record only
while the record waits for it:

- the callback of `add`: the torrent goes into `torrents`, the record is answered;
- `error`, or `close` without one: the demand and the tail repeat of the torrent
  are dropped, always. If the record still waits for this torrent it is removed
  and refused with the error, or with `The torrent was closed before it was ready.`

What the pool keeps per torrent and does not drop here is either set only when a
torrent is ready (`#idleTimers`, `#lastAccess`, the stall times, the swarm hold) or
weak (timing, announces, trace, dial queue). So progress and the forecast begin
anew with the file's torrent: its wait for a peer is counted from its own add.
Nobody can have stated demand on the link's torrent through the worker, because
the worker hands out only torrents that are ready.

An exception of `destroy` or `add` removes the record and refuses it.

The pool no longer listens for errors of the client in `getTorrent`. The error that
destroys the client closes each torrent, which answers its record; the other kind
ends nothing. The listener of the constructor still logs both.

So every torrent of the client is in `#pending` or `torrents`, and a duplicate no
longer arises. Were one to arise, its request is refused with WebTorrent's error
and the torrent held is not taken: a visible error, not a wait or an empty list.

Test: the first ten rows of the table; the state of the replaced torrent, its wire
listeners and its demand included; no listener left on the client after an answer.

## 3. The way to the pool

- `worker/worker.js`, `ADD_SOURCE`: with a promise already there for the key, a
  file is still given to the pool, and its request is answered with that first
  promise. The first promise stays in the map, because `knownTorrent` and
  `requireCurrentTorrent` compare it by identity. `worker.js` cannot be loaded in a
  test, so this step is a function `addOrJoin(handles, { sourceKey, sourceType }, add)`
  in `worker/handle-state.js`, where
  the other questions about these handles are. Its caller is `createSourceAddJobs`
  (`worker/source-add-jobs.js`), which owns the acquisition of a source for
  `ADD_SOURCE`; the file's add is given the diagnostics of the pending
  acquisition.
- `worker/pool-adapter.js`: with a request waiting, the first file is sent to the
  worker and noted as sent; later files and links join. If sending it fails, only
  the request that brought it is refused, and the next file is sent again.
- `store/source-registry.js`: a link does not take the place of a file of the same
  infohash; it only renews its time. Otherwise the next add, after the torrent was
  removed as idle, would wait for the swarm again.

Neither map decides whether the file is needed; only the pool does.

Test: the last three rows of the table; `addOrJoin` with a link and then a file, the
promise in the map unchanged, and an error that empties the map; a refused add
leaves no unhandled rejection in any of the three.

## 4. What goes

`duplicateAddDecision`, `DUPLICATE_ADD`, `onError` with both branches that replace,
and the second `client.add`. That one lacked `wrapOnMetadata`, the check that whole
files need no verification, and an answer to its error. Nothing else uses them
(searched).

Tests that change with it (the prototype was run with 18 test files that touch the
changed code: 216 of 224 tests passed; the 8 that failed are the ones below):

| Test | Becomes |
|---|---|
| `duplicate-add`, "a ready torrent is adopted" | a link and a file asked for after the torrent is ready get it, one add |
| `duplicate-add`, "an unready torrent is replaced" | the first row of the table |
| `duplicate-add`, "two magnets wait" | two links share one add and are answered when it is ready |
| `added-magnet`, 3 tests of a link over a torrent held without metadata | a magnet link, a `stream-magnet:` link and a bare infohash join a link that waits; nothing is destroyed or added |
| `added-magnet`, "a torrent file replaces a torrent held" | a file replaces the torrent of a link that waits |
| `metadata-refusal`, "a second add of a torrent the client already has" | a second request is answered with the first torrent, one add |
| `dials-against-limit`, `removed-peers-leave-queue` and 3 of `dial-queue-memory-clause`, "every client.add" | one `client.add`, not two |

The file `duplicate-add.test.js` goes; its cases need the stand-in of
`metadata-refusal`. `HoldingClient` of `added-magnet` goes too.

## 5. The log

`torrent-pool: [<hash>] a .torrent file came for a link without metadata after
<n>s: the link's torrent is closed and the file is added`. The line `added:
files=N` of today follows when it worked. `<n>` counts from the add of the link's
torrent, with one decimal.

Test: the line, once for a replacement and never for a join.

## What it costs

- The link's peers and the trackers that only the link names are lost. A film whose
  file names no live tracker, while the link does, then depends on the DHT, as when
  it is opened from the file alone.
- Trackers get "stopped" for the link's torrent and "started" for the file's close
  together, with one peer id. If a tracker takes them in the other order, it does
  not list this proxy until the next announce. The proxy still gets the tracker's
  peers from its own announce (read; not measured).

## Files

`torrent-pool.js` (also the comment of `#storeOptions` on two `client.add` sites),
`worker/pool-adapter.js`, `worker/worker.js`, `worker/source-add-jobs.js`,
`worker/handle-state.js`,
`store/source-registry.js`, `docs/browser-proxy-contract.md` (`POST /api/sources`:
a link and a file of one content), the tests of section 4 and
`source-handle-lifetime`, `source-registry`, `dead-torrent-handle`.

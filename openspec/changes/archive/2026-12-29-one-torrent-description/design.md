# Design: one description of a torrent for all its peers

Issue torrent-tv/meta#588, criterion 9. Code references are to commit `89318af7`.
Libraries: `webtorrent` 2.8.5 (`lib/torrent.js`, below "torrent.js"),
`ut_metadata` 4.0.3 (`index.js`), `parse-torrent` 11.0.24 (`index.js`),
`bencode` 4.0.1. "Read" marks what was only read in the code.

## Measurements

Node on this Mac, 2026-12-29. No torrent was started: `parse-torrent` parsed
built bytes, and the real `ut_metadata` ran over a stand-in for a wire. An info
dictionary of 1 400 066 bytes (70 000 hashes), 50 wires:

| | Today | `metadata = infoBuffer` | This design |
|---|---|---|---|
| Kept per wire | 1 400 066 bytes | 0 | 0 |
| Time per new wire | 0.72 ms | 0.44 ms | 0.52 ms |
| Same bytes for the peer | yes | yes | yes |
| Same, when the dictionary has a key `info` itself | yes | **no** | yes |

The times are of one run and only show that none of the three is slow.

## What the names mean

| Name | What it is | Written | Read |
|---|---|---|---|
| `torrent.infoBuffer` | the encoded info dictionary; the infohash is the hash of these bytes | `parse-torrent` `:139`, `:144`; put on the torrent by `Object.assign`, torrent.js:361 | by nobody in WebTorrent |
| `torrent.torrentFile` | a whole `.torrent` file made anew: the dictionary, trackers, web seeds | torrent.js:364 | torrent.js:258, 575 |
| `torrent.metadata` | what is handed to `ut_metadata`, and the sign that the torrent has metadata; WebTorrent puts `torrentFile` there | torrent.js:575 | content: torrent.js:941, 1337; sign: 519, 556, 1343 |
| `wire.ut_metadata.metadata` | the info dictionary, the bytes a peer is answered with (BEP 9) | `ut_metadata` `:134`, `:188`, `:206` | `ut_metadata` `:140`, `:180` |

So `infoBuffer` and `wire.ut_metadata.metadata` are the same fact and the same
bytes. `torrentFile` is another one: it holds the dictionary and more.
`ut_metadata` takes a whole file or a dictionary (`:119-125`); from a whole file it
decodes the dictionary and encodes it again. That is the copy of each wire.

## The owner

The torrent owns its description, and it is already there: `torrent.infoBuffer`.
The object is addressed by the infohash, is born and dies with the torrent, and
the bytes have the same life ("The seven components",
`docs/component-architecture.md`). A wire must refer to it, not keep it.

No new owner in the proxy: a store of descriptions beside the torrent would be one
more copy. Nothing leaves the torrent component, no port and no import rule
changes. Only `services/torrent/worker/WebTorrentTailRepeatAdapter.js` may read or
change private WebTorrent state (`AGENTS.md`, "WebTorrent internals have one
owner"), so the change is there, beside `wrapOnMetadata` and
`installWireRequestTiming`, which change the torrent and a wire the same way. The
pool installs it, as it installs those.

## 1. A wire refers to the torrent's description

One rule: a wire that holds the complete description holds the torrent's.

`shareDescription(torrent)` in the adapter, called for each torrent that
`client.add` returns, beside the other wrappers and before any peer is added
(`torrent-pool.js:2275` and `:2354`):

```js
/** Point a wire that holds the complete description at the torrent's own bytes. */
function referToDescription(torrent, wire) {
  const held = wire.ut_metadata;
  const description = torrent.infoBuffer;
  if (!held?._metadataComplete || !description || held.metadata === description) return;
  if (Buffer.compare(held.metadata, description) === 0) held.metadata = description;
}

export function shareDescription(torrent) {
  torrent.on("wire", (wire) => {
    referToDescription(torrent, wire);
    wire.ut_metadata?.on("metadata", () => referToDescription(torrent, wire));
  });
  torrent.on("metadata", () => {
    for (const wire of torrent.wires) referToDescription(torrent, wire);
  });
}
```

The three moments are all there are (read):

| The wire | Completes | Seen by |
|---|---|---|
| connected after the metadata, or to a torrent added from a `.torrent` file | in its constructor (torrent.js:1337), before `wire` is emitted (`:1385`) | `wire` |
| fetched the description itself before the torrent had it | before the torrent's `metadata` event | the torrent's `metadata` |
| fetched it later, or was given it when the torrent became ready (torrent.js:941) | after | the wire's `metadata`, emitted after the bytes are set (`ut_metadata` `:134-139`) |

The bytes are compared, so a peer is answered with what it was answered with
before, whatever the file is. They differ when the metadata of a magnet was not
encoded in the one canonical way: `parse-torrent` encodes it anew, and
`infoBuffer` is then not what the peer sent (read). Such a wire keeps its bytes,
as today. The comparison reads each byte once per wire.

A changed version of a library in which these fields are missing leaves the copies
and breaks nothing. The file header of the adapter names `ut_metadata` 4.0.3 with
the other pinned versions.

Test, with the real `ut_metadata` over stand-in wires and an `EventEmitter` in the
place of the torrent, no client: two wires after the metadata, and the second adds
no copy (both `metadata` are `torrent.infoBuffer`); a wire that fetched the
description before the torrent had it, one that completes after, one given it when
the torrent is ready; the message a peer gets for each piece number equals the one
of an unchanged `ut_metadata`, also for a dictionary with a key `info`; bytes that
are not canonical stay; a wire without the extension.

## 2. Nothing writes into the shared bytes

Read:

- `ut_metadata` writes only in `_onData` (`:184-191`), and only while it fetches.
  Completing stops the fetch (`:132`), and `fetch()` returns for a complete wire
  (`:97-104`). `_requestPieces` makes a new buffer (`:206`), never clears the old.
- A piece is answered from `metadata.slice()` (`:180`). `infoBuffer` is a
  `Uint8Array` (`uint8-util` `concat`), whose `slice` copies, so what the wire
  encrypts or sends is not the shared memory.
- Nothing in WebTorrent reads or writes `torrent.infoBuffer`.

Test: a complete wire is sent a data message and `fetch()`; the description stays
the same.

## 3. A `.torrent`, a magnet, a torrent that ends

- `.torrent` file: `infoBuffer` is there before the torrent has an infohash
  (torrent.js:361), so every wire refers to it from its first moment.
- Magnet: a wire that fetches needs a buffer of its own for what arrives. It is let
  go when the wire completes or the torrent's description is given to it. When a
  magnet becomes ready WebTorrent still encodes one copy for each wire connected by
  then and lets it go at once, as today.
- The hash check of `ut_metadata` (`:128`) is made before the bytes are replaced by
  equal ones, so it holds for them too. In the constructor it is not made, as today:
  the wire has no infohash yet.
- A torrent that ends destroys its wires. The torrent object keeps `infoBuffer`, as
  today; a wire not collected yet no longer keeps a copy besides.

## 4. The log

The `memory:` line of the worker gets the clause `descriptions: held by N wire(s),
C with a copy of their own`, counted over the live torrents by the same test of
identity. `C` stays 0 but for a wire that completed before its torrent's metadata
and bytes that are not canonical. The count is read through a function of the
adapter; the clause is made in `held-objects.js`, as the others are.

Test: the clause for no torrent, for shared wires and for a wire with its own copy.

## What was considered

- `torrent.metadata = torrent.infoBuffer` when the metadata arrives. The meaning is
  right by BEP 9, and `ut_metadata` accepts it, but it is not enough: (a) a wire
  that fetched the description itself keeps its copy; (b) for a dictionary that has
  a key `info`, `ut_metadata` takes the inner value for the dictionary, and peers
  would get wrong bytes (measured); (c) set after `_onMetadata` returns, it can be
  later than `_onStore`, which gives the old value to the wires already there. With
  a repair of each it is as long as this design and also changes what WebTorrent put
  in its own field. Its gain is that a magnet with many wires encodes no copies at
  the moment it is ready.
- A change of `ut_metadata` upstream, which would take the dictionary without
  encoding it: not needed for this.
- Dropping `torrent.torrentFile`: one per torrent, not one per peer, and another
  fact. It stays.

## Not the same fault: the source key

`getTorrent` parses the whole source to find its key: on the main thread
(`worker/pool-adapter.js:61`), again in the worker (`torrent-pool.js:2168`, though
the command carries `sourceKey`), and in `routes/api/subtitles/get.js:69`. The
registry has derived it already (`store/source-registry.js:42`) and does not keep it
in the record. 14.7 ms for each parse of 1.4 MB (measured), nothing kept. It is the
same kind of fault, a derived fact computed again by one who does not own it, but
another fact, another owner and other components. It is a change and a commit of its
own.

## Files

`services/torrent/worker/WebTorrentTailRepeatAdapter.js` (about 25 lines with
comments), `torrent-pool.js` (two calls and the import), `worker/held-objects.js` and
`worker/worker.js` (the clause), `docs/layout.md` (the adapter's duty),
`docs/logs.md` (the clause).

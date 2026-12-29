# Design: the files beside a video are found when that video is asked about

Issue torrent-tv/meta#588. Code references are to commit `58b3e270`; paths without a directory are under
`services/torrent/`. A "sidecar" is an audio, subtitle or image file; a "pair" is a sidecar and a video it belongs
to. "Read" marks what was only read in the code.

## Who needs the pairs

`TorrentContents` lives on the main thread; the torrent thread never makes one (read: `contentsOf` is called only
in `server.js` and the files route). It is built once per torrent, and again when a media report changes whether a
file is a video or when a release group is named (`Contents.js:162-182`).

| Reader | Asks about |
|---|---|
| `playback-planner.js:392`, `:441`, `:675`, through `server.js:695` | one video |
| `server.js:615`, preparation, for each file a viewer has chosen, at each pass | one video, numbers only |
| `server.js:809`, a chosen subtitle file | one video, numbers only |
| `server.js:609`, `:616` | the videos and their episodes, no pair |
| `routes/api/sources/files/get.js:85-93` | every video, numbers only |
| `#rebuild`, for `leftovers` and `itemOf` | every video; no code outside the tests reads the two |

The page (`server` repository, `origin/main`, 2026-12-29) reads the pairs of the files route only in
`mediaFilesFrom` (`public/domain/torrent-parser.js:119`). It joins the lists of all videos, then adds every file of
kind `audio` or `subtitle` from `files`, so the result is the same without the lists. Of its result, `audio` goes only
into the debug state, and of `subtitles` the player reads only whether it is empty (`SubtitlePlayback.js:883`). `images` is never read. The
subtitle files the page offers come from the plan (`sidecarSubtitles`).

## Measurements

Node 24.23.0, this Mac, 2026-12-29. Prototypes outside the repository; each memory figure is of a process of its
own. "Kept" is the heap after a collection, "highest" the growth of the resident memory while it is built.

574 real torrents, read as data: 4123 videos, 1355 pairs. No sidecar belongs to two videos. The most in one
torrent: 10 786 files, 265 videos, 196 pairs; beside one video: 6 sidecars; in one name: 6 groups in brackets, 1 of
them like a hash.

| | Today | Pairs as numbers | This design |
|---|---|---|---|
| Kept for each pair | 177 bytes | 9 to 10 bytes | 0 |
| Kept for each file | not told apart from the pairs | as this design | about 300 bytes |
| Highest for each hash-like group in a name | 96 to 205 bytes | as today | 0 beyond the one name being read |
| Pairs in the answer of the files route | about 5 bytes each | the same | 0 |
| One question, the real torrent where it is slowest (447 files) | kept, no time | not measured | 0.09 ms; the median torrent 0.001 ms |
| Lines | | not written | about 230 fewer |

Compared with today's code, the prototype of this design gave deeply equal `sidecarsOf`, `items` (without the three
lists), `files()` and `shape` on the 574 torrents and on 40 000 generated ones (32 776 pairs, every rule).

## The design

Principle: a pair is a function of two names. It is derived when asked, by the one owner of the file list, and not
kept beside what it is derived from.

### 1. `files.js`: one video at a time

`pairNames`, `matchSidecarsOfVideos`, `byLowerName` and `addTo` go. The rules stay in one place:

```js
/** What the rules read of a video's name, made once for one question. */
function readPairedName(name) {
  const base = baseNameOf(name);
  const lower = base.toLowerCase();
  return { base, lower, lowerWhole: name.toLowerCase(), hashes: hashTokensOf(lower) };
}

function pairsWith(video, sidecarName, isImage) {
  if (video.base.length === 0) return false;
  const base = baseNameOf(sidecarName);
  const lower = base.toLowerCase();
  if (lower === video.lower) return true;
  if (video.hashes.size > 0 && bracketTokensOf(lower).some((token) => video.hashes.has(token))) return true;
  return isImage ? lower === video.lowerWhole : nameFollows(base, video.base);
}
```

- `namesPair(sidecarName, videoName)` stays exported: `pairsWith(readPairedName(videoName), sidecarName, false)`. Its
  comment, and the text on images that is now at `pairNames`, stay with the rules.
- `nameFollows` (`naming.js:326`) is used as it is. It tests the boundary before it lowercases the video's name, so
  the work for a sidecar is within the length of the sidecar's own name. `nameBreaksAt` is then used in `naming.js`
  only and is no longer exported.
- `matchSidecarFiles({ files, videoIndex, torrentName, videoCount })` keeps its signature and its answer. It returns
  three empty lists for an index that names no file. Otherwise it reads the video's name once (`readPairedName`,
  `readVideoName`) and walks `files` once in their order. A file with no sidecar extension and the video itself are
  passed over. A file is taken when `videoCount` is 1 and it is no image, or when `pairsWith` holds, and is described
  at once by `describeSidecar`. The lists are in file order without a sort. A length that is no finite number is 0.

### 2. `Contents.js`: the answers of the chosen videos

- `#rebuild` makes `#described`, `#videoCount` and `#items`. An item is `{ fileIndex, name, folders, relativePath,
  length, episode }`; `audio`, `subtitles` and `images` leave `TorrentItem`.
- `leftovers`, `itemOf`, `#leftovers`, `#itemByFile` and the type `TorrentLeftover` go.
- `sidecarsOf(fileIndex)` returns three empty lists unless the file is a video that is not excluded
  (`#described[fileIndex]`). Otherwise it returns the answer of `matchSidecarFiles`, with this object's files, name
  and video count.
- `#answers`, a map from a video's index to its answer, keeps those of the videos that viewers have chosen, and the last
  one. Preparation asks about each chosen video at each pass, a pass follows every report of a viewer, and a question reads
  every name of the torrent: with one answer kept, two viewers on two videos would have every name read again at each pass.
  `keepFor(fileIndices)` states the chosen ones (a set, `#chosen`). A new answer drops those of videos that are not chosen
  and then joins the map. `#rebuild` empties the map, and nothing else can change an answer: the file list is fixed, and
  the video count and the exclusions are set only there.
- What is kept follows the videos that were chosen at one time, and one more. For their sound and subtitles preparation
  holds an object for each pair already (`SourcePreparation.js`, `#work`); an answer holds the images too. An answer
  stays after its viewers leave, until a new answer comes, the list changes or the source is forgotten: `#chosen` is
  what the last pass stated, and no pass follows for a source that nobody watches.
- The comments on `items`, `sidecarsOf` and the file header say what is kept now.

### 3. Who says which videos are chosen

`SourcePreparation` has the list at each pass (`selected`). It hands it on as the third argument of its port:
`relatedFilesFor(sourceKey, ownerFileIndex, selected)`, each video once. In `server.js` the port calls `contents.keepFor(selected)`
before `contents.sidecarsOf(fileIndex)`.

### 4. The files route

`items` becomes `contents.items.map(({ fileIndex, episode }) => ({ fileIndex, episode }))`. The rest of the answer
stays. In `docs/browser-proxy-contract.md`, line 14, `items` "omits samples and release-group promos, names each
video by its index and carries filename-derived `episode` metadata"; what belongs to a video is in its playback plan.
In `playback-planner.js` only the comment of its `sidecarsOf` changes:
it said that the grouping is worked out once and kept.

### 5. The page, a commit of its own in `server`

`mediaFilesFrom` stops reading `item.audio` and `item.subtitles`, its comment says that the kinds of `files` give the
two lists, and the two tests of `test/playlist-order.test.js` that hand it such lists hand it none. The page works
with either answer (`item.audio ?? []`), so the two repositories may release in any order.

## What was considered

- Pairs kept as numbers and described when asked. It keeps today's walk over all names and the answer's shape. What
  is kept is about 18 times less and still grows with videos times files, and so does the answer of the route.
- Videos and sidecars grouped by what they share (one name, one hash). Memory follows the text, but the index of
  hashes costs today's 96 to 205 bytes for each group, the rule of a continued name needs an order of its own, and
  the language read from a sidecar still depends on the video. It is the most code, for sharing that no real torrent
  has.

## What a viewer notices

Nothing: the same soundtracks, subtitles and images beside each video.

One difference exists on paper. A file with a subtitle extension that a completed read reported to have a picture is
of kind `video`, so the page no longer counts it among the subtitle files. It matters only when the torrent has no
other subtitle file.

## What must not change, and where it is held

| Behaviour | Test file under `test/no-torrent/` |
|---|---|
| Which names pair, each rule and its edge cases | `torrent-files.test.js`, `torrent-naming.test.js` |
| The files beside each video, compared with the old rule on generated torrents | `torrent-contents.test.js` |
| What is said about each sidecar | `sidecar-naming.test.js`, `torrent-files.test.js` |
| Order, kinds, exclusions, reports, `shape`, episodes | `torrent-contents.test.js`, `episode-naming.test.js` |
| The rest of the route's answer | `source-files-route.test.js` |
| Time linear in the file list | `torrent-contents.test.js`, `torrent-files.test.js` |

## Tests

All are unit tests of pure modules; none starts a torrent. One file:
`node --require ./test/no-torrent/support/refuse-torrent.cjs --test test/no-torrent/<name>.test.js`.

### New

1. `torrent-contents.test.js`, "a file that belongs to every video is not kept for each of them". A child process, as
   in "matching long names keeps no object for each of their characters", builds 1000 videos and 1000 subtitle files
   of one base name, each in a folder of its own, makes a `TorrentContents` and asks `sidecarsOf(0)`. The answer
   holds 1000 subtitle files. The growth of `maxRSS` is below `OBJECT_BYTES` (32, the smallest object that points to
   another) for each pair: 30.5 MiB. Measured three times: today 259 MiB, the prototype 9 to 10.
2. The same file, "the groups of every name are not kept". 100 files, every second one a video and the others
   subtitle files, each name with 10 000 different hash-like groups; `sidecarsOf(0)` is empty. The growth is below
   `OBJECT_BYTES` for each group. Measured three times: today 194 to 195 MiB, the prototype 6 to 8.
3. The same file, "the last question is answered from what was found". `sidecarsOf(0)` twice gives the same object;
   after a question about another video it gives an equal one. After `noteVideo` turned the only other video into no
   video, the video takes every track; after `noteReleaseGroup` excluded the video itself, its lists are empty. Each
   of the two is asked before and after.
4. `source-files-route.test.js`, "the answer names each video once, whatever belongs to it". Each item has exactly the
   keys `fileIndex` and `episode`. For videos and subtitle files of one base name, `JSON.stringify(items).length` with
   20 subtitle files equals the one with 1.

Tests 1, 2 and 4 fail on today's code. Test 3 passes there but for the equal object after another question, which
is allowed to be the same; it guards the kept answer and fails when `#rebuild` does not clear it.

5. `torrent-contents.test.js`, "the answers of the chosen videos are kept". After `keepFor([0, 1])`, questions about 0, 1, 2 and
   again 0 and 1: the last two give the objects of the first. After `keepFor([1])` and a question about a fourth video, video 0 is
   found again (an equal object, not the same) and 1 is the same. After a report that classifies a file anew, neither is the same.
6. The test file of `SourcePreparation`: with viewers on two videos and one more on the first, each call of the port gets
   both indices, each once; after a viewer leaves the second, only the first.
7. The wiring in `server.js`, in the way the present tests of `test/no-torrent/` check a port there: `keepFor` is called with what the
   port was handed, before `sidecarsOf`.

### Changed, because the shape they read changes

- `torrent-contents.test.js`: tests that read `item.audio`, `item.subtitles` or `item.images` ask
  `contents.sidecarsOf(item.fileIndex)`. The comparison on generated torrents compares `items` by `fileIndex` and
  `sidecarsOf` for every index of the list, one below and one past it: the old rule for a video, empty lists for any
  other file. Its parts on `itemOf` and `leftovers` go; the counters of the rules stay.
- The same file: "a file is answered for by the item it belongs to" goes. "what belongs to no picture is listed as
  such" becomes: a file that no rule gives to a video is in no answer of `sidecarsOf` and is in `files()`. The
  other assertions on `leftovers` and `itemOf` go.
- The same file: "a report that confirms what a file is matches nothing again" compares `items` and the answer of
  `sidecarsOf` by identity.
- The same file: each time test of `MANY_FILES` builds the contents and asks about its first video, so that the
  matching is what is timed. "matching long names" asks about each video.
- `source-files-route.test.js`: "each picture is named with what belongs to it, by index" expects
  `{ fileIndex, episode }`.
- `torrent-files.test.js`: nothing.

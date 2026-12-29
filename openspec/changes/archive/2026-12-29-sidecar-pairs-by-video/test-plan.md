# Test plan: the files beside a video are found when that video is asked about

Issue torrent-tv/meta#588, AC 8. Design: `design.md`.

## 1. Scope and risk

| Under test | Test files under `test/no-torrent/` |
|---|---|
| `services/torrent/Contents.js` | `torrent-contents.test.js` |
| `routes/api/sources/files/get.js` | `source-files-route.test.js` |
| `services/viewer/SourcePreparation.js`, its port in `server.js` | `source-preparation.test.js` |
| `services/torrent/files.js` | `torrent-files.test.js` (one name), `torrent-contents.test.js` |

Risk. High: a sidecar file beside the wrong video, or missing beside its own; an answer kept after a report has
changed the list. Low: the shape of `items`, which the page reads only for what `files` also states.

## 2. Levels and command

Unit: `TorrentContents` and `matchSidecarFiles` with plain file lists. Integration: the files route with a faked pool.
Memory: a child process of its own, with the same guard against torrent packages. Nothing starts a torrent.

```
node --require ./test/no-torrent/support/refuse-torrent.cjs --test test/no-torrent/<name>.test.js
```

## 3. New cases

Tests marked `todo` fail today.

| Test | What it holds | Today |
|---|---|---|
| a file that belongs to every video is not kept for each of them | 1000 videos, 1000 subtitle files of one name: all are beside the first video, added memory under 32 bytes for each pair | adds 259 MiB, limit 30.5 MiB |
| the groups of every name are not kept | 100 files of 10 000 hash-like groups each: added memory under 32 bytes for each group | adds 202 MiB, limit 30.5 MiB |
| the last question is answered from what was found | the same object for the same question; the answer follows `noteVideo` and `noteReleaseGroup` | a new object at each question |
| the answer names each video once, whatever belongs to it | each item of the route holds `fileIndex` and `episode` only, and its length does not grow with subtitle files | the three lists are there |
| the answers of the chosen videos are kept | the objects of chosen videos survive other questions; one no longer chosen is found again after a new answer; a report drops all | `keepFor` does not exist |
| each question about a chosen video says which videos are chosen | the third argument of the port holds each chosen video once | no third argument |
| the proxy states the chosen videos before it asks what is beside one | `keepFor` with what the port was handed, before `sidecarsOf`, read from `server.js` | the port takes two arguments |

In the third test the first assertion fails today, so the ones after it are not reached there.

## 4. Changed cases, and the assertions that leave

"Each picture is named with what belongs to it, by index" is now "each picture is named by its index, with its
episode" (`todo`). Every test that read `item.audio`, `item.subtitles` or `item.images` asks
`sidecarsOf(item.fileIndex)`; the time tests and the long-names test ask that question too, so the matching is what
they measure.

| Assertion that left | Where its behaviour is held now, or why it is none |
|---|---|
| `itemOf(1) === null` after a report of no picture | `sidecarsOf(0)` is empty: the file is beside no video |
| "a file is answered for by the item it belongs to" (the whole test) | no code asks which item holds a file; which files are beside which video is held by the generated comparison |
| `beside.audio` and `beside.subtitles` equal to the item's lists | the lists are gone; the indices beside episode 1 are stated |
| `leftovers` empty for the film with one dub | the dub is beside the one video, and `items` has one entry |
| the list of `leftovers`, and the count that adds up to the file list | "a file no rule gives to a video is beside none, and is still listed": `sidecarsOf` of every index is empty, `files()` holds all three |
| `leftovers` empty and `itemOf(0) === null` without metadata | `files()` and `sidecarsOf(0)` are empty |
| `itemOf` and `leftovers` of the generated comparison | `sidecarsOf` is compared with the old rule for every index of the list, one below and one past it |
| `leftovers` kept by identity after a confirming report | `items` and the three lists of `sidecarsOf(0)` are the same objects. The lists are compared, not the answer around them: today that is a new object at each question, and the test of the last question holds that it is not |
| `leftovers` unchanged by confirming reports | `sidecarsOf` of every index is unchanged |
| `leftovers` `[2, 5, 4]` when the second video stops being one | the lists beside the first video are stated, and those of files 2 and 4 are empty |
| route: every entry of `item.audio` is a number | items hold no list |

In `torrent-files.test.js` only one name changes: "a video with no name pairs with a sidecar with no name" is now
"a video with no name does not pair with a sidecar with no name", which is what it asserts.

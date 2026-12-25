# Test plan: match sidecar files once

Issue torrent-tv/meta#582. The change answers for AC1 and AC2 where they concern
matching files to videos.

## 1. Scope and risk

Files in scope and the test files under `test/no-torrent/` that cover them:

| File | Tests |
|---|---|
| `services/torrent/Contents.js` | `torrent-contents.test.js` |
| `services/torrent/files.js` | `torrent-files.test.js`, and through the items `torrent-contents.test.js` |
| `services/torrent/naming.js` | `torrent-naming.test.js`, `sidecar-naming.test.js`; how often it reads a video's name, `torrent-files.test.js` |

Out of scope: `episode-naming.js`, which the design leaves as it is, and
`SourcePreparation`, which only reports to `noteVideo`.

Risk: a file matched to another video puts the sound of one episode over the
picture of another (high: a comparison with the old rule and named edge cases).
Work that grows with the square of the file list holds every viewer (high: a
time test for each rule). A report that is not recorded, or that changes a
classification and matches nothing, leaves wrong items (high: named cases and
reports in the comparison).

## 2. Level and command

Unit tests at the exports of pure modules; nothing starts a torrent. One file:

```
node --require ./test/no-torrent/support/refuse-torrent.cjs --test test/no-torrent/<name>.test.js
```

## 3. Cases

### AC1: time (`todo: 'AC1'`)

`helpers/linear-text.js` measures, as its file describes, at `n` and `16n` and
requires a ratio below 64.

| Test | Input | `n` |
|---|---|---|
| files with the video's name | `n` videos, `n` `.srt` | 125 |
| files that continue the video's name | `n` videos, `n` `.rus.srt` | 125 |
| files with the video's hash | `n` videos, `n` `.srt` with other names | 125 |
| images with the video's whole name | `n` videos, `n` `.mkv.jpg` | 125 |
| files that begin with the name of every video and continue none | `n` videos of one name in `n` folders, `n` `.srt`; the answer is empty | 125 |
| one video with a long name (section 2) | a name of `400n` characters, `n` `.srt` | 500 |
| each video confirmed by a report (section 3) | `n` videos, `n` reports | 16 |
| files that share a hash a video's name repeats | one video whose name repeats a hash `n` times, `n` `.srt` with it | 500 |

The sizes are bounded by the code of today: at `n` = 500 the first test would
match 8000 videos, 16 times the work of 2000, which take 1.9 s for one call. The
helper therefore repeats the call until a run at `n` lasts 2 ms. With a temporary
linear version, kept outside the repository, the least time at `n` was 2.0 to
2.7 ms: 4 calls of about 0.5 ms each, and 64 calls of 0.04 ms in the test of the
reports. The ratios were 16 to 20.

A report that confirms what a file is matches nothing again: `items` and
`leftovers` stay the same objects for a video, a sidecar, an excluded example
clip and a file of no kind.

### AC2: the same result

No marker: the code of today passes.

| Test | Cases |
|---|---|
| every video holds the files it held when each video was matched on its own | the comparison below |
| a name continues the video's only at a delimiter | every UTF-16 code unit after the video's name |
| where the video's name ends is counted in the names as they are written | `İ` and `i̇` in the video, in the file and in both; shorter than, as long as and longer than the video's name; `Σ` at the end of a word, before a space, before a full stop |
| a report that confirms what a file is | returns `true`, ends `provisional` for that file alone, changes no list; `false` for the same report again; kept by a later match |
| a report that changes what a file is | matches again after a confirming one; two videos become one, which takes every track, and two again |
| a report about no file, or that states nothing | returns `false`, changes nothing |
| a video with no name pairs with nothing | `.rus.srt` beside a video whose name is empty; `nameFollows` with an empty video name |
| a name that only holds the video's name further on does not continue it | `b.a.srt` beside `a.mkv` |
| a file with no path is read by its name, and a length it does not state is 0 | two videos and a subtitle file with names only |
| a track with a title and a team | the title is its releaser, the team is kept |
| a group is no team only when the whole of it is a generic track title | four titles in any case, two teams that begin or end with one |

The comparison generates 20,000 torrents of up to 12 files from a seeded list of
paths and holds a copy of the old rule. Reports, among them ones that turn a
sidecar into a video and a video into a file of no kind, are made on the built
object. It compares `items` with their lists in order, `leftovers`, `itemOf`,
`videoCount`, `kind` and `provisional`, and `matchSidecarFiles` for every index,
one below and one past the list, with a `videoCount` of 0, 1 and 2. It fails
unless every rule was reached. Times each was reached:

| Reached | Times |
|---|---|
| no video, one, two, more | 8665, 6181, 3345, 1809 |
| index that names no file | 40113 |
| a file of several videos | 1082 |
| the same file read differently beside each video | 290 |
| a file reported as a video, beside another video | 780 |
| track: the only video | 19169 |
| track: equal name, shared hash | 1563, 3902 |
| track: as long as the video's name, not equal | 91 |
| track: `.`, `_`, `-`, space, no-break space, `(`, `[` | 2125, 222, 201, 426, 222, 225, 203 |
| image: equal name, shared hash, whole name | 785, 2187, 97 |

What a file's own name says is compared through `sidecarNaming` called with
`videoName`, the signature the design keeps; its answers are pinned by the
tests of `naming.js`.

### Memory

No marker. An index with an entry for each character of the names is linear in
time and holds far more than today's code, so a child process measures the peak
resident memory (`maxRSS`) that matching adds for 100 videos and 100 files with
names of 10,000 characters. It must stay below 32 bytes a character, 61 MiB: the
smallest object that points to another one. Today's code adds 14 to 15 MiB;
together with a tree of one map per character, 449 MiB. Long names stand for
many files, which today's code would match for seconds.

### Not tested

- Every file belonging to every video: the answer itself holds videos times
  files (design, "Not changed").
- The time of a report that changes a classification: one match, whose time is
  tested.
- The time of a loop that only visits each video of one name and does nothing
  else: at 2000 videos it stays below the ratio. One that compares the names is
  found.

## 4. Failures before the code

Command: the one of part 2 over the two changed files, on the code of `a0c68db7`
(8 `todo` tests, all failing):

| Test | Failure |
|---|---|
| files with the video's name | 236 times as long, 8.0 and 1896 ms |
| files that continue the video's name | 267, 7.4 and 1984 ms |
| files with the video's hash | 245, 10.8 and 2642 ms |
| images with the video's whole name | 238, 7.9 and 1877 ms |
| files that begin with the name of every video | 249, 8.2 and 2049 ms |
| one video with a long name | 209, 4.5 and 942 ms |
| each video confirmed by a report | 2275, 2.4 and 5375 ms for 2 calls |
| a confirming report matches nothing again | `items` is another object after the first report |

Exit: `npm test`.

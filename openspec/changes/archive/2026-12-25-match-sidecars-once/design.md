# Design: match sidecar files once

Issue torrent-tv/meta#582. Code references are to commit `2a9c2e02`; paths without a directory are under `services/torrent/`.

## Measurements

Node 24.23.0, this Mac, 2026-12-25, pure modules of `2a9c2e02` or copies of the
loop, milliseconds. "Issue" marks the numbers of the issue's table. "Prototype"
is the replacement written outside the repository and run on the same input.

## The time test

One test per place. It builds the input at size `n` and `16n`, runs each several
times, takes the least time of each, and requires the ratio to be below 64 (the
geometric mean of 16, linear, and 256, quadratic). `n` is large enough that the
least time at `n` is well above the clock's resolution, and small enough that
`2a9c2e02` finishes `16n` within the run's limit. Where a cost is a product of
two counts, both counts scale with `n`; each section names them. Tests import
pure modules only, never a module that starts a torrent.

## 1. Sidecar files matched to videos

`TorrentContents.#rebuild` (`Contents.js:178`) calls
`matchSidecarFiles` (`files.js:380`) once per video; each call
reads every file. Issue: 500, 1000, 2000 videos with as many `.srt`: 111, 374,
1488.

Result to keep, per video that is not excluded:

- candidates are the files with an audio, subtitle or image extension, the video
  itself left out (a file a media report turned into a video stays a candidate
  for the other videos);
- audio and subtitles: all of them when `videoCount` is 1; otherwise those whose
  lowercased base name equals the video's (both non-empty), or shares a hash
  token with it, or follows it (`nameFollows`, `naming.js:310`: the lowercased
  video base is a prefix, and the original sidecar base is as long as the
  original video base or has one of `. _ - whitespace ( [` at that position);
- images: equal lowercased base, or the image's lowercased base equals the whole
  lowercased video name, or a shared hash token; no one-video relaxation;
- each list in file-index order, a file at most once per list; an index that
  names no file gives three empty lists.

Replacement: one function in `files.js` takes all video indices and returns the
three lists per video.

1. Describe each file once: folders, name, extension, base, lowercased base.
2. Index the videos by whole lowercased name and by hash token.
3. Sort the lowercased bases of videos and sidecars together by code unit, a
   video first among equals, and walk them once with a stack of videos, popping
   while the current base does not start with the top. What is on the stack when
   a sidecar is reached are the videos whose bases are prefixes of its base. The
   stack is also kept by the length of the original base: that length and the
   lowercased one differ when a name holds `İ`, whose lowercase is two code
   units.
4. Apply every rule to a sidecar when the walk reaches it: the videos on top of
   the stack with a base as long as its own have an equal one; the indexes of
   step 2 give the videos of the hash and whole-name rules; and for each length
   on the stack at which its original base ends or has a delimiter, all videos
   of that length pair. A sidecar is appended to a video's list once, whatever
   the number of rules that name it.
5. Sort each list by file index, and only then read what each file's name says,
   one video at a time.

The pairs are kept only as the lists of the answer, and no list of prefixes is
kept for a sidecar.

Cost: the sorts, `O((input + output) log (input + output))`. The lengths on the
stack are distinct and none is above the length of the sidecar's lowercased
base, so checking them is linear in its name; every video of a length that
passes is an entry of the output. The hash rule visits each video once per
shared token, which is within the length of the output entries themselves.

`matchSidecarFiles` calls the function with one video. `namesPair` stays
exported and asks the same function about two names, so the rule is stated once
and `sameRelease` and `imageNamesPair` go. The delimiter test of `nameFollows`
becomes one exported function used by both.

Measured: the prototype gave the same lists as `matchSidecarFiles` for each
video on 60,000 generated torrents (194,454 pairs; names with `İ`, `Σ`, hash
tokens, delimiters, one video and several, images). 1000 and 16000 videos with
as many `.srt`: 2 and 39.

When every sidecar belongs to every video (equal names in different folders, one
shared hash, names that are prefixes of each other), `items` and the `/files`
answer themselves hold videos times sidecars entries; then the work is linear in
input plus output, and no rule can make it linear in the input alone without a
new limit or another answer shape. Measured on `2a9c2e02`: 100, 200, 400 such
pairs give 10,000, 40,000, 160,000 entries in 13, 46, 193.

Test: `n` videos with `n` sidecars of distinct names.

## 2. The video name read again for every pair

`releaserFrom` (`naming.js:567`) tokenizes the video's name on
every call, and `sidecarNaming` calls it twice per pair; `stripExtension` of the
video name also runs per pair. With one video, 2000, 4000, 8000 sidecars and a
name of 200,000, 400,000, 800,000 characters: 195, 764, 3174.

Replacement: the video's base name and its set of bracket tokens are prepared
once per video and passed to `sidecarNaming` and `releaserFrom` (both keep their
present signature for callers that pass `videoName`). Result unchanged.

Test: one video whose name grows with `n`, `n` sidecars.

## 3. A rebuild for every media report

`noteVideo` (`Contents.js:162`) rebuilds on the first report for each file, and
`SourcePreparation` reads the media info of every candidate video. 50, 100, 200
videos each reported once: 23, 151, 1068.

Replacement: `noteVideo` records the fact as now and returns the same value.
When the reported value equals the file's current classification, it only marks
the file as no longer provisional: items, leftovers and the video count are a
function of the classification, so a rebuild would give the same. A report that
changes the classification rebuilds, as now; each such report costs a rebuild
linear in the files (section 1) and happens at most once per file and value.

Test: `n` videos, one confirming report each.

## Not changed

- When every sidecar belongs to every video, `items` and the `/files` answer
  hold videos times sidecars entries; the work is linear in input plus answer
  (section 1).
- A report that changes a file's classification costs one rebuild linear in the
  files (section 3).
- `readEpisodeMarker` (`episode-naming.js`) runs once per video on that video's
  own name and folders.

## After torrent-tv/meta#581

That change is on `main` (`bcd53152`): the token readers of `files.js` and
`naming.js` are linear. This change keeps them as they are and replaces only how
often they run.

## Files

`services/torrent/Contents.js`, `files.js`, `naming.js`. No other change of
this issue touches them.

# Tasks

## Acceptance criteria

| id | criterion | check |
|---|---|---|
| AC-F3.1 | 120.029 s at 4 s gives 30 pieces, the last from 116 s to 120.029 s | `cut-grid-segment-names.test.js`, real `computeCutGrid` |
| AC-F3.2 | 120, 120.001 and 119.9995 s give 30 pieces; 0.5, 4 and 7.9 s give one | the same |
| AC-F3.3 | for generated lengths the last piece is from one step (less 0.001 s) to less than two, the others are one step | the same |
| AC-F3.4 | the playlists of the picture and of its soundtrack list the same 30 pieces, which add up to 120.029 s | real manager, as `filmScene` of the same file opens it, no run |
| AC-F3.5 | the picture of a re-encoded film whose sound is 0.029 s longer is made to its last piece, which is published | real ffmpeg (`ffmpeg-static`) on a made film, real judge, no torrent |
| AC-F3.7 | a kept output named `grid=even` is removed at the start, one named `grid=steps` and one named `grid=kf` are adopted | real `SegmentStore` and `segmentFormatOfKey` on a made directory |
| AC-F3.6 | F28 with the 8 ms shift reaches the end of the film; no `has incomplete media` and no `fragLoadError` | Home Assistant; a check after the release |

AC-F3.1, AC-F3.3, AC-F3.4, AC-F3.5, AC-F3.7 fail on `origin/main`, and so does 7.9 s of AC-F3.2. The rest of AC-F3.2 passes on it and
guards the correction.

## Work

- [x] Tests (test writer). `previousGrid` in `cut-grid-segment-names.test.js` states the old rule for the even grid; it takes
  the new one. Seven tests of the file fail with the correction until then: "no number of names has no limit", "a segment
  length that is not above 0", "one second longer than 400 000 s" (50 000 pieces), "the largest 32-bit number of
  milliseconds" (97 612), "2^53 microseconds" (99 999), and the two over generated films. The file is in
  `test-double-registry.json` with an open lead: the change needs the disposition on touch.
- [x] `services/encode/output/cut-grid.js`, `uniform()` in `gridAt`: the condition of the design, and the comment of
  `computeCutGrid` on the even grid.
- [x] `services/encode/output/OutputSpec.js`: `grid=steps` in `CutGrid.toKey` and `KEY_PATTERN`. A trial passed the 80 tests of
  `output-spec`, `format-keyed-outputs`, `even-grid-cut-by-list`, `segment-store`, `encode-share-the-machine`, `pause-rule`
  and `segments-are-shared`. Keys with `grid=even` in tests are made by hand; they take the new name when their file is changed.
- [x] `docs/encode-architecture.md`, beside "A grid has no more pieces than a segment name can number": the last piece.
- [x] One changeset (patch), archive of this change, one commit.

## Test cases

1. AC-F3.1 and AC-F3.2 as a table of lengths; also steps of 2 s and 6 s, and a film long enough to be cut at 8 s.
2. AC-F3.3 over the generated films of the file, whose even ones are compared with the new `previousGrid`.
3. The keyframe grid is unchanged: its present tests stay as they are.
4. AC-F3.4 for the picture re-encoded and the sound copied, as in F28, and for the picture longer than the sound (120.036 s).
5. AC-F3.5 for both directions: a picture of 120 s is not needed, 8 s with 0.029 s more sound has the same last cut.
6. AC-F3.7: three directories in one store, one of each name, each with a whole piece.

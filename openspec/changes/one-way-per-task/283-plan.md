# #283 plan: bytes become pieces only in `services/torrent/demand/pieces.js`

Issue: torrent-tv/meta#283. Base: proxy `origin/main` 7a92ec44 (the earlier plan was made at 0fddd3a3;
every anchor below was re-located by name on 7a92ec44). Planning only: no code and no test is changed or
run in this stage.

## Facts on the new base

Each line is `file:line` on 7a92ec44, found by reading the code.

1. `pieces.js` exports `piecesOf` (inclusive byte ends in, inclusive piece indexes out, a negative
   `byteStart` clamped to 0, `null` for a bad range or piece length), `piecesNeededFor`, `piecesWithin`,
   `nearestFirst`, `joinedWithinPieces`. `demand/index.js` re-exports only `piecesOf`. Its other users:
   `download/SelectionLimit.js:30,149`, `download/FutureDownload.js:2,27`, `download/SwarmSelection.js:324`
   (`#piecesFor`), `PlaybackResolution.js:17` (`joinedWithinPieces`).
2. Inline byte/piece arithmetic outside `pieces.js` (command: grep of `pieceLength` next to `/`, `*`, `%`,
   `Math.floor`, `Math.ceil` in `services/` and `utils/`; the same grep also gave the viewer sites below):
   - `torrent/demand-progress.js:16` first/last piece of an inclusive range; `:19-20` inclusive piece
     span clipped to the range.
   - `torrent/torrent-pool.js:1018,1024` the two trims in `fileDownloadedBytes`; `:2649-2650`
     residence first piece and exclusive last piece; `:2652-2653` residence half-open file span.
   - `torrent/worker/held-bytes.js:65-66` first/last piece of a file; `:99-100` run of pieces to a file
     range; `:122-123` first/last of a range; `:147-148`, `:155-156`, `:159` per-piece clipping in
     `readHeldBytes`; `:198-199`, `:202`, `:234` the same in `readHeldRanges`.
   - `torrent/worker/held-file-bytes.js:11` end of the piece that holds `offset + start`.
   - `torrent/worker/piece-reader.js:306` first/last piece; `:312-313` piece start and overlap test;
     `:329-330` clipping in `readFragments`.
   - `torrent/worker/worker.js:542-543` arrival range of a piece (half-open, clipped to
     `torrent.length`); `:1047-1048` `bytesOfPiece` (start, inclusive end).
   - `storage/files/piece-from-whole-file.js:44-45` and `:98-99` piece start and inclusive end,
     clipped to the torrent length.
   - `viewer/playback-readiness.js:1063-1067,1709-1713`: out of scope (forecast series #255-#266).
   Not found: no other file does `/ pieceLength`, `* pieceLength` or `% pieceLength`. The new base added no
   such site.
3. `fileDownloadedBytes` is module-private at `torrent-pool.js:1002`; it reads `file._startPiece` and
   `file._endPiece` (`:1006-1007`, type at `:999`). At a boundary end `(offset + length) % pieceLength` is
   0, so the last-piece trim at `:1023-1024` subtracts `lastLen`, a whole piece (the defect).
   `pieceDownloadedBytes` (`:966-973`) counts a verified piece in full, an in-progress piece as
   `len - piece.missing`, and a null piece as 0. Its callers: `:2646` (`getFileStats`). `rg -n
   '_startPiece|_endPiece' services utils` gives only `torrent-pool.js:999,1006,1007`.
4. Residence in `getFileStats` (`torrent-pool.js:2646-2660`) falls back to the bitfield
   (`:2654`: `store?.locationOf?.(index) ?? (torrent.bitfield?.get(index) ? "available" : "missing")`).
   `heldRangesOf` (`worker/held-bytes.js:50-83`) returns `[]` without `store.locationOf`, and the file
   header at `held-bytes.js:14-18` already says "The library bitfield is not a second availability
   authority". So the two disagree; the code already states one side. Three more fallbacks of the same
   shape exist in the download layer, not in this task's scope (what counts as held there steers the
   swarm): `download/SwarmSelection.js:344`, `download/FutureDownload.js:62`, `download/registry.js:104`.
5. Layer rules in `biome.json`, by `includes`:
   - `services/torrent/demand/**` (shared with `encode/segment-formats/**`, `encode/output/**`,
     `viewer/**`): `../**` refused, no exception, so `demand/` cannot import `utils/`.
   - `services/torrent/*.js`: `../**` refused except `!../../utils/**`; may import `./demand/*`.
   - `services/torrent/worker/**` except `worker.js`: refuses `../../storage`, `../../media` and others;
     it may import `../demand/*`. `worker.js` may import storage (it does, `worker.js:35`) and torrent.
   - `services/storage/*/**` (so `storage/files/`): `../../**` refused except `!../../../utils/**`; it
     cannot import `torrent/`.
   - `services/media/container/**`, `tracks/**`: `../**` refused except siblings; no `utils/`.
   - `services/media/*.js`: `../**` refused except `!../../utils/**`.
   - Precedent for a named pure `utils/` leaf in a restricted layer: `services/encode/*.js` allows
     `!../../utils/median.js` and `!../../utils/clamp.js`.
6. Range-union copies (all inclusive, `<= previous end + 1`):
   - object `{ byteStart, byteEnd }`: `torrent/demand/Window.js:114` (`unionOf`; callers
     `DemandRegister.js:21,123,149`, `test/no-torrent/demand-register.test.js:13,59,67,74`).
   - tuples `[start, end]`: `torrent/demand-progress.js:4-10`; `media/container/AviContainer.js:290-295`;
     `media/container/MatroskaContainer.js:782-787`; `media/container/PacketIndex.js:300-314`
     (`normalizeRanges`, also validates and throws `TypeError`); `media/SegmentInputs.js:40-48`
     (`unionRanges`); `torrent/PlaybackProjection.js:227-236` (`merged`);
     `media/container/matroska-clusters.js:553-565` (`mergeIntervals`).
   - NOT byte ranges, so not part of this union: `torrent/download/SwarmSelection.js:112-118` (inclusive
     piece indexes with a `priority` field) and `torrent/supply-margin.js:178-193` (time spans merged
     when touching, without the `+ 1`). The issue lists both as copies; their data is different.
7. `media/ContainerOrchestrator.js:96-102` `edgesOf` divides by `portionBytes`, which `SubtitleWalk.js:108`
   sets to `torrent.pieceLength`; `AviContainer.js:601` divides by `portionBytes` to yield the thread. The
   media domain names that size "portion" and is built without any torrent geometry
   (`media/container/ContainerFactory.js:20-40`, `biome.json` message of the media rule).
8. `CHANGELOG.md` has no `## Unreleased` any more. The release rewrites it from changesets
   (`.changeset/config.json` uses `@changesets/changelog-git`; `AGENTS.md` "Checks scripts, changesets
   and release path"; `scripts/check.sh` `changeset-format`). A CHANGELOG entry is a changeset file.
9. `check-tests-start-no-torrent.mjs` refuses `new TorrentPool(`, `new WebTorrent(` and imports of
   `webtorrent` in tests. `torrent-pool.js` exports pure helpers that tests import directly
   (`describeSwarmReach`, `decideUploadLimit` and others, `torrent-pool.js:179-1241`).

## Contract: functions added to `demand/pieces.js`

Conventions, written in the file header: a byte offset is torrent-absolute unless a name says "InFile";
a piece index is an integer; an end named `byteEnd` is inclusive, an end named `end` or `byteEndExclusive`
is half-open `[start, end)`. Bad geometry (non-finite, negative, non-integer where an integer is needed,
`pieceLength <= 0`, an empty range) returns `null` from the object forms. The scalar forms do no checking (see 4).

1. Keep `piecesOf({ fileOffset, byteStart, byteEnd, pieceLength })` unchanged: inclusive in, inclusive
   out, `byteStart < 0` clamped to 0.
2. Add `piecesOfHalfOpen({ fileOffset, byteStart, byteEnd, pieceLength })`: the range is
   `[byteStart, byteEnd)`; returns `{ from, to }` with inclusive piece indexes, `null` when
   `byteEnd <= byteStart` or any input is invalid. Equal to `piecesOf` with `byteEnd - 1`.
3. Add `pieceSpanInFile({ index, fileOffset, fileLength, pieceLength })`: the intersection of torrent piece
   `index` with the file, as `{ start, end }` file-relative and half-open. The last piece is clipped by the
   file end, the first by the file start. `null` for invalid input (non-integer or negative `index`,
   negative `fileOffset`, `fileLength <= 0`, `pieceLength <= 0`) and for a piece that does not touch the
   file. With `fileOffset: 0` and `fileLength: torrent.length` it is the span of a piece in the torrent.
4. Scalars for the read path (`services/torrent/worker/**`, `worker.js`), which allocate nothing:
   `pieceAt(byte, pieceLength)` = `Math.floor(byte / pieceLength)`; `pieceStart(index, pieceLength)` =
   `index * pieceLength`; `pieceEnd(index, pieceLength)` = `(index + 1) * pieceLength`, exclusive. They do no
   checking: every caller already validated `pieceLength` (the checks that stand at the top of
   `readHeldBytes`, `readHeldRanges`, `heldRangesOf`, `readFragments`); the unit test pins that.
   Why scalars and not `pieceSpanInFile` there: a span object per visited piece in the held read path is
   the allocation the issue forbids.
5. Export all of them from `pieces.js`. `demand/index.js` re-exports `piecesOf` only; add the new names there
   only if a caller imports through `index.js`; callers outside `demand/` that already import
   `../demand/pieces.js` keep doing so.

## Call sites to change (convention in brackets)

1. `torrent/demand-progress.js`: replace the inline union by the shared union (below); first/last piece by
   `piecesOf({ fileOffset: file.offset, byteStart: from, byteEnd: to, pieceLength })` [inclusive in,
   inclusive piece out]; the per-piece clip at `:19-20` by `pieceSpanInFile({ index, fileOffset: file.offset,
   fileLength: file.length, pieceLength })` intersected with `[from, to + 1)`: `bytes = min(to + 1, span.end)
   - max(from, span.start)` [half-open span, inclusive range]. A `null` from either call ends the loop.
2. `torrent/torrent-pool.js`
   - `fileDownloadedBytes` (export it, for the AC 1 test): drop `_startPiece`/`_endPiece` and the type at
     `:999`. Take `range = piecesOf({ fileOffset: file.offset, byteStart: 0, byteEnd: file.length - 1,
     pieceLength })`; `null` gives 0. For each index in `range.from..range.to`:
     `span = pieceSpanInFile({ index, ... })`; `len` = `lastPieceLength` for the last torrent piece else
     `pieceLength`; `foreign = len - (span.end - span.start)`; add `max(0, pieceDownloadedBytes - foreign)`.
     This equals the old trim where only one end of the piece is foreign, returns the file length at a
     boundary, and cannot go negative for a one-piece file (the old code subtracted both trims from one
     piece). It stays null-safe for a deselected piece (`pieceDownloadedBytes` returns 0). Keep the
     aggregate meaning of `pieceDownloadedBytes`: the missing count of a partial boundary piece does not
     say which of its bytes arrived, and the function does not claim it does.
   - Residence at `:2646-2660` moves into an exported pure function `residenceOf(torrent, file)` in
     `torrent-pool.js` (`getFileStats` is a method that reads private fields, `#lastAnnounceByTorrent` at
     `:2603`, so a test cannot call it on a fake; the function can be tested). It uses `piecesOfHalfOpen({ fileOffset: file.offset, byteStart: 0, byteEnd:
     fileLength, pieceLength })` [half-open in] and `pieceSpanInFile` per piece [half-open out; the existing
     merge `previous.end === start` stays]. `null` gives `residence = []`. Location is
     `store?.locationOf?.(index) ?? "missing"`: the bitfield fallback goes, with a comment pointing at
     `held-bytes.js` header (the decision is stated there, see "Bitfield or held").
3. `torrent/worker/held-bytes.js`, scalars only, no objects per piece:
   - `heldRangesOf :65-66` `first = pieceAt(offset, pl)`, `last = pieceAt(offset + length - 1, pl)`;
     `rangeWithin :99-100` `start = max(0, pieceStart(first, pl) - offset)`, `end = min(length - 1,
     pieceEnd(last, pl) - 1 - offset)` [inclusive file offsets, as now]. Add the pieces.js import.
   - `isRangeHeld :122-123`, `readHeldBytes :147-148,155-156,159`, `readHeldRanges :198-199,202,234`: the
     same replacements (`pieceAt`, `pieceStart`, `pieceEnd(index, pl) - 1` for the inclusive piece end)
     [inclusive].
4. `torrent/worker/held-file-bytes.js:11`: `end = min(file.length - 1, pieceEnd(pieceAt(offset + start, pl),
   pl) - offset - 1)` [inclusive].
5. `torrent/worker/piece-reader.js:306,312,313,329,330`: `pieceAt`, `pieceStart`,
   `pieceEnd(index) - 1` [inclusive windows: `window.byteStart + file.offset < pieceEnd(index)` and
   `window.byteEnd + file.offset >= pieceStart(index)`]. Keep the closure `wanted` as it is.
6. `torrent/worker/worker.js:542-543` (arrival range, half-open): `start = pieceStart(piece, pl)`,
   `end = min(torrent.length, pieceEnd(piece, pl))`; `:1047-1048` `bytesOfPiece`: `start = pieceStart`,
   inclusive `end = min(length, pieceEnd) - 1` [inclusive]. Add the import from `../demand/pieces.js`.
7. `storage/files/piece-from-whole-file.js:44-45,98-99` (`pieceFromWholeFiles`, `pieceIsInWholeFiles`):
   storage cannot import torrent, so each function takes one more parameter, `pieceSpan` =
   `pieceSpanInFile`, and uses `pieceSpan({ index, fileOffset: 0, fileLength: length, pieceLength })` for
   `{ start, end }` half-open (the torrent-absolute span of the piece, clipped to the torrent length);
   `null` returns the same `null` / `false` as an out-of-range piece does now. The file-vs-piece clipping
   with `Math.max/min` stays (it is an intersection of two byte ranges, no piece length in it).
   `worker.js:1132-1155` imports `pieceSpanInFile` and passes it in both closures of
   `pool.buildStoresWith`. The existing `test/no-torrent/piece-from-whole-file.test.js` calls the two
   functions: the implementer updates only the call (adds the parameter); the test writer's tests are not
   edited by the implementer, so the test writer adds that parameter to that test's calls in the same
   commit as the other tests.
8. Union, see next section.

## Range union: `utils/byte-ranges.js`

1. One pure module, no imports, two exports:
   - `unionInclusive(ranges)`: input `Array<[number, number]>` inclusive, any order; output new tuples,
     ascending, touching (`start <= previous end + 1`) and overlapping merged; the input and its tuples
     are not changed. This is the body now copied in `AviContainer`, `MatroskaContainer`, `SegmentInputs`,
     `PlaybackProjection`, `matroska-clusters`, `demand-progress`.
   - `unionInclusiveBy(items, startKey, endKey)`: the same for objects, returning new
     `{ [startKey], [endKey] }` objects, for `Window.unionOf` (`byteStart`/`byteEnd`).
   No half-open union: no caller merges half-open byte ranges (the half-open ranges are residence spans and
   forecast arrivals, which are not merged by union).
2. Callers: `demand-progress.js`, `PlaybackProjection.js`, `SegmentInputs.js` (`services/torrent/*.js` and
   `services/media/*.js` may import `utils/`) import it directly. `PacketIndex.normalizeRanges` keeps its
   validation and `TypeError`, then calls `unionInclusive`. `AviContainer :290`, `MatroskaContainer :782`,
   `matroska-clusters.js :553` (`mergeIntervals`) call it with their tuples. `Window.unionOf` becomes a
   call to `unionInclusiveBy(ranges, "byteStart", "byteEnd")` and stays exported (test and
   `DemandRegister` use it).
3. Layer decision (accepted by the coordinator 2026-12-18; it departs from the issue's "gets it passed in",
   which is analysis text, not an owner decision; the media rule's message, which says a container's four
   functions are its whole outside world, is amended to name the one pure `utils/` file it may import):
   `demand/**` and `media/container/**` cannot import `utils/`, and passing the function down
   (`ContainerFactory.create` params to seven container constructors, `PacketIndex`, `matroska-clusters`;
   `DemandRegister`, built in `download/registry.js:164` and in ten tests with no arguments) costs a new
   constructor port in about fifteen places for one pure leaf function. `AGENTS.md` ("Engineering judgement")
   says a check that rejects a correct structure is fixed; `encode/*.js` already names pure `utils/` files
   (`median.js`, `clamp.js`) in its rule. So: add `!../../../utils/byte-ranges.js` to a `demand/**` rule of
   its own (the shared override also covers `viewer/**` and `encode/output/**`, which must not get it) and
   to the `media/container/**, tracks/**` rule, each with the reason in the message; `docs/layout.md:218` names
   `utils/byte-ranges.js`.
4. Not changed: `SwarmSelection.js:112-118` and `supply-margin.js:178-193` (fact 6).

## Bitfield or held

Decision (already stated in code at `worker/held-bytes.js:14-18`): storage residence is what the piece store
reports through `locationOf`; the WebTorrent bitfield is not a second authority. Download progress is a
different quantity and keeps the bitfield and missing counts (`pieceDownloadedBytes`). The implementer:
removes the bitfield fallback in the residence (call site 2); adds to the `getFileStats` residence code a
comment naming `held-bytes.js` as the statement; extends the `held-bytes.js` header by one sentence saying
that progress is counted from the bitfield in `torrent-pool.js` `pieceDownloadedBytes` and residence from the
store. The three download-layer fallbacks of fact 4 are left, named in the pull request as the same question
at another layer.

## `edgesOf` and `portionBytes` (needs coordinator acknowledgment)

`ContainerOrchestrator.edgesOf` (fact 7) is a byte-to-piece conversion in disguise (its `piece` is
`pieceLength`). The issue says it "gets the helper passed in or uses `utils/`". Neither helps cheaply: the media
domain is built without torrent geometry, `edgesOf` is a module function called with `params` made in
`MediaReadParams.js:106` from `SubtitleWalk.js:108`, and the helper (`pieceSpanInFile`) lives in `torrent/`,
which `media/` cannot import. Plan: leave `edgesOf` and `AviContainer.js:601` as they are, name them in the
exemption list (below) with that reason, and say so on the issue. The scan (AC 2) keys on the identifier
`pieceLength`, so it does not flag `portionBytes`. If the coordinator wants it moved, the route is
`SubtitleWalk.heldFileFor` computing the two edge numbers on the torrent side and passing numbers, not a
function, and `edgesOf` taking them; that is a separate commit and test.

## Static scan (AC 2) and exemption list

The test reads every `*.js` under `services/` and `utils/`, removes comments and string literals, and
refuses an expression that multiplies, divides or takes a remainder with an identifier whose name is
`pieceLength` or ends in `.pieceLength` (`pieceLength *`, `* pieceLength`, `/ pieceLength`, `% pieceLength`,
`Math.floor(.../pieceLength)`). A subtraction or a comparison with `pieceLength` is not a conversion and is
not flagged (`len - piece.missing`). Each refusal names file, line and the text. Exemptions, as exact
trimmed line text with the file, each with a reason; the test also fails when an exemption matches no line
(a stale entry):

1. `services/torrent/demand/pieces.js`: the owner, whole file.
2. `services/viewer/playback-readiness.js`, the eight lines of fact 2 (1063-1067, 1709-1713 at this base):
   the forecast series owns that conversion (#255-#266, issue "Out of scope"); remove when that series
   converts it.
Nothing else. `ContainerOrchestrator.js:99-100` and `AviContainer.js:601` are not matched (fact 7) and are
therefore listed in the test file as a comment, not as exemptions. `BLOCK_BYTES` arithmetic
(`FutureDownload.js:54`, `WebTorrentTailRepeatAdapter.js:37-151`) is the 16 KiB block of the wire protocol, not a
piece, and is not matched.

## Test plan (one test per issue AC, then supporting tests)

All under `test/no-torrent/`, none constructs `TorrentPool`, WebTorrent or the worker; every fake is a plain
object (fact 9). They are written first, expected to fail (`todo` with the AC id), by the test writer.

1. AC 1: `file-downloaded-bytes.test.js` imports `fileDownloadedBytes` from `torrent-pool.js` (exported by the
   implementer in the commit that fixes it; until then the test is `todo` and fails on the import, which is
   the red state) and asserts: a file ending exactly on a piece boundary with every piece held returns
   `file.length`; the same file with its first piece missing returns the bytes of the later pieces; a file
   starting mid-piece trims the foreign head bytes of the first piece and ends mid-piece trims the tail (the
   old values); a one-piece file inside a larger piece never returns a negative number; a `null` piece in
   `pieces` counts 0 and does not throw; missing bitfield, `pieces` or `file` returns 0; the object carries
   no `_startPiece`/`_endPiece` (the fake has none).
2. AC 2: `pieces-only-in-pieces-js.test.js` runs the scan above, with the exemption list of two entries, and
   checks the scan on a bad input (a string with `index * pieceLength`) so a broken regex cannot pass.
3. AC 3: `no-private-piece-fields.test.js` fails when `_startPiece` or `_endPiece` appears in any `*.js`
   under `services/` or `utils/` (the grep of the issue, as a test).
4. Supporting (spec scenarios; the helpers are new):
   - `pieces-spans.test.js`: `piecesOfHalfOpen` equals `piecesOf` with `byteEnd - 1` for valid ranges, is
     `null` for an empty range; `pieceSpanInFile` clips at the file start, the file end and the short last
     piece, and is `null` for a piece outside the file, a zero-length file and bad input; the scalars at exact
     piece boundaries (`pieceAt(pl - 1)`, `pieceAt(pl)`, `pieceEnd(i) === pieceStart(i + 1)`).
   - `residence-follows-the-store.test.js`: imports `residenceOf` (exported by the implementer; red until
     then) and `heldRangesOf` and gives both the same fake torrent (`files`, `pieceLength`, a complete
     `bitfield`, `torrent.store` holding an object with `protectedRanges()` and `locationOf(index)`, which is what
     `piece-store-of.js:19-27` recognises). Asserts: with a complete bitfield and no store, `residenceOf` reports `"missing"` and
     `heldRangesOf` is `[]` (they agree); with a store, a `disk` or `ram` piece is held in both and a
     `missing` piece is not; the ranges are half-open and merge neighbours of the same location; a file
     ending on a piece boundary has a last range ending at `file.length`.
   - `byte-ranges.test.js`: `unionInclusive` merges touching and overlapping, keeps order, leaves the input
     and its tuples unchanged, returns new tuples; `unionInclusiveBy` does the same for objects and keys;
     existing `demand-register.test.js` cases for `unionOf` stay as they are.
   - `held-read-no-piece-objects.test.js`: reads `worker/held-bytes.js`, `held-file-bytes.js`, `piece-reader.js`
     as text and refuses `pieceSpanInFile(` and `piecesOf(` in them (the read path uses scalars); this is a
     source check like `composition-root-states-no-facts.test.js`, because a runtime allocation count is not
     measurable without a torrent.
5. Biome (`npm test` runs `biome lint .`) covers the layer imports; no extra test.
6. AC 4 (CI green, changeset) is the pipeline: `changeset-format` runs on the pull request.

7. Commands, AC marks and the expected red state (the test writer, 2026-12-18). Each file runs as
   `node --require ./test/no-torrent/support/refuse-torrent.cjs --test test/no-torrent/<name>.test.js`; the exit command is
   `npm test`. New tests are `todo` with `AC-1` (progress and residence: `file-downloaded-bytes`,
   `residence-follows-the-store`), `AC-2` (one owner of the conversion: `pieces-spans`, `pieces-only-in-pieces-js`,
   `byte-ranges`, `held-read-no-piece-objects`, two tests added to `piece-from-whole-file`) and `AC-3`
   (`no-private-piece-fields`). The helpers are read as `import * as` (or a dynamic `import()` for the new
   `utils/byte-ranges.js`), so a missing export is a failing test and not a file that cannot load. Before the code
   exists the failures are: `... exports <name>` (`fileDownloadedBytes`, `residenceOf`, `piecesOfHalfOpen`,
   `pieceSpanInFile`, `pieceAt`, `pieceStart`, `pieceEnd`); `ERR_MODULE_NOT_FOUND` for `utils/byte-ranges.js`; a refused
   list of file, line and text for the scan and for `_startPiece`/`_endPiece`; the read path lacking its import of
   `../demand/pieces.js`; storage ignoring the `pieceSpan` it is passed. The scan's and the field search's own checks, and the
   no-object-form check of the read path, pass now and stay unmarked.

Mutation testing: by the test writer, on these new tests only.

## Order of commits (each builds and passes `node scripts/check-tests-start-no-torrent.mjs && npm test`)

1. `refactor(proxy)`: `pieces.js` helpers + their tests; no caller changes.
2. `fix(proxy)`: `fileDownloadedBytes` rewrite and export, residence on the store only, with the changeset.
3. `refactor(proxy)`: worker read path (held-bytes, held-file-bytes, piece-reader, worker.js) to scalars.
4. `refactor(proxy)`: `demand-progress.js` and `storage/files/piece-from-whole-file.js` with the `worker.js`
   port.
5. `refactor(proxy)`: `utils/byte-ranges.js`, the callers, the two biome exceptions, `docs/layout.md`.
6. Last, the static scan and no-private-fields tests turn from `todo` to passing as the last call site moves.
   (The test writer's commit comes first, per the process; `todo` tests are not failures.)

## Files the implementer touches

`services/torrent/demand/pieces.js`; `services/torrent/demand/Window.js`; `services/torrent/demand-progress.js`;
`services/torrent/torrent-pool.js`; `services/torrent/worker/{held-bytes,held-file-bytes,piece-reader,worker}.js`;
`services/storage/files/piece-from-whole-file.js`; `services/torrent/PlaybackProjection.js`;
`services/media/SegmentInputs.js`; `services/media/container/{AviContainer,MatroskaContainer,PacketIndex,matroska-clusters}.js`;
`utils/byte-ranges.js` (new); `biome.json`; `docs/layout.md`; `.changeset/fix-ttv-283-file-progress.md` (new).
Changeset text: front matter `"@torrent-tv/proxy": patch`, body "Report a file that ends on a piece boundary as
fully downloaded once all of its pieces are held, and read residence from the piece store only."
Behavior spec: this change's `specs/one-way-per-task/spec.md` (requirement #283) is already updated; the
implementer adds the scenario "Residence without authoritative store data" only if it differs from what ships.
No `CHANGELOG.md` edit: the release writes it from the changeset (fact 8).

## Constraints kept from the issue

Inclusive and half-open conventions stay per caller; read-path helpers allocate nothing; `media/` never imports
`torrent/`; out of scope: `viewer/playback-readiness.js` and what the piece store counts as held; no real
torrent here (all checks are under `test/no-torrent/`).

## Forecast

Self estimates, written before any history was read (planner model `claude-sonnet-5-5`; minutes of one
instance, wall time):

- `self_minutes` for the whole task: 130.
- tests (`coordinator:test-writer`): o 15, m 30, p 60.
- impl (`coordinator:implementer`): o 40, m 75, p 150.
- review (`coordinator:reviewer`): o 10, m 20, p 40 per round; rounds `repeat_from` from past torrent-tv
  task states, else [1, 1, 2].

After the history was read (`examples --type`, `summary`, `history --sessions`; no logged task of kind
refactor, so the kind has no examples yet): T-shirt sizes tests M, impl L, review S, task L; size 15 files.
Kind: `torrent-tv proxy refactor: tests, code, review`. Stage classes: sonnet/high of torrent-tv (tests n=12,
impl n=6, review n=23; none thin). Task class: past torrent-tv top-level sessions titled `#<n> ...` (n=17, not thin);
it keeps the sessions that waited for CI, rulesets or a usage limit, because this task waits the same way.
Risks: extra review round (p 0.4, 8 min); biome exception rejected and the union passed as ports (p 0.25, 15 min);
test writer needs another export (p 0.3, 6 min).

Recorded with `record forecast` (task `torrent-tv/meta#283`, 2026-12-18T21:08:28Z UTC), P50 / P80 in minutes:

| method | P50 | P80 |
| --- | --- | --- |
| self | 130 | 130 |
| class | 82.2 | 1140.0 |
| stages | 23.0 | 34.9 |
| cpm | 16.5 | 16.5 |
| pert_history | 21.8 | 25.8 |
| risk_self | 24.5 | 31.5 |
| pert_self | 143.1 | 162.4 |
| triangular_self | 152.9 | 179.5 |
| ebs | 54.4 | 81.4 |
| tshirt_stages | 36.7 | 61.4 |
| risk_history, tshirt_task, parametric | null | null |

Committed P80: class, 1140.0 minutes (n=17, not thin). Its tail is three sessions of 1313 to 2612 minutes that
waited, so it says little about work time; the stages P80 (34.9 minutes) is a lower bound because stage
durations are drawn independently. The self estimates are 4 to 7 times the stage P50, as AgentTime reports.

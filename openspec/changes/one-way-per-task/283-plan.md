# #283 planner handover: byte and piece boundaries

Planner: gpt-6-luna/medium, selected for reconciling inclusive and half-open
ranges and tracing constructor ports through restricted layers. Planning only:
no production code and no tests are changed in this stage.

## Verified starting point

- `services/torrent/demand/pieces.js` owns `piecesOf`, `piecesNeededFor`,
  `piecesWithin`, `nearestFirst`, and `joinedWithinPieces`; `piecesOf` accepts
  inclusive file-relative byte endpoints and returns inclusive piece indexes.
- `services/torrent/demand-progress.js:2-20` converts inclusive window ends to
  piece indexes and reconstructs inclusive byte intersections.
- `services/torrent/torrent-pool.js:876-889` counts a verified piece as its
  full length, counts an in-progress piece as `pieceLength - missing`, and
  treats a `null` piece as 0. `fileDownloadedBytes` at lines 912-938 reads
  `_startPiece`/`_endPiece` and computes an incorrect tail trim when the file
  ends on a piece boundary. Residence at lines 2545-2551 has separate inline
  half-open file-relative ranges and falls back to the WebTorrent bitfield.
- `services/torrent/worker/held-bytes.js:53-100` builds inclusive file-relative
  held ranges from `pieceStoreOf(torrent).locationOf`; without a store or
  `locationOf`, it reports no ranges. Its byte readers at lines 115-159 and
  182-257 use inclusive inputs and derive piece indexes and clipped spans.
  `services/torrent/worker/held-file-bytes.js:5-16` chunks a whole-file read at
  piece edges using inclusive endpoints. `services/torrent/worker/piece-reader.js:304-339`
  consumes inclusive windows and tests their overlap with piece spans.
- `services/storage/files/piece-from-whole-file.js:40-58,94-119` reconstructs
  one torrent piece by clipping inclusive byte spans across whole files. The
  storage sublayer rule in `biome.json` forbids importing `services/torrent/`;
  `services/torrent/worker/worker.js:35,1114-1128` is the existing assembly
  boundary that imports and supplies the storage functions.
- `biome.json` permits `services/torrent/*.js` to import `utils/`, but
  `services/torrent/demand/**` cannot import above itself. The torrent worker
  sublayer cannot import storage/media/server/encode/viewer; `worker.js` has a
  separate composition rule. `services/media/container/**` and `tracks/**`
  may import only their media domain. `services/media/*.js` may import
  `utils/`, not torrent. `ContainerOrchestrator` imports `ContainerFactory`,
  which passes its `params` object to the concrete container constructors.
- `services/torrent/demand/Window.js:114-134` unions inclusive object ranges;
  AVI and Matroska containers union inclusive tuple ranges; `PacketIndex`
  normalizes inclusive tuple ranges. They have distinct consumers and result
  shapes, so a shared utility must preserve each range representation or have
  explicit adapters at the current owner boundaries.
- `services/viewer/playback-readiness.js:1063-1067,1709-1713` has its own
  piece conversion and is explicitly excluded by #283 and the forecast series.
- The issue requires a progress behavior change, so implementation must add a
  `CHANGELOG.md` entry under `## Unreleased`; the pure extraction itself is a
  `refactor(proxy)` changeset only if the behavior change is removed. The
  checked-in `services/media/ContainerOrchestrator.js:96-103` currently
  computes media head/tail edges from `portionBytes`; this is not part of the
  issue's named conversion targets and must not be moved without confirming
  that the issue's static pattern check classifies it as byte-to-piece math.

## Contract and conventions

Keep `piecesOf` compatible: `byteStart` and `byteEnd` are inclusive file
offsets, its `from` and `to` are inclusive torrent piece indexes, and a
negative start is clamped to zero as today. Add an explicitly named half-open
variant whose inputs are `[byteStart, byteEnd)` and whose piece indexes remain
inclusive. Add `pieceSpanInFile({ index, fileOffset, fileLength, pieceLength })`
to return the intersection of one torrent piece and the file as a file-relative
half-open span `[start, end)`. It returns `null` for non-safe, negative, empty,
or otherwise invalid geometry; a valid file/piece with no intersection also
returns `null`. The last piece is clipped to the declared file end. Do not
silently change the existing inclusive APIs.

In worker hot loops, conversion calls return scalar indexes/spans or write into
caller-owned output storage; do not create a new object, tuple, array, closure,
or iterator for each visited piece. Keep existing per-operation output
allocation where the operation already returns a list, such as `heldRangesOf`.

`fileDownloadedBytes` uses declared `file.offset` and `file.length` to get the
inclusive piece indexes, sums `pieceDownloadedBytes` only over that span, and
preserves the current first/last-piece trimming of non-file bytes. The
piece-level missing-byte total does not identify which positions in a partially
downloaded boundary piece arrived, so the refactor preserves the existing
aggregate `pieceDownloadedBytes` semantics instead of claiming positional
precision. It returns exactly `file.length` when all pieces are complete at an
exact boundary, returns 0 when torrent/bitfield/pieces/file geometry is
missing or invalid, and does not throw for a deselected `null` piece. It does
not read private `_startPiece`/`_endPiece` fields.

Keep downloaded progress distinct from storage residence. `pieceDownloadedBytes`
uses the bitfield to count verified bytes and a non-null piece's missing count
to count partial bytes. Residence and `heldRangesOf` use only
`pieceStoreOf(torrent).locationOf`; `missing` and unknown location count as not
held. Remove the bitfield fallback from the residence response so a bitfield
alone cannot contradict the held-range API. Do not change what the piece store
considers available.

The shared byte-range union belongs in `utils/byte-ranges.js`, remains pure, and
preserves inclusive endpoints and input shape through explicit entry points or
adapters. Callers that are allowed to import `utils/` use it directly. Media
container classes receive it from `ContainerOrchestrator` through
`ContainerFactory.create(params)` and constructor params; storage/torrent
restricted sublayers receive piece conversion functions from the existing
`worker.js` composition boundary. No media code imports torrent code.

## Implementation scope

1. Extend `services/torrent/demand/pieces.js`; keep `services/torrent/demand/index.js`
   as the public export point for demand-layer callers.
2. Replace piece boundary arithmetic in `services/torrent/demand-progress.js`,
   `services/torrent/torrent-pool.js`,
   `services/torrent/worker/held-bytes.js`,
   `services/torrent/worker/held-file-bytes.js`,
   `services/torrent/worker/piece-reader.js`, and
   `services/torrent/worker/worker.js` with the owner functions. Keep worker
   loops allocation-free.
3. Pass piece-span functions from `services/torrent/worker/worker.js` into
   `services/storage/files/piece-from-whole-file.js`; storage must not import
   torrent.
4. Add the pure union owner at `utils/byte-ranges.js`; route
   `services/torrent/demand/Window.js`, `services/torrent/demand-progress.js`,
   `services/torrent/download/SwarmSelection.js`,
   `services/torrent/PlaybackProjection.js`,
   `services/torrent/supply-margin.js`, `services/media/SegmentInputs.js`,
   `services/media/container/AviContainer.js`,
   `services/media/container/MatroskaContainer.js`,
   `services/media/container/PacketIndex.js`, and
   `services/media/container/matroska-clusters.js` through it. Retain each
   consumer's current shape and endpoint convention; expose separate inclusive
   and half-open behavior where callers use those different conventions.
   Container callers receive the union port via `ContainerOrchestrator` and
   `ContainerFactory`; do not add a `utils/` import in
   `services/media/container/**`.
5. Add tests as a fresh test-writer stage, including a static arithmetic scan
   with a named, reviewed exemption list; do not include
   `services/viewer/playback-readiness.js` because #283 assigns that conversion
   to the forecast series. Add the progress behavior changelog entry and a
   patch changeset.

## Acceptance checks for the next roles

1. Unit tests cover `pieceSpanInFile` clipping at file start/end and the short
   final torrent piece; inclusive and half-open conversion at exact boundaries;
   invalid and empty geometry; and equivalence to the existing `piecesOf`
   contract for valid inclusive ranges.
2. `fileDownloadedBytes` returns the declared file length when all pieces are
   verified and the file ends exactly on a piece boundary; preserves the
   current first/last-piece trim for file offsets and partial pieces; and counts
   null deselected pieces as zero without throwing.
3. Residence and `heldRangesOf` both treat unknown store location as not held
   even if the bitfield is complete; verified download progress may still count
   those bytes as downloaded.
4. Inclusive range union preserves adjacency, overlap, order, and input
   immutability for current object and tuple callers; half-open union (if
   required by an existing caller) preserves touching-boundary semantics
   without converting through inclusive endpoints.
5. Static scan finds no byte/piece conversion outside `pieces.js`, except the
   explicitly documented forecast exclusion and narrowly listed expressions
   that are not conversions. `rg -n '_startPiece|_endPiece' services` returns
   no matches.
6. Worker hot-path tests or source checks show no per-piece object/array
   allocation introduced by the conversion helpers. Restricted imports pass
   Biome.
7. Full implementation check is
   `node scripts/check-tests-start-no-torrent.mjs && npm test`, but only after
   the implementer statically audits that the command cannot start a real
   torrent. CI workflow checks remain required. This planning stage runs no
   tests and starts no torrent.

## Unresolved confirmation for implementation

The issue's old step 4 moves `ContainerOrchestrator.edgesOf` into the shared
union owner by mentioning `edgesOf` in its source note, but `edgesOf` computes
which file edges a media read covers; it is not a range-union operation. The
current implementation plan leaves `edgesOf` in `ContainerOrchestrator` and
includes it only if the static conversion scan proves it is byte-to-piece
conversion. The test writer should keep the issue's static check narrowly
semantic: reject arithmetic that maps byte offsets to piece indexes or piece
indexes to byte spans, not every `pieceLength` text occurrence.

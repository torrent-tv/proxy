# Tasks: the evidence of a copied picture is taken as it is written

Issue torrent-tv/meta#588, after `encoder-input`. Tests: `design.md`, "Tests". None starts a torrent.

- [x] 1. The admission keeps the earliest and the latest time of each track; `SegmentInputs` states each track's mode (sections 1 and 4).
- [x] 2. `CopiedPictureEvidence`: records, digest, `whole`, `holds`, `at` (section 1).
- [x] 3. The writer fills it through `payloadParts`, in parts of at most 64 KiB (section 2).
- [x] 4. `proveCopyBoundary` over it; `expectedCopyBoundary` goes (section 3).
- [x] 5. The records in the reservation, kept past the input's release and given back by `discard()` (section 4).
- [x] 6. The comparison of answers with `5e01556f` over generated slices, right and wrong.
- [x] 7. `docs/encode-architecture.md`, `docs/layout.md`, `docs/container-architecture.md`, a patch changeset, this change archived.

# Tasks: a gap is read where it costs less than a range of its own

Issue torrent-tv/meta#588, after the change `encoder-input`. Tests: `test-plan.md`. None starts a torrent.

- [x] 1. `RANGE_COST_BYTES` with its measurement; `unionInclusive` with a reach, `RangeUnion` (`utils/byte-ranges.js`).
- [x] 2. The three packet tables add to a union in `rangesOf`; `PacketIndex` and `SegmentInputs` state their ranges by it.
- [x] 3. `AdmittedInput` reserves the cost of each range.
- [x] 4. `docs/container-architecture.md`, a patch changeset, this change archived with `openspec/specs/encoder-input/spec.md`.

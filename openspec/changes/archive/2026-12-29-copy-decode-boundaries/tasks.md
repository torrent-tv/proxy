# Tasks

- [x] Specify and prove regressions for packet-index admission and adjacent/combined copied output (AC1–2).
- [x] Implement decode-order boundaries and existing wait/refusal semantics; trace copied output and log resolved packet facts.
- [ ] Run targeted guarded checks, mutation pass and complete required CI; review exact head and release.
- [ ] Verify same source muted on Home Assistant past 14.114114114114114 seconds (AC3).

## Test plan

### Scope and risk

- High risk: exact copy boundary lookup, decode-order positions in `PacketIndex.js`, `PacketRecords.js` and `PacketRecordsChain.js`: `packet-index.test.js` tests both cut edges, distinct byte addresses, coverage and terminal/wait answers (AC1–2). The same regressions cover the packet/range result used by `SegmentInputs.js`.
- High risk: actual admitted packet identity, `SegmentInputs.js`, `AdmittedInput.js`, `MatroskaInput.js`, `admitted-command.js` and the fMP4 piece judgment: extend `mov-negative-ctts-copy-run.test.js` with synthetic adjacent and combined inputs (AC2). Exercise the actual media reader, packet writer, encoder and temporary muxed pieces with publication-eligibility judgments; storage is a local in-memory byte reader.
- Diagnostic-only: `EncodeInputs.js` success logging and `docs/{container-architecture,logs}.md`; `encode-inputs.test.js` verifies resolved source intervals, copied-video track identity/count/decode-order endpoints, and no packet facts on unsuccessful admission or original input. No logging policy or unrelated input path changes. Viewer, transport, torrent startup, storage, release scripts and other track modes are out of scope; preserve their existing tests.

### Types and levels

- Unit (AC1–2), from proxy worktree: `node --require ./test/no-torrent/support/refuse-torrent.cjs --test test/no-torrent/packet-index.test.js`. Diagnostics: `node --require ./test/no-torrent/support/refuse-torrent.cjs --test test/no-torrent/encode-inputs.test.js`.
- Integration (AC2), from the same worktree: `node --require ./test/no-torrent/support/refuse-torrent.cjs --test test/no-torrent/mov-negative-ctts-copy-run.test.js`. The fixture is generated entirely from testsrc2 and uses pinned npm ffmpeg/ffprobe defaults or explicit environment overrides; required CI uses system FFprobe. Compare the output packet payload hashes in decode order to the independent input probe, not the index's own prediction; verify neighbors and piece completeness, as well as the segment list and number of pieces.
- End to end (AC3), on Home Assistant only, muted browser: open the same source from its start, observe advancing video beyond 14.114114114114114 s, correlate published segments and absence of `video-copy-cut-is-not-a-keyframe` in proxy/browser logs, and record installed proxy/add-on versions. No torrent activity runs on Mac.

### Cases

- AC1: use the field ticks 120800, 121600, 121200, 122800, 122000, 121600 at 11988 ticks/s in decode order and the actual durations/sync flags, with enclosing synthetic sync records. Assert separate expected decoded record identities and byte ranges of the preceding, following and combined intervals; concatenate adjacent results and compare to the combined result. Vary contiguous records, block boundaries, table-part boundaries and duplicate timestamps (including a non-sync record at the exact cut and multiple exact sync records); require first matching sync in decode order. A copied interval ending before its start in decode positions is terminal.
- AC2: missing start/end sync on an unfinished, unproven prefix yields `needs-index` even if an already-seen record is later in presentation time; always check `kindFor` as well as `inputFor`. After append plus coverage the same request succeeds; covered or completed genuine non-sync cuts are terminal with `video-copy-cut-is-not-a-keyframe`. An exact boundary is not sufficient without coverage; coverage at exactly the closing cut waits for the closing sync, with the same coverage accepted when that record arrives. A final-marked request without the closing sync cannot use the source-end exception before completion even with coverage past the cut. Reject syncs one millionth of a second from the requested cut, check equal-time records within both ordered and reordered tables and a predicate whose local and global chain positions differ. Confirm that copied audio with sync packets retains its packet crossing the cut and that boolean matching at the first table position still works. A final request cannot infer a source end from a prefix; a completed final request takes all remaining records. Empty/no decode-start and invalid intervals retain their existing reasons; existing final floating-point, ordered video, audio, subtitles and transcode checks are controls. Vary `endsWithSource`, coverage, completion, sync flags, data positions, timestamps and duration. Codec metadata and sample byte identities are included in ranges. No network/timeouts except bounded local subprocess and test timeouts: no remote system is under test.
- Diagnostics: admit a shifted source containing video and audio, with reordered video timestamps, and verify only the successful ready log gives source-clock bounds and the copied-video count, source track number and first/last decode-order timestamps. Verify transcode still logs bounds without copied-video facts, missing bytes do not log admission facts, and original input has no packet diagnostic.
- AC2 integration: exercise a locally generated H.264 MP4/MOV with reordered timestamps across a sync, distinct packets at the same presentation time and later packets inside the following GOP. The independent ffprobe packet list establishes the split by source sync position; exact ordered hashes in output must match each slice and their combined run. The split and combined runs must produce the expected piece list and whole adjacent ranges; ordinary signed-clock fixtures remain controls.

### Rules and exit

Before any local test, run `node scripts/check-tests-start-no-torrent.mjs`; run both commands from above under a timeout with the refusing preloader. New regressions execute as `todo` and must fail due to the missing/incorrect boundary identities or premature terminal/refusal, not fixture setup. Existing unaffected controls must pass. Preserve deterministic fixture generation and use bounded ffmpeg/probe subprocesses with temp directories. Full pass/fail command: `bash scripts/check.sh test` (prefer required CI after folding rather than duplicating the expensive full pipeline locally). Mutation pass after implementation; AC3 only on actual Home Assistant host.

### Review correction tests (AC2)

- Scope and risk: high-risk copy boundary precedence in PacketIndex, and
  progressive stopping and coverage through the Matroska packet walk,
  container and returned index. Exercise the reader with real synthetic
  EBML block addresses, no Cues and known reorder depth; no original-file,
  network, storage or playback change. Existing cue, subtitle and audio
  regressions remain controls.
- Unit: `node --require ./test/no-torrent/support/refuse-torrent.cjs --test test/no-torrent/packet-index.test.js`.
  Complete a video index containing syncs at 2 then 1 followed by an
  inter-frame at 1.5; copy 1..2 marked as the last piece must be terminal,
  even though the source-end shortcut otherwise allows the remainder.
- Integration: `node --require ./test/no-torrent/support/refuse-torrent.cjs --test test/no-torrent/matroska-track-readings.test.js test/no-torrent/matroska-packet-index.test.js`.
  Use a no-Cues video with a known reorder depth of one and packets at
  0, 0.5, 1, 1.25 in decode order: the latter two establish half-open
  coverage at 1, but not the absence of the exact sync at 1. Vary the
  next Cluster: unavailable (must ask for it), an exact sync at 1 (admit
  the correct preceding decode records), or a non-sync at 1.5 (now
  refusal is terminal, before reading any farther). Repeat the same
  request after the byte arrival and after the answer; assert the
  index's kind and packet identities and actual read boundaries, not
  elapsed time. Probe cuts at 1.125, 1.25 and 1.375 against the returned
  index: the actual frontier 1.25 proves absence only below itself.
  The same prefix must suffice for transcode without
  reading the later Cluster. Vary the final-piece flag: without an exact
  closing sync, a last piece must wait for remaining source bytes,
  including packets beyond the requested presentation time, then admit
  all remaining decode records at the track end. Check both the container
  and direct packet reader; the existing cue and multi-track tests guard
  other read modes. No artificial epsilon or time delays are needed.
- Rules and exit: static torrent guard, refusing preloader, runner timeout
  and bounded async tests. New copy cases are TODO initially and must fail
  with admission instead of backwards refusal, or premature stopping /
  repeated needs-index instead of progress. The transcode control must
  pass. Full required CI uses `bash scripts/check.sh test`; mutation
  testing follows implementation.

### Mutation follow-up (AC2)

- A direct copied audio interval and a mixed copied-audio/transcoded-video
  interval stop at their ordinary half-open frontier with later bytes withheld.
  This varies both the track type and each track's individually selected mode.
- A reordered no-Cues video has the exact closing sync before sufficient tail
  coverage. Withhold the later cluster: the read must request it rather than
  declare coverage. Give the bytes that settle the tail: admit the two
  preceding packet identities and read no farther.
- Read a far cued video stretch, then a middle stretch that adjoins it.
  The opening stretch holds the closing sync but has a reordered tail below
  the cut. For a final-marked copy, the middle stretch settles coverage
  without an exact sync of its own. Read the opening stretch from bytes held
  by a reader with an explicit range bound. Check the original two frame
  identities and their serialized byte ranges including track declarations,
  no read of the held later stretches, and no byte reads on repetition.
  Probe later exact cuts against the returned index to ensure it does not
  present unnecessary later parts as covered.
- Feed an actual PacketRecords table a growing reordered prefix of 128
  non-sync records at or after the cut. One closing-sync search per appended
  record must not rescan the prefix: count timestamp inspections rather than
  wall time, then add the exact sync and verify it remains found on a repeated
  call and after another append. This guards incremental lookup work and
  correctness independently of the cache's representation.
- Exact commands are the guarded unit and integration commands for review
  corrections above. Assert the strengthened cases against the relevant
  deliberately regressed predicates (coverage, per-track mode, joined
  closing-sync proof and incremental search), then restore the implementation
  and require all targeted tests to pass. No torrent or remote process is used.

### Second review correction tests (AC2)

- Scope and risk: high-risk PacketIndex opening-cut admission and the
  Matroska direct and container packet walking lifecycle (including held
  bytes and packet table reuse); the synthetic MOV test names distinguish
  muxed output and eligibility judgments from actual publication. No new
  torrent, encoder, viewer, storage policy, or publication path is exercised.
- Unit: `node --require ./test/no-torrent/support/refuse-torrent.cjs --test test/no-torrent/packet-index.test.js`.
  Vary a missing opening sync with no earlier sync versus a covered
  interval containing no packet presentation start: both must initially
  wait, including at a frontier strictly below the requested end, then be
  terminal with the existing precise reason once covered. Check both
  kindFor and inputFor, repeated calls, an exact closing sync when present
  and proof of absence otherwise. The same non-copy requests retain their
  former answers.
- Integration: `node --require ./test/no-torrent/support/refuse-torrent.cjs --test test/no-torrent/matroska-track-readings.test.js test/no-torrent/matroska-packet-index.test.js`.
  A depth-one no-Cues EBML source with non-sync pictures at 0 and 0.5,
  then sync at 1 and inter-picture at 1.25 settles the opening absence
  of copy 0..1. A source with a sync at 0, then sync at 1 and an
  inter-picture at 1.25 settles the empty request 0.5..0.75. Withhold
  bytes establishing coverage first. On direct and container paths,
  assert byte requests, terminal reason and stable repeated answers
  without further reads. Non-copy controls preserve prior semantics.
  For progressive lookup work, start with a reordered prefix and give
  one cluster with one non-sync picture at exactly the closing PTS per
  interrupted retry, then the exact sync; require the previous prefix
  retained, no premature answer, correct admitted decode records and
  no read of unrelated tail bytes. Count actual record PTS inspections
  cumulatively over each series of interruptions (not wall time) at
  16, 64 and 256 appended pictures. Fourfold growth in input must
  remain at or below the geometric midpoint (8) between linear (4)
  and quadratic (16) growth. Switch cuts and repeat. Reuse the closing
  lookup with equal-length replacement tables and after truncation plus
  regrowth to the same length, changing the expected sync both ways.
  Retire a container reading via IndexMemory and read a source with the
  opposite closing-sync outcome under the same source key. Neither an
  obsolete found sync nor an absent-sync proof may be reused. Bookkeeping cardinality is an implementation invariant
  reviewed separately when private state is not exposed.
- Rules and exit: static torrent guard, refusing preloader, bounded
  tests under runner timeout; the new TODO cases fail before the
  correction by repeat needs-index after coverage or by superlinear
  cumulative inspection count, not by fixture failure. Full required CI
  uses `bash scripts/check.sh test`; mutation follows implementation.

### Second review mutation follow-up (AC2)

- Append a sync one Matroska tick beyond the closing cut before the exact
  closing sync, with the reordered tail still at the requested time.
  Both direct and container walks must request the next cluster, not settle
  the cut. In the packet owner also query a sync one millionth of a second
  beyond the cut, switch from absent to present and back, and clear and
  regrow the table to its previous length without that sync.
- Retire a container reading with either a found or absent closing sync
  and read the opposite source under the same file key.
- Begin an interrupted later cued reading, then walk an earlier stretch
  that joins it. Keep the Cues held and append one non-sync cluster at a
  time while the cut remains unsettled. Count PTS inspections of the
  earlier table (identified by its first frame at zero): none may occur
  across those retries. The later exact sync settles the joined request.
- Run the same guarded targeted commands. The suffix-time and joined
  prefix-rescan mutants must fail these checks; restored code must pass.

# Design

The measured ticks, durations and sync flags appear in meta#604. PacketRecords
iterates by decode position while matching presentation time. PacketIndex's
existing start search walks backwards from the first presentation match and
may cross an exact sync appearing later. Its earlier interval's presentation
filter also excludes the later-presented packet. The packet slice, not
presentation filtering, must own copied video packets and byte ranges.

Find the first exact sync record at both requested cuts (unrounded source
presentation times); share one lookup rule across starts and ends. Use the
existing block search and ordered fast path, mapping positions across record
parts. Select the decode-order slice [start, end). At proved final source end
use the remainder under the existing final-piece/floating-point rules.
Equal or backwards decode positions are invalid. Keep existing interval
coverage checks and terminal reasons for an empty interval or absent decode
start. If the prefix may still contain the missing sync, return needs-index;
if coverage proves its absence, refuse with video-copy-cut-is-not-a-keyframe.
Do not apply these changes to video transcode, audio or subtitles.

SegmentInputs passes the slice's packet and byte ranges into admission;
MatroskaInput writes distinct byte identities even when timestamps match.
The synthetic integration regression must check actual muxed copied packet identities
and piece and neighbor publication-eligibility judgments for adjacent inputs and
a combined run. Actual segment publication is checked on Home Assistant (AC3). If a downstream
component drops a selected packet, correct the first component that does so.

Include requested source cuts and, for copied video, the admitted count and
first/last presentation timestamps at EncodeInputs' existing packet-input
success log. Document the contract in container-architecture.md and logs.md.

## Review corrections

An exact closing sync at or before the opening sync in decode order is
contradictory even when a request marks the last piece of the source. Refuse
it before applying the source-end shortcut; the final source exception does
not override a known backwards cut.

The Matroska reader currently stops when the reordered tail covers the
half-open interval and publishes coverage equal to the requested end. That
is not sufficient to settle a missing closing sync. A video-copy walk must
continue until the exact closing sync is known and interval coverage is
established, the reordered tail proves the closing time was passed, or the
track ends. The same proof must be passed to PacketIndex: report the actual
established coverage frontier, never a fabricated epsilon or a requested
time that loses the proof of absence. A final-marked request with no exact
closing sync must reach the end of the track. Preserve non-copy and cue
reading behavior; use the requested track's mode and existing reorder depth.
The reader's stop predicate and emitted proof must agree, including joined
record parts and repeated invocations on the same prefix. Check other
progressive packet readers for the same non-progressing answer path.

## Second review corrections

Admission and reading must agree about an absent opening as well as closing
sync. Once coverage proves the opening cannot arrive, an empty video copy
interval or missing decode start is terminal with its existing diagnosis;
the absence of a particular required sync with an earlier decode start
retains the non-keyframe diagnosis. If the read is genuinely not covered,
waiting remains valid. Maintain all non-copy behavior.

The closing-sync lookup must retain progress across BytesUnavailable retries
of the same active cut, not only across records appended within one
invocation. Keep that progress with the existing packet reading/table
lifecycle: one active cut per relevant owner, not a map growing with viewer
requests; use weak table identity or equivalent ownership. Resume from
the examined prefix for a stable append-only table. Reset when the active
cut changes, its table is replaced/truncated, or its reading is evicted;
do not retain a stale positive or negative answer. A table-level sync index
is acceptable if it is the existing record owner's index and its memory is
accounted. Neither approach may add a chosen cap or repeated prefix scan.
The deterministic acceptance check counts record inspections across actual
successive interrupted walks with newly held bytes, including direct reader
and joined container paths where relevant, and proves cumulative work grows
in proportion to appended records. Keep per-mode and source-end semantics.

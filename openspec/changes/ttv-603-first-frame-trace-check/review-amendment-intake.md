# #603 review amendment — intake, activation and coverage

This is the bounded correction to the published review findings, supplementing
the existing design and report-shape addendum. It is not a new producer or
prediction feature. Leave #601 independently owned and the offline command
and report version unchanged.

## Archived evidence and capture authority

1. The actual #262/#263 paired inputs and their source-local selectors are
   documented in the retained-evidence README and provenance manifests.
   For legacy browser captures, permit `actions[].page` to be their exact
   archived browser basename (including the literal `.log`); use it only
   as a local selector, never as an opaque typed owner, incarnation or
   cross-archive join key. Honor paired `--page --action` filtering for
   this archive as well as typed logs. Retain the actual archived
   action/revision and locator; unknown owner stays unknown. Typed selectors
   retain the existing opaque identity validation.
2. Parse the exact observed historical prefixes, not arbitrary text or
   guessed identities: #262 browser `[Mac/Chrome batch=N] HH:MM:SS.mmm
   debug: [wait-trace]` followed by v1 JSON, proxy
   `[proxy-client] [HH:MM:SS.mmm] [wait-trace]` followed by v1 JSON,
   and #263 browser `[Mac/Chrome batch=N] HH:MM:SS.mmm debug: [evt]
   HH:MM:SS.mmm [frame-endpoint]` with the actual reported fields.
   Recognize v1 browser, proxy-main and torrent-worker clocks; never use
   their printed wall timestamps as a common monotonic clock. Extract only
   evidence fields actually present with their original file role/line.
   The source-local action in those diagnostics cannot certify current typed
   intent, terminal, incarnation or capture boundaries. Mixed v1 action
   evidence and v2 boundaries still cannot substitute for v2 action proofs.
3. Enforce bounded, format-appropriate intake. The retained preparation
   already used 8 MiB, 12,000 physical lines and 65,536 bytes/line per
   original file/member. Legitimate selected historical records are as
   long as 45,081 bytes; #262 proxy inputs have 5,705/7,056 retained
   physical lines and the paired counts exceed 4,096. Choose/document hard
   caps admitting these actual retained inputs; keep typed-v2's existing
   1,900-byte serialized-record limit. A lower caller limit still fails
   closed; fractional/invalid arguments have `invalid-input`, not a pass.
   Validate actual bytes with fatal UTF-8 decoding before JSON interpretation:
   a valid JSON text after replacing malformed bytes is still invalid input.
4. The #262 original capped exports contain four truncated trace lines
   (synthetic browser 260/280; boundary browser 260/274). Diagnose each
   encountered incomplete line with its exact original locator. They must
   not be silently skipped, synthetically repaired or removed for a pass.
   It is valid to return a specific malformed/truncated-input diagnostic
   and exit 2, or a supported explicit incomplete historical trace with
   exit 1; retain safe supported surrounding historical facts when possible.
   #263 remains a partial historical capture without typed producer bounds.
5. A `partial` capture cannot be upgraded by self-reported bounds. Window
   completeness needs actual external capture boundary evidence or an
   independently recorded immutable capture provenance that verifies the
   corresponding owner scope, endpoint and original sequence extent.
   Ordinary first/last rows, their min/max, a user's reconstructed locator
   or resequenced trace are not that proof. A trimmed/resequenced trace
   must remain incomplete even if internal IDs/ordinals are contiguous.
   Genuine closed streams require their actual begin, matching terminal
   high-water and every distinct sequence. Neither an untrusted
   manifest closure assertion nor missing counterpart can produce exit 0.
   Conflicting records/selector matches cannot have an arbitrary winning
   representative. Keep deterministic conflict diagnostics; action filters
   must actually restrict returned actions.

## Independent activation

6. B4.alloc is required by the independently witnessed allocated B1 and
   actual changed-position/restatement predecessor, even if all B4.alloc
   edges, counters and terminals disappear and the stream is resequenced.
   Distinguish the allocation path from later B4.seek report. Never infer
   a negative restatement decision merely because B4.alloc is absent.
   A due operation that began but lacked its own terminal remains a gap
   even when the action eventually reports an explicit playback failure.
7. Actual torrent URL address payload (`?torrent=...`) decodes via A0.0;
   the independent local-file route does not, and magnet URL goes through
   the magnet field/form rather than the address-payload decoder
   (`server@cdd357b6:public/components/torrent/torrent.js`, loadFromUrl
   and local-file branches). Require or exclude A0.0 from that positive
   route evidence, not the event being audited. If the scenario needs to
   distinguish these controlled inputs, the optional
   `setup.inputRoute` strings are `address-payload`, `local-file`,
   `magnet-url`, `unknown`; omission does not prove a branch.
   An unobserved, optional FrameScope query is not automatically due:
   require its independently selected matching query, and accept a scoped
   reasoned unknown response without inventing a numeric point.
8. An independently due current row whose required producer is unavailable
   until #601 must be `applicability: required`, `state: unknown`,
   `reason: blocked-by-version` with producer issue and a logging gap.
   Do not relabel it generic undecided, off-path or a valid observed unknown.
   This includes due P14 readiness, S0 seek timer, C1.4 stalled recovery,
   Render, Visibility and the affected recovery/release boundaries. A
   negative independent decision remains a legal exclusion; do not make
   every #601 row universally due. Preserve supported #597 Recovery
   evidence as distinct from the absent required downstream producer.
9. P15 remains originally retired. SessionRetry remains in the historical
   row set; a valid SessionRetry record emitted on a pinned published
   schema that contained it is historical evidence, not an unknown current
   event. On the released schema removing it, SessionRetry is explicitly
   retired and a live record claiming that row is invalid. No row count
   may silently shrink to the current delivery enum.

## Honest coverage and review regressions

10. Independently validate published selector mappings both directions:
    deleting all selectors or suppressing orphan-requirement reports must
    not leave the census check passing. Baseline rows retain their historical
    denominator, applicable denominator contains the actual applicable
    obligation strata, and no retired, undecided, excluded, or unobserved
    required occurrence is credited as measured. Explicit validly observed
    unknown work can have full logging but unavailable measurement and
    calculation; it is not full merely because a status record exists.
    At each cut, compute integration from the actually admitted path/edges,
    not retrospective graph completion. Keep all four independent report
    axes summing to their actual population denominators.
11. Protect these concrete non-equivalent regressions: partial capture
    upgraded; conflicting evidence chooses a winner; action filter ignored;
    invalid UTF-8 bytes accepted as replacement characters; deleted
    producer selectors/orphan checks accepted; optional FrameScope activated
    without its query; and unavailable measurement mislabeled full.
    Reuse existing AC1/AC3/AC4/AC5 diagnostic tests and exact archived
    fixtures, without new product behavior or compatibility assumptions.

Final material mutation controls (exactly the review report's survivors):

- Assert actual published selectors per active mapped row and a positive
  orphan case that emits `orphan-requirement`; not just row totals.
- Unwitnessed optional FrameScope must stay undecided, not required.
  For retirement validation use an otherwise valid `phase: queue`
  with `dueAt`: historical SessionRetry accepted only on its old schema;
  current SessionRetry rejected, independently valid PlaylistRetry control
  accepted. A malformed phase/dueAt pairing is not a discriminating case.
- Require the missing-capture-boundary diagnostic naming the partial owner;
  a separate proxy loss does not prove that guard worked. In both arrival
  orders of an exact-slot conflict, report `conflicting-duplicate` and
  admit neither assertion, not whichever appeared first.
- Put malformed UTF-8 bytes within an otherwise valid JSON string, with a
  valid-byte counterpart. Select same-name actions on different pages AND
  different actions on the same page. For fractional max-records use a
  capture that would fit the truncated integer; assert `invalid-input`
  rather than accidental limit exhaustion.
- Assert the unavailable device service's measurement coverage explicitly
  is not full, independent of logging/calculation/integration outcomes.

# Test plan

## Scope and risk

| Path under `test/no-torrent/` | Owner or consumer and coverage |
| --- | --- |
| `helpers/mp4-samples.js` | C17: all six callers below, exact attempts (including refused), real total/packet bytes, peak, release and same-owner contention. |
| `sample-runs.test.js` | C17: one-shot reservation, individual growth, refusal with an intact table, dependency pages, and two record owners sharing one grant. |
| `mp4-stated-samples.test.js` | C17: ordinary and fragmented sample geometry, short/exact keyframe grant, declaration versus packet bytes, and a source forgotten while reading. |
| `packet-excerpt.test.js` | C17: MP4 runs, single packet records, and joined Matroska readings plan without materializing packets or asking for memory. |
| `mp4-sample-table-refusals.test.js` | C17: the valid neighbor and malformed or truncated MP4 retain their exact existing outcomes, messages, and no partial packet allocation. |
| `mp4-text-samples.test.js` | C17: fragmented subtitle refusal leaves the picture allocation and cue-walk outcome unchanged. |
| `mp4-cut-movie.test.js` | C17: the same Opus description with 11 bytes is accepted and with 10 is refused. |
| `packet-index.test.js` | P1/P2/P3: deferred transport recovery, partial grant and per-track decoder dependencies, immediate refusal, dispose/redeclare, request parity and the existing proportional limits. |
| `matroska-packet-index.test.js` | M01: the second frame of a fixed lace cannot grow storage, rollback keeps the filler prefix, and an exact grant retries all three frames once. |

Full depth for the changed allocation, decoder ordering, and rollback behaviors.
Use the existing positive and negative controls for unrelated parser,
subtitle, and malformed-byte behavior; do not replace those boundaries.
No production/API, torrent startup, worker, ffmpeg, native listener,
Home Assistant, or Matroska subtitle live-record (M1) change or exercise.
No local whole-file or full-suite invocation.

## Levels and commands

All IM01 cases are `node:test` tests of real IndexMemory and the real
consumer (table, index, container, or parser) with deterministic in-memory
packets or synthetic file bytes. They do not require end-to-end playback.
Run only the exact existing names in [design.md](design.md#exact-locally-admissible-targets-and-their-observed-timings),
one file at a time, and each of the three excerpt and each proportional
case separately. Use the pinned Node 24.22.2 and npm 11.19.1, no ambient
Node options or module path, first `bash scripts/check.sh guard`, then:

```sh
timeout -k 0.001s "$CAP" node --require ./test/no-torrent/support/refuse-torrent.cjs \
  --test --test-reporter=tap --test-name-pattern "$EXACT_ANCHORED_REGEX" "./test/no-torrent/$FILE"
```

Verify static reachability and lock-matched installed packages first.
Default test-file process isolation is required. The initial unchanged
baseline uses the design's observed proxy harness plus prior Linux case
durations. Subsequent runs of the same selections use their measured wall
bounds. A timeout is not an assertion failure. Other cases and the full
proxy pass/fail command (`npm test`) remain in CI Required checks.

## Cases and exact red witnesses

- **IM01.1 SampleRuns:** Keep 85 valid runs, the original rejected 8192- and
  12288-byte requests, and generated answers of the unmodified table.
  The attempt trace is [4096, 8192, 12288], not just successful grants.
  On the second denial the owner holds 4096 packet bytes and requires
  16384 overall. Exactly 12288 admitted allows the 86th run, without
  clearing the larger pending need by pretending it was granted.
  Disposal returns the actual holds to zero. At a separate 4096 grant,
  a packet table blocks a 4096-byte declaration before any read; release
  the table, admit that declaration under the same grant, and forget the
  source. Total bytes become 4096 while packet bytes remain zero, then
  both return to zero.
- **IM01.1 MP4:** A ten-million-sample single run takes 4096 packet bytes;
  the fragmented form additionally reaches the existing scratch peak and
  releases the fragment before returning. For keyframes one byte below the
  full list is refused in at most one turn. The exact allowance retries the
  same allocation: both attempts name the full bytes, and only retained
  declaration bytes (not packet bytes) increase on retry.
- **IM01.1 excerpts:** All three table forms make a positive construction
  request and hold exactly their constituent tables' packet bytes. Exact
  copy and transcode ranges/counts are unchanged; no packets or requests
  are made to plan either. A reserve immediately followed by release would
  still add an attempt.
- **IM01.2 P1/P2/P3:** At zero allowance the transport index requires 8192
  and owns zero bytes; at exactly 8192 it recovers both original records,
  and disposal returns held and packet bytes to zero. Two tracks under
  8192 total hold one block pair and require 16384 total; under exactly
  16384 both tracks retain their original packet order and dependency
  indexes. Immediate refusal does not create a dependency, disposal does
  not resurrect pending records, and both request APIs refuse then
  return the covered track when granted. Both proportional forms at
  sizes 1500 and 24000 keep their original timing/ratio and no allocation;
  both require 8192.
- **IM01.3 lace:** 55 original records occupy 8192 bytes before the second
  frame requests 8192 more; the exact refusal does not alter prefix,
  length, allocation or actual owner bytes. Grant 16384 total, then
  expect length 58, timestamps [0, .02, .04], and the last three
  one-byte frame addresses exactly once. Dispose and read zero owner
  bytes. Removing rollback produces length 56 even if byte counts agree.

On the untouched allocation paths (TODO only for changed cases), legacy
inputs, exact results, and refusal assertions still hold. The expected
first failures are named by the new owner assertions: SampleRuns and
excerpts see zero held/packet bytes, MP4 sees zero packet or declaration
delta, P1 and P3 see zero required rather than 8192, P2 sees zero rather
than its expected ownership/required tuple, and the lace sees zero rather
than its first 8192-byte hold. See the design for mutation controls and
exact retained geometry. No new local test names.

## Rules and exit

Keep the actual port disconnected and the five existing substitutes in
the first local witness commit. Save that diff and marker-only removal
patch before rewiring. In the second local commit remove exactly the five
substitutes, archive this change, and remove only those TODO marks.
Preserve witnesses and every original unrelated assertion. No arbitrary
sleep, new timing threshold, or broadened local checks. Independent
mutation/review distinguishes refused observation, real accounting
and release, pending decoder state, and lace rollback without editing
assertions. One folded test-only commit with a changeset reaches review
and Required checks; release gates are outside this local work.

# Tasks

## Acceptance criteria

| id | criterion | check |
|---|---|---|
| AC-F1.1 | from 8 s the first packet is the one of 7.999667 s; `kindFor` and `ranges` agree | `packet-index-search.test.js`, real `PacketIndex` |
| AC-F1.2 | a packet that a cut divides is kept | the same |
| AC-F1.3 | at most one packet twice, none that ends after 0 s missing, over the grids of the design's table | the same; the stated starts are calculated |
| AC-F1.4 | `judgeNeighbors` accepts the new start and refuses the old one | `sound-cut-neighbors.test.js`, real functions |
| AC-F1.5 | F07 and F13 with the sound not shifted end `confirmed-sound`, and no line has `neighbor-discontinuity-soun` | Home Assistant, after the release |

AC-F1.1, AC-F1.3 fail on `origin/main`. AC-F1.2 and both halves of AC-F1.4 pass on it and guard the correction.

## Work

- [x] Tests (test writer). Two present tests select sound whose packets overlap and state the old rule:
  - `packet-index-search.test.js`, "an audio interval is found by search ...": `selectedByRule` takes the condition on the
    next packet;
  - `packet-index.test.js`, "copied audio with sync packets retains its packet ...": the second packet moves from 1 s to
    1.25 s, so the first one does cross the cut. Neither file is named in `test-double-registry.json`.
- [x] `services/media/container/PacketIndex.js`, `#decide`: the condition of the design.
- [x] `docs/encode-architecture.md`: where a run of copied sound starts.
- [x] One changeset (patch), archive of this change, one commit.

## Test plan

### Scope and risk

- In scope: `PacketIndex.#decide`, copied sound (high: every reader of `inputFor` asks it); `judgeNeighbors`, unchanged
  (low: the two halves of AC-F1.4).
- Out of scope: run input, download map and ffmpeg. They take the packets `inputFor` states.
- Nothing here starts a torrent: packet facts and pure functions.

### Level and command

Unit, the real `PacketIndex`, `blockSeconds` and `judgeNeighbors`:

    node --require ./test/no-torrent/support/refuse-torrent.cjs --test \
      test/no-torrent/packet-index-search.test.js test/no-torrent/packet-index.test.js \
      test/no-torrent/sound-cut-neighbors.test.js

AC-F1.4 is in `sound-cut-neighbors.test.js`. `piece-completeness.test.js` holds stand-ins of the segment format with an
open lead of the test-double registry, so a change of it is a change of those stand-ins.

### Cases

- AC-F1.1: a cut 0.333 ms after the next packet's stated start; a next packet that starts exactly at the cut; `kindFor`;
  re-encoded sound at the same cut.
- AC-F1.2: a cut inside a packet; inside the track's last packet; a following record that goes back in time.
- AC-F1.3: 48 kHz and 44.1 kHz, with and without `CodecDelay` (cut to whole nanoseconds), stated starts in whole
  milliseconds and exact, the four grids of the design with cuts in whole milliseconds, two hours each.
  Ten minutes of sound are enough in place of two hours: each of the four grids then has the same places of a cut among the
  packets of 48 kHz as in two hours (2, 16, 64 and 8 of the 64 ms in which the packets repeat), and the old rule still
  repeats two packets at 4 to 74 cuts of every grid with `CodecDelay`, at both rates.
- Not covered: sound whose packets overlap by more than their rounding, apart from the search test's drawn tracks.

### Expected failures before the code

AC-F1.1 (three tests, one of them the search test over drawn tracks) and AC-F1.3 (the two tracks with `CodecDelay` and
starts in whole milliseconds). Every other test passes.

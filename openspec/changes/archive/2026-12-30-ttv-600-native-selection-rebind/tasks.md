# Test plan: current native soundtrack selection rebind (AC5)

## Scope and risk
- Shared delivered-path reducer and its literal paired replay in `test/no-torrent/delivery-trace-replay.test.js`: high risk false current proof from stale selection or invalid physical lifetime. No product playback, scheduling, browser, network or torrent changes. Existing R8, R7 and R5 contract controls stay unchanged. The previously failing server real-owner B/0 test remains independently protected.

## Types and levels
- Unit, deterministic validated typed traces with distinct owner clocks and exact native handoff: `node scripts/check-tests-start-no-torrent.mjs` then `timeout --kill-after=2s 8s node --require ./test/no-torrent/support/refuse-torrent.cjs --test --test-reporter=spec test/no-torrent/delivery-trace-replay.test.js`.
- CI runs the repository-wide `npm test`; actual field is separately authorized on HA, never on Mac.

## Cases and controls
- Real group A/slot0 completes and has a native physical audio buffer. The same browser/player/scope changes to group B/slot0, and B has a distinct actual body, parse, append and range on that same live native buffer. Ordinary B attachment can reference the prior exact creation or valid rooted attachment; its new logical identity belongs solely to the current B evidence, not prior A body/range. Both valid routes prove B's cut. Query earlier cut separately and preserve A's independent accepted body and range.
- Change one identity or witness: foreign owner/consumer, different physical buffer/type, absent root, actual physical retirement, or cross-revision new selection. Every variant remains a blocking gap, no coverage from the former buffer lifetime. Muxed physical membership is governed independently by the unchanged existing R8/R5 controls.
- Remove B's accepted body or parser dispatch, leaving A's exact physical work and the current B observations. Neither satisfies B. No forged transfer, retained bytes or media range credited.

## Rules and exit
- Validate every typed record and negative variant. AC5 TODO fails precisely at same-scope ordinary rebind on released source; no fixture-only failure. Guarded focused run, test-only commit and unmark patch. No real startup, browser or HA.

## Deterministic implementation evidence

- [x] Protected RED for both explicit native root and valid attachment rebind, with existing 90 replay checks unaffected.
- [x] Guarded exact focused suite: 92 passed, 0 failed, pinned Node 24.22.2.
- [x] Mutation omitting exact scope killed both new controls.
- Full CI, published package parity and matched operator-owned field evidence remain distinct gates.
- [x] Existing server actual-owner B/0 test passed 1/1 against the staged corrected package; official previous package restored in the server worktree.

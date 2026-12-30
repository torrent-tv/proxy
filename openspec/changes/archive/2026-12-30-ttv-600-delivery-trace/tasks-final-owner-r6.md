# Shared replay: final owner boundaries

## Scope and risk

The [R5 paired owner contract](https://github.com/torrent-tv/meta/issues/600#issuecomment-8230530687) and [final HTTP closure](https://github.com/torrent-tv/meta/issues/600#issuecomment-8230930674) govern accepted replay proofs. The shared reducer's four exact joins are high risk and checked in `test/no-torrent/delivery-trace-replay.test.js`. Fixtures use typed owner tape and per-producer monotonic clocks. They do not replace the actual R5 HTTP and browser owners already exercised in the guarded owner suites. The separate-audio inventory boundary comes from the paired browser capture `server-r5-actual-paired-replay.jsonl`, browser sequence 6: the current audio selection differs from the picture cut selection even though player and action scope match. No producer, application behavior, scheduling, deployment, historical #597/#598 tape, or live playback is changed.

## Types and levels

Shared replay unit regression, with Node 24.22.2/npm 11.19.1: run `node scripts/check-tests-start-no-torrent.mjs` first, then `timeout --kill-after=2s 7s node --require ./test/no-torrent/support/refuse-torrent.cjs --test --test-reporter=spec test/no-torrent/delivery-trace.test.js test/no-torrent/delivery-trace-replay.test.js`. No new end-to-end or producer integration needed for the isolated replay failures.

## Cases and oracle

- **RC15 / R5.9 (AC-4/AC-5):** Actual typed HTTP shape in the admitted prefix: the same request's timed begin, timed local EOF (failed for 202/503, cancelled for socket close before status) and compatible untimed enclosing end/discard. One exact interval, sum equals union, complete, and the actual operation disposition does not become successful. Exclude the terminal at an earlier cut or falsify only the enclosing terminal's outcome: the interval group remains incomplete. Keep the existing successful and overlapping envelope controls.
- **RC2 / R5.1 (AC-3/AC-5):** A successful actual MAIN parse cites its own current fragment/chunk; ready cites that result, and audio's current consume release and terminal name the checked MAIN clock and separate audio identity. A same-coordinate ready without the actual parse predecessor leaves cached audio blocked and does not complete parse. Preserve independent MAIN/audio selections and all discontinuity/owner/part controls.
- **RC11 / R5.5 (AC-5):** A current exact successful adopted-position terminal at media zero establishes the cut. A standalone same-scope/operation position observation cannot; neither can future or unrelated terminals. Refresh older positive cut fixtures to the consumed terminal shape while preserving their original values, times, owners and unrelated assertions.
- **RC6 / R5.4 (AC-3/AC-5):** The exact current player's same-scope inventory terminal declares separate audio under the actual audio selection, not the picture selection. Current picture proof remains valid; a matching released audio item must have its own exact audio range. Matching audio buffer proof fulfills that obligation; absent audio evidence or a range from another selection cannot. Keep the current-picture, wrong-owner and missing-range protections.

## Rules and exit

Validate fixture tape before replay; use deterministic timestamps and no timers, network, worker or torrent entry points. Mark each new regression TODO by AC. Run the named command on isolated prior paired replay code at `e72df465` / folded `8c6a30fe` with the proposed tests overlaid: expect failure from an unresolved measured HTTP begin on compatible failed/cancelled completion, a legacy clock accepted without MAIN parse, a generic position wrongly accepted as a cut, or the omitted separate audio obligation. Full `npm test` exit belongs to CI; no local full run.

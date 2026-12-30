# Proxy shared contract and replay: round-three acceptance checks

## Scope and risk

This supplements the existing shared-contract/replay plan. High-risk replay proof boundaries are tested in `test/no-torrent/delivery-trace-replay.test.js`; `delivery-trace.test.js` is in scope for shared contract validation if needed. Producer and host integration are outside this focused supplement and remain covered by the primary plan. No real torrent, browser or Home Assistant is used.

## Levels and commands

Unit replay and contract checks (AC-2 and AC-5): `timeout --kill-after=2s 7s node --require ./test/no-torrent/support/refuse-torrent.cjs --test --test-reporter=spec test/no-torrent/delivery-trace.test.js test/no-torrent/delivery-trace-replay.test.js`. Static guard: `node scripts/check-tests-start-no-torrent.mjs`. Focused lint: `npx biome lint test/no-torrent/delivery-trace.test.js test/no-torrent/delivery-trace-replay.test.js`. Full repository exit remains `npm test`; application and field checks remain in the primary plan.

## Cases and oracle

- AC-2: Compare a fully identified accepted body to the same record missing only stream with an explicit missing-identity reason. Preserve player, selection and observed bytes; the latter cannot prove selected transfer completion.
- AC-2: Compare the same-scope page-held init with its exact earlier page witness, changing only the reason from retained-page to retained-proxy. The latter cannot grant page-held reuse and reports missing evidence.
- AC-2/5: Compare a final native marker and terminal receipt with an ordinary payload dispatch, matching receipt without endpoint, and a sample-only receipt counter. The latter may establish the matching causal lane but cannot establish complete delivery. Validate every input record against the shared contract.

## Rules and exit

New tests are deterministic, marked TODO by AC, and must fail on the old product for the intended acceptance reason rather than setup. No real network or timers are involved. The full CI exit is `npm test`; the coordinator controls full-suite execution.

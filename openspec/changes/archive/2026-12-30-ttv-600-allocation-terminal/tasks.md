# Allocation refusal before media selection: shared replay test plan

## Scope and risk

- `contract/delivery-trace-replay.js`: current browser allocation refusal is a
  terminal replay boundary, not a completed allocation or a media item. High
  risk is falsely certifying a different request, action, scope or owner;
  `test/no-torrent/delivery-trace-replay.test.js` checks the full owner tape
  and counterexamples.
- Browser allocation is owned and tested in server; proxy producers, wire
  vocabulary, previous trace replays, transport, forecast and playback
  behavior are outside this correction. No new I/O or torrent entry points.
  Docs, version metadata and the plan do not have separate runtime behavior.

## Types and levels

- Shared reducer unit for AC-5 (typed browser records from the existing
  allocation shape; no fake media): run
  `node scripts/check-tests-start-no-torrent.mjs` then
  `timeout --kill-after=2s 7s node --require ./test/no-torrent/support/refuse-torrent.cjs --test --test-reporter=spec test/no-torrent/delivery-trace-replay.test.js`.
- The isolated browser-owner producer regression belongs to server. AC-5's
  live OFF/ON open and unbuffered seek remain governed by the accepted field
  protocol. The capacity-rejected measurement is not a matched healthy leg.
  No new live action is part of this reducer regression.

## Case coverage

- A canonical open links to the original input. Current B1 dispatch, receipt
  and terminal refusal have one operation and request; request zero is a valid
  boundary. For the actual native shape, they also have the same explicit
  attempt, wire, association and lane; the earlier direct shape has none.
  Replace each physical coordinate independently at each of the three
  native observations to check the immutable boundary identity. The cut covers all 38 inventory rows, locates the exact failed
  B1 disposition and yields no invented media or buffer proof.
- Replace just one observed coordinate with a different operation, request,
  scope or terminal reason, revoke the receipt or terminal without creating a
  capture-sequence hole, change the locator request or input timestamp, or
  move the refusal later than the cut. Retryable refusal, a different B1
  operation kind and a successful allocation do not witness terminal refusal.
  The existing reviewed successful allocation and prior terminal scenarios
  remain in the same file as controls.
- No time delays, quantity limits or fragment boundary variations apply:
  this path has no media to serve, and all causality comes from owner scope
  and order, not elapsed time or file data.

## Rules and exit

- Use only opaque fixture identities and deterministic local clocks. Every
  substituted input still validates. Mark both new shape tests TODO AC-5. At
  `aaf8812c`, the named command must report two failed TODOs because the actual
  B1 refusal cannot witness the cut, not because of an invalid fixture.
- Prove the new acceptance with distinct hostile input variants and a fresh
  mutation pass after implementation. Full `npm test` is the CI exit
  criterion; neither a local full suite nor Home Assistant is touched.

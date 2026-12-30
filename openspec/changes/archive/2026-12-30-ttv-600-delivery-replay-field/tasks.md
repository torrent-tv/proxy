# Test plan: exact field delivery replay (AC5)

## 1. Scope and risk
- The shared reducer in `contract/delivery-trace-replay.js` is covered in `test/no-torrent/delivery-trace-replay.test.js`. Historical/retired ownership, exact parser-to-init derivation, and required cut-local media proof are high risk because an incorrect successful trace would hide missed delivery. Project only the recorded observations.
- Browser/proxy production owners, wire capture and playback policy are out of scope for this test plan; their implementations and tests are separate. No transport, torrent, HA, real timers, browser or external service is started. The full protected prior reducer tests continue as regression controls.

## 2. Types and levels
- Unit, literal browser/proxy typed stream to the released reducer: `node scripts/check-tests-start-no-torrent.mjs` then `timeout --kill-after=2s 8s node --require ./test/no-torrent/support/refuse-torrent.cjs --test --test-reporter=spec test/no-torrent/delivery-trace-replay.test.js`. This exercises R8-3, R8-5, R8-6 under AC5.
- Full exit: `npm test` in standard CI. End-to-end paired field is a separate operator-owned acceptance and never a substitute for controlled record tests.

## 3. Cases and controls
- A new/current attachment may cite exact creation of the same live native buffer across a revision or seek; it demonstrates native lifetime, not retained bytes. Vary predecessor presence, browser/consumer/player/selection/physical buffer/track type and witnessed retirement. Preserve stale origin rejection.
- A matching complete retention sample that does not cover the target is affirmative off-target historical observation, not a current missing append. New current append/range has independent exact proof. Missing/incomplete/not-matching retention cannot prove bytes; a true missing selected item stays a gap. Use sample wholly before the target; existing endpoint/empty tests still control a cut that actually selects retention.
- Earlier completed media append ACKs ending exactly at target (video) or just before it (audio) are historical, not missing bounds or proof of target coverage when a separate selected item supplies the current range. Keep their observed ACK evidence; a real missing selected range and a later removal leaving only the earlier range still fail.
- Actual partial removal preserves surviving target range on the same buffer without retroactively proving which removed bytes came from an item. Empty/out-of-range removal and actual retirement cannot prove current readiness. Check interval boundaries and prior/future cut order.
- Successful exact playlist body/parse is completed for page work without pretending it produces an append. A concurrent independently witnessed pending request or historical selection is not a missing append of the witnessed current item. Preserve the prior test requiring actual selected separate sound or a named gap; old or missing inventory is not current separate audio proof. No later terminal may be borrowed by an earlier cut.
- For parser-produced init, the init item's own validated map body and an explicit exact earlier successful parser result for its parent media jointly allow the init ACK; empty is the expected range. Vary missing or wrong parser ref/chunk/selection/scope/stream/player and no accepted map; neither a parser alone nor a foreign map nor later evidence suffices. Do not give init a nonempty media range or credit unrelated fragments. Prior same-item cut and R7 named terminal cases remain intact.

### Exact review-boundary controls
- A physical retirement reported as `discard/superseded/replaced`, not merely `end/success`, invalidates the native lifetime across revisions and current retained range. Test both; the unretired same owner remains a positive control.
- Same-scope attachment bridges must be grounded in an exact native B9 creation or valid muxed logical membership, not an unrelated event or wrong physical buffer or type. A later cross-revision exact attachment cannot launder a false prior bridge.
- Separate sound overlapping the selected picture but ending at the half-open seek target is not current audio proof. Require independently observed audio covering exactly the selected target; preserve the earlier audio observation and accept the inclusive-start control.
- A newly observed parser-produced init ACK on an already populated native buffer retains exact own map, parser and physical ACK evidence, but claims no media seconds from that existing buffer. The earlier independent media append retains its own ranges. Removing the map admission still fails.

## 4. Rules and exit
- Synthetic opaque IDs and independent producer clocks, contiguous sequences, no field-file dependency in tests. Each new test is marked `todo: AC-5` and must reproduce the named old-reducer false gap (or old loss of positive proof), not fixture validation or a missing symbol. Controls remove/mutate one witness while preserving valid typed stream envelopes.
- Focused RED and protected test-only commit, then unmark patch for the isolated implementer. Use bounded CI for the full suite and an independent focused mutation pass following implementation. No repeated unchanged test runs.

The [R10 test plan](r10-test-plan.md) extends this replay coverage with the
literal third field capture and the source-owner handoff.

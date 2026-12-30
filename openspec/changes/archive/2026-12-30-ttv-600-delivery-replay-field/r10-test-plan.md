# Test plan: exact third-field delivery replay (AC5)

## 1. Scope and risk

- `contract/delivery-trace-replay.js`: native receipt and counter occurrence, cut-local separate audio and historical loss. High risk: an overlong native prefix can import an unobserved fact; a falsely completed or unjustified pending buffer can hide an actual gap. Covered by `delivery-trace-replay.test.js` and `delivery-trace-third-field.test.js`.
- `utils/wait-trace.js`: physical job lifetime versus viewer demand, exact current membership and source bounds. High risk: losing a real begin or borrowing work from another source lifetime. Covered by `actual-action-trace-review.test.js` and the paired owner harness in `delivery-trace-producers.test.js`.
- Playback, forecasting, dispatch policy, encoder/transports, server/browser producers and contract schema are unchanged. These checks never load an application entry point, run an encoder, or contact a torrent or network peer.

## 2. Types and levels

Run `node scripts/check-tests-start-no-torrent.mjs` before the focused tests. The unit scope replays the full typed tape and bounded copies with individual invalid witnesses; integration passes real owner callbacks and paired fake native endpoints through the contract. Run locally with:

```sh
timeout --kill-after=2s 30s node --require ./test/no-torrent/support/refuse-torrent.cjs --test --test-reporter=spec test/no-torrent/delivery-trace-third-field.test.js test/no-torrent/delivery-trace-replay.test.js test/no-torrent/actual-action-trace-review.test.js test/no-torrent/delivery-trace-producers.test.js
```

CI runs `npm test` and required checks. The separate end-to-end acceptance is a fresh authorized Home Assistant paired capture on published versions, with all observed cuts and 38 rows, no new true gaps, and an ON/OFF report that does not claim a causal overhead from different initial conditions. This test fixture is not that field pass.

## 3. Cases and controls

- R10.1: grouped repeated equally sized, sparsely counted native body receipts follow the epoch and side of their own matching header sample. At each cut read exactly the dispatch observed by that receipt, never later bytes or a final. Change sample order, remove or regress a count, change its epoch/lane/request/scope, remove successful admission, supply competing equally valid sends or a different request attempt. A valid after-edge tape and cancellation are regression controls.
- R10.2: drive the adopted seek of a live viewer to zero demand, fire the F1.v, F1.a and F2 begin callbacks of the actual owner, join the matching new revision and end; assert one unchanged job at the actual callback time, source/file/output/run identity, no retired dependency or early satisfaction. Failure/cancellation end, absent begin, non-opted source, expired/evicted lifetime, wrong file/output/viewer, different token, duplicate events and capacity may not fabricate starts, attach incorrectly, or suppress genuine loss. Replay the produced owner stream without changing its records.
- R10.3: at picture ACK the exact known separate audio must still be pending without an ACK or range. Its later ACK and owned matching range complete it, not the earlier cut. Remove or change present audio inventory, accepted body, parse, queue/release/dispatch or current buffer membership; and after ACK remove, mis-scope or move the actual range. These remain explicit missing evidence, with no borrowed future completion. An unrequested or unrelated pending item cannot satisfy current audio.
- Literal closure: validate all 19,871 typed records, the complete owner sequences and all actual delivery-cut selectors. Require all 38 row outcomes per cut, 55 covered initial cuts, and 60 explicitly incomplete seek cuts due solely to the original source-owner loss at proxy sequence 8401. Neither older historical loss nor an unavailable observation is rewritten.

## 4. Rules and exit

The focused command must expose the old false Drain gap, missing observed source begin and false separate sound gap on the released baseline for the named criteria, not a malformed envelope. Tests use controlled evidence and clocks; they neither sleep nor consult a real browser, network, private path or existing field output. Commit tests marked TODO, then prepare an unmark-only patch. Use the same focused command on correction and the independent mutation checks; CI supplies `npm test`.

The baseline literal reconstruction took 14.48 seconds in the bounded
focused run. Its 522 false gaps were 520 Drain missing peers, one AudioList
unknown and one B7.a missing row, independently of the 60 genuine loss
references.

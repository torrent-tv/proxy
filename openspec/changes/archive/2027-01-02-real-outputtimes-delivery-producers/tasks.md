# Test plan

## Scope and risk

Only `test/no-torrent/delivery-trace-producers.test.js` changes as executable code. Serving's track and grid selection, exact read and rewrite evidence, and the encoder's independently positioned video and audio are the main risks. Test these alongside the existing release, replay, cancellation and byte/clock controls. Review the fixture graph for one real OutputTimes per world and both owners sharing it; preserve the independent run-start callback and all process, format, clock and fault boundaries. Runtime owners, contract, dependencies, shared fixtures and workflows do not change.

## Types and levels

OT01.1 and OT01.4 require fixture, import and diff review. The existing Node integration cases for OT01.2 and OT01.3 exercise real serving through Fastify injection and real EncodeRuns at the existing fake process boundary, with artificial disk pieces. Run the exact 20-name whitelist, static guard and runtime refusal preloader in design.md against pinned dependencies and within the measured outer bound. No whole-file run here: the excluded cases start an FFmpeg probe and listen on loopback. No unit or live playback run is needed: neither can observe these combined owner calls with these artificial inputs. The CI exit is `npm test` in proxy, plus required guard and image checks.

## Cases

- Rewrite soundtrack #1 then #2 with published [0, 4, 7.25, 11] and live [0, 4.5, 8.5, 11]. Check the first and next indices and the real read count in both trace modes, plus exact bodies, published stamp values and per-request/output/index raw, stripped and rewritten sizes. Trace off continues to produce no delivery records. Existing null/throw and independent whole/serve verdict cases retain their fallbacks and error checks.
- At viewer time 2, picture's published [0, 1.5, 5, 8] selects #1 where live [0, 2.5, 5, 8] would select #0. Observe the first hold through the actual logger before publication. Existing unrelated #2 publication must not finish #1; the matching publication must still release it and produce exact bytes.
- Prepare video (live [0, 4.75, 8], published [0, 4, 8]) and audio (live [0, 2, 5.25, 8], published [0, 2, 4, 8]). The actual EncodeRuns log must name their respective boundary #1/#2 and literal published/live pairs 4/4.75 and 4/5.25. Keep the existing [4, 8] replay ranges, F1/F2 starts, sparse receipt/byte checks and audio completion. Wrong-file, replacement, invalid clock and retired-owner negatives are unchanged.
- Zero/empty/out-of-range arithmetic, actual fragment timestamp parsing, external media failures and real encoder/torrent/network activity are not stimulated by this fixture change. The first and last selected pieces in the adopted seek and both divergent soundtrack indices are deliberate; this plan does not retest standalone timeline arithmetic.

## Rules and exit

Against the two original geometry alternatives, the focused guarded command in design.md must show exactly these new TODO failures: hold reports viewer #0 instead of #1 (OT01.2), rewrite stamps its second piece at 4 instead of 7.25 (OT01.2), and the run log reports both live starts at 4 instead of 4.75/5.25 (OT01.3). No setup failure or timeout counts as red evidence. Trigger waits by existing publications and signals, not sleeps; test timeouts are backstops. The same assertions run unmarked against the shared real fixture. Preserve 50 declarations and 69 full cases. Independent disposable mutation controls cover the four exact substitutions in design.md; all must fail at the corresponding literal oracle. Full-suite results are required from normal proxy CI.

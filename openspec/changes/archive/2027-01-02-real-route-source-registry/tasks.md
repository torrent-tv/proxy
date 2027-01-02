# Test plan

## Scope and risk

`test/no-torrent/support/all-routes.js` is covered by `http-problem-answers.test.js`; the latter gains one HTTP integration case. Registry state and override precedence are the high-risk areas: exercise registration, both absence points, lookup and isolation, and the existing fault overrides. The two other fixture consumers and the whole suite run in CI. Runtime, contract, package dependencies and guards are out of scope: this changes the fixture, not product behavior. Real torrent startup is prohibited and the existing external boundary stays in place.

## Types and levels

A02.2 uses Fastify injection across the real routes and fixture. Run the exact focused, guarded command and static guard in design.md, including the runtime refusal preloader; the wire-listener case and other consumers are CI-only. A02.1 and A02.3 also require fixture and import-graph review. No end-to-end or live-host test is authorized. CI exit is `npm test` in proxy, plus the normal guard and image checks.

## Cases

The synthetic single-file metadata has 100 bytes, 64-byte pieces and two hashes. Empty POST returns the exact 400 problem; its independently computed key returns the exact 404 before registration; a valid POST returns 200 with the key and version 1; that key returns 202 pending in the same app and exact 404 in a fresh app. Invalid metadata, admission arithmetic, other collection and size boundaries, timeout and cancellation are existing owners' concerns, not this fixture change. Fault controls in design.md distinguish missing lookup, false presence, leaked state and overridden fault precedence. Existing route negatives and HEAD assertions remain intact.

## Rules and exit

Before the fixture changes, the selected test is TODO A02.2 and must fail at the valid POST (500 rather than 200), after both initial checks pass. Use the exact command and 385-second outer bound in design.md, after the static guard and dependency verification. The test's 5000 ms timeout is a backstop, not a wait. No external network, real torrent, worker, media, browser or Home Assistant is used. Mutation controls and a green focused run follow the fixture change; normal proxy CI is required for exit.

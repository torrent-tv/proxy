# Design: identity-cut-removed (torrent-tv/meta#239, field check of 2026-12-22, round 3)

Code anchors are proxy `origin/main` 080e1e5c; re-locate by name.

## 1. Facts

1. `services/viewer/request-demand.js:50-52` `cutOf(value)`: `{ open, closed, identity }` when `open` and `closed` are counts
   and `identity` is a boolean, else null. `:115` `requestDemandSnapshot` returns null (the report is dropped) when
   `cutOf(value.cut) === null`; `:124` stores `cut: cutOf(value.cut)`.
2. `:405` `if (cut.identity) return unavailable("request-demand-invalid", { detail: "identity-cut" })`; `:403-406` the
   other checks on `cut` (`open-cut`) and the epoch.
3. `:407-411`: a repeated `id` among open and closed requests is refused (`duplicate-id`).
4. Tests that carry `identity` in a cut: `request-demand.test.js` (`:151`, `:166-168`, `:176-188`, `:428`, `:471-477`),
   `request-demand-forecast-report.test.js` (`:236`, `:307`, `:323-337`), `playback-readiness-demand.test.js` (`:658-712`),
   `progress-forecast-state.test.js` (`:58`, `:1019`, `:1212`).
5. Docs that state the field: `docs/browser-proxy-contract.md:220` (`cut: { open, closed, identity }`, "`identity` is true
   when an `id` could repeat", "with `cut.identity` true ... kept but makes the forecast unavailable"),
   `docs/playback-start-forecast.md:173-174`, `docs/logs.md:275`, `:280-281`.
6. The page that ships with the server change sends `cut: { open, closed }` (server change `live-request-key-kept`).

## 2. Decisions

1. `cutOf` returns `{ open, closed }` when both are counts, else null; a given `identity` is ignored, not copied and not
   validated (no compatibility rule: one proxy and one server are updated together, and this commit ships first so that a
   report of either page is read).
2. Remove the line at `:405`. `demandJobsOf`'s `summary.report.cut` is `{ open, closed }`.
3. `duplicate-id` (fact 3) stays: it is the check on what the page reports, not on what it says it cut.
4. Update the tests of fact 4: a `cut` without `identity` is the new shape; the three tests that expect `identity-cut`
   (`request-demand.test.js:166-168`, `request-demand-forecast-report.test.js:324`, `playback-readiness-demand.test.js:679-681`)
   are replaced by AC-43; the `deepEqual` of a `cut` drops `identity`.

## 3. Order and pairing

Third proxy commit, after `control-answers-sized-by-owner`. It must be in the add-on release before the server change
`live-request-key-kept` (AC-42) merges; the diagnosis's order (server first) would drop every report of the new page.

## 4. Docs and log

1. `docs/browser-proxy-contract.md:220`: `cut: { open, closed }`; delete the `identity` sentences (`identity` ... "could
   repeat", "or `cut.identity` true").
2. `docs/playback-start-forecast.md:173-174`: a cut of `open` makes the capture invalid (`open-cut`); delete "or of the
   identity map" and `identity-cut`.
3. `docs/logs.md:275` and `:280-281`: the same.
4. Log: none added; the field reading of AC-35 (1) is 0 `request-demand-invalid` after the encode-rate line.

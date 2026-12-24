# Design: Bound container text normalization

## Existing behavior and ownership

`MatroskaContainer.readWorkTags` reads the chapter element via `ElementReader`,
extracts titles through `chapterTitlesOf`, and classifies them through
`isNumberingOnly` before `textList` applies its existing limits. The classifier
belongs to `work-tags.js`, not to the HTTP route or another orchestrator. Each
container interprets its own format; no code crosses that boundary.

## Deterministic parsing

The numbering grammar consists of optional surrounding whitespace, an optional
known chapter label, an optional numbering mark, and a non-empty sequence of
ASCII digits, colons or periods. Whitespace between components is allowed. A
bounded literal prefix search retains Unicode-aware case matching and consumes
the longest overlapping prefix first. Stripping whitespace between components
is deterministic: no whitespace can be assigned to more than one component.
The final token is checked by one search for a character outside its class,
which keeps no state per character. A fixed number of passes gives O(n) work and no backtracking
combinatorics. No new size restriction is needed to preserve recognition.

Terminal NUL padding is a format representation detail, not a work-tag policy.
`container-text.js` therefore owns a pure string helper for suffix removal: scan
backward until the first non-NUL code unit, then return the prefix. This is
O(n) in the worst case and does not change interior NULs or other characters.
Each decoder keeps its current encoding, byte bounds and missing-value handling.
There is no new external dependency or observer state.

This change does not revise the numeric output limit, held-byte ownership or
chapter navigation behavior. It does not claim whole-parser resource bounds;
its contract is the text transformations in scope.

## Measured on 2026-12-24

The functions of `origin/main` at `d0432ad0` and the new ones were compared in
Node 24.23.0 on 17,847,789 strings: every sequence of up to five elements out
of 28. The elements are the eight labels of the old expression, `CHAPITRE`,
`Глава`, `CAPÍTULO`, `ter`, `itre`, space, U+FEFF, line feed, NUL, `#`, `№`,
`1`, U+0663, `:`, `.`, `x`, U+1C83, U+212A, U+D800 and `i` with U+0301. There
was no difference in either function.

A first version tried `chap` before `chapitre` and did not recognise
`Chapitre 2`; the existing test of `isNumberingOnly` found it.

`^[\d:.]+$` and the old expression throw a RangeError on 8,388,592 digits held
in a two-byte string; the search does not on 20,000,000. The new recognition
took 5.1 ms on 10,000,000 digits, and 3.6 ms on the label `chapitre`, two runs
of 5,000,000 spaces around `#`, and `x`. No regression test was added.

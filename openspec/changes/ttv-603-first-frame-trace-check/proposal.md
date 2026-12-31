# Check the actual first-frame trace offline

## Why

A closed pair does not show that the producer recorded every required
operation, and a repeated readiness result is not new work. The
[28 December audit](https://github.com/torrent-tv/meta/blob/9493eed0d030900394ea1dd2e7bab8d05e138dde/research/first-frame-forecast-audit-2026-12-28.md#operation-inventory-and-trace-dictionary)
contains 179 inventory rows, including 117 work rows; only three had both
usable work and matching service at the baseline. [#603](https://github.com/torrent-tv/meta/issues/603)
requires an independent verifier, not another estimator.

## What changes

- Publish one explicit offline checker in the proxy package alongside the
  opening and delivery replays. Use the existing actual contract and reuse the
  focused replays' exact evidence rules; make completeness independent of
  whether target spans fired.
- Preserve the original and supplemental audit populations and their owner
  and path mappings. Diagnose gaps, reconstruct the attributable actual
  critical path and parallel activity, and expose immutable as-of cuts and
  separately reported retrospective findings.
- Stage verification against deterministic fixtures and the specified retained
  logs now. Published, paired #601 evidence is required for final
  cross-component acceptance. Do not edit #601 or use its private branches.

No change to the forecast, playback permission, release conditions, gate,
torrent behavior, or continuity horizon. #265 owns individual numerical
prediction-error attribution; #266 owns integrated accuracy evaluation.

# Record operation forecasts against exact actual outcomes (#265)

The existing first-frame forecast contains partial schedule projections and unknowns, while the actual trace separately records operations. A completed wait cannot show which component was first wrong. Publish immutable, bounded prediction observations at the model's real decision cut, then join saved observations offline to exact owner/operation evidence, retaining any unavailable, censored or unmatched component. This is diagnostic only: no change to the forecast equations, readiness decision, player wait text, or continuity policy.

The #603 checker continues to own all-cut trace completeness; #266 owns integrated accuracy and field population. This work does not edit `scripts/first-frame-trace/` or require new playback for its deterministic acceptance.

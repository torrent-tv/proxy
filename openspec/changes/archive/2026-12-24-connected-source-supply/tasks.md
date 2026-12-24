## 1. Plan

- [x] 1.1 Test: near source missing with historical positive rate and queued arrival; zero delivering peers yields unknown, return to delivering yields numeric. Regression fails on the previous numeric result.
- [x] 1.2 Test: held source and disconnected peer retains the same forecast. Negative guard uses the same scene.
- [x] 1.3 Test: real progress route discards a kept finite result when the last delivering peer disappears, and forecasts when one returns.
- [x] 1.4 Test: source tail without a delivering peer cannot price an arrival by a historical rate.
- [ ] 1.5 Run full no-torrent check with `npm test`; live field check of current source/peer evidence on HA, with a bounded observation and no local torrent.

## 2. Implementation

- [x] 2.1 Carry a tri-state delivering-peer fact from current valid statistics into each source and log it.
- [x] 2.2 Gate shared source service and queued arrivals by that fact; keep local residence.
- [x] 2.3 Archive specification and add changeset after tests pass.

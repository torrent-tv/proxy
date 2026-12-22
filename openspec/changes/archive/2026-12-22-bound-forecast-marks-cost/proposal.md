# Proposal: The marks of one forecast input cost a bounded amount of work per node

Issue: torrent-tv/meta#247. Code anchors are proxy `origin/main` ec269797 (the code of release 2.108.58 for
`services/viewer/stored-forecast.js`).

## Why

Every progress request of a waiting viewer calls `forecastMarks(input)` (`services/viewer/stored-forecast.js`,
called at `services/server/ViewerRequests.js` `#playbackReadinessFor`), also the request that is then answered from a kept
result. `marksOf` visits every node of the input, the per-segment lists included, and `isNoise` tests the node's notation
against every rule of `NOISE_RULES` with `covers`, which splits the notation string once per rule. The notation of an
array entry is the same for every entry (`tracks[].segments[].startSeconds`), so the same answer is computed once per
entry.

Measured on the Mac, no torrent (`waitingViewerScene(t, { pieces: 3092, soundtrack: true, storageBytes: 1e12 })`, 38 544
leaves in the input): `forecastMarks` takes 267-279 ms per call, and the whole progress answer 297-355 ms. On the Home
Assistant host the walk blocked the main thread for about 5 s per request (`loop p99` 4,886-6,891 ms); the container's
health check (5 s timeout) failed and the Supervisor restarted the add-on (issue, "Problem" items 1 and 3).

## What changes

1. `services/viewer/stored-forecast.js`: `forecastMarks(input)` creates one `Map` from notation to "is noise" for that call;
   `marksOf` receives it and asks it before calling `isNoise`. Each distinct notation is tested once per call. The cache
   lives only for that call. The rule semantics of `covers` and `ARRIVAL` are unchanged.
2. `services/server/ViewerRequests.js` (`#playbackReadinessFor`): the cost of `forecastMarks` is timed and written as
   `marks <ms>ms` between `start forecast` and `in all` in the `readiness parts` line.
3. `docs/logs.md` (the `readiness parts` paragraph) describes the field; the P14 row of
   `docs/first-frame-wait-model.md` is updated if it names the parts.

## Out of scope

- What counts as a change of a kept forecast (meta#539): only the cost of computing the marks changes.
- The server's recovery of a transport lost while a file opens (meta#247, server part).

## Can it be undone

Yes: one proxy commit, no stored data, no change to any mark.

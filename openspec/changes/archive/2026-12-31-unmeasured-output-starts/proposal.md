# A film starts on a host that could not measure how fast it makes the output

Issue torrent-tv/meta#574, AC 5.10.

## Why

`benchmarkCopySpeed` (`services/encode/hwaccel.js`) runs once, when the proxy starts, and answers null when it fails.
`EncodeCost.speedForOutput` then answers 0 for a copied picture and for every soundtrack; for a re-encoded picture it
answers 0 where no encoding was measured. At a speed of 0 every arrangement `planEncoders`
(`services/encode/EncodePlan.js`) compares scores alike, so it starts no encoder and stops a running one that has no
speed of its own yet. Only a run can measure the speed, so nothing starts before the proxy is started again. The log
line of the failed measurement promises that the picture "will be planned from its own run instead".

A run states a speed only after it has closed two pieces. The input of a film that is whole on disk is sized from a
measured copy rate. Nothing of such a film is copied, so there is no rate and each run gets one piece. With encoders
placed by the plan alone those runs measure nothing, and the forecast of a waiting viewer stays at
`run-open-unavailable` (measured in the scene of the tests with a throwaway change of the plan).

Given the whole film instead, the first run ends with the film. Its open was noted when a run ends, and a picture's speed
read beside another encoder is not kept, so the forecast stays unanswered until the whole film is encoded where the
start of an encoder was not measured, or where a second encoder works beside. That run also reads the film through
FFmpeg's `cache:`, whose file grows to a second copy of the film, and the disk budget counts it.

## What changes

- Where neither the output nor its run has a known speed, the plan keeps one encoder at the piece a viewer waits for,
  and none beside it.
- As soon as the run has a speed of its own, the plan goes by it.
- The encoder so placed leads to a measured speed, also for a film whole on disk, and the film starts.
- A run's open is noted when it first measures a speed between two closed pieces. Where that piece's encoding explains
  the whole time to it, the time itself stands as the most the open can have been. This holds for a run that reads an
  original file and for one fed packet by packet.
- An open that is not measured is never taken as 0 s where the piece takes longer than the host's startup wait: the time
  a run took to its first piece stands for it, else the whole startup wait.
- The start forecast charges a picture read only beside other encoders the whole of that reading. No offer and no
  admission uses it.
- A file whole on the disk is read without `cache:`, and nothing is counted for it.
- The unknown speed stays unknown: no number stands for it, in the plan, in `speedForOutput` or in the forecast.

# Proposal: The start forecast uses the speed it has measured

Issue: torrent-tv/meta#503.

## Why

Two equal starts of AKNR on proxy 2.125.6 began playback 51.8 s and 88.2 s after the film was chosen (2027-01-02). By the
times its pieces were published, play from 19.0 s and 19.9 s would have gone on without a stop. Two faults of the forecast
held both starts:

1. The picture was measured at 1.16x to 1.61x from 34 s on. The forecast did not use it, because one more sound encoder ran
   during the reading than in the interval forecast. It used a price of 0.39x to 0.51x instead.
2. The copying of the whole rest of the film, 1403 MB, was charged before one piece close to the viewer.

## What changes

1. `services/viewer/resource-schedule.js`, `ratesOf`: a track is served at its measured speed in every interval whose
   running set is contained in the set of the reading; a price serves only a track with no such reading.
2. `services/viewer/playback-readiness.js`, `tailRunsOf`: a piece with no source map weighs its share of the file when the
   rest of the film is cut into runs.
3. The spec `playback-start-forecast` and `docs/playback-start-forecast.md` state both. In the spec `playback-readiness` three
   requirements on the first fragments' completion change with the first: a picture left alone by the sound is no longer priced.

## Impact

Every start of an encoded track. No interface between components and no field of the log line changes. A picture measured
below real time beside the sound is held until a faster reading, also where its price alone would have let it start: 4 of
the 100 logged starts with such a reading (design, "Cost").

# Design: place pieces on the page's clock

## Which clock the page reports on

Media Source: `buffered` = decode time + composition offset - the init's edit + `timestampOffset`. The facts:

1. **hls.js 1.7.5.** `passthrough-remuxer.ts` appends a fragment as it came and never reads an edit list (no `elst` or `edts` in its sources). `initPTS` is the first fragment's decode time
   less its place in the playlist, and `base-stream-controller.ts` (`bufferFragmentData`) hands the SourceBuffer `-initPTS` as `timestampOffset`. The start of a fragment that hls.js states
   is the smallest `tfdt` + composition offset less `initPTS`. So `buffered` less hls.js's time is minus the edit, whatever the offset is.
2. **The rule.** The ISO BMFF byte stream format says that a user agent MUST handle an edit list with a single edit of media rate one as the offset from composition time to presentation time.
3. **Chrome.** `track_run_iterator.cc` takes the edit's media time off each composition offset and adds a leading empty edit.
   The saved page logs state both times for one fragment (`frag-buffered`): 153 picture lines of 62 page logs, Chrome 157 to 162 where the log names it. The page is earlier by 83 or 84 ms in 78 lines, 42 or 41 in 20, 67 in 6, 33 in 5, 80 in 2, 40 in 1, and by 0 in 41; no log
   mixes two values. For sound 21 or 22 ms, the AAC delay of 1024 samples, is the most frequent value.
4. **Firefox.** `MoofParser.cpp` takes `mMediaStart` off and adds `mEmptyOffset`. The web platform test `SourceBuffer-mp4-elst-empty-edit` passes 4 of 4 in Firefox 164 and Chrome 162.
5. **Safari.** Its MP4 parser (`AVStreamDataParser`) is closed. Safari 259 preview passes 3 of 4 of that test: with an empty edit in front of an edit with a media time it applies the first and not the second (0.5833 s where 0.5 is right).
   An edit with a media time alone is not in the test. That it is applied is the byte stream format's demand, not a measurement.

## Why the offset was taken off

The projection came with e6a5368b (2.87.18) and was made exact by cdf36fef. Both rest on one statement, kept in a test: the page's `timestampOffset` takes the init's edit back
(a picture with an edit of 2000 ticks of 24,000 and an offset of -83 ms gave the piece's own times). The times are then right only while the offset is minus the edit. hls.js makes the offset from decode times, so it is 0 for a film whose
first decode time is its place in the playlist, and the edit was taken off twice: by the browser and by the proxy. No measurement of the offset is in the commits, the changelog or the logs.

In the failed run the proxy's place of the film's first picture was 0.042 s and the page's 0.000 (`bufferedSeconds` 10.368666 while the sound was held to 10.411), which holds for an offset of 0.

## The rule

A piece keeps its presentation time when it is served: `rebaseSegmentDecodeTimes` moves `tfdt` by the difference of the two edits. So its own times plus the page's offset are the page's times, and the shared init has nothing to add.
Each fact has one owner: the piece its presentation time, the page its offset, the browser the shared init's edit.

Not chosen: to take back the change of 2.111.3 that leaves out the piece ending at the position. It showed the error and did not make it: before it that piece's media, placed 42 ms late, covered the false gap.
The error was there on 2.106.0 (500 s) too, before the forecast counted that piece.

## The shared init

Its bytes stay as they are served today. Not measured is Safari with an init from a piece made after a seek, whose list is an empty edit of duration 0 and an edit with a media time: the start of `buffered` after
appending such an init and one piece in Safari, against the piece's own presentation time, would settle whether it applies that media time.

## Who reads the placed media

| Reader | Before | After |
|---|---|---|
| the schedule, the held test, the loader's passed pieces | late by the init's edit | the page's times |
| unread pieces, placed between read ones | late by the same | the cuts |
| pieces past the near window, by their nominal cuts plus the offset | the cuts | the cuts; now the same clock as the near ones |
| the first picture (`origin`), the least position and `bufferedSeconds` at the start | 0.033 to 0.084 s late | 0 where the film starts with a picture |
| the forward limit counted from the first picture | reaches past the 120 s window | ends with it; the rule "due when playback reaches it" stays for a film whose first picture is later |
| sound with an encoder delay | 21.3 ms late | the page's times; the delay before 0 is cut, as the browser cuts it |
| picture and sound in one piece | each track by its own edit, so a false hole of their difference between pieces | one timeline |
| re-encoded, copied and packet-fed pieces | the same reader | the same reader |
| pieces with no edit or one of 0 (AVI copies) | the page's times | unchanged |
| MPEG-TS pieces | no read media, nominal cuts | unchanged |
| completeness of a piece (`EncodeRuns`), `producedThroughSeconds` | the piece's own times | unchanged, they never read the init |

## The earlier refusals

- 66.7 ms at 900 s (2.107.22, 2.107.24): two frames at 30 fps, the edit of that libx264 output; the page logs have the value 67. Same cause by position (on a cut) and size; no page log of those two moments is kept.
- 42 ms at 500 s (2.106.0): the same film as the failed run. Same cause.
- 20.7 ms, picture and sound in one piece (ttv-260): the old reading of cuts at 10.417 s gives 10.438333 and 10.459, the logged edges to the microsecond. Same cause, between the tracks. Why the join rule did not close it is not shown.
- 15 earlier refusals logged no edges and cannot be told.

## Not explained

The sound of AVI copies ends in the page 8 to 152 ms after hls.js's time, growing along a run. It has another sign than an edit and stays as it is; the new `clock` field shows it.

## Alternatives

- The offset from the page's ranges, measured: a second owner of a fact the bytes state, and none before the first range.
- Edit taken off only for Chrome: the forecast would need the browser's name for a rule all of them share.

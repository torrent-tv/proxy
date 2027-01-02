# Design

## Facts

Logs: `logs/meta634-rehearsal-20270102T1826Z/r1/`; code: `origin/main` 2610e49a.

1. Run #1 was cut at 8 s and run #2 started there. `K3-on-185504-proxy.log:19192`: `neighbor-discontinuity-soun
   neighbor=#1 sharedCut=8s residual=-97536000 clock=2304000000`, an overlap of 97536000 / 2304000000 = 0.042333 s. The
   same numbers are at 8 s in `K6-on-190234-proxy.log:21897` and at 32 s in `K3-on-185504-proxy.log:61275`. Line 18:55:40.203
   answers 500, and `K3-on-185504-console.ndjson:225` is the fatal `fragLoadError`.
2. One AAC frame is 1024 / 48000 = 0.021333 s. `judgeNeighbors` (`services/encode/piece-completeness.js`) allows one.
3. Run #2 was given `-output_ts_offset 7.978667` (`K3-on-185504-proxy.log:16461`): its first packet starts at 7.978667 s.
4. Matroska states starts in whole milliseconds, and `blockSeconds` (`matroska-clusters.js:1319`) takes `CodecDelay`
   (1024 samples here) off. So the packet that plays at 8.000 s is stated at 7.999667 s, and the one before it at
   7.978667 s.
5. `PacketIndex.#decide` takes a packet of sound that starts before the interval when `pts + duration` is past its start.
   7.978667 + 0.021333 is past 8 by less than a nanosecond, though the next packet started 0.000333 s before the cut.
6. The segment muxer puts a packet stated before the cut in the piece before it, so run #1 rightly ends with the packet
   of 7.999667 s.

## Five whys

1. The player stopped: the piece was answered with 500.
2. It was refused: it overlaps the piece before it by two frames.
3. Two frames: run #1 ends with the packet of 7.999667 s, and run #2 begins with the packet before that one.
4. Run #2 begins there: the packet index said that packet reaches past 8 s.
5. It said so because it compares the packet's nominal duration with starts rounded to milliseconds, and does not look at
   the start of the next packet, which states where the sound of this one ends.

## Which films

Calculated with the real `PacketIndex.inputFor` over two hours of stated starts, and the muxer's rule for the piece before.
The calculation gives the two starts of the log at 8 s. `CodecDelay` is the samples in whole nanoseconds, cut and not
rounded: 21333333 ns at 48 kHz and 23219954 ns at 44.1 kHz; the 44.1 kHz row holds for that value only. Share of the cuts at
which two frames are repeated:

| sound | cuts every 4 s | every 4.004 s | 101 frames at 24000/1001 | 103 frames at 25 fps |
|---|---|---|---|---|
| Matroska, AAC 48 kHz, `CodecDelay` of 1024 | 50 % | 6.24 % | 3.05 % | 12.49 % |
| Matroska, AAC 44.1 kHz, `CodecDelay` of 1024 | 3.11 % | 3.34 % | 3.05 % | 3.50 % |
| the same two without `CodecDelay` | 0 | 0 | 0 | 0 |
| Matroska, MP3 48 kHz (1105) and Opus (312) | 0 | 0 | 0 | 0 |
| MP4, AAC 48 kHz, with and without an edit of 1024 | 0 | 0 | 0 | 0 |

The property is a Matroska file whose AAC track states a `CodecDelay`. ffmpeg's own Matroska muxer writes it for the
output of its AAC encoder: the fixture is such a file. It is not a property of the test tone. The fault needs a run to
start at such a cut beside a piece that is already there; a run that passes the cut does not meet it.

How many films people play have this property is not known. Among the logs kept on the development machine only this
rehearsal has the refusal.

## Decision

In `PacketIndex.#decide`, for `track.type === "audio"` and `mode === "copy"`, a packet that starts before the interval
reaches into it when its end is past the start and the next packet does not start at or before it:

    startsNextBy(index, seconds) = index + 1 < packets.length &&
      ptsAt(index + 1) >= ptsAt(index) && ptsAt(index + 1) <= seconds

The condition is added to the search for `low` in `consider`. The index covers the interval by then, so the next packet is
known. Every reader of the selection (the run's input, its bytes, the download map) asks the same `inputFor`.

With it the calculation above gives no cut with two frames and no cut with a gap, for every row. Where a packet starts
exactly at the cut, the run now begins with it and repeats nothing, as the pieces inside one run do.

## Alternatives

| alternative | why not |
|---|---|
| Allow two frames in `judgeNeighbors` | hides a real repeat; the test "neighbors cannot use opposite one-frame tolerances" refuses it |
| End run #1 one packet earlier | its packets are right by the stated starts, and a continuous run has the same piece |
| Shift the sound of the fixture by 8 ms | hides the fault; 8 ms moves the packets away from the cuts |
| Give the packet index the container's rounding step | a second fact in every reader, for what the next start already says |

## Risk for films that play today

A run that started with an ended packet now starts one packet later. The piece before it holds that sound in every row of the
table. Where a track's packets truly overlap, only the last one before the cut is kept; frames of one sound track are
played one after another.

## Fixture

Once this is released the 8 ms shift (`late` in the driver's `fixtures.mjs`) is removed, so that F07 and F13 meet the cut
at 8 s again.

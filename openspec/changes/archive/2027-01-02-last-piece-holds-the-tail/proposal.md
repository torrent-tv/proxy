# Proposal: The last piece of a re-encoded film holds the rest of the film

Issue: torrent-tv/meta#634, scenario F28 of the rehearsal of 2027-01-02. Code anchors are `origin/main` 2610e49a.

## Why

The film of F28 is 120.029 s long: its picture ends at 120 s and its sound 0.029 s later. The proxy lists 31 pieces, the last
one from 120 s to 120.029 s. That piece has no picture, so it cannot be made. The player asks for the last piece as soon as
its buffer comes near it, here with the viewer at 24.58 s. It is answered with HTTP 500, and the viewer gets the error screen
in the middle of a film of which every picture was made.

Log, `logs/meta634-rehearsal-20270102T1826Z/r3/F28-on-201927-proxy.log`:

- 20:19:48.668 `seg=uniform ... segments=31`;
- 20:22:17.875 `it exited cleanly at #29 of #30 — its input stopped`;
- 20:22:18.613 `Closed piece #30 has incomplete media`, 20:22:18.628 `unchanged input will not be retried`;
- 20:22:18.678 `segment-00030.mp4 ... → 500`; the console of the page at 20:22:18.702: `fatal: fragLoadError currentTime=24.58`.

An earlier log has the same end of a run: `ttv255-short.avi` (proxy 2.108.68), 32 s in 9 pieces, three runs
`exited cleanly at #7 of #8`.

## Root cause (5 Whys)

1. Why the error screen? The request for piece 30 of the picture is answered 500, which the player takes as fatal.
2. Why 500? The run for piece 30 closed a file with no picture. A piece of a picture output must hold a picture
   (`EncodeRuns`, `requiredKinds`), and the same input gives the same result, so it is not tried again. Both are right.
3. Why no picture? The picture ends at 120 s, where piece 30 starts.
4. Why is there a piece 30? `gridAt` in `services/encode/output/cut-grid.js` cuts an even grid at every multiple of 4 s below
   the film's length, less 0.001 s. The film's length is that of its longest track, so the last cut can stand after the end
   of the other.
5. Why does the grid allow so short a rest? The keyframe grid got the rule in 2026-09-11, after a last piece of 0.16 s without
   sound held a viewer for 23 s: no cut stands nearer to the end than one piece. The even grid did not get it. **This is the
   cause.**

## What changes

An even grid makes no cut nearer to the end than one piece, as the keyframe grid does. The last piece holds the rest: it is
at least one piece long and shorter than two. A film shorter than one piece is one piece, as now.

The name of an output on the even grid changes, so that pieces kept from before are removed and not reused.

## Which films

Films whose picture is re-encoded, and their soundtracks, which take the same grid. Films whose picture is copied have the
keyframe grid and are not hit. The 8 ms shift of the sound is not needed. Every re-encoded film is hit in which a multiple of
4 s lies between the end of one track and the end of the film; the design has the calculation. It works both ways: where the
picture is the longer one, the last piece of the soundtrack has no sound.

## What the viewer gets

The film plays to its end. No error screen during it.

## Out of scope

A film in which one track ends 4 s or more before the other. The design says what happens to it, what the player was measured
to accept, and why the rule for every difference is a change of its own.

## Can it be undone

Yes: one commit, no contract changes. The playlist has one piece fewer.
Reverting it removes the kept outputs of the even grid once more.

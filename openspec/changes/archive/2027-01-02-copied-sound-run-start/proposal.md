# A run of copied sound starts at the packet that plays at its cut (torrent-tv/meta#634)

## Why

On Home Assistant on 2027-01-02 (proxy 2.125.7) two films with copied AAC stopped for good: the piece of sound after a
cut was refused with `neighbor-discontinuity-soun`, its request was answered with 500, and the player ended with a fatal
`fragLoadError`. The input of that piece is not read again while it is unchanged, so the same cut fails again.

The refusal is right: the piece repeated two sound frames of the piece before it, and one is allowed. The run was given a
packet that had already ended at the cut.

## What

A packet of copied sound reaches into an interval only while the next packet of the track has not started at the
interval's start. Today its own duration alone decides, and that is longer than the distance to the next packet where the
container rounds the starts to milliseconds.

## Not changed

Re-encoded sound, picture and subtitles are selected as before. The allowance of one frame between neighbouring pieces
stays.

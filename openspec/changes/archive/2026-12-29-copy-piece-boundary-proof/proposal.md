# Judge reordered copied video at its admitted decode boundary

Issue: torrent-tv/meta#604, field follow-up after the released decode-slice fix.

## Why

Field AC3, session 4d752605, proxy 2.111.23: the prior video piece #1 was
admitted from 5.972639305972639 through 10.11011011011011 with 124 records.
Its last decoded sample is the required record #303 with PTS 121600 and
duration one tick at 11988 ticks/s. The closed fMP4 piece's last
presentation range was [10143477,10143560) at 1000000 ticks/s. It extends
33450 ticks past the cut, 83 beyond the measured 33367-tick frame. FFmpeg
exited zero, but strict presentation-interval validation rejected the piece
and the viewer errored before #2 began. The next sync's expected overlap
exceeds the ordinary neighbor allowance by the same amount.

A decode-order copy slice can own reordered packets whose presentation
interval extends beyond the nominal cut. The exact admitted slice, not a
candidate's observed overhang or a broader arbitrary tolerance, determines
whether that excursion is legitimate.

## What changes

For fMP4 packet-index copied video, validate the actual closed ordered
samples against the exact admitted per-piece decode slice when it contains
a presentation excursion across a cut. Use source-authorized placement
and exact validated neighbor excursions; keep actual media ranges intact.
Carry only compact proof with the run/piece lifecycle, preserving or
re-establishing valid proof on storage adoption. Continue strict refusal
of missing, duplicate, changed, mistimed or malformed samples and truly
discontinuous neighbors. Keep other input/output modes unchanged.

## Out of scope

Other source contracts, viewer changes, arbitrary tolerances, transcode,
audio, original-file open-GOP behavior, and unrelated media format changes.

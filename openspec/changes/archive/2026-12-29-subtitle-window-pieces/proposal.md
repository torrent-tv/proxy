# Proposal: no line of a chosen subtitle is missed where pieces are long

Issue: torrent-tv/meta#588. Found in the review of torrent-tv/proxy#179.

## Why

A chosen text subtitle inside the film is read in windows of 8 s from the
viewer. The next window is taken when the viewer enters another piece. Where a
piece is longer than that, the lines between two windows are never read. It
happens today to a copied picture whose keyframes are 3.76 to 3.95 s or more
than 7.5 s apart, and with torrent-tv/proxy#179 to every film above 400 000 s.
The measurements are in `design.md`.

## What changes

- The window of a chosen embedded subtitle reaches one segment past the end of
  the piece the viewer is in, and never less than two segments, as today. A film
  whose pieces are 4 s is read exactly as today.
- Log: the window that was lengthened.

## Out of scope

When the viewer is planned again, the plan of the encoders, the subtitle files beside the film, and the
uses of 4 s listed in "What still grows" of the archived `stated-duration`.

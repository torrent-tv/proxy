# Proposal: Read untrusted text in linear time

Issue: torrent-tv/meta#581.

## Why

Names in a torrent, subtitle text and video user data come from strangers and
are read on the proxy's main thread. Several expressions over them take time
that grows with the square of the length, so one name or cue can hold every
viewer. The change `bound-container-text` removed this for chapter titles and
NUL padding, without regression tests.

## What changes

- Each expression named in `design.md` is replaced by a scan with the same
  result and linear time.
- Regression tests cover these scans and the two functions of
  `bound-container-text`.

## Out of scope

New limits on the length of a name or a cue; a change of what is recognised.

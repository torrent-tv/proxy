# Proposal: a magnet link holds only the parameters the proxy uses

Issue: torrent-tv/meta#588.

## Why

The parser of a magnet link turns every parameter into a field, and one of them,
a list of file ranges, into one number per file it names. The proxy uses seven
parameters; the rest cost work and become fields of the torrent under their own
names (`design.md`).

## What changes

- A link is reduced to the parameters the proxy uses before it is parsed, on the
  main thread and where the torrent is added. The others are left out.
- A link that names its content in a used parameter opens as before: same
  infohash, name, trackers, peers and web addresses.
- The log says how many parameters of an added link were kept and left out.

## Out of scope

The number of trackers, peers and web addresses in a link, and how they are used.

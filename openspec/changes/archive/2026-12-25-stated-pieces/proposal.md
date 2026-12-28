# Proposal: a torrent's piece count is the hashes it holds

Issue: torrent-tv/meta#588, table rows 3, 4 and 11.

## Why

A torrent states its length, its piece length and one hash per piece. The first
two give a number of pieces, and the lists and walks over pieces follow that
number; nothing compares it with the hashes the torrent holds (`design.md`).

## What changes

- The three facts are checked once, before a torrent is built: at the bytes of a
  `.torrent` file and at the metadata a magnet receives. A torrent that disagrees
  with itself is refused like one that cannot be read.
- A piece is no longer than a block request can address, 2^32 bytes.
- A magnet whose metadata is refused gets its answer; the open does not wait on.
- The piece store takes blocks no longer than the torrent.

## Out of scope

The number of files and the length of paths, torrents of BitTorrent version 2
only (refused today), and how much memory the store is given.

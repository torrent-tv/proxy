# Proposal: a path or name with a parent component is refused

Issue: torrent-tv/meta#588.

## Why

A torrent whose path or name has `..` as a component is refused, because `..` names
the parent folder and a torrent's files lie under its own folder. A name longer than
765 bytes, the longest a file system takes, is refused, as it is copied into the path of
every file.

## What changes

- A `.torrent` file and the description a magnet receives are refused where they are
  read, before they are parsed.
- The description a magnet receives that cannot be read ends the torrent.
- The viewer gets the answer of a torrent that cannot be read; the reason names a path
  or a name and does not quote it.

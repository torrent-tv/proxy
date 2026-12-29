# Proposal: a magnet's description is taken only with the link's infohash

Issue: torrent-tv/meta#588, acceptance criterion 11.

## Why

A magnet link names its content by an infohash, and a peer sends the description
(the info dictionary) that must have it. The bytes compared with the infohash and
the bytes the torrent is built from must be the same ones, whatever a peer sends
and when.

## What changes

- A connection takes no metadata from its peer while the bytes it has are compared
  with the infohash. What was compared is what is used.
- A description with another infohash is not used. The log names both infohashes
  and the peer, and the wait goes on, with the same peer once more and with the
  others.
- A peer is asked again once for the life of its connection. After a second wrong
  description the connection takes no more metadata from it.

A valid torrent opens as before.

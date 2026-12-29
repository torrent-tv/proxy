# Proposal: one description of a torrent for all its peers

Issue: torrent-tv/meta#588, acceptance criterion 9.

## Why

A torrent's description (its info dictionary) is one fact with one owner, the
torrent. Every connected peer's exchange of metadata keeps a copy of its own,
about the size of the `.torrent` file: with 50 peers and a description of
1.4 MB, 70 MB (`design.md`, "Measurements").

## What changes

- Every connected peer is answered from the torrent's own description; none
  keeps a copy.
- A peer that asks for the description gets the same bytes as before.
- The worker's `memory:` line says how many peers hold a description and how many
  of them hold a copy of their own.

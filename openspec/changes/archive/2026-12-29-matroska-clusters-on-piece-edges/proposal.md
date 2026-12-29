# Proposal: Matroska clusters on the edges of arrived pieces

Issue: torrent-tv/meta#582, AC6.

## Why

In a Matroska file without Cues a cluster is found by its id in the downloaded bytes. It is never found when the
id begins in bytes that arrive after the ones behind it, or when 1 to 3 unsearched bytes lie before it in the same
downloaded run. Its subtitle lines are then missing. A built file arriving in pieces of 256 bytes: 285 of 300
clusters found.

## What changes

The search looks for an id that begins in the unsearched bytes and ends in searched ones, and goes on past a short
unsearched stretch.

## Out of scope

The check of a found position, the walk of a cluster, files with Cues.

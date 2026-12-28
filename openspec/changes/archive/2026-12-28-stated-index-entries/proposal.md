# Proposal: an AVI's child index is read once, an ASF packet by portions

Issue: torrent-tv/meta#588, rows 10 and 12.

## Why

An OpenDML super index names child indexes by address, and nothing keeps two
entries from naming the same one: its packets are then listed again for each
sixteen bytes. An ASF states the length of its data packets, and one read asks
for 64 of them whatever that length is (`design.md`, "Measurements").

## What changes

Child indexes that share bytes are refused where the super index is read. The
window of an ASF interval reads at most the portion that the other containers
read in one step.

## Out of scope

The `idx1` index and a packet named twice within one index, which are held byte
for byte and occur in real files. The whole walk of an ASF without fixed packets,
which reads field by field.

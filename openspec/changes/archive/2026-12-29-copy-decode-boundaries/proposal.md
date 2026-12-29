# Copy video between exact sync records in decode order

Issue: torrent-tv/meta#604.

## Why

A classic MP4's packet records are in decode order, but their presentation
timestamps need not be monotonic. The source in the issue refused the copy
at 121200/11988 seconds because a non-sync packet with presentation time
121600/11988 seconds preceded the sync record in decode order. Selecting
only the exact start would lose that preceding packet from both adjacent runs.

## What changes

Resolve packet-index video copy cuts in decode order using exact sync records.
Select the contiguous half-open decode slice, including reordered packets on
both sides of a boundary. Require existing interval coverage, including proof
of the source end before using it as a closing boundary. Wait for more index
where an exact boundary may still arrive; refuse a proven non-sync boundary.
Verify the selected packets survive the admitted copy input and encoder.
Log the admitted copied video packet range at the packet-input resolution edge.

## Out of scope

Other track modes, unrelated source reads, viewer changes and other sources.

# Proposal: the encoder's input is read packet by packet

Issue: torrent-tv/meta#588.

## Why

The packets of an interval are at most its bytes, and a valid soundtrack comes near that: 4 s of 48 kHz PCM are 192 000
packets. The admission reserves the bytes and then builds one object and several strings for each packet, on the heap that
nothing counts. Memory and the time the main thread is held therefore follow the count of packets, several hundred bytes for
each byte reserved (`design.md`, "Measurements").

## What changes

The packets of an interval become a view of the table that states them. Planning, the admission and the Matroska writer read
them one at a time, and no list of them is made. A packet that the input before already held is recognised by its place in
that table, so no list of written packets is kept either. PCM is converted in parts as each packet is written; the reservation is
the bytes of the ranges read, or those of the packets where several share bytes, and the start forecast states it for converted
PCM too, where it had no answer.

The place of a packet among the ranges held is found by halving the list, not by a walk from its start.

The bytes given to FFmpeg, the input's fingerprint and the errors of a damaged file stay as they are.

## Out of scope

Joining PCM packets into larger Matroska blocks.

# Design

## Context

Classic MP4 stores the empty duration in movie ticks and the media start in track
ticks (ISO/IEC 14496-12 §8.6.6.3). Copy admission compares times exactly.

## Goals / Non-Goals

Map sync samples and packets to identical seconds. Keep the sparse sync reader
independent of packet memory and leave fragmented MP4 on its packet index.

## Decisions

Both readers use the same track clock. It subtracts the media start from composition
ticks, divides by the track timescale and adds the empty duration in seconds.
Combining both shifts in ticks could introduce rounding before the division.

## Risks / Trade-offs

A standalone sync table may omit the movie clock. In that case the reader still
subtracts the media start. The packet index requires a movie clock for empty edits
because a copy needs an exact presentation time.

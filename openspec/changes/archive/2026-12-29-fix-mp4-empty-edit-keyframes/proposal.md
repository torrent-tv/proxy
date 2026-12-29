## Why

The first video copy segment was refused in torrent-tv/meta#602. Classic MP4 keyframe
times omit the leading empty edit that the packet index includes.

## What Changes

Use the same edit mapping for sync samples and packet presentation times.
Keep exact copy admission and the existing handling of files without a movie clock.

## Capabilities

### Modified Capabilities

- mp4-composition-offsets: apply the leading empty duration to classic MP4 sync times.

## Impact

The proxy's classic MP4 reader and its regression tests.

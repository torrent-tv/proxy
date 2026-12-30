# Design: a QuickTime `.mp3` sound entry is MP3

## Cause

`readAudioSampleEntry` (`services/media/container/Mp4Container.js`) sets
`codecId = "mp3"` for `.mp3`. For an entry of version 0 or 1 the `else` branch then
assigns `codecId` from its table of PCM types, `?? entry.type`, which puts `.mp3`
back. A version 2 entry skips that branch and keeps `mp3`.

Measured: a MOV written by `ffmpeg -c:a libmp3lame` has a `.mp3` entry of version 1,
and `readTracks()` answers codec `.mp3`.

## Rule

The table's fallback is the codec already chosen (`?? codecId`), not `entry.type`.
The line that sets `mp3` stays: it serves version 2 too.

## Files

- `services/media/container/Mp4Container.js`: that one expression.

## Tests

- `test/no-torrent/mp3-admitted-local.test.js`: a case `mov`, `libmp3lame`, `mp3`
  beside the others (local synthetic file, no torrent). Today: the codec name is
  `.mp3`.
- Same file: a MOV built in the test with a version 2 `.mp3` entry has codec `mp3`.
  Passes today; it guards the change.

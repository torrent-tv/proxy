# Proposal: a QuickTime `.mp3` sound entry is MP3

Issue: torrent-tv/meta#588.

## Why

A MOV file whose sound entry is `.mp3` is read with the codec `.mp3` in place of
`mp3`, and preparing its sound throws `Admitted codec .mp3 has no Matroska
declaration`: the film has no sound. FFmpeg's MOV writer makes such an entry.

## What changes

- A `.mp3` sound entry of any version has the codec `mp3`.

## Impact

`services/media/container/Mp4Container.js`.

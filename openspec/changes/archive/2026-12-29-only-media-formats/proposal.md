# Proposal: a file is read as a picture or sound format, or not at all

Issue: torrent-tv/meta#588, acceptance criterion 7.

## Why

A film is one file: its picture and its sound are in its own bytes. The proxy
names six containers by the first bytes. Any other file is given to ffprobe,
which chooses among all the formats it was built with. Some of those are not
media but lists of other files and addresses. The proxy has no use for them:
nothing they name belongs to the torrent.

## What changes

- ffprobe is given the list of picture and sound formats the proxy reads. What
  the bytes are decides; the file's name, extension, resolution and tags are not
  looked at, so a film with a wrong extension or wrong tags plays as before.
- FFmpeg, when it reads a film's original bytes, is told the container the
  proxy's own reader found, instead of finding it out again.
- A file of another format gets the existing answer for a file that cannot be
  read, and the log names the format found.

## Impact

`services/media/ffprobe-formats.js` (new), `services/media/probe-packets.js`,
`services/media/container/AviContainer.js`, `MatroskaContainer.js`,
`services/encode/source-command.js`; `docs/container-architecture.md`,
`docs/layout.md`, `docs/logs.md`. No message of the page changes.

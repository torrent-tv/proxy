# Proposal: A chapter title that is not valid in its encoding is damage of the file (proxy)

Issue: torrent-tv/meta#574, what was left of stage 6.

## Why

The chapter readers of MP4 and Matroska decode titles and languages with `TextDecoder` and `fatal: true`. Bytes that are not valid in the encoding end in its `TypeError`, which no reader stated, so damage of the file counts as a fault of the program.

## What changes

- Such bytes are refused with a `Statement`. For the film the outcome is the one of now: it has no chapters, and the rest of it is untouched. Valid titles are read as before.

## Impact

- Code: `decodedText` in `services/media/container/container-text.js`, used by `mp4-chapters.js` and `matroska-chapters.js` beside it. No message changes.

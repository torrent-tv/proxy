# Tasks: A chapter title that is not valid in its encoding (proxy)

Issue torrent-tv/meta#574. One commit (changeset: proxy `patch`).

- [x] 1.1 `services/media/container/mp4-chapters.js` and `matroska-chapters.js`: what `TextDecoder` refuses is stated with a `Statement`. AC 6.
- [x] 1.2 Archive this change in the same commit.

## Acceptance

| AC 6 | Check |
|---|---|
| A title or language that is not valid in its encoding | the reader's statement, no `isUnexpected` |
| A valid title | read as before |

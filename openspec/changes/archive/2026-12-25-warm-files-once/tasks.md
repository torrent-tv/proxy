# Tasks: warm a torrent's files once

Issue torrent-tv/meta#582. Each task has its time test (`design.md`, "The time
test"), failing on `2a9c2e02`, and the existing tests of the files it changes.

- [x] 1. Index of works by file, sets of visible, listed and related files.
- [x] 2. One pass after the running one instead of a restart, with the order of reads
      asserted; every result is used before another torrent is waited for, and ends
      a wait for a torrent's candidates.
- [x] 3. A patch changeset, this change archived.
- [ ] 4. Release to npm and the add-on; the proxy runs healthy on Home Assistant.

# Tasks: no line of a chosen subtitle is missed where pieces are long

Issue torrent-tv/meta#588. The tests of each task are named in "Tests" of
`design.md`.

- [x] 1. `OutputTimes.pieceEndAt` and `pieceEndFor`; the window to a segment past
      the viewer's piece, its end part of the identity of the read, wired in
      `server.js`; the `subtitle window` line (section 1).
- [x] 2. The documents and comments named in "Files".
- [x] 3. A patch changeset, this change archived.
- [ ] 4. Release to npm and the add-on; on Home Assistant a film with keyframes more
      than 7.5 s apart and a subtitle inside: consecutive `subtitle window` lines
      overlap.

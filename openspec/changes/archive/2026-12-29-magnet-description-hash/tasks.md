# Tasks: a magnet's description is taken only with the link's infohash

Issue torrent-tv/meta#588, criterion 11. The tests are named in `design.md`, "Tests";
none starts a torrent.

- [x] 1. `refuseWrongDescriptions` in the adapter (sections 1 and 2); the adapter's duty
      in `docs/layout.md`.
- [x] 2. Its call in `getTorrent` with the log line (section 4); the line in
      `docs/logs.md`.
- [x] 3. A peer is asked again once for the life of its connection: the refusal is
      remembered in `refuseWrongDescriptions`, with the tests named in `design.md`.
- [x] 4. A patch changeset, this change archived.
- [ ] 5. Release to npm and the add-on; on Home Assistant a magnet link opens and its
      film plays.

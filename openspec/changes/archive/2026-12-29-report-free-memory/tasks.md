# Tasks: the proxy states the largest torrent it takes now

Issue torrent-tv/meta#588, criterion 10. One commit, after the change `torrent-room-by-values` is on `main` and this
branch is rebased onto it. The tests are those of `design.md`, "Tests"; none starts a torrent.

- [x] 1. `BodyRoom.largest()` (tests 1 to 4).
- [x] 2. The two metrics in `describeSelf` (test 5, `no-disk-figure.test.js`).
- [x] 3. `README.md`, `docs/layout.md`, a patch changeset, this change archived.
- [ ] 4. After the release of this and of the server's `choose-by-memory`, on Home Assistant: open a
      `.torrent` file; the server's `[proxy-choice]` line names the two numbers of the proxy.

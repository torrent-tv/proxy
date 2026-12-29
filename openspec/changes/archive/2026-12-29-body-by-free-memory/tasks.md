# Tasks: a request body is taken by free memory

Issue torrent-tv/meta#588, criterion 8. One commit. The tests of each task are
named in `design.md`, "Tests"; none starts a torrent.

- [x] 1. `BodyRoom` and its lines (section 1; tests 1 to 5, 17).
- [x] 2. The data channel asks it and gives back at every end; the cap of
      `loopback-forward.js` goes (section 2; tests 6 to 8 and the changed tests).
- [x] 3. Direct requests and Fastify's limit (sections 3 and 4; tests 9 to 13).
- [x] 4. The files a torrent lists (section 6; tests 15, 16, 18).
- [x] 5. The wiring in `bin/cli.js` and `server.js` (section 5; test 14).
- [x] 6. README, `docs/layout.md`, `docs/logs.md`, `docs/browser-proxy-contract.md`, the
      open change `chunked-request-bodies`, a patch changeset, this change archived.
- [ ] 7. After the release, on Home Assistant: open the largest torrent file and the one with
      the most files while a film plays; the log has their `taken` and `ended` lines, and seeks go on.

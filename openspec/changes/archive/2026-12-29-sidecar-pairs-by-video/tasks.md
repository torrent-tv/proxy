# Tasks: the files beside a video are found when that video is asked about

Issue torrent-tv/meta#588. The tests are those of `design.md`, "Tests"; none starts a torrent.

## 1. One commit in proxy

- [x] 1.1 The rules for one video in `files.js`; `nameBreaksAt` no longer exported (section 1).
- [x] 1.2 Items without lists, `sidecarsOf` with the answers of the chosen videos; `leftovers` and `itemOf` removed
      (sections 2 and 3; tests 1 to 3, 5 to 7).
- [x] 1.3 The files route and `docs/browser-proxy-contract.md` (section 4; test 4).
- [x] 1.4 A patch changeset; this change archived.

## 2. One commit in server

- [ ] 2.1 `mediaFilesFrom` reads no pairs, with its two tests (section 5).

## 3. After the release, on Home Assistant

- [ ] 3.1 A series with soundtracks and subtitle files beside each episode opens with the same tracks in its menus as
      before.

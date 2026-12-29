# Tasks: memory is promised to a body that has arrived

Issue torrent-tv/meta#588, criterion 8. Two commits. Tests are those of `design.md`, "Tests"; none
starts a torrent.

## 1. First commit: the promise when the body is whole

- [x] 1.1 `BodyRoom.expect` (section 1; tests 1 to 4).
- [x] 1.2 The data channel (section 2; tests 5 to 7).
- [x] 1.3 Direct requests (section 3; tests 8 and 9).
- [x] 1.4 The comment of `replyNoCapacity` (section 5), `README.md`, `docs/layout.md`, `docs/logs.md`, a
      patch changeset.

## 2. Second commit: a connection that is gone

- [x] 2.1 `connectionGone` ends the requests of its channels (section 4; tests 10 and 11).
- [x] 2.2 A patch changeset; this change archived.

## 3. After the release, on Home Assistant

- [ ] 3.1 Open the largest torrent file while a film plays: its `taken` line comes when the body is here,
      its `ended` line after the answer, and seeks go on.

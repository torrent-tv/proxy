# Tasks: Matroska clusters on the edges of arrived pieces

Issue torrent-tv/meta#582, AC6. The tests of the lost clusters fail on `2a9c2e02`; `test-plan.md` names those that pass there.

- [x] 1. The search reads up to 3 bytes past an unsearched stretch.
- [x] 2. A short stretch does not end the search of its run; the last 11 positions of a run are held back.
- [x] 3. A patch changeset, this change archived.

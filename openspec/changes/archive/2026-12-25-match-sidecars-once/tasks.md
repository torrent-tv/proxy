# Tasks: match sidecar files once

Issue torrent-tv/meta#582. Each task has its time test (`design.md`, "The time
test"), failing on `2a9c2e02`, and the existing tests of the files it changes.

- [x] 1. Sidecar matching through one index; comparison with the old rule on generated
      input: one video, several videos, images, file order (section 1).
- [x] 2. Video name prepared once per video (section 2).
- [x] 3. No rebuild for a report that changes no classification (section 3).
- [x] 4. A patch changeset, this change archived.
- [ ] 5. Release to npm and the add-on; the proxy runs healthy on Home Assistant.

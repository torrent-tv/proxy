# Tasks: linear packet reading

Issue torrent-tv/meta#582. Each task has its time test (`design.md`, "The time
test"), failing on `2a9c2e02`, and the existing tests of the files it changes.

- [x] 1. MP4 media-box search, rollback state, track maps (sections 1-3).
- [x] 2. ffprobe output split by new chunk; ASF rollback state; MPEG-TS program counts
      (sections 4-6).
- [x] 3. PacketIndex pending counts, `kindFor` and the AVI stream list (sections 7, 8).
- [x] 4. Cadenced picture order and elementary stamps (sections 9, 10).
- [x] 5. ffprobe track map; HEVC and AVI spreads (sections 11, 12).
- [x] 6. A patch changeset, this change archived.
- [ ] 7. Release to npm and the add-on; the proxy runs healthy on Home Assistant.

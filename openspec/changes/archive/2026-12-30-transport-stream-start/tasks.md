# Tasks: a transport stream with bytes in front of its first packet plays

Issue torrent-tv/meta#588.

- [x] 1. The search of `design.md` in `services/media/container/`, and `ContainerFactory` asks it
  after every other reader.
- [x] 2. `MpegTsContainer` and `mpeg-ts-packets.js` begin at the start they are given.
- [x] 3. The log line of `ContainerOrchestrator`.
- [x] 4. `docs/container-architecture.md`, a patch changeset, this change archived.

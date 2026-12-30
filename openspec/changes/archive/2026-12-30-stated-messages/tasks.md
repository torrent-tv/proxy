# Tasks: the length of a peer's message is checked before its bytes are kept

Issue torrent-tv/meta#588.

- [x] 1. `services/torrent/worker/WebTorrentTailRepeatAdapter.js`: `boundMessages`, `wireClass`.
- [x] 2. `services/torrent/torrent-pool.js`: the call before the client is made, and the line.
- [x] 3. `docs/layout.md`, a patch changeset, this change archived.

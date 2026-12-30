# Tasks: web addresses of a torrent are public ones, and their answers are bounded

Issue torrent-tv/meta#588, AC 29 and AC 30. The check on the Home Assistant host, that the demo link opens, follows the
release and is recorded there.

- [x] 1. `utils/public-address.js`: `isPublicAddress`.
- [x] 2. `services/torrent/worker/public-fetch.js`: `createPublicFetch`.
- [x] 3. `utils/body-need.js`: the points and the arithmetic of `body-room.js`, which exports them on.
- [x] 4. `services/torrent/worker/description-room.js`: `DescriptionRoom`.
- [x] 5. `services/torrent/worker/WebTorrentTailRepeatAdapter.js`: `boundWebAddresses`; `webtorrent` 2.8.5,
      `lib/webconn.js`, among the versions its header names.
- [x] 6. `services/torrent/torrent-pool.js`: `freeBytes` and `heapBytes` of the constructor, one
      `new DescriptionRoom({ freeBytes, heapBytes })`, the call in `#startAdd`, `describeLeftAddress`;
      `services/torrent/worker/worker.js`: hands both in.
- [x] 7. `docs/layout.md`, `docs/logs.md` where it lists lines of the pool, a patch changeset, this change archived.

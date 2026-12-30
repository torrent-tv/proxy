# Tasks: the loop delay counts the block just before a reading

Issue torrent-tv/meta#588. A commit of its own.

- [x] 1. `loopDelayMonitor` in `utils/perf.js` samples by its own interval and has `take()`;
      `read()` and `reset()` go; tests 1 to 5.
- [x] 2. `services/torrent/worker/worker.js` and `services/encode/quality/HostLoad.js` call `take()`.
- [x] 3. `docs/logs.md`.
- [x] 4. A patch changeset, this change archived.

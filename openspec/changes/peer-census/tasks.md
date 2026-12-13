# Tasks: The torrent thread's memory line counts its peers by state

Parent: torrent-tv/meta#477. Branch `feat/ttv-477-peer-census`.

## 1. Code

- [ ] 1.1 `services/torrent/worker/held-objects.js`: a pure census of live torrents' peers, read-only, first-seen
  ages in a `WeakMap`; `describeHeldObjects` prints it.
- [ ] 1.2 `services/torrent/worker/worker.js`: pass the live torrents and the clock to the census.
- [ ] 1.3 A changeset for the proxy (`.changeset/`, lower-case file name).

## 2. Test plan

Written by the test writer.

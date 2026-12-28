# Tasks: a torrent's piece count is the hashes it holds

Issue torrent-tv/meta#588, rows 3, 4 and 11. The tests of each task are named in
its section of `design.md`; none starts a torrent.

- [x] 1. The rule as one pure function (section 1).
- [x] 2. The rule at `.torrent` bytes, with the log line of a refusal (section 2).
- [x] 3. The rule at a magnet's metadata, and an answer for an add that ends
      before it is ready (section 3).
- [x] 4. The store's block no longer than the torrent (section 4).
- [x] 5. A patch changeset, this change archived.
- [ ] 6. Release to npm and the add-on; the proxy runs healthy on Home Assistant.

# Tasks: a magnet link holds only the parameters the proxy uses

Issue torrent-tv/meta#588. The tests of each task are named in its section of
`design.md`; none starts a torrent.

- [x] 1. The rule as one pure function (section 1).
- [x] 2. The rule where a source key is derived and where a torrent is added
      (section 2); only an infohash of the right form names a source (section 3).
- [x] 3. The log line of an added link, and the kept parameters in
      `docs/browser-proxy-contract.md` (section 3).
- [x] 4. A patch changeset, this change archived.
- [ ] 5. Release to npm and the add-on; the proxy runs healthy on Home Assistant,
      and the page's demo link opens there.

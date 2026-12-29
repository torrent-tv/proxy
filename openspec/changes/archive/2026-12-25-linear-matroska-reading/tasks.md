# Tasks: linear Matroska reading

Issue torrent-tv/meta#582. Each task has its time test (`design.md`, "The time
test"), failing on `2a9c2e02`, and the existing tests of the files it changes.

- [x] 1. Tags and chapters with a stack, spreads replaced; tests at a depth and a length
      that throw today, order asserted (section 1).
- [x] 2. Ordered map, cluster walk and cue take-back; comparison with the old walk's
      results on generated files (section 2).
- [x] 3. One walk and one request for ranges per arrived piece (section 3).
- [x] 4. Set of declared track numbers (section 4).
- [x] 5. One lookup among held runs that halves the list (section 5).
- [x] 6. `docs/layout.md` for `OrderedMap.js`.
- [x] 7. A patch changeset, this change archived.
- [x] 8. Fields inside their parents, candidates and clusters over one another, bytes searched
      once, a file forgotten while its plan is read (sections 6 to 10).
- [ ] 9. Release to npm and the add-on; the proxy runs healthy on Home Assistant.

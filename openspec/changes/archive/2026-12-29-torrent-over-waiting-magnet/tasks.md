# Tasks: a `.torrent` file answers who waits for a magnet link

Issue torrent-tv/meta#588, AC6. The tests of each task are named in its section of
`design.md`; none starts a torrent.

- [x] 1. The pool: one record per source that is not ready, one method that adds,
      the file in place of the link, the log line (sections 2 and 5).
- [x] 2. The dead code and its tests go; the tests of section 4 take their new form.
- [x] 3. The file reaches the pool: the adapter, `addOrJoin`, the registry (section 3).
- [x] 4. `docs/browser-proxy-contract.md`; the comment of `#storeOptions`.
- [x] 5. A patch changeset, this change archived; the purpose of `stated-pieces` names
      the add of a link and a file.
- [ ] 6. Release to npm and the add-on. On Home Assistant: a link with a tracker that
      does not answer, then its `.torrent`: both requests get the file list, and the
      log has the line of section 5 and `added: files=N` after it.

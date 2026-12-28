# Tasks: an AVI's child index is read once, an ASF packet by portions

Issue torrent-tv/meta#588, rows 10 and 12. Tests, inputs and what each asserts:
`design.md`, "Tests". None starts a torrent.

- [x] 1. Child indexes that share bytes refused where the super index is read
      (section 1).
- [x] 2. One read of an ASF window at most a portion (section 2).
- [x] 3. The comparisons of generated valid files (design, "Tests").
- [x] 4. `docs/container-architecture.md`, a patch changeset, this change archived.
- [ ] 5. Release to npm and the add-on; the proxy runs healthy on Home Assistant.

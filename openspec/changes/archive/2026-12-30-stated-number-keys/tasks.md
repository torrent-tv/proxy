# Tasks: a dictionary with number keys takes memory in proportion to its text

Issue torrent-tv/meta#588.

- [x] 1. `utils/bencoded-number-keys.js`: the reading of a dictionary.
- [x] 2. Its call for each copy in `utils/bencoded-strings.js`.
- [x] 3. `utils/bencoded-values.js`, `services/transport/body-room.js`: no count of number keys.
- [x] 4. `README.md` (the paragraph on request bodies), `docs/layout.md`, `docs/logs.md` (the line of
      values): the same.
- [x] 5. A patch changeset, this change archived.

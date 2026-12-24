# Tasks: Bound container text normalization

Issue torrent-tv/meta#581.

- [x] 1. Review current source and trace the metadata request to the classifier.
- [x] 2. Implement deterministic chapter-number recognition (AC1, AC2).
- [x] 3. Use the same linear terminal-NUL helper at the ten existing container
      decoding sites (AC3).
- [x] 4. Document behavior and prepare a patch changeset.
- [x] 5. Review the source and compare the old and new functions on generated
      strings (`design.md`, "Measured on 2026-12-24").

# Test plan: The delivery trace has no row `SessionRetry` (proxy)

Issue torrent-tv/meta#574, AC 6. Tests that need the code are marked `todo: "AC 6"`.

- `test/no-torrent/delivery-trace-replay.test.js`: a new test of the refused record beside `PlaylistRetry` and `HlsCancel`; the list of rows of the two existing checks of a reconstructed cut no longer names the row.
- `test/no-torrent/delivery-trace-third-field.test.js`: the same list.

Each marked test fails before the code exists: the record is accepted and the rows include `SessionRetry`.

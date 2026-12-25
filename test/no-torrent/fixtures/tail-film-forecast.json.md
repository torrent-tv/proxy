# tail-film-forecast.json

What `predictPlaybackReadiness` gave for `tailFilm` of `test/no-torrent/support/tail-film.js`, through
`predictWithReleasedDemand` of `test/no-torrent/support/request-demand.js`, before the arrival index of
torrent-tv/meta#259 (the code of commit `fcac96b1`). Read by `test/no-torrent/forecast-tail.test.js`.

- Keys: `planned-above-the-tail` is `tailFilm({ tailPieces: 11 })`; `planned-above-and-inside-the-tail` is
  `tailFilm({ tailPieces: 11, plannedInside: true })`.
- Made with `node --require ./test/no-torrent/support/refuse-torrent.cjs <script>` where the script printed
  `JSON.stringify` of both answers (two spaces) on the worktree at `3352f816`, whose `services/` equals `fcac96b1`'s.
- Never regenerated to make a test pass: a change in these values is a change in what the forecast says.
- torrent-tv/meta#263, round 2 (openspec change `partly-planned-bytes`, requirement "A piece waits for every source byte it reads"):
  no plan delays the download of bytes that have none, in the tail too. Two values of `planned-above-and-inside-the-tail` changed by
  hand for that reason, no other: `cushionBytes` 7000 to 9000 (the tail's bytes with no plan come before the start, not after the plan
  of 500 s; only the two torrent pieces planned at 500 s come after it) and the tail entry's `finish` 501 to 500 (the last arrival is
  that plan's, with no download queued behind it).
- The test compares an answer on the top-level keys of the recording only: a key the forecast gained after the recording (torrent-tv/meta#257) is not compared.
- `holdingBy.stage` (`window` or `tail`, torrent-tv/meta#257 round 3) is a field added after the recording: the recording tests leave it out of the comparison
  and a test of its own asserts it (`window` for `planned-above-the-tail`, whose hold is the delivery of near-window piece 0; `tail` for
  `planned-above-and-inside-the-tail`, whose hold is the source of tail piece 4).
- `demand.report.cut` (the evidence line of the page's cut) lost its `identity` key on 2026-12-22 (torrent-tv/meta#239, AC-43, openspec change
  `identity-cut-removed`): the page no longer states whether an id could repeat. The two recordings carry the cut as `{ open, closed }`; the
  input of the test (`releasedDemandOf`) states that cut.

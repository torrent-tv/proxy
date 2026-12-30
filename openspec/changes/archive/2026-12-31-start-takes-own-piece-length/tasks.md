# Tasks: a start counts the output's own pieces

Issue torrent-tv/meta#574, AC 5.13.

- [x] 1. Test plan and tests, marked `todo: "AC 5.13"`.
- [x] 2. The reserve and the time to a first piece take the output's own pieces.
- [x] 3. The comments that name the segment length say whose it is; a patch changeset; this change archived.

## Test plan

### Scope and risk

- In scope: the reserve in the progress answer and in the start forecast; the time to a first piece, through the
  request for a smaller picture that it decides.
- Out of scope: the urgent seconds of the priority map, the span of a buffer's trend and the forecast's cost of
  opening a run, which also read the length a cut is asked for.
- High risk: a reserve smaller than the piece being played; no reserve stated where one is known.
- Torrent startup is not reached: the source's figures and the page's reports are plain values, the encoder is
  `fakeProcess`.

### Levels and commands

- The wired manager, and the scene of the reopened film: `test/no-torrent/start-takes-own-piece-length.test.js`.

`node --require ./test/no-torrent/support/refuse-torrent.cjs --test test/no-torrent/start-takes-own-piece-length.test.js test/no-torrent/viewing-advice.test.js`

### Cases

1. Positive: pieces of 10 s, alone and with a longest wait of 3 s; the start forecast of a copied picture; a viewer
   whose buffer ends in 5 s is asked for a smaller picture where a first piece takes 5 s.
2. Negative: a buffer that lasts 7 s is not; an output with no length of a piece states no reserve
   (`viewing-advice.test.js`).
3. Boundary: pieces of 4 s, where nothing changes; of 2 s, shorter than the length asked for; and of unequal length,
   where the reserve holds the whole piece the viewer is in.
4. Whose piece: with two viewers in pieces of 4 s and of 10 s or 20 s, the reserve, the start forecast, the request for a
   smaller picture and for a taller one each take the piece of the viewer who is told; a move up waits for that
   viewer's reserve (also `same-height-switch.test.js`).

### Rules and exit

Of the 6 tests written before the code 4 failed: the reserve is 4 s, and with pieces of 10 s nobody is asked down in time. The two
others guard pieces of 4 s. The output without a cushion in `viewing-advice.test.js` now has no timeline either, since
its pieces would state one. Exit: both files, unmarked, pass.

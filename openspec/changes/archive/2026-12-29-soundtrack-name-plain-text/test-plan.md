# Test plan: a soundtrack's name is plain text to a player

## Scope and risk

- In scope: `escapeAttribute` in `services/encode/output/playlists.js`, checked through `masterPlaylistText` in
  `test/no-torrent/master-playlist-names.test.js`.
- Out of scope: the names in the page's own list (see the proposal); the media playlists, which hold no name of a film.
- Risk: HLS delivery, one string function. Every case below.

## Level and command

Unit:
`node --require ./test/no-torrent/support/refuse-torrent.cjs --test test/no-torrent/master-playlist-names.test.js`.
No end-to-end run: the player's rule is its expression `\{\$([a-zA-Z0-9-_]+)\}`, which the tests apply to the output.

## Cases (AC1)

In a name and in a language, the line is compared whole and holds no match of the player's expression:

- one reference `{$x}`; two references in one value; `{{$x}}`; `{$` that is not closed.

A tag's beginning, in a name and in a language; the line is compared whole and holds `#EXT`, in either case, only at its
start:

- at the start of the value, in its middle, twice, `##EXT`, lower case and mixed case.
- `#`, `# EXT` and `EXT` that begin no tag stay as they are.
- A control character between `#` and `EXT` is written as one space, with no second one.
- `#EXTINF` and `#EXTM3U`, a tag with no hyphen after `EXT`, are parted.

Characters:

- U+0080 and U+009F are written as spaces; their neighbours U+007E and U+00A0 stay. U+007F is covered by the control
  character test of the file.
- `{`, `$`, `$ {` and `{ $` stay as they are.

Not covered: an empty or missing value, which the change does not touch.

## Rules and exit

The tests of the references, of U+0080 and U+009F and of a tag's beginning are marked `todo: "AC1"` and fail before the code: the value is
written unchanged. The tests of what stays and of the control character between `#` and `EXT`
pass before and after. Exit: `npm test`, run by CI.

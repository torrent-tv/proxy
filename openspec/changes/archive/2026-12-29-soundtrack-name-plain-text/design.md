# Design: a soundtrack's name is plain text to a player

`escapeAttribute` is the one place through which a text of a film reaches a playlist (the name and the language of
`EXT-X-MEDIA`). It gets three rules beside those it has:

- the range of control characters written as a space becomes `[\u0000-\u001f\u007f-\u009f\u2028\u2029]`;
- after that, each `{$` becomes `{ $`. The player's expression of a reference is `\{\$([a-zA-Z0-9-_]+)\}` (hls.js 1.7.5,
  `src/utils/variable-substitution.ts`), so a brace apart from its dollar is text. Every `{$` is parted, whatever follows it:
  another player may take other names. No other rule can join the two again: quotes become `'`, control characters become
  spaces, and `trim` works at the ends;
- each `#` before `EXT`, in either case, gets a space after it: `# EXT`. Every tag of a playlist begins with `#EXT` (RFC 8216,
  section 4.1), and the expressions of hls.js that find the tags of a master playlist are not bound to the start of a line
  (`src/loader/m3u8-parser.ts`, `MASTER_PLAYLIST_REGEX`, `MASTER_PLAYLIST_MEDIA_REGEX`). A language is written in lower
  case (`languageTag`), which hls.js takes for no tag; the rule holds for it all the same.

A name without these stays as it is.

# Design: a path or name with a parent component is refused

## The rule

`readStated` (`utils/bencoded-values.js`) already walks the names and paths of a
torrent by their bytes. It also throws for a string with a component `..`, and for a
`name` or `name.utf-8` longer than 765 bytes.

The decision is on the text `parse-torrent` decodes. Its `arr2text` (`uint8-util`
2.3.3) drops one byte order mark at the start of a string, of any length, and puts
U+FFFD for bytes that are no UTF-8, never consuming a `.` or a `/`. So the components
are those of the bytes, after one leading byte order mark, split at `/` and `\`. Both
end a component on every platform, because on Windows the parser's `path` splits at
both.

## The longest name

The parser copies the name into the path of every file, so its length is multiplied by
the number of files. 765 bytes is the longest name a file system takes: 255 UTF-16
units (NTFS, APFS), each at most 3 bytes in UTF-8; ext4 takes 255 bytes. The longest
name in 574 real torrents has 232 bytes. The bytes are counted as the torrent states
them. A string of a path is joined once and has no such bound.

## The two entries

- `deriveSourceKey` (`utils/torrent-source-key.js`) reads every `.torrent` file, with
  `admitValues` or without. A source of 20 bytes is an infohash and is named as before.
- `wrapOnMetadata` (`services/torrent/worker/WebTorrentTailRepeatAdapter.js`) reads a
  description given as bytes before `parseTorrent`. The bytes may be a plain
  `Uint8Array`. A refusal ends the torrent with the reason, as a disagreement of the
  pieces does, and the library's `_onMetadata` is not called. A description that
  `readStated` cannot read is refused the same way: a check that cannot read what it
  checks does not pass it on. `ut_metadata` encodes a description anew
  (`bencode.encode` of what `bencode.decode` gave), which writes every length in digits
  and drops a key `__proto__`, so this refuses no description that was taken before.

## Test plan

The values counted for a name or path are checked, for each of the four keys, by
`test/no-torrent/bencoded-values.test.js`.

Scope: `utils/bencoded-values.js`, `utils/torrent-source-key.js`,
`services/torrent/worker/WebTorrentTailRepeatAdapter.js`. The routes and the pool are
out of scope: they pass on what `deriveSourceKey` and the torrent answer. Risk: a
torrent refused that was taken, or taken that the rule refuses; torrent startup is not
changed and no test starts a torrent.

Level: unit for `readStated` and `deriveSourceKey`; `getTorrent` over the stand-in
client for `wrapOnMetadata`. All in `test/no-torrent/stated-paths.test.js`:

`node --require ./test/no-torrent/support/refuse-torrent.cjs --test test/no-torrent/stated-paths.test.js`

Cases:

1. Refused: `..` as a whole string, first, last and between separators of both kinds; in a path
   element, a path that is one string, `path.utf-8`, `name`, `name.utf-8`, the path of
   a torrent of one file; after a byte order mark in a short and a long string; after
   a byte that is no UTF-8. A `name` and a `name.utf-8` of 766 bytes, in letters of one
   and two bytes and with a byte order mark. A description that is no bencode, and one
   whose length is written with a plus.
2. Taken: `a..b`, `..a`, `a..`, `...`, `.`, `/`, `\`; a name of 765 bytes, in letters of
   one and three bytes; a longer string of a path and of another key; a byte order mark that does not start
   the text, and a second one; bytes that are no UTF-8 beside two dots; `..` under
   other keys; a long path without `..`.
3. Not reached: the calls of `bencode.decode`, which the parser makes, are counted.

Expected before the code: the refusals fail, as nothing throws and the torrent is
parsed and built; the taken cases pass.

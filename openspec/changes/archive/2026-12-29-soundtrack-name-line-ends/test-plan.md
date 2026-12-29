# Test plan: line ends in a soundtrack's name

Issue torrent-tv/meta#588. `todo` marks a test that fails until the change (AC1: the requirement of this change).

## Scope and risk

1. In scope: `escapeAttribute` in `services/encode/output/playlists.js`, reached through `masterPlaylistText`.
2. High risk: untrusted text of a film's metadata in the master playlist.
3. Out of scope: the names in the page's own list; the choice of a name, already covered by `quality-variants.test.js`.

## Level and runner

Unit, `node:test`. Nothing starts a torrent.

```sh
T=test/no-torrent
timeout 120 node --require ./$T/support/refuse-torrent.cjs --test $T/master-playlist-names.test.js
```

Exit: `npm test`.

## Cases

All in `test/no-torrent/master-playlist-names.test.js`; a line is split at `\n`, `\r`, U+2028 and U+2029, and compared
whole, its address included. "Fails" is on `80dbdac7`.

| Test | Varied | Today |
|---|---|---|
| A separator in a name is one space each, two in a row two spaces | U+2028, U+2029 | fails: the line is cut |
| A separator in a language is a space | U+2028, U+2029 | fails: the line is cut |
| A name and a language without a line end are unchanged | U+2027, U+202A, a no-break space, Cyrillic | passes |
| A control character in a name is a space | U+0000, U+001F, a line feed, U+007F | added after the change: passes |

A separator at either end of a name is not a case: `trim` removes it today and after the change.

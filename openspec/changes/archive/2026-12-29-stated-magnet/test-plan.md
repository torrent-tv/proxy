# Test plan: a magnet link holds only the parameters the proxy uses

Issue torrent-tv/meta#588. Unit and integration level; links are parsed as text, and no torrent, client or worker is
started.

```
node --require ./test/no-torrent/support/refuse-torrent.cjs --test test/no-torrent/stated-magnet.test.js \
  test/no-torrent/added-magnet.test.js test/no-torrent/source-refusal.test.js
```

Exit: `npm test`.

## Scope and risk

- In scope: the files of `design.md`, "Files". The rule is seen through its two callers: `deriveSourceKey`
  (`stated-magnet`) and the text `getTorrent` gives the client (`added-magnet`), so no test names its function.
- High risk: the text a torrent is added from. `getTorrent` runs on a plain object with a client stand-in; the pool's
  source is loaded with its private names made ordinary, as in `metadata-refusal.test.js`.
- `source-refusal`: `POST /api/sources` over a registry of its own.
- Out of scope: the pool adapter and the worker's command, which pass the link on as text.

No test measures time. The `timeout` of a test is a backstop.

## AC1 and AC3: `todo`, each failing on `e5f8c0ea`

| Test file | Cases | Fails today because |
| --- | --- | --- |
| `stated-magnet` (AC1) | `so` with 2^32 files, one more than an array can have | refused with `Invalid array length`, before memory is taken |
| `stated-magnet` (AC1) | `so` with 1000 files: no list of 1000 is made | the list is made |
| `stated-magnet` (AC1) | a malformed escape in `kt` and in `so` | refused with `URI malformed` |
| `added-magnet` (AC1) | each kind of parameter left out, at the start, in the middle and at the end; the scheme `stream-magnet:` | the client is given the whole link |
| `added-magnet` (AC1) | generated links: the parsed result has only the fields of used parameters | it has fields of the others |
| `stated-magnet` (AC3) | `infoHash` in the place of `xt`; 40 characters of which all, the first or the last is not hexadecimal | a key is made |
| `source-refusal` (AC3) | the same two at the route: the message, and nothing registered | the source is registered |
| `added-magnet` (AC3) | the log line: 2 kept and 3 left out, none left out, one line for a link asked for twice | no line is logged |

## AC2: not `todo`, pass on `e5f8c0ea`

- `stated-magnet`: hexadecimal in either case, base32, two infohashes, both versions, `stream-magnet:`, a bare infohash;
  the refusals of a link without an infohash and of a malformed escape in `dn`, `tr`, `ws`, `as` and `xs`.
- `added-magnet`: a link of used parameters, each once, repeated and empty, and a bare infohash reach the client as
  written; a second `magnet:?` inside a link.
- `added-magnet`: 1000 generated links, seed 588. The judge is the library's parser: it reads the same infohashes, name,
  trackers, web addresses, `xs`, public key and peers from the text the client was given as from the whole link. That
  text, added again, is given unchanged.
- `source-refusal`: a malformed escape in a used parameter registers nothing; the registry keeps the link as written.

What the generated links vary: the form of the infohash, the scheme, the names, order and number of parameters, and
values that are escaped, unescaped, empty, missing or hold a second `=`; empty parameters between two `&`.

## Added after the code

- `added-magnet`: empty parameters are left out of the text and not counted; a bare infohash and a `.torrent` give no log
  line; a magnet link, a `stream-magnet:` link and a bare infohash do not replace a torrent held without metadata and are
  answered with it once it is ready, and a `.torrent` replaces it.

## An `xt` that states no infohash (AC3)

Each failed while `deriveSourceKey` checked the infohash the parser had made and the rule kept every `xt`:

- `stated-magnet`: 40 characters of which all, the first or the last is not hexadecimal, or that are base32; 39
  hexadecimal digits, also when each is base32; 33 of base32; 32 of which all, the first or the last is not base32. A key
  is made, or the refusal has another message.
- `stated-magnet`: a wrong `xt` behind the good one refuses the link.
- `stated-magnet`: one character and eight characters of text behind 32 of base32 refuse the
  link. The parser looks for any 40 characters first, so eight would become a part of the infohash.
- `source-refusal`: 40 characters that are not hexadecimal: the message is another.
- `added-magnet`: a wrong `xt` before and behind the good one is left out of the text and counted as left out.

Passed before and after: base32 in lower case, a wrong `xt` before the good one, and text behind 40 hexadecimal digits give the key;
that text, `urn:btmh:` of any form and a name that begins with `urn:btih:` are kept as
written. The generated links hold only infohashes of the right form: of a wrong one the parser makes another infohash, so
it cannot be the judge.

## Half of a surrogate pair (AC3)

- `stated-magnet`: the first and the second half of a pair, in `dn`, `tr`, `ws`, `as`, `xs` and `x.pe`, refuse the link.
  Each fails while only the parser judges the link: it takes the text, and a key is made.
- `source-refusal`: `POST /api/sources` answers with that refusal and registers nothing; before, it registers the link.
- Passed before and after: a whole pair in every used parameter, as it is and percent-encoded, and either half in `kt`,
  which is left out, give the key.

## Not covered

- The replacement add of `getTorrent` (`decision === "replace"`): it is only for a `.torrent`, never for a magnet.
- A `.torrent` that meets a torrent without metadata through WebTorrent's own report of a duplicate: 2.8.5 gives the
  error to the added torrent, which the pool listens to, and calls back with the one held. The tests of replacing use a
  client that reports the duplicate on itself.
- The times of `design.md`, "Measurements": a test of time can fail by chance.
- The page's demo link: opened on the Home Assistant host (`tasks.md`, 5).

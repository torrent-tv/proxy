# Design: a magnet link holds only the parameters the proxy uses

Issue torrent-tv/meta#588. Code references are to commit `a9053e05`; paths without
a directory are under `services/torrent/`. Libraries: `magnet-uri` 7.0.10,
`bep53-range` 2.0.1, `parse-torrent` 11.0.24, `webtorrent` 2.8.5.

## Measurements

Node 24.23.0, this Mac, 2026-12-28. No torrent was started: links were parsed as
text, with a prototype of the rule. "Read" below marks what was only read.

- A link of 73 characters whose `so` names 1 000 001 files: parsed in 22 ms
  today, in less than 0.01 ms under the rule.
- 20 000 generated links (hex and base32 infohashes, a second `xt`, repeated,
  empty and unescaped values, `stream-magnet:`, and parameters outside the
  list): 16 130 had something left out. The infohashes, name, trackers,
  `ws`, `as`, `xs`, peers and public key were the same for all, in the same
  order, and the rule applied twice gave the same text as once.
- Links of 1 to 32 MiB filled with one kind of parameter, the time of the rule
  and of the parse after it:

  | Parameter | Count at 32 MiB | Rule, 1 / 32 MiB | Parse, 1 / 32 MiB |
  |---|---|---|---|
  | `tr`, all different | 3 920 219 | 11 / 451 ms | 31 / 1488 ms |
  | `tr`, all the same | 6 710 874 | 19 / 744 ms | 22 / 884 ms |
  | `ws`, all different | 3 920 219 | 11 / 425 ms | 28 / 1443 ms |
  | `x.pe`, all different | 3 207 452 | 11 / 358 ms | 20 / 949 ms |
  | not used | 5 690 165 | 17 / 536 ms | 0 / 0 ms |

  Time grows with the length: 32 times the text took 32 to 51 times as long.

## Where a link goes

`POST /api/sources`, direct or through the data channel
(`services/transport/loopback-forward.js`), registers it
(`store/source-registry.js:42`); the registry keeps it in memory only. `/stream`
also takes one in its query (`routes/stream/get.js:61`). Both end in
`getTorrent`: the adapter on the main thread (`worker/pool-adapter.js:61`), the
command `ADD_SOURCE` with the link as text (`worker/worker.js`), and the pool
(`torrent-pool.js:2170`). A torrent added again comes from the registry's text by
the same way.

A link is parsed in two ways only:

1. `deriveSourceKey` (`utils/torrent-source-key.js`), called by the registry, the
   adapter, the subtitle route and the pool;
2. WebTorrent, for the text that `decodeTorrentSource` (`torrent-pool.js:924`)
   returned. Both `client.add` calls (`:2260`, `:2302`) take that value.

## 1. The rule

One pure function, `utils/stated-magnet.js`. For a text that begins with
`magnet:` or `stream-magnet:` it returns the link with only these parameters, each
as it was written and in its order:

| Parameter | Source | Used for |
|---|---|---|
| `xt` | BEP 9 | the infohash |
| `dn` | BEP 9 | the name until the metadata arrives |
| `tr` | BEP 9 | trackers |
| `x.pe` | BEP 9 | peers |
| `ws` | `magnet-uri` | web seeds |
| `as` | `magnet-uri` | web seeds |
| `xs` | `magnet-uri` | an address of the metadata; the page's demo link has one |

Any other text, a bare infohash included, is returned as it is.

An `xt` that states no infohash of the right form is left out as well (section 3).

The names are a set of allowed ones, compared as written, as `magnet-uri`
compares them. The text is cut as `magnet-uri` cuts it: the part after the first
`magnet:?` up to the next one, split at `&`, the name ending at the first `=`.
So the parser finds each kept parameter as it found it in the whole link.

An allowed list and not a list of refused names: WebTorrent copies the parsed link
onto the torrent (`_processParsedTorrent`, `webtorrent/lib/torrent.js:361`), so
every name of a member of the torrent, now or in a later version, would have to be
on the second list. After the rule the parsed link has 17 possible names. Six are
also members of the torrent, `infoHash`, `name`, `announce`, `urlList`,
`peerAddresses` and `xs`, and those are the ones WebTorrent reads from a link.

Left out, with their use today (read, and searched for in the proxy and the page):

- `so` (BEP 53, selected files): WebTorrent uses it only for a torrent added
  without `deselect` (`webtorrent/lib/torrent.js:615`), and the pool always sets
  `deselect`. The page chooses the file by its own index.
- `kt` (keywords), `ix` (file index), `xl` (length): no use.
- Every other name, among them `x.` names and numbered ones such as `tr.1`, which
  `magnet-uri` does not read as trackers.

Left out and not refused: other programs write such parameters into good links,
BEP 9 requires only `xt`, and the proxy gives them no meaning, so nothing is lost
by opening the link.

Test: each kept parameter, once and repeated; each kind left out; names of an
object's own members (`constructor`, `__proto__`); the comparison of
"Measurements" over generated links with a fixed seed; a bare infohash.

## 2. The two places

1. `deriveSourceKey` parses the result of the rule for anything that is not
   `.torrent` bytes.
2. `decodeTorrentSource` returns the result of the rule for a magnet, so the
   `client.add` of a link gets it (the other call adds only a `.torrent`).

Only the bytes of a `.torrent` carry metadata. Where a torrent is already held without
it, `getTorrent` replaces it for any source that is not `isMagnetSource`, which knows
`magnet:?` alone: a `stream-magnet:` link or a bare infohash replaces it too, with
nothing gained (read). The question becomes `Buffer.isBuffer(torrentId)`, as it is
asked a few lines further on, and `isMagnetSource` goes.
With WebTorrent 2.8.5 that code is not reached: it gives the error of a duplicate to the
torrent just added, not to the client (`index.js`, `onInfoHash`; `lib/torrent.js`,
`_destroy`), and calls back with the torrent it holds. The tests of this point use a client
that reports it on itself.

Not at the registry: `/stream` takes a link that is not registered. The registry
keeps the text it was given. The function is pure and changes nothing the second
time, so the key and the added torrent always come from the same link.

Test: the source key of a link with a long `so` range, with no list made; the text
a stand-in client is given by `getTorrent`, for a link with parameters left out; a
`stream-magnet:` link and a bare infohash of a torrent held without metadata do not
replace it, and a `.torrent` does.

## 3. Answers and the log

- A link with no `xt` infohash is refused with the answer of today: `Could not
  read an infohash from this magnet: Invalid torrent identifier`. A parameter
  that only has the name of the parser's own field, such as `infoHash`, no longer
  stands in for `xt`.
- `magnet-uri` takes any 40 characters after `urn:btih:` for an infohash
  (measured with 40 `!`), and otherwise any 32, which it reads as base32: 32 `!`
  and a hex infohash cut to 39 digits both gave an infohash nobody stated
  (measured). BEP 9 allows 40 of hex or 32 of base32. So the rule of section 1
  keeps an `xt` that begins with `urn:btih:` only when 40 characters of hex follow,
  or 32 of base32 and nothing behind them, in either case of letters: behind 32
  the parser would take eight more characters of any kind for an infohash. Any
  other is left out and counted so, and a link with no infohash left is refused
  with the answer of the point above. What stands behind 40 characters of hex is
  ignored, as today. The rule is the one place that asks this: after it the parser
  has only infohashes of the right form, and `deriveSourceKey` asks only whether
  there is one.
- A kept parameter whose percent escapes cannot be decoded refuses the link as
  today: `Could not read an infohash from this magnet: URI malformed`,
  `POST /api/sources` fails, and nothing is registered. In a parameter left out it
  no longer matters.
- A kept parameter that holds half of a surrogate pair, which JSON can carry as
  `"\ud800"`, passes the parser (measured for `dn`, `tr`, `ws`, `as` and `xs`), but
  WebTorrent makes the link anew from the parsed one (`toMagnetURI`), and
  `encodeURIComponent` throws `URI malformed` there. It does so inside a microtask
  (`webtorrent/lib/torrent.js`, `_processParsedTorrent`), so nobody is told: the
  request of `getTorrent` would wait without end, and every later source of the same
  infohash with it (read). `deriveSourceKey` therefore refuses the reduced link with the
  answer of the point above when it is not `isWellFormed()`. The values decoded from
  percent escapes are always well formed.
- The rule itself refuses nothing, so there is no new answer for the viewer.
- `getTorrent` logs once for each link it adds: `torrent-pool: [<hash>] link: K
  parameter(s) kept, D left out`. It gives counts, not names, because the names are
  the link's own text. The function returns the two counts with the link. An empty
  parameter (`&&`) is not counted, and a bare infohash gives no line.

A refusal at the route is logged by the change `stated-pieces` (`source refused:
<message>`).

Test: the refusals; hex in either case and base32 give their key as today; the log line for a link with and without parameters left out.

## A `.torrent` file

It needs no such rule (read, and one built file parsed): `parse-torrent` builds its
result from a fixed list of names, and a file's other fields stay inside `info`.
It has no ranges to expand. The metadata of a magnet goes the same way. The
numbers it states are the subject of `stated-pieces`.

## What still grows

The number of `tr`, `ws`, `as`, `xs` and `x.pe` with the length of the link: at
least 5 characters each with the `&`, and 7 for `x.pe`, for a value of one
character. The length is bounded by the request: 32 MiB through the data channel
(`loopback-forward.js`), 256 MiB at the local server (`server.js:163`). Each step
over them in the parser is a `push`, a `concat` or a `Set`, and is linear by the
table above. WebTorrent then goes over each list once more and makes one object
for each different entry (read).

## Files

New `utils/stated-magnet.js`; `utils/torrent-source-key.js`, `torrent-pool.js`,
`docs/browser-proxy-contract.md` (the kept parameters of a magnet source).

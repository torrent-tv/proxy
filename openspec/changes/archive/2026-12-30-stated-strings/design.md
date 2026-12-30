# Design: a string with a negative stated length is refused

## The rule

`decode.buffer` of `bencode` reads every string and every key. It is replaced by a function
that throws when the stated length, as the decoder reads it, is below zero, before
`decode.position` moves, and otherwise does what the library's function does. `decode.next`,
`decode.list` and `decode.dictionary` call it through that property, so one replacement covers
every caller of a copy. A length of zero or more (`-0`, a fraction, a length past the end),
an integer and any depth of nesting are read as before. This holds for 4.0.1 and for 2.0.3.

The replacement is made at run time: the proxy is published to npm, and `overrides` of
`package.json` do not apply where it is a dependency.

## The copies

One module, `utils/bencoded-strings.js`, owns the replacement. It exports
`refuseNegativeStrings(from = import.meta.url)`, which covers every copy resolved from `from`,
each once however often it is called, and returns the folders of those copies. The module
calls it when it is imported.

A copy is found from the package that reads with it, along these chains:

- `parse-torrent`
- `webtorrent`, `parse-torrent`
- `webtorrent`, `bittorrent-protocol`
- `webtorrent`, `ut_metadata`
- `webtorrent`, `ut_pex`
- `webtorrent`, `torrent-discovery`, `bittorrent-tracker`
- `webtorrent`, `bittorrent-dht`, `k-rpc`, `k-rpc-socket`
- `webtorrent`, `torrent-discovery`, `bittorrent-dht`, `k-rpc`, `k-rpc-socket`

`bencode` is the last step of each. `bittorrent-dht` itself and `create-torrent` only encode.
In today's install the chains end in two copies, 4.0.1 and 2.0.3 under `k-rpc-socket`.

`module.findPackageJSON` follows a chain (measured on Node 24.23.0: `require.resolve` answers
`ERR_PACKAGE_PATH_NOT_EXPORTED` for the packages that export an ES module only). The decoder of
a copy is what its `lib/decode.js` exports, loaded with `require`, which gives the object an
`import` gives.

`module.findPackageJSON` answers a path through a symbolic link as it stands, while a library resolves
from the real folder of its own file. So each manifest of a chain is taken by its real path
(`realpathSync`), as the base of the next step and as the folder of the copy. This covers the layouts
of pnpm and of npm's `--install-strategy=linked`.

A package of a chain that is not found, or a copy whose decoder has no function `buffer`,
throws. The error names the package, and for a copy its folder.

## Where it is done

The module is imported by `utils/torrent-source-key.js`, which the main thread loads, and by
`services/torrent/worker/worker.js`, the torrent thread. Both imports are static, so they are
evaluated before either thread can receive a byte.

## What each reader answers

| Reader | Answer |
|---|---|
| `bittorrent-protocol`, extended handshake | ignored, no handshake taken |
| `ut_metadata`, a message | dropped |
| `ut_metadata`, a description | `false` where the infohash differs, else the call rejects |
| `ut_pex` | dropped |
| `bittorrent-tracker`, HTTP answer | `Error decoding tracker response` |
| `k-rpc-socket`, DHT packet | `warning` |
| `parse-torrent` | rejects |

## Test plan

Scope: `utils/bencoded-strings.js`, `utils/torrent-source-key.js`,
`services/torrent/worker/worker.js`. Risk: text refused that was read, a value read
differently, a copy not covered. No test starts a torrent, a tracker or a DHT node, and nothing
is connected.

Level: each library's reader, called directly over a stand-in wire, response or socket, in a
child process that loads the libraries through `utils/torrent-source-key.js`. The torrent
thread is not started: its import is read from its source. All in
`test/no-torrent/stated-strings.test.js` with `helpers/stated-strings-child.js`:

`node --require ./test/no-torrent/support/refuse-torrent.cjs --test test/no-torrent/stated-strings.test.js`

Cases:

1. Each copy refuses lengths of -1, -2, -3, -4, -10, -03, -3.5 and one of 400 digits, alone, in a
   list, as a key and as a value, with and without a text encoding, the position unmoved.
2. Each copy reads generated values, and the other forms of a length, as the library's own
   function reads them.
3. Each reader of the table, with a message it reads and with the same message ending in a
   negative length.
4. The copies found are those the chains resolve; a second call changes nothing.
5. An install with another nesting, in a temporary folder: every copy is covered; a copy
   without the function and a chain with a package missing are refused by name.
6. The torrent thread imports the module.
7. Two installs of links into a store, with and without a further copy reached from the folder a link
   stands in: the copies the libraries load are covered and returned by their real folders.

Expected before the code: every test fails.

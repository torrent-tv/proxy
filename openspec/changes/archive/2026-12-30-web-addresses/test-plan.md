# Test plan

## 1. Scope and risk

In scope, with the tests that cover them:

| File | Test |
|---|---|
| `utils/public-address.js` | `public-address.test.js` |
| `services/torrent/worker/public-fetch.js` | `web-address-contacts.test.js` |
| `WebTorrentTailRepeatAdapter.js`, `boundWebAddresses` | `web-address-contacts.test.js`, `web-answers-bounded.test.js` |
| `services/torrent/worker/description-room.js` | `web-answers-bounded.test.js` |
| `torrent-pool.js`, `worker.js` | the last test of each of the two files, read as text; the lines by a call |
| `utils/body-need.js`, `services/transport/body-room.js` | `body-room.test.js` and `web-answers-bounded.test.js` |

Out of scope: trackers, `x.pe` and peers, which this change does not touch.

Which address is contacted, and how much is read: high, every case of part 3. The log lines: each form once.
No torrent is started: the library's `_getMetadataFromServer` is cut from its source, its `WebConn` is used on a
stand-in for the torrent, and the client, the DHT and trackers are never imported.

## 2. Types and levels

Unit and integration, one command:

`node --require ./test/no-torrent/support/refuse-torrent.cjs --test --test-concurrency=2 test/no-torrent/public-address.test.js test/no-torrent/web-address-contacts.test.js test/no-torrent/web-answers-bounded.test.js`

Servers listen on 127.0.0.1. Names are answered from a table, which also stands in for `dns.lookup`, so no name is asked
on a network. The decision is a stand-in that calls 127.0.0.1 public and `::ffff:127.0.0.1`, which leads to the same
servers, not public; eight forms of a host are also judged by the proxy's own decision. Each address a socket tries is recorded from
Node's channel `net.client.socket`.

End to end, on the Home Assistant host only: the page's demo link, whose `xs` is an https address with a name, opens and
plays, and the log has no line for its web addresses.

## 3. Cases

- The decision: the first and last address of each block and the ones beside it; mapped and translated IPv4;
  other spellings; text that is no address.
- A connection: an address in five forms, the unspecified address, a name, a name with both kinds, a name that changes between two connections
  and between two questions, one redirect and two, http and https; for a description and for a piece.
- A description: endless with and without a stated length, compressed, memory that ends meanwhile, several at once, the
  edge of the room, 262144 bytes and one more, when the room asks again, others that go on after one was left, what
  it states against memory and heap and with its own length, nine answers that are not used with their reasons, a silent server
  beside a right one, a description that a peer gave first or meanwhile.
- A piece: endless with and without a stated length, compressed, one byte less, exact, one more, a server that ignores
  the range, several files with an empty one among them, the edge between two files, a range no file holds, lengths that are wrong
  and add up, a status that is no success, the headers, the limit of 60 s with a stand-in for the time.
- The end of a request whose body does not end: a redirect, a status, a description without room, an answer that is
  longer than asked for.
- The lines: each kind, once for an address, escaped, without path and query; an origin and a reason of the longest length that fits,
  one more, and a million characters.
- A text that `new URL` takes and the library does not, five forms, for a description and a web seed: one report of ours,
  none of the library's (`addWebSeed` is cut from its source), no connection.
- The memory of a description in parts of one byte and of 1400, in a process of its own (`helpers/description-parts-child.js`);
  the bytes the parser is given for five lengths of a part, with empty parts between.
- The bytes of all buffers made for a description, those given back included, by the growth of `arrayBuffers` from one part
  to the next: less than four times its bytes in parts of 1400, three times in two parts. A buffer that grows by a part at a
  time makes over a thousand times the bytes in the first.
- What is stated is judged by the length of the description, not by that of its buffer.
- `logged-value.test.js`: no value at all, and a long value that is no text.

Not covered, with the reason:
- A certificate that does not fit the name: it needs a key in the repository. The name that TLS asks for is
  checked; the comparison is undici's and is not configured.

## 4. Rules and exit

Before the code each of the first 99 tests fails under `todo`: an address that is not public is contacted, an answer is taken
whole, the decision is not asked, or no report comes. "The bodies of several addresses are counted together" fails by its
own limit of 5 s, since nothing ends those answers.
The others were written with the mutation pass, against the code.
A bound of a test is a backstop only. The amount called chosen in the tests stands for the buffers of sockets and streams.
Exit: `npm test`.

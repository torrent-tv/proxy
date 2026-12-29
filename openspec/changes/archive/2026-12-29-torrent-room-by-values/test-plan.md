# Test plan: the memory of a torrent is foreseen from all it states

Issue torrent-tv/meta#588, criterion 8 (`588 AC 8`). The scenarios are those of `specs/`; the numbers of the cases are
those of `design.md`, "Tests".

## Scope and risk

| Files | Tests | Depth |
|---|---|---|
| `utils/bencoded-values.js` | `bencoded-values.test.js` (1 to 3, 10, 11, 14) | high: untrusted bytes |
| `services/transport/body-room.js` | `body-room.test.js` (5 to 8, 12), `bencoded-values.test.js` (13) | high: each edge |
| `utils/torrent-source-key.js`, `store/source-registry.js`, `routes/api/sources/post.js` | `bencoded-values.test.js` (4), `source-refusal.test.js` | high: untrusted bytes |
| `services/storage/machine-memory.js`, `bin/cli.js` | `body-room-wiring.test.js` (9) | low: the reading, and the source read as text |

Out of scope: the body's way (`data-channel-handler.js`, `direct-body-room.js`), which does not change; their tests
use the same stand-in and are run. The documents hold no behaviour. How much memory a torrent really takes is measured
(`design.md`, "The need"). The run with a real torrent is the release task (`tasks.md`, 5).

## Level and command

Unit and integration, `node:test`, in `test/no-torrent/`:

`node --require ./test/no-torrent/support/refuse-torrent.cjs --test` with `test/no-torrent/` and
`bencoded-values.test.js`, `body-room.test.js`, `body-room-wiring.test.js`, `source-refusal.test.js`,
`source-registry.test.js`, `data-channel-body-room.test.js`, `direct-body-room.test.js`,
`contract-messages-data-channel.test.js`, `data-channel-loopback.test.js`.

No client, worker, DHT or swarm is made: a torrent is built bytes, read as data. The channel is a fake; the local
server is a bare Fastify on 127.0.0.1 at a port the system gives. The free memory and the free heap are numbers of the
check. `helpers/body-room.js` stands in for `BodyRoom` where the check is about who asks and gives back. No large
torrent is built: a large count is stated to `BodyRoom`.

The expected count, the keys that are numbers and the bytes of names are made from what `bencode` makes of the same
bytes; where the parser drops values (a key stated twice) they are counted by hand. A text with the key `__proto__` is
not given to the parser. A text of test 13 is read before the registry is asked, so it is not parsed where the reading
is missing.

## Cases

Beside those of `design.md`, for a rule that had none:

| Case | Rule |
|---|---|
| A file of the usual form is six values; a text that is one value is one | "The count" |
| A key without its value and a value in the place of a key throw, and no room is asked | "The count" |
| Keys are told from values through 100 nested dictionaries and lists | "The count" |
| Separators in a part of a path, in both forms of the key, in a path that is one string (14) | "Parts of a path in one string" |
| Separators of the name: once for every key of a path, once without files, those of the name with the most (14) | "Parts of a path in one string" |
| No separator counts in another string, a key, a name that is a list or after a path has ended (holds before and after) (14) | "Parts of a path in one string" |
| 2000 dictionaries of number keys are refused with 256 MiB free, and as many of word keys are taken (13) | "Keys that are numbers" |
| Names in letters of two bytes, a name that is no string, keys close to `name` and `path` | "What is not in proportion", 1 |
| Keys of a digit or digits with a byte that is no letter, of a byte order mark, of U+FFFD | "What is not in proportion", 2 |
| Fewer than 3330 `nameBytes` take nothing off | "The need" |
| Names and keys that are numbers count towards the need of a body of one message | `takeValues`, 1 |
| A film with 10 000 further values is refused by the real rule with nothing free | "Values that are not files" |
| 2 355 values are taken beside a promise of all the free memory; 2 356 in a body of one message are judged | `takeValues`, 1 |
| A need between two points is rounded up | "The need" |
| The heap is read anew; a body is not compared with it (holds before and after) | "The heap" |
| The heap a line names is what is free less what is promised | `takeValues`, 3 |

Inputs of `readStated`: one text; every token kind, each way a text can end early, the bytes of a key and the order
of keys vary it. Inputs of
`takeValues`: the number of values, of keys that are numbers and of bytes of names, the length of the text, the free memory, the free heap and the promises of both
kinds, each varied.

Not covered: a heap reading that fails (`v8.getHeapStatistics()` always answers).

## Changed tests

- `listed-files.test.js` is `bencoded-values.test.js`. The cases of where a list `files` stands go: every value is
  counted wherever it stands. The key `__proto__`, a key without its value and a value in the place of a key are
  refused by the reading.
- `countBencodedValues` is `readStated`, and `takeValues` is given what it returns.
- The check of 10786 files with 465 and 466 MiB names its torrent with one letter: with the four of the other
  torrents here the copies of the name add 638 617 bytes, and it would need 467 MiB.
- The cases of `body-room.test.js` for a number of files are the same cases for a number of values.
- `helpers/body-room.js` has `takeValues` in the place of `takeFiles`; three tests of `source-refusal.test.js`, which
  register a torrent through it, are marked.

## Rules and exit

Each marked test fails before the code exists: `is not a function` for `readStated`, a refusal of values that have
not the form asked for in `takeValues`, and the wrong answer or the number in the place of what is stated for the
registry. Tests with no marker pass before and after.

Nothing sleeps. Exit: `npm test`.

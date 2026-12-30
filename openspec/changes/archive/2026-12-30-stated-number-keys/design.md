# Design: a dictionary with number keys takes memory in proportion to its text

## The way

V8 holds the properties of an object whose names are numbers apart from the others, either in an
array or as one entry for each key. An object with a number property that is not writable is held
in the second form, and stays in it when the property is made writable (measured below).

So a dictionary defines a number key it does not have yet twice: first as a property that is not
writable, then as an ordinary one (writable, enumerable, configurable). A key it has already, and
every key that is no number, is set as the library sets it. A number is `0`, or a digit from 1 to
9 with at most nine digits after it, which holds every index of an array.

Heap for each dictionary, the mean of 3000 in a list after a collection, in bytes, with empty
strings as values (Node 24.23.0, 2026-12-30):

| Keys | `bencode` 4.0.1 | `bencode` 2.0.3 |
|---|---|---|
| `word` | 268 | 171 |
| `1000` | 414 | 317 |
| `499` | 408 | 315 |
| `0` | 412 | 316 |
| `word`, `wore` | 468 | 276 |
| `1000`, `1001` | 614 | 420 |
| `1000`, `1500`, `2900` | 812 | 524 |

An object has the same descriptors, the same order of keys (numbers first, ascending, as the
language says), the same JSON and the same encoding either way.

Other ways compared on the same Node: one definition with the ordinary attributes gives the form
an assignment gives; a far index set and deleted first gives the same form as the way chosen, with
one property more for a moment. A `Map` is no plain object, which the readers need.

## Where it is done

`utils/bencoded-number-keys.js` exports `holdNumberKeys(decode, folder)`, which replaces
`decode.dictionary` of one decoder. `utils/bencoded-strings.js` finds the copies and covers each
once; it calls `holdNumberKeys` for each copy beside its own replacement, so both threads have it
from the import they have already. `decode.next` calls `decode.dictionary` through that property.

The function reads as the library's does: `decode.buffer()` for a key, `decode.next()` for its
value, through the properties of the decoder, so that the refusal of a negative length stays in
force. The two versions name a key that is not UTF-8 differently: 4.0.1 by its hexadecimal digits,
2.0.3 by its text with U+FFFD. Which one a copy does is asked of its own `decode.dictionary` when
it is covered; any other answer throws. Hexadecimal digits can be a number, and are held as one.

No reader asks the decoder for text (its argument `encoding`), so how 4.0.1 names a key that is
not UTF-8 in that case is not kept. The key `__proto__` is assigned as the library assigns it;
number keys after one whose value is a string stay keys of the dictionary.

A decoder without the function `dictionary` throws, with the folder of the copy in the error.

## What a `.torrent` states

`readStated` counted number keys apart, and `BodyRoom.takeValues` asked 103 984 bytes of memory and
18 314 of heap for each, besides what it asks for a value. Measured again with the way above in
place (Node 24.23.0, 2026-12-30), as in the change `torrent-room-by-values`: the growth of the
highest resident memory after five small torrents, median of 5 runs, the main thread's part and the
torrent thread's in a process each, the two added. Two things differ from that change: the source
key is derived twice by a direct call, without HTTP, and the torrent thread's part is the parse and
the torrent file made of it, twice, without the objects of a torrent. Dictionaries of the keys 1023
and 2570, against the same with `abcd` and `efgh`:

| Number keys | Values | Together, bytes | Foreseen for the values | More than a word key, bytes |
|---|---|---|---|---|
| 5 000, outside `info` | 12 500 | 12 200 000 | 69 000 000 | 328 |
| 20 000, outside `info` | 50 000 | 28 300 000 | 302 000 000 | 535 |
| 40 000, outside `info` | 100 000 | 49 600 000 | 538 000 000 | 705 |
| 5 000, inside `info` | 12 500 | 40 200 000 | 69 000 000 | 800 |
| 20 000, inside `info` | 50 000 | 155 600 000 | 302 000 000 | 1 121 |
| 40 000, inside `info` | 100 000 | 317 400 000 | 538 000 000 | -8 |

The need read from the points for the values alone, number keys among them, is above what is
measured in every row. In the heap a dictionary of two such keys is five values, 2 970 bytes by
`HEAP_PER_VALUE`, and takes 614 with empty strings as values. So a number key is one value like
any other: `numberKeys` leaves the answer of `readStated`, and with it `NUMBER`, `isNumberKey` and
what only they use; `MEMORY_PER_NUMBER_KEY`, `HEAP_PER_NUMBER_KEY` and the words
`<n> of them keys that are numbers` of the `[body]` line leave `body-room.js`.

## Test plan

Scope: `utils/bencoded-number-keys.js`, `utils/bencoded-strings.js`, `utils/bencoded-values.js`,
`services/transport/body-room.js`. Risk: a value, a key or an
order that changes; a reader whose copy is not covered. No test starts a torrent, a tracker or a
DHT node, and nothing is connected.

Level: each copy of the decoder, and each library's reader over a stand-in wire, response or
socket, in a child process with a heap of 100 MB and a time limit. Cases 1 to 4 are in
`test/no-torrent/number-keys.test.js` with `helpers/number-keys-child.js`,
`helpers/limited-child.js` and the readers of `helpers/stated-strings-child.js`:

`node --require ./test/no-torrent/support/refuse-torrent.cjs --test test/no-torrent/number-keys.test.js`

Cases:

1. For each copy, the heap of dictionaries with one, two or three number keys, small and large,
   ascending, alone and beside a word key, against that of as many word keys: at most four times.
2. For each copy, fixed and generated texts, whole and broken: the keys with their order and
   attributes, the values, the decoder's position and the encoding are those of the library's
   function. Keys: numbers of every length up to 2^32 and above, numbers with a leading zero, a
   sign or a point, an empty key, `__proto__`, keys that are not UTF-8, repeated keys.
3. Each reader takes a message with 15 000 dictionaries of a number key and answers as with a word
   key.
4. A decoder without the function, and one that names a key otherwise, are refused by the folder.
5. `bencoded-values.test.js`: number keys count as values; what is stated is the values and the
   bytes of names alone; a torrent of 2000 dictionaries states the same with number keys as with
   word keys, and both are registered with 64 MiB free.
6. `body-room.test.js`: the need, the heap and the line of values and names, without number keys.
   The checks of a separate count of number keys are gone.

That each copy is found, also in an install with another nesting, is checked by
`stated-strings.test.js`.

Expected before the code: every test marked `todo` fails.

# Test plan: What the torrent thread holds is in a store that it alone writes

Issue torrent-tv/meta#574, stage 7, AC 7, and 2.2 for a wrong message of the store. New and changed tests are marked `todo` with their AC.

## 1. Scope and risk

| Files in scope | Tests |
|---|---|
| `contract/asyncapi.json` (`thread.sync`, the shorter forms), `bounds.js` | `torrent-facts.test.js`, `inside-contract.test.js` |
| `services/torrent/worker/torrent-facts.js`, `responder.js` (`facts`), `client.js`, `pool-adapter.js` | `torrent-facts.test.js` |
| `services/storage/files/CompletedFiles.js` (`onChange`, `servable`) | `torrent-facts.test.js` |
| `services/storage/piece-store/` (`onStoresChanged`, `spilledBytes`) | `torrent-facts.test.js` |
| `routes/stream/get.js` | `stream-route.test.js` |
| `services/torrent/worker/worker.js` | `torrent-facts.test.js`: read as text, that it joins the parts |

Out of scope: how the machine's budget divides (its tests stay as they are); `contract/replica.js`, which does not change and has tests of its own.

Depth: a file on the list that is gone is high risk (the viewer's film stops), with every way in which a file goes and every reader of the list. A number that is not said is high risk: nothing else shows it.

## 2. Levels and commands

All in `test/no-torrent/`, with `node --require ./test/no-torrent/support/refuse-torrent.cjs --test --test-concurrency=2 <files>`.

| Level | What it shows |
|---|---|
| Unit | the order of `servable()`; what the piece stores say; the route over a list that can only be looked up |
| Integration | real files and `CompletedFiles` on one end of a port, the main thread's pool on the other, `createResponder` and `createTorrentFacts` between them |
| Field | acceptance criterion 7 with the release (`tasks.md`, "Acceptance") |

## 3. Cases

1. On the list: a kept file, a file of an earlier life. Off it: idle, over a smaller allowance, removed for a newer file, forgotten; before the disk; at once when a reader still holds it. Back on it: a removal that failed.
2. The weight: with the file, after a removal, and still there while a reader holds a file that is to go.
3. Gone when opened: GET, HEAD, held bytes, held ranges, a lease: five fragments ask once, the list, the held ranges and the disk lose the file with one line, it can be kept again. The same for a file that was emptied, cut
   short or became longer. Each of these while another response still reads it. Not gone: no free descriptor, a length that cannot be read, a name that leads in a circle, a file of the recorded length, a look that
   fails. A lease that fails, and one of another length, which is given back: the torrent answers. A hash in upper case finds the file.
4. Numbers: before the first synchronization; an answer after each allowance; an answer, an error, `file-complete` and `holdings-changed` after a change of the same turn; 2, 3 and 7 changes of one turn, each
   announced, and three answers to questions that waited for one thing, 0 to 15 microtasks apart; the order of what waits; a fragment; nothing that waits; the first, the second and every message of the facts refused by
   the port; an answer that waits and cannot be cloned; 100 changes of three facts in one turn; each half
   of the claim alone; a change that changes nothing.
5. The pieces, looked at in each turn of the event loop: two stores made, one closed and one removed, a piece, a spill, a spilled piece read again, a piece after a long pause (another rate), read windows and their end,
   held pieces and their release, one by one and at once, a smaller share of memory and of the disk.
6. Bounds: 3 000 files whose names JSON escapes twice and whose letters have three bytes: the most recently wanted are there without a gap, one line, the numbers go on, and an empty list after it is empty.
   A file that does not fit between those that do: no gap, no place left for the next, a new order of the same files is not sent, and a file that is wanted comes onto the list. One file in the place of another in one turn.
7. Wrong: a number as a text beside a good list; a `thread.sync` without a store or with a wrong `data`, in each direction; a change of the store sent by the main thread;
   a wrong number after a good list; each field of each fact missing, of another JSON type or added.
8. An earlier life: empty, one byte short, twice as long; a whole file of no bytes; no manifest, an empty one, broken JSON, JSON that is no object, no entry for the file, an entry of each other JSON type, a length that is a
   text, null, negative, a fraction or a list; a name that is no text. The torrent's word: the same length, another one, the file kept anew. The next life after it.
   Before its length is confirmed: its weight, once also when it is kept anew; nothing that names it; the idle time from the start, whoever asks; the idle time anew once it is confirmed; it goes before a listed file for a
   smaller allowance and for a newer file, whichever was taken up first; the weight and the disk agree when a listed file beside it goes.
   A manifest of 256 000 bytes and of one more; a wrong entry beside a right one; file names that `keep` does not give; the next life after a file that still waits.
   A listed file that its torrent contradicts: unread, with two readers, and as the length to keep it at; one line with both lengths; kept anew afterwards.
   A length that comes while the directory is being read, for a file that is being removed, and for one that has just gone; a file kept, and one being kept, while the start looks at its name.
   Removal against `keep`, for each of the three removals (the torrent's word, the last reader, the start): the directory's removal is held until the other file has its directory, and until it has its name.
   A reader's release while a long `keep` runs. The flush: after the last byte and before the rename; one that fails leaves nothing on the disk.
9. The report: the messages and bytes since the last one, nothing without a message; that `worker.js` writes it in its report of each minute is read in its text.

Not covered, with the reason: how many changes a real download makes (only the field shows it).

## 4. Rules and exit

Each new test fails before the code exists. On `1f296c04` it fails because the modules `responder.js` and `torrent-facts.js` are not there. On the code of `threads-in-envelopes` alone it fails because `torrent-facts.js`
is not there, the route does not ask a list that is no `Map`, and the client itself writes `wholeFiles`. Three tests of `inside-contract.test.js` belong to `threads-in-envelopes` and pass with its code; the shorter forms make them fail again, so
each has `t.todo` in its body until this change. Whatever is waited for is waited for with `until`; nothing sleeps. Exit: `npm test`.

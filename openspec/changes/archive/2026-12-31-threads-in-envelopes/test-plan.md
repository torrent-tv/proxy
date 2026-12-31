# Test plan: The messages between the proxy's threads are events of the contract

Issue torrent-tv/meta#574, stage 7, AC 2.1, 2.2 and 7. New and changed tests are marked `todo` with their AC.

## 1. Scope and risk

| Files in scope | Tests |
|---|---|
| `contract/asyncapi.json`, `inside.js`, `validators-inside.js`, `replica.js` (`createStore`) | `inside-contract.test.js` |
| the generator, both package files | `contract-document.test.js`, `install-native-package.test.js` |
| `services/torrent/worker/responder.js` | `thread-responder.test.js` |
| `client.js`, `pool-adapter.js`, `channel.js` | `thread-client.test.js`, `torrent-worker-exit.test.js`, `words-of-the-proxy.test.js`, `worker-channel.test.js` |
| `protocol.js`, `worker.js` | `the-channel-has-both-ends.test.js`, `thread-responder.test.js` (last test): read as text |

The forms are in `helpers/inside-events.js`: one valid message of each kind with every field, the fields that may be left out, and those whose inside is checked elsewhere. `helpers/joined-threads.js` joins the main
thread's pool and `createResponder` over a `MessageChannel`.

Out of scope: `run` in `worker.js` (what each command does), which no check here may load; it is unchanged but for the names of its fields and is held by the tests of the modules it calls and by the check on the
Home Assistant host. The dispatching code of the page and both ends of the cache's port: the server repository.

Depth: a question that waits for ever and a piece that stays pinned are high risk, with every way a message can be wrong. Bytes that are copied, or taken from an owner that still reads them, are high risk
(the defect of 2.9.71 to 2.9.73). The page's events and the messages of the cache worker are low risk here: nothing in the proxy reads them.

## 2. Levels and commands

All in `test/no-torrent/`, with `node --require ./test/no-torrent/support/refuse-torrent.cjs --test --test-concurrency=2 <files>`.

| Level | What it shows |
|---|---|
| Unit | the document and its checks; each side alone against the messages of the other, written by hand |
| Integration | both sides over a real port, with a clone and a transfer |
| Field | acceptance criterion 7 with the release: no `[contract] dropped` line with `from=main-thread` or `from=torrent-thread` in the log of a watched film |

## 3. Cases

1. For each kind, answer, message of the cache worker and page event: valid with every field; without each field that may be left out; without each other field; each field of another JSON type; a field too many in each closed object. For each
   kind and message of the cache worker also: each attribute of the envelope missing or wrong, a `causationid` too many or missing, a `subject`.
2. Values with nothing in them: no bytes, no file, a file without figures, a source that is not ready, an event without a detail; a time that is Infinity, a duration that is NaN; a place in a file that is Infinity is refused, as is a place, an
   index or a length below 0, with a fraction or above 2^53 - 1.
3. A wrong question. With a readable id the caller gets an error: an unknown kind, a kind of the other direction, a foreign sender (the other thread, a page), a wrong field, a wrong attribute. Without one
   (no object, the old form, no id, an id that is no UUID or has upper case) nobody is answered. `fragment-done` in a wrong form is dropped, and nobody is answered. 100 wrong messages are 20 lines and 100 answers.
4. A wrong answer: each field of `torrent-totals`, the answer to another question, no `result`, a foreign sender, an unknown kind, a kind of the other direction, an attribute too many, no id. The question ends with
   an error; another question still waits and gets its answer. A valid answer to no question: nothing.
5. Reads: a fragment with each field wrong, of no length, before its memory, past its end by one byte, ending at its end (valid), in memory that is not shared; a wrong `read-end`; an `error`; given up twice;
   a fragment that comes after the read was given up; a reader that leaves; a jump from piece to piece. The same for a plain stream, whose pieces go at once and whose bytes are a copy.
   The thread fails, or ends, with a question, two reads and a plain stream open: each ends with an error, and so does all that is asked after.
6. Order: two questions begun as they came and answered the other way round. An answer that cannot be cloned becomes an error. Errors with a code, with the mark of the proxy's own words, a thrown text.
   A question that cannot be sent.
7. Bytes: owned memory is gone from the sender; a view of larger memory, whose owner reads on, is not, and one such range keeps the others of its answer. A fragment written after it was sent is seen by the other side.

8. The cache worker: each JSON type as a value kept and given back, `null` and an empty text among them; a life of 0, less and a fraction; a life and a time that are NaN or Infinity; an empty key; an answer with nothing,
   with an error of 256 and of 257 characters, with both; each sender in the other's place.
9. What is not described: the events that the page no longer has, the question of `APP:SIGNAL` as an event (and another question in its place), the messages `slot.*`, a second envelope.

Not covered, with the reason: the largest lists (the cost was measured, see `design.md`, "What the checks cost"; a time in a test depends on the machine); a `SharedArrayBuffer` in place of an answer's bytes (the
command that would send it is not in the scope).

Removed, because what they checked goes: the three tests of `worker-channel.test.js` on chunks (the memory of an owner that reads on is now held in `thread-responder.test.js`) and "reads and commands never share a
request id" (now "every question of the main thread is an event of the contract with an id of its own").

## 4. Rules and exit

Each new test fails before the code exists: `contract/inside.js`, `validators-inside.js` and `responder.js` are not there, the document has no channel `torrentThread`, `cacheWorker` or `page`, and the main thread posts
`{ command, id, params }`. A test of the main thread checks the form of the question before it waits for the answer, so it fails and does not hang; 5 s are the bound of each. `worker-channel.test.js` passes
before and after. Exit: `npm test`.

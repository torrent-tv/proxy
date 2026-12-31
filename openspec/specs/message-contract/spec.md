# message-contract Specification

## Purpose

The package `@torrent-tv/contract`, directory `contract/`. Its exact interface is in
`openspec/changes/archive/2026-12-24-message-contract/design.md`, "Interface"; the requirements below say what it does.

## Requirements

### Requirement: One document describes every event

`contract/asyncapi.json` SHALL be an AsyncAPI 3.1 document with one closed schema
(`additionalProperties: false`) for the `data` of each event type of `design.md`, "Events",
one for the envelope, and one for each fact of "Facts of this stage". It SHALL be valid
against the schema of AsyncAPI 3.1.0 that the AsyncAPI project publishes in `@asyncapi/specs`,
and each of its references SHALL lead to a place in it. `contract/validators.js` and `contract/validators-inside.js`
SHALL be generated from it by `scripts/build-contract-validators.mjs` and SHALL import nothing. The second SHALL hold the
checks of the messages that stay inside a program, those of the channels `torrentThread`, `cacheWorker` and `page`, and the first SHALL hold
all others; no file that the page loads SHALL import the second.

#### Scenario: The document is valid and complete (AC 2.1)
- **WHEN** `npm test` checks `contract/asyncapi.json` with Ajv against `schemas/3.1.0.json` of `@asyncapi/specs`
- **THEN** there is no error, no reference is left open, and every type the code sends is a message of the document. The code is each file of `services/`
  and `bin/` that imports `write` from `contract/envelope.js`; in it the first argument of each call `write(` (not
  `.write(`) is a literal text, and a call with anything else, or an import under another name, fails the test

#### Scenario: The generated file is current
- **WHEN** the generator runs on the committed document
- **THEN** its output is byte for byte the committed `contract/validators.js` and `contract/validators-inside.js`

### Requirement: An event is written in one form

`write(type, source, data, { subject, causationid })` SHALL return `{ id, text }`, where
`text` is a CloudEvents 1.0.2 event in JSON with `specversion` `"1.0"`, a random UUID `id`,
`source`, `type` with the prefix `courses.webauth.`, `data`, and `subject` and `causationid`
only when given.

#### Scenario: What is written is read
- **WHEN** an event of each type is written and its text read with its own source and type
- **THEN** `read` returns the event with the same id, source, subject, causationid and data, its `type` without the prefix

### Requirement: A message is checked before anything uses it

`read(text, { source, types, framed })` SHALL never throw. It SHALL return `{ event }` for a valid
event and otherwise `{ reason, type, path }`, with the first reason that applies, in this order:

| `reason` | When | `path` |
|---|---|---|
| `size` | the text has more than 262 144 bytes in UTF-8 | empty |
| `json` | it is no text, no JSON, or no JSON object | empty |
| `type` | `type` is not the prefix and a name in `types` | `/type` |
| `source` | `source` is not the expected sender | `/source` |
| `schema` | an attribute is missing, wrong or not one of the seven, or `data` does not match the type's schema | the JSON pointer of the first wrong field |
| `id` | the request id of a `*.sync` event, the first element of its `data`, is a text longer than the library makes it: 12 bytes in UTF-8 in a message 2 or 3 (the second element), 17 in every other | `/data/0` |

The returned `type` SHALL be empty for `size` and `json`; for `type` the text as it was sent, prefix included, or empty when
it is no text; for `source`, `schema` and `id` the type without the prefix.

The two lengths are those of TinyBase 10.1.0 (`design.md`, "Request ids"). `receive` of a writer and of a reader SHALL get only events
that `read` returned, so nothing of a message with a longer id is kept, answered or given to the library.

#### Scenario: Each bad message (AC 2.2)
- **WHEN** `read` gets broken JSON, `null`, a number, an unknown type, a known type outside `types`,
  another sender, or, for each type, a valid event with one field missing, of a wrong type or added
- **THEN** it returns the reason of the table, and no `event`

#### Scenario: A request id longer than the library makes it (AC 2.2)
- **WHEN** `read` gets, for each `*.sync` type, an otherwise valid event with a request id of 13 bytes in a message 2 or 3, of 18 bytes in
  a message 0, 1 or 4 to 8, or of 261 000 bytes in any of them, or an id of fewer characters whose UTF-8 is longer than the bound
- **THEN** it returns the reason `id`, the type and the path `/data/0`, and no `event`; the line of the dropped message holds nothing of the id

#### Scenario: The longest request id of an honest side (AC 2.2)
- **WHEN** `read` gets an id of 12 bytes in a message 2 or 3, of 17 bytes in every other, or `null`, and every message that the library
  sends in either direction in the first synchronization and in a change after it
- **THEN** it returns each as an `event`, and the longest ids of the library have 12 and 17 bytes

#### Scenario: A sender not known yet
- **WHEN** `source` is given as `/viewers/`, `/proxies/` or `/servers/`
- **THEN** any well-formed sender of that kind is accepted and one of another kind is refused

#### Scenario: A kind in its old form
- **WHEN** `{ "type": "signal" }` arrives, also when a caller passes `legacy: ["signal"]`
- **THEN** the reason is `type`

### Requirement: A dropped message is logged, and a flood of them is bounded

Every reader SHALL write one warning for a dropped message:
`[contract] dropped type=<type> reason=<reason> path=<path> from=<who>`, with `-` for an empty value.
In `type` and `path` each character outside U+0021 to U+007E SHALL be written as `\uXXXX`, and
only their first 64 characters (chosen) SHALL be taken. One peer connection, with all its
data channels, or one tunnel WebSocket SHALL write at most 20
such lines (`MAX_DROP_LINES`, chosen); the rest are counted, and the close of the connection
writes `[contract] dropped more=<n> from=<who>` when n is above 0. A dropped message SHALL
change nothing and SHALL close nothing.

#### Scenario: Text of the sender
- **WHEN** a dropped message has the type `"a\nb c"`
- **THEN** the line holds `type=a\u000ab\u0020c` and is one line

#### Scenario: A flood
- **WHEN** 1 000 bad messages with 1 000 types arrive on two channels of one peer connection and it closes
- **THEN** 20 lines and one line with `more=980` are written

### Requirement: Only the writer changes its store

`createWriter` SHALL send and answer and never load. No message of a reader, of any type the
library has, SHALL change the writer's store, compared on `getMergeableContent()`.

#### Scenario: A hostile reader (AC 2.3)
- **WHEN** a reader sends each message type of the library, with values and with tables
- **THEN** the writer's `getMergeableContent()` equals what it was before

#### Scenario: A reader that missed changes (AC 2.3)
- **WHEN** a reader's connection closes, the writer changes facts, and the reader connects again
- **THEN** the replica's content equals the writer's

### Requirement: The writer leaves out what a reader would refuse

`set` and `setRecord` SHALL check a fact with the reader's validators and bounds before writing. A
fact that fails SHALL not be written; the call returns `false` and one line
`[sync] left out type= fact= reason=` is written; later facts are written as usual.

#### Scenario: A fact over its bound (AC 2.3)
- **WHEN** a cue with a text of 8 193 bytes is written, then a valid one
- **THEN** the first returns `false` with `reason=size`, the second returns `true` and reaches the reader

#### Scenario: A fact of another type
- **WHEN** `set` gets the name of a fact, or `setRecord` of a table, that the store's type does not have
- **THEN** it returns `false` with `reason=foreign`, and the store does not change

#### Scenario: The first answer stays sendable
- **WHEN** a record would take the store's first answer above its limit (`design.md`, "Bounds")
- **THEN** it is left out with `reason=size`

### Requirement: A bad fact ends the replica

On a bad fact the reader SHALL drop its replica, write one
`[sync] refused type= source= fact= reason=foreign|schema|deleted|size|library` line (`source`: "A line about a store holds a bounded source"), call `onRefused`
once, and call `close()` on every open connection of that writer. For `material.sync` it SHALL drop only
that replica, close no connection and not ask for that store again.

#### Scenario: Each bad fact (AC 2.3)
- **WHEN** one of these arrives: a foreign fact (`foreign`), a foreign table without a row (`foreign`), a
  wrong type (`schema`), a record key that is not the decimal text of a safe integer, `""`, `" 1"` and
  `"0x1"` included (`schema`), a deletion or a new record without a cell (`deleted`), record 10 001 (`size`), and, both in the first synchronization and after it, a malformed change and a change
  stamped 91 days ahead (`library`)
- **THEN** the replica is dropped with that reason and every open connection of the writer is closed;
  for `material.sync` none is closed

#### Scenario: A record that arrives twice (AC 2.3)
- **WHEN** the same record comes in a change and in an answer
- **THEN** nothing is refused

#### Scenario: The reader's own callback throws
- **WHEN** `onChange` throws, during the first synchronization or after it
- **THEN** the replica stays, no connection is closed, `onRefused` is not called, later changes call `onChange`
  again, and one line `[sync] onChange failed type= error=` is written

### Requirement: A body the library cannot take does not end the process

TinyBase 10.1.0 throws on some changes that arrive after the first synchronization inside a promise that nobody awaits, and Node
ends the process on it. The body is the
third element of a `*.sync` event's `data`. `receive` of a reader SHALL refuse these four before the library gets them, 3 and 4
only in a body that is neither 1 nor 2, and 4 only in an answer that is not 3:

1. a body in which a text, at any place, begins with the library's mark `\uFFFD` and what follows the mark is no JSON
   (nothing after the mark is no JSON either);
2. a body nested deeper than 8 (chosen): the body itself, an array or an object, is level 1, and each array or object
   inside another is one level more;
3. an answer (the second element of `data` is 0) whose first element is not the id of an open question: one that a reader sent on
   this connection and that has had no answer;
4. an answer whose body has not the form of its question. The library takes the form of any answer for any question. A *stamp* of
   something is an array of it alone, or of it and a text. *Tables* are a stamp of an object whose members (tables) are stamps of
   objects whose members (rows) are stamps of objects whose members (cells) are stamps of anything. *Values* are a stamp of an
   object whose members are stamps of anything.

   | Question (second element of its `data`) | Form of the answer's body |
   |---|---|
   | 1, the hashes of the content | an array of two numbers |
   | 4, the tables that differ | an array of two: tables, and an object whose members are numbers |
   | 5, the rows that differ | an array of two: tables, and an object whose members are objects whose members are numbers |
   | 6, the cells that differ | tables |
   | 7, the values that differ | values |

   The reader asks no other question. An empty object has every form of an object. What the form leaves open, such as the range of a
   number or the letters of a stamp's text, the library checks and reports itself (`library`, a fact of its own).

A question stays open when the reader that sent it has dropped its replica or was closed: a writer may still answer it on the
same connection, to the same reader or to the next one, and such an answer SHALL be neither refused nor applied. For this a connection
is the same object for every reader, and at most one reader reads a store on it. Of the questions without an answer on one connection
the newest 1 000 (chosen) are known; an older one is no open question any more. The id of a question is at most 17 bytes, because `read`
takes no longer beginning for it ("A message is checked before anything uses it"). So a writer can make a reader keep at most
1 000 x 17 = 17 000 bytes of ids for one connection.

The refusal SHALL be that of "A bad fact ends the replica" with the reason `library`: the replica is dropped, `onRefused` is called
once, one line `[sync] refused type= source= fact= reason=library` is written, and every open connection of the writer is closed, for
`material.sync` none. `fact` is the message of the JSON error for the first, a text that is not empty and is the engine's own,
`nested too deep` for the second, `answer to no question` for the third and `answer of another form` for the fourth. `receive` SHALL not throw, and no exception and no rejected promise SHALL be left unhandled.

#### Scenario: A marked text that is no JSON (AC 2.3)
- **WHEN** the marked text of an object in a valid message is replaced by the mark and `{`, by the mark and `x`, or by the mark
  alone, in the answer of the first synchronization and in a change after it
- **THEN** the replica is dropped with `library` and the process goes on. Without the check a change after the first
  synchronization ends the process

#### Scenario: A fact nested too deep (AC 2.3)
- **WHEN** the marked text of an object in a valid message is replaced by 20 000 arrays, one inside the other, in the answer of the
  first synchronization and in a change after it
- **THEN** the replica is dropped with `library` and the fact `nested too deep`, and the process goes on. Without the check the change after
  the first synchronization ends the process

#### Scenario: A body nested too deep (AC 2.3)
- **WHEN** the whole body of a message is replaced by 20 000 arrays, one inside the other, in the first synchronization and after it
- **THEN** the replica is dropped with `library` and the fact `nested too deep`, `receive` does not throw, and the process goes on

#### Scenario: The bound of the nesting
- **WHEN** the whole body is replaced by 9 arrays, one inside the other, or by 8
- **THEN** 9 are refused with the fact `nested too deep`; 8 are refused as `library` with another fact: in an
  answer `answer of another form`, in a change (message 3) that of the library, which gets them, `tinybase:14`

#### Scenario: An answer of another question's form (AC 2.3)
- **WHEN** after the first synchronization the writer sends message 2 with the body `[5, 0]`, the reader asks question 4, and the
  answer is `[{"v":[null,""]},""]` or `[{"file":["\ufffd{}","0000000000000001"]},""]`, for `viewer.sync` and for `material.sync`
- **THEN** the replica is dropped with `library` and the fact `answer of another form`, and the process goes on. Without the check either
  one ends the process

#### Scenario: Each question and each form (AC 2.3)
- **WHEN** each of the questions 1, 4, 5, 6 and 7 is answered with a valid body of each other question's form, with an empty text and with
  an object of numbers, 1 in the first synchronization and the others in the first one or after it
- **THEN** each is refused with the fact `answer of another form`, unless the body has the asked form as well: `[{}]` is both tables and
  values, and so is any body whose members fit both

#### Scenario: An answer to no question (AC 2.3)
- **WHEN** a valid answer arrives with an id the reader never sent, with `null` as its id, or a second time after it was taken
- **THEN** the replica is dropped with `library` and the fact `answer to no question`

#### Scenario: A late answer of an honest writer (AC 2.3)
- **WHEN** a reader has a question open on a connection, its replica is replaced or it is closed, the same store is read again on that
  connection, and only then the answer to the earlier question arrives
- **THEN** nothing is refused, no connection is closed, and the replica becomes synchronized

#### Scenario: The bytes kept for one connection (AC 2.3)
- **WHEN** a writer sends messages 2 of ever new stores on one connection, through `read`, until the reader has asked more than 1 000
  questions that get no answer, only the first of each replica being answered, with ids of 12 bytes; and when it sends them with ids of 261 000 bytes
- **THEN** with 12 bytes the ids of the newest 1 000 questions have 17 000 bytes together; with 261 000 no message reaches the reader, which
  asks nothing and starts no replica

### Requirement: One change is one call

`onChange` SHALL be called once after each transaction of the library that changed a fact, with an array of
the names of all facts that changed; a record is named `<table>/<key>`.

#### Scenario: Two facts in one message (AC 2.3)
- **WHEN** `seek` and `report` change inside one `together`, with `report` or `seek` written first in the store's life
- **THEN** `onChange` is called once, with both names

### Requirement: A new store replaces the old one

A message with an unknown `subject` on the newest open connection of a writer SHALL replace the replica and
write `[sync] replaced type= source=` (`source` bounded as below). On an older connection it SHALL wait until the newer ones have closed. A replaced
store SHALL be released, and `onReplaced` SHALL get the new `subject`. The end of a replica's first synchronization SHALL write
`[sync] first store= type= ms= messages= bytes= rows=`.

#### Scenario: A late message of a gone store
- **WHEN** an older open connection brings an unknown `subject` while a newer one is open
- **THEN** the replica stays; when the newer one closes, the waiting store replaces it

#### Scenario: The newest connection closes
- **WHEN** a synchronized replica's only open connection closes
- **THEN** `synchronized` is false and the replica can still be read

#### Scenario: Nothing is kept (AC 2.3)
- **WHEN** `subject` changes 10 000 times and the garbage collector runs
- **THEN** a `FinalizationRegistry` reports every replaced store

### Requirement: A line about a store holds a bounded source

The lines `[sync] refused` and `[sync] replaced` SHALL hold at most 209 characters of `source`, escaped as `logText` escapes a text, so that it is one word. 209 is `/proxies/` and 200 characters of a proxy id (chosen).

#### Scenario: A long source (AC 5.1)
- **WHEN** a page's `source` has 250 000 characters and its store is replaced or refused
- **THEN** the line holds its first 209 characters, with a space or a line break escaped

#### Scenario: The longest proxy source (AC 5.1)
- **WHEN** the `source` is `/proxies/` and 200 characters
- **THEN** the line holds it whole

### Requirement: One file imports TinyBase

`contract/replica.js` SHALL be the only JavaScript file of the repository, `node_modules` and `test/` aside, that imports `tinybase`.
Tests may import it, to build a hostile peer that `createWriter` refuses to be.

#### Scenario: Another importer
- **WHEN** a test reads the static and dynamic imports of every tracked `.js`, `.mjs` and `.cjs` file outside `test/`
- **THEN** only `contract/replica.js` names `tinybase` or a path below it

### Requirement: The facts of a viewer are described and bounded

`contract/asyncapi.json` SHALL describe, closed, the facts `file`, `seek`, `paused`, `picture`, `subtitles`, `soundtrack` and `report` of `viewer.sync`, the facts of
`viewing.sync`, and the event `link.sample`, in the forms of `openspec/changes/archive/2026-12-29-viewer-intents/design.md`, "Facts and events the contract gains". `soundtrack` SHALL be
`{ trackIndex, browserPlays }`, both required: the track's number in the proxy's inventory, from 0, and whether the viewer's browser plays that track as it is. Each list of
`report` SHALL have a largest length. `seekAnswer.reason` SHALL be one of a closed list. No fact and no event SHALL hold a number that orders
it among others.

#### Scenario: The largest report we have seen fits (AC 3.2)
- **WHEN** a report of 60 274 bytes, the largest in our logs, is written with every other fact of the store set
- **THEN** `set` returns true, and a reader gets it whole

#### Scenario: A report above a bound (AC 3.2)
- **WHEN** a report has one more sample in a list than the bound
- **THEN** `set` returns false with one line `[sync] left out type=viewer.sync fact=report reason=size`, and the report before it stays; for a list of `requestDemand` as well

#### Scenario: A field of the old form (AC 3.1)
- **WHEN** a report has `generation` or `captureRevision`
- **THEN** it is not written, and a replica that gets it is refused

#### Scenario: A soundtrack of another form (AC 3.6)
- **WHEN** `soundtrack` has no `browserPlays`, a negative `trackIndex`, or a third field
- **THEN** it is not written, and a replica that gets it is refused

### Requirement: Advice and sessions are described and bounded

`contract/asyncapi.json` SHALL describe, closed, the facts `advice` and `sessions` of `viewing.sync`. `advice` SHALL have `sessionId`, `requestedHeight` and `requestedUrgent`, and may have
`minimumBufferSeconds` and `servingVerdict` with one word of a closed list. `sessions` SHALL be a list of at most 64 ids (chosen). An id SHALL have at most 256 characters (chosen).

#### Scenario: Each bad value (AC 4.1)
- **WHEN** `advice` has no `sessionId`, a negative height, `null` for the buffer, a verdict outside the list or a further field, or `sessions` has 65 ids or an empty one
- **THEN** it is not written, with one line `[sync] left out`, and a replica that gets it is refused

### Requirement: An event joined from frames has a bound of its own

`read` with `framed: true` SHALL give the reason `size` only above 4 194 304 bytes (`MAX_FRAMED_EVENT_BYTES`, chosen; `[sync] first store= bytes=` measures it), and SHALL check everything else as without it.
`contract/envelope.js` SHALL export the two flags of a frame: 1, the last frame of its id, and 2, the bytes are those of an event.

#### Scenario: A long text (AC 4.1)
- **WHEN** a valid event of 531 313 bytes is read without `framed`, then with it
- **THEN** the first gives `size` and the second the event

#### Scenario: Above the bound (AC 4.1)
- **WHEN** a text of 4 194 305 bytes is read with `framed`
- **THEN** the reason is `size`

### Requirement: Chapters are described and bounded

`contract/asyncapi.json` SHALL describe, closed, the fact `state` and the records `chapters` of `material.sync`: a section with `id`, `order`, `startSeconds`, `type` and `title`, and optionally `parentId`, `endSeconds` and
`displayEndSeconds`, or a withdrawal. A title SHALL have at most 8 192 bytes in UTF-8.

#### Scenario: Each bad chapter (AC 4.1)
- **WHEN** a section has no title, a negative start, a type outside the list, a title of 8 193 bytes or a further field
- **THEN** it is not written, and a replica that gets it is refused

### Requirement: A track is described without a stated language

The fact `track` of `material.sync` SHALL be closed, with `clusters` and `cut`, and optionally `detectedLanguage` with `code` and `name`.

#### Scenario: Each bad track (AC 4.1)
- **WHEN** `track` has `language`, no `cut`, negative `clusters`, or an empty code
- **THEN** it is not written, and a replica that gets it is refused

### Requirement: An event between threads is an object

`writeObject(type, source, data, { subject, causationid })` of `contract/inside.js` SHALL return a CloudEvents 1.0.2 event as an object, with a random UUID `id` and the `data` it was given, not a copy.
`readObject(message, { source, types })` SHALL never throw. It SHALL return `{ event }` for a valid event, its `type` without the prefix, and otherwise `{ reason, type, path }`, with the first of the reasons
`json` (it is no object), `type`, `source` and `schema` that applies, in the forms of "A message is checked before anything uses it".

#### Scenario: Memory in an event (AC 2.1)
- **WHEN** an event with bytes is written and read
- **THEN** the event that was read holds the same bytes, not a copy

#### Scenario: Each bad object (AC 2.2)
- **WHEN** `readObject` gets no object, the old form `{ command, id, params }`, a type without the prefix, an unknown or an unexpected type, another sender or none, or, for each kind, one field
  missing, of another JSON type or added
- **THEN** it returns the reason, the type and the path of the first wrong field, and no `event`

### Requirement: The messages of the server's cache worker are described

The channel `cacheWorker` of `contract/asyncapi.json` SHALL have the messages `cache.get`, `cache.set` and `cache.close`, sent from `/threads/main`, and `cache.result`, sent from `/threads/cache`, and no other, in the
envelope of the messages between threads. `cache.result` SHALL name its request in `causationid` and SHALL NOT have both `result` and `error`. `ttlMs` and `now` SHALL be finite numbers. The document SHALL NOT
describe the handover between two versions of the server (`slot.*`).

#### Scenario: Each message of the cache (AC 7)
- **WHEN** `readObject` gets each of the four, valid with every field and with each field left out that may be
- **THEN** it returns the event

#### Scenario: A wrong message of the cache (AC 2.2)
- **WHEN** it gets one with a field missing, of another JSON type or added, an empty `key`, a time that is NaN or Infinity, a wrong attribute, another sender, or a result beside an error
- **THEN** it returns the reason and the path of the first wrong field, and no `event`

### Requirement: The page's own events are described

The channel `page` of `contract/asyncapi.json` SHALL have one message for each event that the page dispatches (`public/shared/events.js` of the server), called by that name, and no other. Its payload is
`{ type, data }`: `type` the name and `data` the event's `detail`, `null` for an event without one. A name that is only the value of a question on `APP:SIGNAL` SHALL have no message.
An object of the browser, and a form that another module owns, SHALL be described as an object only.

#### Scenario: Each page event (AC 7)
- **WHEN** each of the 50 events is checked with `validateEvent` of `contract/validators-inside.js`, then with each field missing, of another JSON type or added
- **THEN** the first is valid and each other is refused with the path of that field

### Requirement: The contract gives a plain store

`contract/replica.js` SHALL export `createStore` of TinyBase as it is, a store without merging, for facts that stay in one program.

#### Scenario: The page's facts (AC 7)
- **WHEN** a value is set to what it is, and then to another
- **THEN** its listener is called once, and the store is not mergeable

### Requirement: The torrent thread's facts are described and bounded

`contract/asyncapi.json` SHALL describe, closed, the facts of `thread.sync`: `wholeFiles`, an object from `<infoHash>/<fileIndex>` to `{ path, length, name }`; `wholeFileBytes` and `spilledBytes`, whole numbers;
and `memoryClaim`, `{ held, wanted }`. `contract/bounds.js` SHALL export `MAX_WHOLE_FILES_BYTES`, 256 000 bytes (chosen), for the list as the store sends it.

#### Scenario: A number as a text (AC 2.2)
- **WHEN** `spilledBytes` arrives as `"5"`
- **THEN** the replica is refused with `reason=schema`, no file is whole on the main thread, and every other message between the threads is still taken

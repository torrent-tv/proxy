# Test plan: a long event of a file's store goes in frames

Issue torrent-tv/meta#574, AC 4.1. Files are of `test/no-torrent/`.

## 1. Scope and risk

| Risk | Weight | Answer |
|---|---|---|
| a frame is lost, doubled or of another event, so the page cannot read the store | high | the frames joined are the text, byte for byte; a store of 3 000 cues at a real reader; the order of two events |
| the answer to a seek waits behind subtitles | high | each other type during the frames; thirty stores just under the bound |
| a queue goes on, or is kept, after its channel or store has ended | high | the close, a connection the transport lost, a send that throws, a store that is left |
| one slow link holds another | medium | two channels of a viewer, two viewers |
| a page that repeats its questions fills the memory (review of 2026-12-30) | high | fifty questions of a store of 3 MB, of one kind and of every kind, before and during an answer |
| a page that asks once is left without its answer | high | the real reader, with a change between each question and its answer, and with the store's first message still waiting |

In scope: `contract/envelope.js`, `data-channel-handler.js`. Out of scope: who writes these stores (`chapters-store`, `cues-stores`), how the page joins frames (server).

## 2. Level and command

The real handler and the real stores over a channel whose queue the check empties (`helpers/queueing-channel.js`, taken out of `data-channel-send-queue`). No torrent.
In `data-channel-framed-events` the handler's periodic timer is held (mocked `setInterval`): every 500 ms it sends `link.probe`, a message of another type, which
would be counted among what a check says was sent, by how long the check had run.

```
node --require ./test/no-torrent/support/refuse-torrent.cjs --test test/no-torrent/<name>.test.js
```

## 3. What the tests call where the design leaves the form open

1. A long event goes in as few frames as hold it; its last bytes carry bit 0, with no empty frame after them.
2. `queued=` counts the events waiting behind the one that ended. With `ended=closed` the figures are not fixed by the tests, as the design does not say whether they are of
   what was sent or of the whole.
3. An event counts as begun when its first message is handed over: one that only waits for the queue is dropped by `forget`.
4. A question goes to `receive` of the store's writer with the connection that the handler made, as the stores of files hand it on.
5. An answer is the library's message 0; a change, and the hashes a store sends when it is attached, are none, and stay as they were.
6. A page that asks once can have two questions open: one of the comparison that its loading begins, and one of the comparison that the store's own first
   message begins when its hashes are others. A comparison asks its next question after the answer to the one before, and a store sends its first message once
   for a connection. So two questions of a store wait at the most, of all kinds together; one above that is dropped, and none takes the place of another: a page
   whose question is dropped never ends its first synchronization.
7. A reader asks for the hashes once, before its other questions (TinyBase 10.1.0: `getPersisted`, of a load that begins once; read, and seen with the store's first message
   at each of 60 moments after the reader is connected: before its other questions when that message comes in a task of its own, as a channel's messages do). So that question
   says that the page began anew with the store: the questions of the store that wait on the connection are of a reader that is gone, and are dropped for it without
   `reason=bound`. The events of the store that wait stay, and an answer that has begun is sent to its end.

## 4. Scenario to test

| Scenario or acceptance row | Test |
|---|---|
| A long text; `read` of a long text | `contract-envelope`: "an event of 531313 bytes …", "a joined event is checked in everything else …" |
| Above the bound | `contract-envelope`: "a joined event of 4194304 bytes …" |
| The two flags | `contract-envelope`: "the flags of a frame …"; `data-channel-frame`: "a frame of an event says so …" |
| Exactly the bound and one byte more | `data-channel-framed-events`: "an event of 262144 bytes …" |
| Frames of at most 65 536 bytes, the last marked | "a long event goes in as few frames …" |
| 3 000 cues of 60 characters arrive whole | "3000 cues …" |
| Two long events; the line | "of two long events …" |
| The drain is awaited before each message of the queue | "a message of a file's store, whole or a frame …" |
| A seek is answered meanwhile | "… is sent at once while the frames of an event wait …" (three rows) |
| Thirty stores just under the bound | "thirty stores …" |
| The connection is lost between two frames | "the channel closes between two frames …", "a connection the transport no longer knows …", "a frame the channel cannot send …" |
| Two channels, two viewers | "a channel whose queue does not empty does not hold …" (two rows) |
| Another file is opened while events wait; a store is left | "a store that is left with an event begun …", "a store that is left before anything of its … event is sent …" (two rows) |
| Two questions of one store wait for one connection, each answered from the store as it is at its turn; the others are dropped with a line | "of fifty questions for a store of 3 MB …", "of fifty questions of every kind …", "of fifty questions that come while an answer is being sent …" |
| No question takes the place of another; the bound is of each store; an answer makes room | "the questions of two stores are answered in the order they came …" |
| Each connection and each question in its turn has its answer | "one store answers each of two connections …", "questions that come one after another's answer …" |
| A question waits when its store is left or the channel closes | "a question whose store is left …", "a store that is left keeps no place …", "a question that waits when the channel closes …", "a question that comes after the channel could not send …" |
| What takes no place among the questions | "what a page sends that asks nothing …", "a question of the page to the proxy's own store …" |
| A question that cannot be answered | "a question that cannot be answered ends with a line …" |
| The bound refuses no question of a page that keeps to the library; the page ends with every line | "a page that reads one track …", "a page that reads 4 tracks …" (four moments of a change each), "a page that is back to …" (a store that differs in a line, in every line, or was not read to the end, each with one track and with four) |
| A page closes its reader of a store and opens another on the same connection | "a page that opens its readers of … again …" (no question open, one waiting, one and the store's first message, two, an answer being sent; once and twice in a row; one track and four), "a question for the hashes ends the questions of its store …", "fifty questions for the hashes …" (three rows) |
| A page that asks once gets all it got before; no change is lost | "a page that asks once …" (two rows); `material-cues` of `cues-stores`: "a viewer's page over a link that takes one message at a time …" |
| The same from the page's message on | `material-cues` of `cues-stores`: "fifty questions of a viewer's page …": two are answered |
| A page sends bit 1 | `contract-messages-data-channel`: "a frame that is none …", as it is, green |

The tests without a file are of `data-channel-framed-events`.

## 5. Tests that change

| Test | Decided by |
|---|---|
| `contract-messages-data-channel`: "the proxy sends the link, identity, HTTP and store kinds …" has `material.sync` | proposal: "The data channel sends `material.sync`" |
| `data-channel-send-queue`: its channel is in a helper; its cases are as they were, not marked | none: no behaviour changes |

## 6. Exit

The tests of repeated questions were written after the code of this change: the marked ones failed because each question got an answer of its own, made when it
came. They first stated that a newer question takes the place of the one that waits, which leaves a page without its lines; they now state the bound of two, and with
the tests of the contract's own reader they pass as they are written. Of the tests of a reader that is opened again those marked `todo` fail because the bound counts the questions of the reader that is gone. Those of two connections, of questions one after another, of a store that is left, of a channel that closes and of a page that asks once pass before and after.

Before the code each marked test fails because the event leaves at once as one text named `viewing.sync`, `read` knows no `framed`, or the flags are missing. The pass/fail
command of the repository is `bash scripts/check.sh all`.

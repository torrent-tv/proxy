# Design: A long event of a file's store goes in frames (proxy)

Lines are those of `ec161784`.

## The frame

The form is that of a body frame (`encodeFrame`, `data-channel-handler.js:645`): `[flags][length of the id][id][bytes]`. The id is the event's own.

| Bit | Name in `envelope.js` | Meaning |
|---|---|---|
| 0 | `FRAME_LAST = 1` | the last frame of this id |
| 1 | `FRAME_EVENT = 2` | the bytes are those of an event, not of a body |

`encodeFrame(idBytes, bytes, done, isEvent = false)` sets both; a body's frames stay as they are. The bytes of all frames of one id, joined, are the UTF-8 text of the envelope.

Only the proxy sends such frames. From a page a flag other than bit 0 is refused as today (`handleBodyFrame`, reason `frame`).

## `read`

`read(text, { source, types, legacy, framed = false })`: with `framed` the reason `size` begins above `MAX_FRAMED_EVENT_BYTES`; everything else is the same. A caller that joined frames says `framed: true` and
`types: ["material.sync"]`.

## The queue of a connection

`storesOn(sessionId, peer, channel)` (l.981) makes one object for each channel. For it `send` gets a third branch, `type === "material.sync"`: the event is made with
`write("material.sync", source, data, { subject })` and put at the end of the channel's queue.

```
one event of the queue:
  text of at most MAX_MESSAGE_BYTES   -> await waitForBufferDrain(channel, signal), sendEvent; then next
  longer                              -> cut into EVENT_FRAME_BYTES; for each frame: await waitForBufferDrain(channel, signal), send; then next
```

1. **One at a time.** The loop takes the next event only when the last frame of the one before is sent. Short events of this type wait too: the library applies the messages of one store in the order they were
   sent, and a change must not overtake the whole store it changes.
2. **`viewing.sync` does not wait.** `seekAnswer`, link probes and HTTP answers are sent at once. Before each message of this queue, a whole event or a frame, the sender waits for an empty library queue (`waitForBufferDrain`, l.1703), so at most
   one message of this kind, 262 144 bytes, lies in front of them there. Without the wait before whole events, 30 tracks just below that size would be handed over at once, 7.9 MB. What the lower layer already holds is not seen by that reading (AC 4.3: 1.18 to 1.31 MB, measured); no rule is built on it.
3. **`EVENT_FRAME_BYTES` = 65 536**, chosen: the order of size of a body frame today (65 382 bytes, measured 2026-09-12, comment above `bodySender`). `[sync] framed` measures it.
4. **A store that is left.** The object of the channel gets `forget(subject)`: the events of that store that wait are taken out of the queue. One that has begun is sent to its last frame: the page holds one unfinished event for each channel, and
   without a last frame it would drop every event after it (`reason=frame`). It ignores the joined one, as the store is named no more. That is at most 4 194 304 bytes, and nothing but this queue waits for it. The caller is `MaterialStores.detach`
   (`chapters-store`).
5. **The end.** The queue has an `AbortController`; `endStores(peer, channel)` aborts it and empties the queue, on the close of the channel and of the connection. A frame that cannot be sent ends the event and the
   queue: the channel is closing. Nothing is sent again: the page asks for what it lacks on the next connection.
6. **A question of the page.** The library's writer answers a question for its tables with the whole store, and a page may repeat it as often as it likes. A question to a file's store therefore waits in this queue (`inTurn(subject, answer, most, isAnew)`, which `contract/replica.js` calls in place of answering), and its answer is made when
   its turn comes, from the store as it is then, so of the answers asked for one is in memory for a connection at a time. No question takes the place of another of the same replica: a page whose question is dropped never ends its first synchronization. For one connection and one store two questions wait at the most (`MAX_PAGE_QUESTIONS`): the page's
   synchronizer of TinyBase 10.1.0 compares at most twice at a time (as its loading starts, `getPersisted` to `getChangesFromOtherStore`; and for the content hashes a writer sends as it is attached, `registerReceive`, message 2), and each comparison awaits a question before the next (`pullChanges`). One above that is
   dropped, with `[sync] left out type=material.sync fact=question reason=bound`.
   A page closes its replica of a store and may open another on the same connection, of which the proxy hears nothing; questions of the old replica can still wait then, and counted against the new one they would have its first question
   dropped, which is never asked again. A replica asks for the hashes once, before its other questions (TinyBase 10.1.0, `synchronizers/index.js`: `getPersisted`, of a load that begins once; on a channel whose messages come each in a task of
   its own). So a question for the hashes drops the questions of its store that still wait on the connection, without a line; the store's events that wait stay, and an answer that has begun is sent to its end. A page that repeats the
   question for the hashes keeps no more waiting than the bound.
7. **Memory.** The queue holds the texts of events not yet sent and the questions that wait: for each store of a connection two at the most, however often the page asks; an answer is one text in memory only while it is sent. The events are the changes of the stores, at worst
   one whole store for each of a file's tracks and its chapters, 4 194 304 bytes each, when each is written anew while the channel takes nothing. The most text tracks seen is 8 of 10 declared and the most cues seen in one is 368 (design of #574), so what was seen is far below. The line gives `queued=`, the events and questions still waiting.

## The wait and its line

The viewer's subtitles wait for the frames; it is ended by the last frame or by the channel's close.

`[sync] framed type=material.sync bytes=<n> frames=<n> ms=<from the first frame to the last> queued=<n>` at the end; with ` ended=closed` when the channel closed first.

## Situations

| Situation | What happens |
|---|---|
| The connection is lost between two frames | the queue ends; on the new connection the library compares and sends what is lacking |
| The viewer opens another file while events wait | those of the file left are dropped; one that has begun is finished; then those of the new file |
| Two channels of one viewer | each has its queue |
| Two viewers of one file | each connection has its own; one slow link does not hold the other |
| A text above 4 194 304 bytes | the writer does not let a store grow so far (`replica.js:244`) |

## Alternatives

| Alternative | Why not |
|---|---|
| Records in several events of at most 262 144 bytes | the library answers with one message for the whole store |
| The frames of several events interleaved | the page would hold several unfinished events; the bound would be a sum |
| Frames on the media channel | behind segments of a film |

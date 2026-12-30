# Design: A file's chapters are a store (proxy)

Lines are those of `ec161784`.

## The facts

`material.sync` gains beside `track` and `cues`:

```json
"values": { "state": { "type": "object", "additionalProperties": false, "required": ["state", "complete"],
  "properties": { "state": { "enum": ["pending", "available", "absent", "unsupported", "error"] },
    "complete": { "type": "boolean" }, "reason": { "$ref": "#/components/schemas/name" } } } },
"tables": { "chapters": "each row { \"chapter\": section | withdrawn }" },
"section": { "type": "object", "additionalProperties": false, "required": ["id", "order", "startSeconds", "type", "title"],
  "properties": { "id": "name", "parentId": "name", "order": "index", "startSeconds": "position", "endSeconds": "position", "displayEndSeconds": "position",
    "type": { "enum": ["chapter", "opening", "ending", "credits", "post-credits"] },
    "title": { "type": "string", "maxLength": 8192 } } }
```

(The words in quotes on the right of `section` stand for `$ref`s to the schemas of that name.)

1. The row's key is the place of the section in the list, from 0. A list that changes is written over it; what is left at the end becomes `{ "withdrawn": true }`, as a cue does.
2. A section has what the page reads of it (`chapter-navigation.js`, `chapters.js`, `chapter-timeline.js` of the server repository) and no more. `title` is the first of `titles` that is not blank, trimmed, or empty: the choice the
   page makes today (`sectionTitle`). It stands directly in the cell, where `replica.js` counts its bytes (`MAX_TEXT_BYTES`, 8 192 = `CHAPTER_LIMITS.textBytes`).
3. `state` has the words of `chapterResult` (`container/chapters.js:9`). `reason` is the answer's reason cut to 256 characters; it is absent while pending.
4. A file has at most 4 096 chapters (`CHAPTER_LIMITS.entries`), below `MAX_RECORDS`.

## Who writes and who reads

| Fact | Whose knowledge | Written by | When | Read by |
|---|---|---|---|---|
| `state`, `chapters/<n>` | the file, read by `ChapterOrchestrator` | `MaterialStores.chapters` | at each result that differs | the pages of the file's viewers |
| `material` of `viewing.sync` | which stores the file has: `MaterialStores` | `ViewerStores` | when the viewer's seek is adopted in the file, before `seekAnswer`; when the file gains or loses a store | the page |

## `services/viewer/MaterialStores.js`

`createMaterialStores({ createWriter, log, now, onNamed })`, written like `ViewerStores`: the same `createWriter`, no copy of a store's content. One entry by `sourceKey:fileIndex`:
`{ chapters: writer | null, tracks: Map<number, writer>, connections: Set }`. `tracks` stays empty until the change `cues-stores`.

| Function | What it does |
|---|---|
| `attach(file, connection)` | adds the connection to the file and attaches it to each of its stores; a connection already there is left as it is |
| `detach(file, connection)` | the reverse, with `connection.forget(id)` for each store, so that events of it still waiting are dropped (`framed-store-events`); an entry with no store and no connection is dropped |
| `namesOf(file)` | `{ chapters?: id, tracks: { [index]: id } }` |
| `receive(connection, event)` | gives the event to the writer whose id is `event.subject`; one unknown, or one to which the connection is not attached, is ignored: a question to a store left meanwhile |
| `chapters(file, result)` | makes the writer at the first result, attaches every connection of the file, calls `onNamed(file)`; then writes the difference in one `together` |
| `forget(sourceKey)` | detaches and drops the stores of each file of the source; calls `onNamed(file)` for those that had connections, whose entries stay |

A store is attached before `material` names it, because the page asks the moment it reads the name.

The writing of a table is one function, `writeRecords(writer, table, cell, values)`: `values` is a `Map` from key to value; a value that differs from the store's is written, a record of the store without a value becomes withdrawn.

## `ViewerStores`

It gains the port `material` (the functions above) and `materialChanged(file)`, which is `onNamed`.

1. `changed`: when a seek is adopted in another file than `viewer.file` before, each connection of the viewer is detached from the old file and attached to the new one. Then `material` is written, then `seekAnswer`.
2. `receive`: a new connection of a viewer who has a file is attached to its material before `answers.writer.attach`. An event `material.sync` goes to `material.receive` and says nothing of the viewer's file.
   It is never the first of a connection: a page knows a subject only from `viewing.sync`. When it is, the connection is taken in as for the others, and the event is ignored.
3. `answersOf`: a new page store resets `viewer.file`; the connections are detached from the old file there.
4. `disconnected`, `viewerHasGone`: the connections are detached.
5. `materialChanged(file)`: writes `material` for each viewer whose adopted file it is.

`material` is written always, with an empty `tracks` when there is nothing: so the page tells "no store" from "not said yet". It is not a statement that the file has no chapters or lines: after a restart, and after the source was forgotten under a viewer, it is first `{ "tracks": {} }`, and
the names come with the first results. The page keeps what it shows until a store is named for the same place (`chapters-from-store`).

## Reading the chapters

The page asks for chapters today once its picture plays (`loading.js:1366` of the server repository, `activate`), so that their reads delay no start. The proxy keeps that moment: `viewer-intents.js`, `report`, calls the new port `readsChapters(sourceKey, fileIndex)` when the
report of a present viewer says `playing: true`, with the viewer's own file. `ChapterOrchestrator.read(sourceKey, fileIndex)` does nothing for a file it is reading or has read.

- A reading that threw (`chapter-request-failed`) is begun again when a viewer selects the file, not by each question of a page: the port `fileSelected(sourceKey, fileIndex)` of `viewer-intents.js` (`adoptSeek`, when the viewer's file before was another) calls `ChapterOrchestrator.selected`, and the next `read` of
  that file begins it anew. New bytes of the file begin it too.

- What it waits for: the bytes of the declaration. The event that ends it: `bytes-changed` of `mediaReads.subscribe` (l.27), as today.
- A file that no present viewer wants (`fileWanted`, `server.js:558`) and whose reading is not complete is forgotten at `viewerChanges` "change": its demand is withdrawn (`withdraw`). The next report of a viewer who plays it begins again. This
  replaces the hour `expires`. A complete result stays until the source is forgotten (`onSourceForgotten`, `server.js:247`).
- `packetMemory` stays charged with the size of the result until the entry is forgotten; the buffer itself is not kept, since the store holds the content.

## Situations

| Situation | What happens |
|---|---|
| Control connection lost and back | the library compares; only what changed is sent |
| Proxy restart | `material` is first `{ "tracks": {} }`; the first report that says `playing` starts the reading; its first result makes a store with a new id, which is then named. The page shows the old list until that store has a `state` that is neither `pending` nor `error` (page change) |
| Another file | `material` in the new `viewing.sync` names the other file's stores |
| Two viewers of one file | one store and one reading; both connections attached |
| Source forgotten with a viewer present | `material` becomes `{ "tracks": {} }`; the page goes on showing what it has. The next report that says `playing` begins again, and the new store is named |

## Log lines

- `[material] chapters file=<source, 8>:<index> state=<state> complete=<bool> records=<n> reason=<reason|->` at each written result.
- `[material] waits file=… for=chapters` when a reading begins and its bytes are not here; its end is the line above, or `[material] forgotten file=… for=chapters`.

## What goes

`ChapterController.js`, `routes/api/sources/chapters/get.js`, `server.js:739` and the option `onChaptersChanged`; in `data-channel-handler.js` `chapterChannels`, `publishChaptersChanged`, the reading of the path in
`forwardRequest` (l.1403-1412) and in `forgetChannel`; `bin/cli.js` `onChaptersChanged`; in `ChapterOrchestrator` `get`, `generation`, `revision`, `expires`, `now`.

## Alternatives

| Alternative | Why not |
|---|---|
| The chapters in `viewing.sync` | 262 144 bytes for each viewer, and one copy for each |
| Read at the adoption of the seek | the reads would compete with the start |
| `titles` whole | the page uses the first; the byte bound does not reach into a list |

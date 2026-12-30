# Design: The quality advice and the live sessions are facts of the proxy's store (proxy)

Lines are those of `ec161784`.

## The facts

`contract/asyncapi.json`, `viewing.sync.values` (l.762):

```json
"advice": {
  "type": "object", "additionalProperties": false,
  "required": ["sessionId", "requestedHeight", "requestedUrgent"],
  "properties": {
    "sessionId": { "type": "string", "minLength": 1, "maxLength": 256 },
    "requestedHeight": { "$ref": "#/components/schemas/index" },
    "requestedUrgent": { "type": "boolean" },
    "minimumBufferSeconds": { "$ref": "#/components/schemas/count" },
    "servingVerdict": { "type": "object", "additionalProperties": false, "required": ["verdict"],
      "properties": { "verdict": { "enum": ["fits", "estimated to fit", "does not fit", "no safe bound", "no measurement"] } } }
  }
},
"sessions": { "type": "array", "maxItems": 64, "description": "The bound is chosen.",
  "items": { "type": "string", "minLength": 1, "maxLength": 256 } }
```

1. `sessionId` stands in `advice` because a viewer can be on more than one picture, and the page follows only the advice of a session it holds.
   `requestedHeight` 0 means that nothing is asked for.
2. `minimumBufferSeconds` and `servingVerdict` are left out when the proxy has none; they are never null.
3. `servingVerdict` has only the word. The page reads nothing else of it (server, `loading.js`, `#noteServingVerdict`); the figures behind it are in the
   proxy's log. The five words are `LINK_VERDICT` (`services/encode/quality/link-budget.js:39`). The progress answer keeps its form.
4. 256 characters is the chosen bound of `report.sessionId` (`asyncapi.json:538`). 64 sessions is chosen; `[sync] left out type=viewing.sync fact=sessions reason=size`
   shows that it was reached.

## Who writes and who reads

| Fact | Whose knowledge | Written by | When | Read by |
|---|---|---|---|---|
| `advice` | `ViewerRequests.#viewingAdviceOf` (l.1130) | `ViewerStores.advise` | after each judgement of the viewer's report (`QualityController.js:446`), when it differs from the value in the store | the page |
| `sessions` | `Viewer.addressed` and `outputs` | `ViewerStores.sessionsChanged` | at every change of the viewers (`parts.viewerChanges`, `wire-outputs.js:427`), when it differs; and in each new store | the page |

The store itself is what was last said, so the comparison is with the store and nothing remembers it beside
(`ViewerPlaybackState.noteAdvice`, l.263, and its map `advice` go).

### `sessions`

The fact is the ids the viewer's page addresses: those its starts were answered with. `Viewer` gets a map of its own for them, `addressed` (id of an output to whether the page has it), because none of the present records says it:

- An output's place in the family does not. The output a second viewer's start is answered with can be a step of the first one's picture (`OutputOpening.js:678-683`, `outputs.get(existingId)`), and an output opened by a start can be marked a step later, when another viewer's step
  turns out to be it (`Renditions.js:403`, `:752`). The filter of today's `viewerNamed` (l.1170, `pictureOf(output) === output`) leaves the first out and would end the second.
- `Viewer.outputs` does not. It has the steps and soundtracks the page never addresses. And a viewer who plays such a step and moves to another is taken off it (`Renditions.js:1888-1890`: `noteStepOnScreen` has joined them to the first one's picture, so the step is `previous` and
  not `base`), while their page goes on addressing it.

`Viewers.addresses(output, consumerId, isAnswered)` puts the id into `addressed` of a viewer who is present, with a `change` when it is new, and puts nobody on an output. `claim` of `createOrGetSession` calls it right after `of`, not answered; `createOrGetSession`
calls it again, answered, when it answers with that output; `recordViewerReport` calls it, answered, for the output the report names, so that a viewer who was let go of and returns has it again. An id leaves `addressed`, with a `change`, when the page releases that session
(`Viewers.releases`, called by `releaseSessionConsumer`) and when the output ends (`outputGone`); the map ends with the viewer. When a start ends without an answer after its claim (`OutputOpening`, `requireViewing`), `createOrGetSession` calls `Viewers.startUnanswered`,
which takes the id out unless the page has it: a start was answered with it, or a report named it.
`ViewerRequests.sessionsOf(viewerId)` returns the ids of `addressed` that are live in `outputs`, sorted, so that equal sets are equal values.

The page releases what it holds when it opens another file or gets another output (`torrent-session.js:313`; `loading.js:4584`, `:7642`), so the set holds one id, and two around a change; 64 stays the chosen bound.

1. **Before the start is answered.** `OutputOpening` claims the output for the viewer before `POST /api/transcode-sessions` is answered (`#claimOrRefuse`, l.689 and l.713).
   `Viewers.addresses` then calls `#onChange`, which emits `change` synchronously; the fact is written in the same turn. A refused claim puts nobody on the output and writes nothing.
2. **At the end.** `OutputLifecycle.disposeSession` takes each viewer off (l.102) and calls `outputGone`, which also takes the id from `addressed` of every viewer, on the output or not; it emits `change`. The host method `noteSessionGone` (l.100) goes.
3. **At a release by the page** the id leaves too. The page has forgotten it by then.

An id says nothing about order: a restarted proxy gives the same picture the same id (`spec.toName()`, `OutputOpening.js:676`). The page therefore
concludes the end of a session only from a value of one store that has the id, followed by a value of the same store that has not.

## `ViewerStores`

`createViewerStores` gains the port `sessionsOf: (viewerId) => string[]` and returns two more functions:

- `advise(viewerId, advice)`: writes `advice` into the store of that viewer, when they have one and the value differs. Returns whether it wrote.
- `sessionsChanged()`: for each viewer with a store, reads `sessionsOf` and writes it when it differs.

`answersOf` (l.66) writes `sessions` into a new store right after `viewing` and before any connection is attached. It does not write `advice`: that was for a session of
the file before, and the next report brings the new one. Two values are equal when their JSON texts are equal; both sides are built with the same key order.

## Situations

| Situation | What happens |
|---|---|
| Control connection lost, another connection of the viewer open | The store stays and is written on. The new channel gets what it lacks by the library's comparison |
| Every connection lost | The viewer is let go of and the store ends (`viewerHasGone`). The page's return makes a new store: `sessions` is written when its report names its output again, `advice` after the judgement of that report. The page asks for its session's progress as today, and 404 says that it is gone |
| Proxy restart | The same, with a new process. Order comes from no clock: a new store replaces the old one by its id |
| Another file | The page has a new store, so the proxy answers in a new one, with `sessions` as they are and without `advice` |
| Two viewers of one file | Two stores. A disposed output leaves both `sessions` |
| The second viewer's start is answered with a step of the first one's picture | its id is in the second one's `sessions` and stays there while they change steps |

No wait is added.

## Log lines

- `viewing advice <session> consumer=<id>: …` stays (`ViewerRequests.js:1154`), written when `advise` returns true.
- New: `[viewing] sessions viewer=<id> ids=<id,id|->`, at each write by `sessionsChanged`. The ids are the proxy's own; the viewer's is escaped.

## What goes

- `data-channel-handler.js`: `sendToViewer`, `publishViewingAdvice`, `publishSessionGone`, their entries in the returned object and in the header.
  `channelOfViewer` and the channel in `viewersOnConnection` stay until the change `cues-stores`: `publishSubtitleCues` reads them.
- `ViewerRequests`: `viewerNamed`, the argument `again` of `tellViewingAdvice`. The host's `onViewingAdvice` becomes `advise`, which returns a boolean.
- `wire-outputs.js`: the options `onViewingAdvice` and `onSessionGone` (l.153-157, 185-186, 575-576, 639). `server.js` hands `advise` in as
  `(viewerId, advice) => viewerStores.advise(viewerId, advice)`: `viewerStores` is made later (l.899), and the first judgement needs a report, which
  comes through it. `server.js` subscribes `outputParts.viewerChanges.on("change", …)` to `sessionsChanged` beside the store's creation.
- `bin/cli.js`: l.427-428 and the call of `viewerNamed` in `onViewerPresent` (l.700-712).

## Order of releases

For this change, `framed-store-events`, `chapters-store` and `cues-stores` together:

1. The contract and this package are published to npm.
2. The add-on is released with this proxy. The release is built by itself. `auto_update` is on at the Home Assistant host, and its supervisor installs a version once it is a day old (`supervisor/misc/tasks.py`, `_update_apps`).
3. The page is merged and served within that day, so it is released within a day of this proxy: the server's changes `advice-and-sessions-from-store` (with the new contract), `framed-store-events`, `chapters-from-store`, `cues-from-stores`, in one pull request.
4. The add-on is installed on the host, by the supervisor at the latest.

Between 3 and 4 the new page meets the proxy 2.114.0; what the viewer misses then, and what a tab opened before 3 does after 4, is in the design of `advice-and-sessions-from-store`, "Order of releases". No compatibility is built (`AGENTS.md`, "Product rules").

## Alternatives

| Alternative | Why not |
|---|---|
| `sessions` as every output of the viewer | a change with each step and each soundtrack, of ids the page never addresses; and a session missing that the page still addresses |
| A fact `gone` with the last ended id | a second end before the page is back overwrites the first |
| `advice` by session, one fact for each | facts that nobody removes: the store cannot delete one |

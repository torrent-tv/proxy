# Test plan: the quality advice and the live sessions are facts of the proxy's store

Issue torrent-tv/meta#574, AC 4.1. Files are of `test/no-torrent/`.

## 1. Scope and risk

| Risk | Weight | Answer |
|---|---|---|
| a fact that changes while the page is away is lost, or one of a gone process or of the file before stays | high | writer and page's replica over connections that close, a second process with a clock 10 minutes behind, another store of the page; every row of "Situations" |
| an id is missing when the start is answered, so the page takes its session for ended | high | a start through the route whose answer is held; a new output, a joined one, a refused one |
| an id stays after the end, or goes with a switch of step or soundtrack | high | disposal, a failed encoder, release, a step and a soundtrack taken and left; another viewer's step as the answer to a start, with changes of step after it |
| the advice is repeated with each report, or a change is not told | high | each value alone, equal judgements, other figures behind the same word |
| one viewer's facts reach another | high | two viewers of one output |
| a value the contract refuses closes the page's connections | medium | bad values on both sides of the store |

In scope: `contract/asyncapi.json`, `ViewerStores.js`, `Viewer.js`, `Viewers.js`, `report-intake.js`, `ViewerRequests.js`, `wire-outputs.js`, `OutputLifecycle.js`, `ViewerPlaybackState.js`, `data-channel-handler.js`,
`server.js` and `bin/cli.js` (their text only: an entry point can reach a torrent, so neither runs in a check).
Out of scope: how the ask is judged (`auto-quality-step`, not changed); what the page does with the facts (the server's change `advice-and-sessions-from-store`).

## 2. Level and command

Unit tests at `ViewerStores` and the contract; above them the real parts together (`support/viewer-intents-scene.js`), with fake channels and no encoder. Nothing
starts a torrent. The field check is AC 4.2, in the server's change `cues-from-stores`.

```
node --require ./test/no-torrent/support/refuse-torrent.cjs --test test/no-torrent/<name>.test.js
```

## 3. What the tests call where the design leaves the form open

1. `wireOutputs({ advise })` takes `(viewerId, advice) => boolean`.
2. A new store has `sessions` also when they are none: `[]`. The line `[viewing] sessions` is of `sessionsChanged` only, so a new store writes none.
3. A value the contract refuses is not written: `advise` returns false, and `sessionsChanged` writes no line of its own beside `[sync] left out`.
4. `sessionsOf` of a viewer who is not here is `[]`.

## 4. Scenario to test

| Scenario or acceptance row | Test |
|---|---|
| The proxy asks for a lower height | `viewing-advice`: "a standing ask of 720 …", "the next report judged with the same ask …", "the ask dropped …", "an ask, its repeats, its end …" |
| The values are those of the progress answer; absent instead of null | `viewing-advice`: "the advice has the values of the progress answer …" (three rows), "the advice of a proxy that has no cushion …", "a viewer who picked their quality by hand …", "a change of the verdict, the cushion or the urgency alone …" |
| Two equal judgements | `viewing-advice`: "of judgements that ask for nothing …", "other figures behind the same word …"; `viewer-stores`: "an advice is written when any of its values differs …" |
| The advice changes while the page is away | `viewing-advice`: "the advice changes while the page is away …", "a connection made again …"; `viewer-stores`: "advice and sessions that change while the page is away …", "one of two connections closes: advice and sessions …" |
| A session that ended while the page is away | `viewing-sessions`: "a session that ends while the page is away …"; `viewer-stores`: as above |
| A restarted proxy whose clock is behind | `viewer-stores`: "a restarted proxy whose clock is 10 minutes behind …" |
| The start is answered | `viewing-sessions`: "a start that makes an output …", "a start that joins one …", "a start that is refused …" |
| A start that ends without an answer after its claim | `viewing-sessions`: "a start that … after it took the output …", "a start that … after it took an output that was a session … before …" (each: aborted, failed) |
| An encoder fails with viewers present; a disposed session | `viewing-sessions`: "an output the proxy disposes …", "an encoder that fails …" |
| A step of the picture | `viewing-sessions`: "a step and a soundtrack of the picture …", "a start answered with the step its viewer is on already …" |
| The start is answered with a step of another viewer's picture | `viewing-sessions`: "a start answered with a step of another viewer's picture …" |
| An addressed picture is marked a step for another viewer | `viewing-sessions`: "a picture that becomes a step …" |
| The page releases the session | `viewing-sessions`: "a session the page releases …", "a step a start was answered with, released by its page …" |
| Every connection lost; a viewer let go of comes back | `viewing-sessions`: "a viewer let go of comes back …" (the session is live, has ended) |
| Another file | `viewer-stores`: "another store of the page: the sessions …"; `viewing-advice`: "the store of another opening …"; `viewing-sessions`: "another file …" |
| Two viewers | `viewer-stores`: "each viewer is told of their own …"; `viewing-advice`: "a second viewer …"; `viewing-sessions`: "another viewer's start …" |
| A viewer without a store | `viewer-stores`: "a viewer who is not here, has no store yet …"; `viewing-advice`: "the judgement of a viewer whose page has no store …" |
| Each bad value | `contract-replica`: "the advice and the sessions are written within their bounds …", the cases of `helpers/contract-bad-facts.js`; `viewer-stores`: "an advice and sessions the contract refuses …" |
| The lines | `viewer-stores`: "the sessions are written and said …", "the line of the sessions writes the viewer's name escaped" |
| What goes (tasks 1.4, 2.2) | `viewing-advice`: "the server hands the two facts …", "the messages the two facts replaced …" |

## 5. Tests that change

| Test | Decided by |
|---|---|
| `viewing-advice`: the cases of the message `viewing-advice` read the store; naming the viewer sends nothing any more | tasks, "Tests that change": "its cases move to the store" |
| `viewing-advice`: removed: "a viewer named on a new connection …", "a route that presents …" (two rows), "the judgement tells what a route did not …", "a viewer who reconnects is told again …" | the same: "go with `viewerNamed`" |
| `viewing-advice`: the cases of `session-gone` are in `viewing-sessions` | design, "What goes" |
| `data-channel-viewer-lifecycle`: "a viewer whose naming channel closed …" asks with a cue, not marked | design, "What goes": "`channelOfViewer` … stay until the change `cues-stores`" |
| every construction of `createViewerStores` has `sessionsOf`, not marked | tasks, "Tests that change" |

Deliberately not covered: that the real `OutputOpening` registers an output before it asks for the claim (not changed; the port that opens is a fake here).

## 6. Exit

Before the code each marked test fails because the fact is missing in the store or refused as foreign, the function is missing, or the old names are found. The pass/fail
command of the repository is `bash scripts/check.sh all`.

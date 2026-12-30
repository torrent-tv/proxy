# Test plan: Another file ends what was prepared in the file before (proxy)

Issue torrent-tv/meta#574, AC 3.8. New tests are marked `todo: "AC 3.8"`, save those that section 4 names. All are in
`test/no-torrent/another-file-ends-preparations.test.js`; none states a soundtrack in the page's store, which `main` refuses before the commit of
`soundtrack-fact`.

## 1. Scope and risk

`services/viewer/{Viewers,choices}.js`, `services/server/ViewerRequests.js`, `services/encode/Renditions.js`,
`services/encode/quality/QualityController.js`. Out of scope: `docs/logs.md`.

High risk: a browser sent a soundtrack it cannot play, and a place on the machine held for nothing. Every case below.

## 2. Levels and commands

`node --require ./test/no-torrent/support/refuse-torrent.cjs --test test/no-torrent/another-file-ends-preparations.test.js`.

| Level | What it shows |
|---|---|
| Integration, soundtrack and step | `support/viewer-intents-scene.js`: page, stores, intents, `ViewerRequests`, `Renditions`, both `/warm` routes. Faked: inventory, the port that opens an output (it can be held), the admission of a preparation, the encoder |
| Integration, move | the real `ViewerRequests` and `Renditions` over the viewers' records; the port that opens an output is faked and can be held |
| Unit, quality budget | the real `QualityController`; the two moves answer as the check states |
| Field | none of its own |

## 3. Cases

1. A soundtrack prepared as a copy in one file; in the next, a session start with the same track re-encoded: the segment and the record are AAC.
2. A held preparation of a step: a seek adopted in another file leaves it prepared for nobody and its place free.
3. A move begun: another file cancels it with one line, the viewer leaves its output, its place is free, a move in the new file begins. A seek in the
   same file leaves it.
4. The same with the prepared output already gone, for a limit and for a speed setting: the next move says its waiting line again.
5. An output open only after the file changed: soundtrack and step are not recorded, the viewer is not put on the output, the request is answered
   `404`, one line says why, with the viewer's name escaped; the move is not recorded and is refused with `isInAnotherFile`.
6. The viewer back in the first file before the output is open: soundtrack, step and move are recorded.
7. A move refused with `isInAnotherFile`, at each of the four places the quality budget asks one: no other move and no other height is asked for.

8. A move refused for another reason after the file changed (picture ended, no output, not what was asked, encoding failed, output does not suit): the
   refusal has `isInAnotherFile` too.
9. A file opened while the judgement of a move down, to a limit or to a speed setting, reads the stream: no height is asked for and no move is begun, a smaller picture that is ready included.
10. A soundtrack or a step of the file before, open late, lets go of nothing that is being prepared in the file now.
11. A file of the same index in another torrent is another file: a late soundtrack, step and move are refused, a move begun is cancelled.
12. A move of the file before asks for no place on the machine.
13. A file opened while an output that got no place is let go: the move is refused with `isInAnotherFile`, not as one with no place.
14. A move refused in the same file is not refused with `isInAnotherFile`.

Deliberately not covered: a held `/warm` of the file before (the page aborts it; unchanged).

## 4. Before the code

Command of section 2: every `todo` test listed under "failing tests"; exit 1, from the unmarked tests of cases 10 to 13 alone. Reasons: the record stays in the next file; an opening that ends late
is recorded; the quality budget goes on after the refusal.

Without a mark, as they pass before the code too: a seek in the same file leaves the move; the three runs of case 6; case 14. Before the code the move of
case 6 passes only because nothing looks at the file.

Without a mark, though added against the code: cases 10 to 13. Each was shown to fail with its own mutation of the code (the source left out of
a comparison, the check removed or moved below the letting go or below the asking of a place).

Exit: `npm test`.

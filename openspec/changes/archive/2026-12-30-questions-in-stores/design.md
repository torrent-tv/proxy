# Design: questions and verdicts (proxy)

Lines are those of proxy `08a60d55`.

## The facts

| Store, fact | Form | Bound |
|---|---|---|
| `server.sync`, `questions` | an object from a question's id (`uuid`) to `{ width, height, fps, bitrateKbps, codec, bitDepth, sourceKey, fileIndex }` | 32 (`MAX_OPEN`); 4 000 bytes each (`MAX_SIGNAL_BYTES`) |
| `proxy.sync`, `verdicts` | an object from the question's id to `{ copy, transcode }`, two lists of heights, or null | 32, of ids that `questions` has; 1 000 bytes each: at most 64 heights in a list (chosen) |

The eight fields are what `predictOfferedHeights` reads of what it is sent (`services/encode/quality/QualityOffer.js:310-344`, `services/media/SourceFile.js:70-85`). `width` and `height` are numbers and required; the others are absent or null too,
as a file's name states them (`public/domain/release-hints.js:32` of the server). `sourceKey` and `codec` are a `name`. The plan's description also has `audioTracks` and `videoBitrateKbps` (`playback-planner.js:754-771`), which this question does
not use; the server does not copy them, because the list of soundtracks has no bound.

## The proxy

`ServerStores.js` gets the port `verdictOn(mediaInfo)`, which `bin/cli.js` gives as `onCanServeRequest` is today (l.649-651). On a change of `questions` of a pair it calls it once for each new id and writes `verdicts` of that pair: the ids that
`questions` has, those already answered with the verdict they have. A port that throws gives null and one line `[sync] question failed id=<id8> error=<message>`; today it is silent. A verdict is not computed again while its question stands.
`null` means that the proxy cannot say, as today.

`tunnel-client.js` loses `INBOUND_LEGACY`, the branch l.441-453, `onCanServeRequest` and `send`. Its call of `read` gives no `legacy`.

## Waits

The proxy waits for nothing. The server's wait of 2 s is in its own change.

## Situations

| Situation | What happens |
|---|---|
| The tunnel is renewed while a question is open | the pair stays; the verdict goes over the connection that is open |
| The tunnel ends and comes back | the question is still there, or gone; the replica says which |
| Two server processes ask | each has its own `questions` and gets its own `verdicts` |
| The proxy restarts | it answers the questions that stand when it connects |
| 10 000 questions, one after another | each leaves; both facts are empty objects at the end |

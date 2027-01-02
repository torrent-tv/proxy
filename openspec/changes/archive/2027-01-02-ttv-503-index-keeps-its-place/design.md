# Design: the rest of the index keeps its place in the download

Issue torrent-tv/meta#503. Code is named as of `f310345f`.

## Facts

1. `PlaybackResolution` sets `packetInterval.readAhead` for a segment that is not urgent; the first one not covered then names all missing parts.
2. `DownloadMaps.metadata` gives that ask the priority of the segment's zone, and `playback` gives it again on every map.
3. A priority counts doubling steps of distance ahead of the viewer, in units of the allowance: with the 4 s of the field check 98 is the film 12 to 28 s ahead, 96 that from 60 to 124 s, 95 that from 124 to 252 s.
   The allowance is the segment's length and the worst supply wait, so the same number is another distance when the wait changes.
4. The swarm is told one class at a time: every missing window of the highest urgency and priority, whatever their deadlines (`SwarmSelection.reconcile`). Inside one priority nothing is ordered by distance.
   `compareBands` compares deadlines too, but there it only finds that class.
5. The place cannot be the priority of the first ask, as it was before the first review of proxy#253. Where a film opens 12 s before an index part ends, that ask has priority 98 or 99, and all film from 12 s ahead then waited for the whole index.
6. A part of the field's film covers 203 s in the sound and 266 s in the picture (8510 s in 42 and 32 parts).

## Decision

**The distance** is what one part has covered so far in the stream whose parts are longest: the prefix's end less its beginning, over its number of parts. `AviIndex` measures it already, to estimate how many parts to ask for (`partsToAskFor`). One part is what an opening
at the start of a film reads first, so within the distance that stream needs no more of the index. A stream with shorter parts does (in the field's film the sound, from 203 s on): the segment that lacks such a part asks for it at its own priority. Nothing is chosen, and nothing is kept: the distance is a fact of the file, and the place is worked out from the map of the moment.

**The order.** Film of a higher priority than that of the film at the distance goes before the rest of the index, film of the same priority is fetched together with it, and film of a lower one after it.
With the field's 266 s and an allowance of 4 s the place has priority 94: film up to 252 s ahead goes first, film from 252 to 508 s ahead shares the download with the rest.

**The answer.** With `packetInterval.readAhead`, `ranges` names all missing parts, as today. Beside `isIndex` the answer has `readAhead: { needed, partSeconds }`: `needed` are the ranges that the same ask without `readAhead` would name, `partSeconds` the distance
(0 when no part is held or the parts hold no time). `avi-index.js` states it, `ContainerOrchestrator` hands it on, `MediaReadParams.onReadResult` passes it to `maps.metadata`.

**The price.** For an entry with `readAhead`, in `metadata` and in the repricing of `playback`, `DownloadMaps` works out the place from `file.sourceZones`, over the zones that are neither behind nor deferred:

- the nearest deadline among them is now; the place's deadline is `partSeconds` after it;
- its priority is the lowest among the zones due no later than that deadline, which is the priority of the film at that distance, or of the last film when the film is shorter;
- it is never urgent;
- the deadline finds the priority and tells two maps apart; it does not order the rest against film of the same priority (fact 4).

`needed` is stated with the asking zone's own priority, deadline and urgency, or with the place when that comes first; the other ranges with the place. A range stated twice counts at the better one (`map-zones.js`). If the asking zone is deferred, or `partSeconds` is 0, all
ranges have that zone's own price. `readAhead` and the place are part of the entry and of `sameMetadata`; entries without it are priced as today.

## Cases

| case | what happens |
|---|---|
| a part arrives | the next segment not covered asks; the rest stays at the same distance |
| the viewer plays on | the place moves with them, and with it the film that shares its priority |
| the film opens, or is sought to, shortly before a part ends | the segment 12 s ahead asks for the part it lacks at its own priority; the rest stands at the distance |
| a seek past the parts held | the urgent segment asks for the parts up to it, urgent, with no `readAhead`; then the rest stands at the distance from the new position |
| a seek or an opening in the last parts | all parts before it are needed and urgent: at most 78 pieces, 161 s on that day's link. Little or nothing is left to read ahead |
| two viewers of the film | the place is counted from the one whose film is due first, and its priority is the lowest within the distance. Film of a higher priority for either goes first, since a zone's priority is that of its nearest viewer |
| a viewer leaves | the place follows from those who stay, at the next map |
| every viewer in front of the segment has paused and yielded | the zone's own lowered priority, so the index does not take the link from another film |
| parts that cover less than the allowance | the rest stands right behind the urgent film |

## Cost

Film of the place's priority shares the download with the rest of the index, and film of a lower one waits for it. How the swarm divides one priority between the two is not known: in the log of the field check, from 11:59:49 to 12:03:10 UTC on 2027-01-02,
30 pieces of film and 7 of the index were verified where the log states one class held by both, and the class is logged about every 5 s. So no time is stated here for the whole index or for the wait of a seek under this rule.
AC-12 measures both on the host, beside the 795 s and 45 s of 2.125.0.

**Why the longest part.** With 203 s, the shortest, the place has priority 95, and film from 124 s ahead would share the download with the rest, in place of film from 252 s ahead.
What a start really needs is not known: its stated delay went from 118 s to 2481 s and back within the field's 71 s.

## Rejected

- The strict order, in which film after the distance waits for the whole index: modelled on the link of 2027-01-02 with one connection, the index is whole at 231 s and a seek to 6000 s at 200 s waits 9 s, but an opening at 190 s starts only after 195 s. It is not taken now because of that start.
- The index before all film that is not urgent: whole earlier (161 s in an earlier model of the same link), but the first minute of film competes with 164 MB.
- The priority of the first ask, kept: it depends on where that ask happened to fall (fact 5), and is another distance under another allowance (fact 3).
- A distance or a number of parts chosen by hand: the file's own parts give one.
- The stock the start needs: the forecast states no steady one.

## Other asks that could fall back

`readAhead` is the only ask that stands for more than its own segment. The keyframe table, the headers and an encoder's input ask for what they
need at their own priority and are priced anew by their owner (`repriceMetadata`, `repriceRequest`). Chapters stay at priority 1 on purpose.

## Log

No new line. `download: first class ahead priority <n> — pieces ...` shows the priority of the index pieces, and the index lines of AC-9 show when it is whole.

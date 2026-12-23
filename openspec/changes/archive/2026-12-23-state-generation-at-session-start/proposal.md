# Proposal: The session start states the viewer's generation

Issue: torrent-tv/meta#247 ("How it is solved", item 10, proxy part), found by
AC-10 run 3 on the Home Assistant host (plan: issue comment 7983861756; run:
issue comment 7983748646).

## Why

The page owns the generation of its viewing (server
`public/domain/torrent-session.js` lines 23-39) and raises it with every seek,
whether or not a proxy session exists. The proxy keeps a copy per viewer that
starts at 0 (`services/viewer/Assignments.js`, `#generation = 0`) and is
raised only by `statedGeneration`, which only the `/seek` route calls
(`ViewerRequests.requestSeek`). `POST /api/transcode-sessions`, the request
that places a viewer on an output (`ViewerRequests.createOrGetSession`,
`placeViewerOn`), carries no generation.

A page that raised its generation before its first session, or after a proxy
restart, or on another proxy of the pool, states that generation in every
progress request; `getSessionProgress` compares it strictly with the held copy
and answers `{ superseded: true }`, which the route sends as 409
(`routes/api/transcode-sessions/progress/get.js`). On the host all 308 progress
requests of the run were answered 409 and the viewer waited 600 s on
"Playback measurements have not arrived". Neither side logged a refused
generation.

## What changes

- `routes/api/transcode-sessions/post.js` reads `generation` from the body: a
  missing value, or one that is not a safe integer of 0 or more, is answered
  400 `generation must be a whole number of 0 or more.` before any output is
  opened. The value is passed to
  `createOrGetSession`.
- `ViewerRequests.createOrGetSession` takes the generation when it admits the
  viewer to an output, placed there or already on it, through a new `Assignments.joinedIn(generation, now)`: a monotonic
  raise that marks the generation left, as `statedGeneration` does, and
  records no seek answer (`seekAnsweredAt` stays reserved for a real `/seek`).
  On a placement or a raise it logs
  `viewer <consumer> placed on <output> in generation <n> (held <m>)`.
- `ViewerRequests.getSessionProgress` logs a superseded refusal,
  `progress refused <output> consumer=<id>: superseded, stated generation=<s> held=<h|none>`,
  once per change of the pair (stated, held) of a consumer. A held viewer's
  last pair is kept on its record; for unheld consumers each output keeps only
  the last (consumer, pair). (Amended after review round 1 of proxy#147.)

The page's part (the body field) is the server's change of the same name; it
merges and is released first, as today's proxy ignores the extra field.

Out of scope: the seek route and its seek answer; progress accepting a
generation ahead of the held one (rejected in the plan: the forecast is keyed
by the held generation).

# Design: control-answers-sized-by-owner (torrent-tv/meta#239, field check of 2026-12-22, round 3)

Code anchors are proxy `origin/main` 080e1e5c; re-locate by name.

## 1. Facts

1. `services/viewer/request-demand.js:586-600`: the last branch of the competing loop sizes a request of kind `control`
   (and `media` of a session that is none of the outputs) from `newestCompletedTwin(closed, request, kind, outputs)`; no twin
   gives `bits = null` and `competing-demand-size-unavailable` (`:597-600`).
2. `forecastReportOf` (`:221-232`) keeps in `closed` only the twins of the open control and unowned-media requests.
3. The proxy's answers: `seek/post.js:61-62` `reply.code(204); reply.send()`; `net-report/post.js:182`
   `reply.code(204).send()`; `fragment-far/post.js:59` the same; `release/post.js:40` `reply.send({ ok: true })`;
   `progress/get.js:46` `reply.send(progress)` after `progress.snapshotTransport` is set (`:38-45`). A 204 answer has no
   content (RFC 9110, 15.3.5).
4. `services/server/ViewerRequests.js:1384-1398` builds `requestDemand` of the forecast input (`capture`, `report`,
   `receivedAtAgeMs`, `seekAnsweredAgeMs`, `outputs`). `Assignments.seekAnsweredAt(generation)` (`Assignments.js:193`) is the
   precedent of a per-viewer fact the proxy keeps and the forecast reads.
5. `services/viewer/stored-forecast.js` `NOISE_RULES` (`:62-`): a leaf of the input that no rule names is a mark, so a
   field the input gains ends a kept result at every change of it until it is listed.
6. Field: the three null lines and the 68 s gaps of the problem statement (proposal, Why).

## 2. Decisions

### 2.1 The sizing in `demandJobsOf`

Add a pure helper in `request-demand.js`:

```js
/** The route name of a control request's path: `/api/transcode-sessions/<id>/<route>`, else null. */
export function controlRouteOf(path)
```

(`path.split("?")[0].split("/")`, parts `["", "api", "transcode-sessions", id, route]`, null for any other shape,
including `/transcode/<id>/warm`.) `demandJobsOf` gains the argument `controlAnswerBytes = {}`.

In the final `else` of the competing loop, before `newestCompletedTwin`:

```js
const route = kind === "control" ? controlRouteOf(request.path) : null;
if (route !== null && NO_CONTENT_ROUTES.has(route)) { bits = 0; exact = false; }
else if (route === "progress") {
  const bytes = controlAnswerBytes.progress;
  bits = Number.isSafeInteger(bytes) && bytes >= 0 ? bytes * 8 : null; exact = false;
}
else { /* today's twin read, unchanged */ }
```

`NO_CONTENT_ROUTES = new Set(["seek", "net-report", "fragment-far"])`, with a comment naming the three route files and
the 204 (design 1.3). `fromClosed` is true only in the twin branch, so `closedCut` is still named only there. Correct the
comment at `:591` (it lists `release` with the 204 routes).

`exact = false` as today: an open request that already received more than the stated size is not inconsistent
(`remaining = max(0, bits - received)`).

### 2.2 `forecastReportOf` keeps what is still read

In the loop that fills `twins` (`:224-228`), skip an open control request whose route is in `NO_CONTENT_ROUTES` or is
`progress`: `twins` gains a twin only for control routes the proxy does not size and for unowned media. The page's report as
the viewer stored it is unchanged. `NO_CONTENT_ROUTES` and `controlRouteOf` are the one place both functions read.

### 2.3 The size of the latest progress answer

1. `services/viewer/Viewer.js`: a private field with `noteProgressAnswer(bytes)` (stores a finite integer at least 0, else
   ignores) and `progressAnswerBytes()` (null before the first). Next to `assignments`, one owner.
2. `routes/api/transcode-sessions/progress/get.js`: after `progress.snapshotTransport` is set, serialize once:
   `const body = JSON.stringify(progress); reply.type("application/json; charset=utf-8");
   viewerRequests.noteProgressAnswer(consumerId, Buffer.byteLength(body)); return reply.send(body);`. The bytes are the
   bytes of the body written (the same text Fastify writes for the object). Errors (400, 404, 409, no-capacity) note nothing.
3. `ViewerRequests.noteProgressAnswer(consumerId, bytes)`: `this.#host.viewers.get(consumerId)?.noteProgressAnswer(bytes)`;
   a missing consumer is ignored.
4. `ViewerRequests` (`:1384-1398`): `requestDemand.controlAnswerBytes = { progress: viewer?.progressAnswerBytes() ?? null }`;
   `playback-readiness.js` passes `input.requestDemand.controlAnswerBytes` to `demandJobsOf` next to `seekAnsweredAgeMs`
   (`playback-readiness.js:804`).

Assumption (settled by the field reading, not by a unit test): the page's `receivedBytes` of a completed progress request
equals the body bytes the proxy wrote. If it does not, the forecast uses the proxy's figure, which is the figure of the
bytes sent. The field check compares them for one closed progress request (AC-35 reading (1)).

### 2.4 The kept result

`stored-forecast.js` `NOISE_RULES` gains
`{ leaf: "requestDemand.controlAnswerBytes", class: "progress", anchor: "the size of the proxy's latest progress answer: read only to size an open progress request, which the forecast carries over its stated wait (request-demand.js, design 2.1)" }`.
Without it the leaf is a mark and every progress answer (each carries a slightly different body) ends a kept result
(`stored-forecast.js` header: a leaf in no class is a mark).

## 3. Order and pairing

Second proxy commit, after `audio-waits-placed`. No server change; independent of the others.

## 4. Docs and log

1. `docs/playback-start-forecast.md`, the request-demand paragraph ("`forecastReportOf` ... of each open `control` request"):
   state that the proxy sizes `seek`, `net-report`, `fragment-far` (0) and `progress` (its latest answer) itself and keeps a
   closed twin only for the other control routes.
2. `docs/logs.md:300` (`competing-demand-size-unavailable` is said for an open `control` ... request whose size ...): the
   control routes the proxy sizes are no longer said, except `progress` before the first answer.
3. Log: the `playback readiness` line's `demand.jobs` and `unavailableDemand` already print the reason; the field reading of
   AC-35 (1) is 0 `competing-demand-size-unavailable` lines after the encode-rate line.

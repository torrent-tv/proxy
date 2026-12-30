# Tasks: relayed-refusals-logged (torrent-tv/meta#591)

One commit on `fix/ttv-591-refused-requests`, with its tests. Commit header
`fix(transport): name a refused relayed request in the log #ttv-591`.

## Pass/fail command

`npm test`, in CI. Locally, under `timeout`:

```
npx biome lint . && node --require ./test/no-torrent/support/refuse-torrent.cjs --test \
  test/no-torrent/data-channel-loopback.test.js test/no-torrent/contract-messages-data-channel.test.js \
  test/no-torrent/data-channel-body-room.test.js
```

and the test files the test writer adds.

## Acceptance criteria

| id | criterion | check |
|---|---|---|
| AC-1 | **Red before the fix**: a request refused for its path, and one refused for the size of its body, each write the line of `design.md`, section 2. | repository tests with a fake channel and a collecting logger |
| AC-2 | The scenarios of `specs/loopback-forward/spec.md` hold. | repository tests |

## Tasks

1. [x] Test writer: AC-1 and AC-2 as `todo`, red for their reasons; the test plan is added here.
2. [x] Implementer, `services/transport/data-channel-handler.js`, `handleChannel`:
   - beside `sendNoMemory`, a function `refuseRequest(request, detail, note = "")`: writes
     `logger?.warn` with the line of `design.md`, section 2 (`tag` passes `escapeLogLine` as in `startRequest`; `note`
     follows the detail), then `sendProblem(channel, request.requestId, 400, detail)`;
   - `startRequest`: take `query` from the request too; the refusal at `isValidRequestPath` calls `refuseRequest`;
   - `handleBodyFrame`: the size mismatch calls `refuseRequest(entry.request, "Request body size mismatch.", …)` with
     `(<entry.receivedBytes>B of <bodyBytes>B)`, after `dropPartial` and `openRequests.delete` as today.
3. [x] Docs, `docs/logs.md`: a section "Refused requests of a page" after "Dropped messages and a shortened state": the
   two new lines, and one line each for `dropped stale partial request` and `→ error:`, with a pointer to "Request body
   lines" and to the `[contract] dropped` lines.
4. [x] Changeset for `@torrent-tv/proxy`, patch, e.g. "A request that the computer serving the film turns down is now
   written in its log with the reason."; archive.
5. [ ] Reviewer.

## Test plan

### Scope and risk

`services/transport/data-channel-handler.js`, the two refusals answered 400 (high: every case of the spec). The other
refusals are checked only for keeping their lines; the exact 408 line and the 409 answers are covered by
`data-channel-body-room.test.js`. The counting of repeated lines is the logger's and has its own tests: here only that
the two texts are equal.

### Levels and command

All checks are `node:test`, unit or integration with a stand-in server on `127.0.0.1`; no torrent, peer connection or
proxy route. No end-to-end check: only log lines change, and the collecting logger reads them.

```
node --require ./test/no-torrent/support/refuse-torrent.cjs --test test/no-torrent/relayed-refusal-lines.test.js
```

### Cases

| AC | cases | before the change |
|---|---|---|
| AC-1 | a path refused with and without a query, a query written in the path, another method | no line |
| AC-1 | a body one byte too many, over the size before the last frame, over it in two frames, one byte short, an empty last frame after part or alone | no line |
| AC-2 | a refused path with a stated body size; control characters of path, query and session; the same refusal twice | no line |
| AC-2, unchanged | a served request, a route's own 400, a body not received in time, a failed call, the id of a request still open, no logger | holds |

### Rules and exit

Tests of behaviour that is not written yet are `todo` with their AC and fail for its reason; tests of behaviour that
holds already are not marked. Every wait for a call or an answer is bounded. Exit is `npm test`.

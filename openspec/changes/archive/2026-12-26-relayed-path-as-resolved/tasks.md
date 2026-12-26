# Tasks: relayed-path-as-resolved (torrent-tv/meta#591)

Branch `fix/ttv-591-relayed-path`, its own pull request, before `perf/ttv-591-made-fragments`. Commit header `fix(transport): check the relayed path as the server gets it #ttv-591`.

## Acceptance criteria

Check: `node --require ./test/no-torrent/support/refuse-torrent.cjs --test test/no-torrent/loopback-forward.test.js`; exit: `npm test` in CI.

| id | criterion |
|---|---|
| AC-1 | **Red before the fix**: `/transcode/%2e%2e/media`, `/api/%2E%2e/encode-input/1/0` and `/transcode/x/.%2e/%2e./media` are not valid and open no connection. |
| AC-2 | Still valid: the paths the present tests name; `/api/sources/torrent%3Aabc/files`; `/transcode/s/a%2eb.mp4`; `/api/x/%2e%2e/sources`, which stays on an allowed route. |

## Tasks

1. [x] Test writer: the two criteria as `todo`; the test plan is added here.
2. [x] Implementer: `design.md`; the changeset; archive.
3. [ ] Reviewer.

## Test plan

All in `test/no-torrent/loopback-forward.test.js`, unit level with the stand-in server on 127.0.0.1; command as under "Acceptance criteria", exit `npm test`.

Scope: `isValidRequestPath` and `forwardToLoopback` (high risk: it guards routes that trust loopback). The callers and the routes are not changed.

| AC | test | before the fix |
|---|---|---|
| AC-1 | a path that resolves outside the browser's routes is not valid | red: `isValidRequestPath` returns true |
| AC-1 | a request for such a path is refused without a connection | red: the call resolves instead of rejecting |
| AC-2 | the present tests of valid paths | green, unmarked |
| AC-2 | a path with an encoded dot that stays on a browser route is valid | green, unmarked |
| AC-2 | an encoded dot inside a name is forwarded | green, unmarked |

One assertion per condition of the check, each green, unmarked:

| condition | assertion, in the present test of it |
|---|---|
| no traversal sequence in the text | `/api/x/../sources` is not valid |
| the path is absolute | `transcode/api/sources` is not valid |
| the text is on a browser route | `/media/%2e%2e/api/sources` is not valid (a test of its own) |

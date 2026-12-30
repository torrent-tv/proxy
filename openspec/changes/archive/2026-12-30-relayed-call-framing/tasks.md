# Tasks: relayed-call-framing (torrent-tv/meta#591)

One commit on `fix/ttv-591-refused-requests`, with its tests. Commit header
`fix(transport): state the framing of a relayed call in the proxy #ttv-591`.

## Pass/fail command

`npm test`, in CI. Locally, under `timeout`:

```
npx biome lint . && node --require ./test/no-torrent/support/refuse-torrent.cjs --test \
  test/no-torrent/loopback-forward.test.js test/no-torrent/data-channel-loopback.test.js \
  test/no-torrent/contract-messages-data-channel.test.js
```

and the test files the test writer adds.

## Acceptance criteria

| id | criterion | check |
|---|---|---|
| AC-1 | **Red before the fix**: a relayed `POST` whose stated length is smaller than its body is answered. | repository test with a plain local server; the test bounds the wait |
| AC-2 | The scenarios of `specs/loopback-forward/spec.md` hold. | repository tests on the headers the local server receives |

## Tasks

1. [x] Test writer: AC-1 and AC-2 as `todo`, red for their reasons; the test plan is added here.
2. [x] Implementer, `services/transport/loopback-forward.js`:
   - a constant set of the lower-case names of `design.md`, section 3, without `host` and the request id, with a comment
     that names RFC 9110 section 7.6.1;
   - a function `endToEndHeaders(headers)`: a new object without those names, without the names listed (comma separated,
     trimmed, lower case) by any header whose lower-case name is `connection`, and without `host` and
     `x-ttv-forwarded-request-id` in any spelling; `headers` may be `undefined`;
   - in `forwardToLoopback`, after the refusals and before any call: `const forwarded = endToEndHeaders(headers)`; the
     `fetch` headers are `...forwarded` and the proxy's two. If `answerInProcess` is there, it receives `forwarded`;
   - the file comment and the `request.headers` parameter comment say what is passed on.
3. [x] Implementer, `services/transport/data-channel-handler.js`: the comment of `DataChannelRequest.headers`
   ("Headers to forward") and of `handleRequest` say that the headers about a connection or the framing are not passed on.
4. [x] Docs:
   - `docs/browser-proxy-contract.md`: a section "Requests over the data channel" before "Source and file discovery": the
     headers that are not passed on, and that the proxy states the body's length itself;
   - `README.md`, "DataChannelHandler", first paragraph: one sentence with the same.
5. [x] Changeset for `@torrent-tv/proxy`, patch, e.g. "A request from the player no longer gets stuck when it describes
   its own length wrongly."; archive.
6. [ ] Reviewer.

## Test plan

### Scope and risk

`services/transport/loopback-forward.js` (high: every header case of the spec) and the way a body's request reaches
it through `services/transport/data-channel-handler.js` (low: the two stated lengths). Out of scope: the path allowlist,
covered by `loopback-forward.test.js`; an in-process call, which this branch does not have.

### Levels and command

All checks are `node:test`, unit or integration with a stand-in server on `127.0.0.1`; no torrent, peer connection or
proxy route. No end-to-end check: the page states none of these headers and nothing on the screen changes.

```
node --require ./test/no-torrent/support/refuse-torrent.cjs --test test/no-torrent/loopback-forward-framing.test.js
```

### Cases

| AC | cases | before the change |
|---|---|---|
| AC-1 | a stated length smaller, larger, no number, in two spellings; smaller and larger through a data channel | the call stays pending or is answered 502 |
| AC-2 | each of `Proxy-Connection`, `Keep-Alive`, `TE`, `Transfer-Encoding`, `Upgrade`, `Trailer`, `Expect`, `Connection`, in mixed letter case | the header reaches the server or the call fails |
| AC-2 | names listed by `Connection`: one, several with spaces and other case, two spellings of `Connection`, `Content-Type` | the named headers reach the server |
| AC-2 | the request id's name in other case and in two spellings; the caller still told of the connection | the server gets a joined value; the caller is not told |
| AC-2, unchanged | a `GET` with a stated length; the host's name in other spellings; `Connection` naming the proxy's two | holds |
| AC-2, unchanged | headers about the request, names that only contain a removed name, no headers | holds |

### Rules and exit

Tests of behaviour that is not written yet are `todo` with their AC and fail for its reason; tests of behaviour that
holds already are not marked. Every wait for a call or an answer is bounded. Exit is `npm test`.

# Design: One contract for messages (proxy)

The design of the whole is `meta/research/event-system-design-2026-12-24-ttv574.md` ("the design"). This
file holds what it leaves open, and is the common source of the proxy and the server change. Code anchors: proxy
`f06fe500`, server `0350212`.

## Events

Prefix `courses.webauth.`. Every `data` is a closed object; `?` marks an optional field. A UUID is lower
case; a time is a finite number of milliseconds; a count is a finite number, 0 or more.

| Type | From, to | `data` | Answers (`causationid`) | Today |
|---|---|---|---|---|
| `link.ping` | page to proxy; proxy to server | `{}` | | `ping` |
| `link.probe` | proxy to page; server to proxy | `{ sentAt, seq? }`, `seq` an integer from 1 | | `probe`; `rtt-probe` |
| `link.echo` | proxy to page; proxy to server | `{ sentAt? }` | the ping; the probe | `pong`; `rtt-echo` |
| `link.report` | page to proxy | `{ seen, seenAt, sentAt, report }` (below) | | `probe-echo` |
| `link.tunnel-unseen` | page to proxy | `{}` | | `tunnel-unseen` |
| `identity.challenge` | server to proxy | `{ nonce }`, a text that is not empty | | `identity-challenge` |
| `identity.proof` | proxy to server | `{ publicKey, signature }`, texts that are not empty | the challenge | `identity-proof` |
| `http.request` | page to proxy | `{ method, path, query, headers, bodyBytes }` | | `request`, `request-start` |
| `http.response` | proxy to page | `{ status, headers }`, `status` an integer 200 to 599 | the request | `response-start`, `response-error` |
| `http.cancel` | page to proxy; proxy to page | `{ reason? }`, a text | the request | `request-cancel`; abort frame; `response-error` after a status |

1. `seen` and `seenAt` are closed objects with the optional members `proxy`, `proxy-fast`, `proxy-control`, the labels of
   the page's channels: integers from 1, and times. `report` is `{ visibility, loopLagMs, handlerMaxMs, transportBytesReceived,
   channels, pending }`: `visibility` is `visible`, `hidden` or `?` (the page sends `?` without a document);
   `loopLagMs`, `handlerMaxMs`, `pending` are counts; `transportBytesReceived` a count or `null`; `channels` has the same
   three optional members, each `{ messages, bytes }`, a count or `null`. The page sends `null` for what it has not measured.
2. `method` is one of `GET`, `HEAD`, `POST`, `PUT`, `PATCH`, `DELETE`; `path` and `query` are texts (`query` without `?`, may be
   empty); `headers` an object of texts; `bodyBytes` an integer, 0 or more. The path and the 32 MiB bound are checked by the
   handler, not the schema, so that the page gets a status.
3. `causationid` is required on `link.echo`, `identity.proof`, `http.response`, `http.cancel` and refused on every other type;
   `subject` is refused on every type of this stage except `*.sync`, where it is required.
4. On a data channel a `link.probe` without `seq` is left out of the page's counts, as today.
5. The attributes `id`, `subject` and `causationid` are UUIDs. `source` is `/viewers/<id>`, `/proxies/<id>` or `/servers/<id>` with the id
   passed through `encodeURIComponent`.
6. `*.sync`: `data` is an array of three, `[text or null, integer, any]`; the text is bounded, see "Request ids".
7. In `asyncapi.json` the key of a message is its type without the prefix (`link.ping`), its `name` the whole type (`courses.webauth.link.ping`).

### Kinds still in today's form

They stay exactly as they are until their stage, which takes them off the `legacy` list of their reader:

| Reader | `legacy` | Stage |
|---|---|---|
| proxy, data channel | `viewer` | 3 |
| page, data channel | `viewing-advice`, `session-gone`, `subtitle-cues`, `chapters-changed` | 4 |
| proxy, tunnel | `signal`, `can-serve-request`, `server-moving` | 5 |
| server, tunnel | `signal`, `proxy-state`, `proxy-endpoint`, `can-serve-response` | 5 |

The page's signalling socket (`session`, `offer`, `candidate`, `answer`, `proxy-offline`, `proxy-connected`) is not touched
before stage 5, nor are the routes `seek`, `net-report`, `sources/viewer`, `subtitles` before stage 3 and 4, nor the messages
between two server slots before stage 7. `link.sample` comes with stage 3, with the routes it replaces.
`legacy` is an option of `read` so that four readers have one rule; stage 5 removes it.

## Interface

`contract/package.json`: `"type": "module"`, version `0.0.0`, `repository` as in the root one (`type` `git`, `url`
`git+https://github.com/torrent-tv/proxy.git`) with `directory` `contract`: npm compares `repository.url` with the repository that publishes, `"license": "UNLICENSED"`, `publishConfig.access` `public`,
`exports` `./envelope.js`, `./validators.js`, `./replica.js`, `./asyncapi.json`, `files` these four and `LICENSE` (the text of
`server/LICENSE`), `dependencies` only `tinybase` 10.1.0.

`validators.js` exports `validateEvent(name, event)` and `validateFact(type, fact, value)`; each returns `null` or `{ path,
keyword }` of the first error. The generator is Ajv standalone (ESM, `allErrors` off) bundled by esbuild into one file without
imports. `biome.json` leaves the generated file out.

`envelope.js` exports `write`, `read`, `sourceOf(kind, id)` with `kind` `viewers`, `proxies` or `servers`,
`createDropLog({ from, warn })` returning `{ dropped({ reason, type, path }), close() }`, and `MAX_MESSAGE_BYTES` 262 144,
`MAX_FRAMED_EVENT_BYTES` 4 194 304 (chosen), `MAX_DROP_LINES` 20 (chosen).

`replica.js` exports `MAX_RECORDS` 10 000 (chosen), `MAX_TEXT_BYTES` 8 192 and:

```
createWriter({ type, log, now? }) -> {
  store,                       // the reading methods only
  id,                          // the subject
  set(fact, value), setRecord(table, key, record),   // boolean: written or left out; record: the row, { cue }
  together(write),             // several facts, one change
  attach(connection), receive(connection, event), detach(connection)
}
createReader({ type, subject?, log, now?, onChange?, onSynchronized?, onReplaced?, onRefused? }) -> {
  replica,                     // the reading methods only, or null
  subject, synchronized,
  connected(connection), receive(connection, event), disconnected(connection), close()
}
connection = { send({ type, subject, data }), close() }      // neither throws
```

`log(line)` gets the finished `[sync]` lines. `now` is the clock given to the library, for tests. `source` in a line is the `source`
of the event. `onSynchronized(connection)` and `onReplaced(subject)` are called at those edges, `onRefused({ type, subject, source,
fact, reason })` once. The methods beyond the design's list (`set`, `setRecord`, `together`, `receive` and `detach` of the writer;
`connected`, `disconnected`, `close` of the reader) are those the trial needed: `attach` alone neither takes a
reader's question nor ends a connection, and rule 7 needs writing functions. The nine rules of the design hold; the
trial's file is no reference where they differ (it calls `onChange` once per fact). `set` and `setRecord` with a fact or table that is not of the
type return `false` with the reason `foreign`, as every other refusal of the writer.

`setRecord` takes the row with its cell, as the library does: `setRecord("cues", 7, { cue: { start, end, text } })`. `onReplaced` gets the `subject` of the
new store, and is not called for a reader's first store. `synchronized` is that of the newest open connection: it is false once that one has closed and
none is left, and otherwise that of the one that is then the newest; the replica stays readable. After a refusal it is false.

What the `[sync]` lines name: `store=` is the store's `subject`, and the line `first` comes once for each replica, at the first
connection that synchronizes. `fact=` is the name of a value, `<table>/<key>` for a record, and only the table's name for a foreign table or, on the reader's side, for a key
that is no safe integer (the key may have any length). For `library` it is the `message` of the library's error (`tinybase:14`), without `Error: `. `onRefused` gets `fact` as it
is; in a line it is written like the sender's text of `[contract] dropped`: escaped, its first 64 characters, `-` when empty.

An exception of the reader's own callback is caught in `replica.js` before the library sees it: the library would report it
as its own error, and an honest writer would be refused. After it: one line, and everything goes on. The other callbacks are caught in the same way.

A body that TinyBase 10.1.0 cannot decode is refused as `library` before it reaches the library: a text with the library's mark
`\uFFFD` that is no JSON, nesting deeper than `MAX_NESTING` 8 (chosen), an answer to no open question, and an answer whose form is not
that of its question. In a change after the first synchronization the library throws on the first two and on some of the last inside a
promise nobody awaits, and Node ends the process on it: a page could stop the proxy with one message. Tried without the check, with such a
text, with 20 000 nested arrays in place of a fact and with a wrong answer to question 4. In the first synchronization the library
reports them itself, but `receive` would throw on the nesting when it counts the bytes.

The library checks an answer only against the forms of all answers together (`isResponse`). An object in the place of the tables sends
`setContentOrChanges` down the path of a store that does not merge, which checks nothing. So `bind` notes each question it sends, by its
request id, and the reader compares the answer with the form of that question. The notes belong to the connection, not to the replica: a
replica that was dropped may still get the answer of an honest writer, and its successor on that connection must not refuse it. They are
bounded, `MAX_OPEN_QUESTIONS` 1 000 (chosen), because a writer that answers nothing would let them grow. A number of them is no bound of
their bytes: the id of the writer's message 2 is the beginning of the ids that the reader asks with, and with ids of 261 000 characters one
connection held 278 MB (measured in the review). With the bound of "Request ids" it is at most 1 000 x 17 = 17 000 bytes of ids.

Two calls in the library's `synchronizers` await nothing: `persisterListener` after its answers to message 2 are collected, and the same
for message 3. Both apply a change outside the library's schedule, where `onIgnoredError` does not hear of an exception. What
they apply is now always `[tables, values, 1]`, or a message 3 whose form the library has checked, with texts that are JSON. Every other
promise ends in the library's `tryCatch` or `catch` with `onIgnoredError`.

#### Request ids

The library puts an id into the first element of each message. Its longest forms, read in `node_modules/tinybase/synchronizers/index.js` of
TinyBase 10.1.0 (the minified file that `replica.js` imports has the same functions):

| Id | Made in | Length |
|---|---|---|
| of a transaction, in messages 2 and 3 | lines 922-923: `~` and `getUniqueId(11)`; `getUniqueId` (lines 171-176) adds one character of `ENCODE` (lines 161-163) for each number | 12 |
| of a question, messages 1 and 4 to 8 | line 1060: the transaction's id, `.` and `getUniqueId(4)` | 17 |
| of an answer, message 0 | line 1401: the question's id | 17 |

Every character is ASCII, so the lengths are bytes in UTF-8 as well. No counter goes into an id, and none grows: a message 2 that answers a message 2
repeats its id (line 1371), and the questions that follow an answer to question 1 take the transaction's id again, not the question's (lines 1075 and
1111). Both directions run the same code.

The two lengths are apart because the id of a message 2 becomes the beginning of the reader's questions (line 1360): with 17 bytes allowed
there, the reader would ask with 22. `read` checks the id after the schema, which says that it is a text or `null` and that the message
is an integer; a bound in the schema alone would have the reason `schema` and could not depend on the message.

`validateFact` takes a table's name with a slash, `cues/`, and then a row as the value; a value's name has none. `envelope.js` also exports
`bytesOf` and `logText`, the length in UTF-8 and the escaped text of a line, which `replica.js` uses.

### Facts of this stage

Only what AC 2.3 needs; stages 3 and 4 add the rest of the design's tables with their first user.

| Store | Values | Tables |
|---|---|---|
| `viewer.sync` | `file` `{ sourceKey, fileIndex }`; `seek` `{ id, positionSeconds }`; `paused` boolean; `report` `{ seekId, positionSeconds }` | none |
| `viewing.sync` | `viewing` UUID; `seekAnswer` `{ id, adopted, reason? }`; `material` `{ chapters?, tracks }`, UUIDs, `tracks` by track number | none |
| `material.sync` | `track` `{ language, clusters, cut }` | `cues`, one cell `cue`: `{ start, end, text }` or `{ withdrawn: true }` |

Ids are UUIDs, `fileIndex` and `clusters` integers from 0, positions and times finite numbers from 0, names (`sourceKey`, `language`,
`reason`) texts of 1 to 256 characters (chosen).

### Bounds

An error of `maxLength`, `maxItems` or `maxProperties`, and a cue text above `MAX_TEXT_BYTES` in UTF-8, have the reason `size`; other
schema errors `schema`. The writer keeps a store's first answer below its limit: `MAX_FRAMED_EVENT_BYTES` for `material.sync`,
`MAX_MESSAGE_BYTES` for the others, less 4 096 bytes for the envelope and the store's values (`RESERVED_BYTES`, chosen in the trial).
Framed events (bit 1 of `flags`, proxy to page) come with their first sender in stage 4; until then that bit is a bad frame.

## Reading in the proxy

1. `data-channel-handler.js` gets a new option `proxyId` from `bin/cli.js` (`clientId`). `onMessage`: a binary message is a body frame;
   a text goes through `read` with the sender of the peer connection (`/viewers/` until its first valid event) and the types `link.ping`,
   `link.report`, `link.tunnel-unseen`, `http.request`, `http.cancel`.
2. `createDeliveryProbe` takes `source`, the proxy's own, and sends through `write`; one event, with one id, goes to all channels of a tick.
   `noteEcho(sessionId, data)` gets the whole `data` of the `link.report`, and `noteBrowserReport(sessionId, data.report)` its `report`, as they get today's message.
3. `tunnel-client.js`: types `link.probe`, `identity.challenge`. The sender is fixed per connection, so two server processes in a
   handover do not mix.
4. The event's id takes the place of `requestId`: `requestId=` in the log lines and the frame layout do not change.
5. The bodies of all requests are frames. A JSON text of a 128 KiB body can pass 262 144 bytes once its quotes are escaped.
6. A repeated request id is ignored, not answered: an answer under that id would settle the first request.
7. `[contract] dropped` goes to `logger.warn`; `from` is the session's first 8 characters, or `server`. One drop log, with its limit, and one sender belong to a
   peer connection (`sessionId`), whatever number of channels the other side opens on it; `connectionGone` closes the log and forgets both. On the tunnel they belong to
   one WebSocket.
8. The handler itself drops two things after `read`: a repeated request is logged with `type=http.request reason=duplicate path=/id`; a bad frame
   has neither type nor path, `type=- reason=frame path=-`.
9. The problem body's `title` is `STATUS_CODES[status]` of `node:http`, as in the errors of the proxy's own routes: 413 is `Payload Too Large`.
10. The verdict of the liveness watch follows the new name: `Tunnel: no link.probe for …`. The rest of that line does not change.

## Release of two packages

**No npm workspace.** With `workspaces` in the root `package.json`, `@manypkg/tools` 2.1.2 returns only the workspace members as
`packages` (`NpmTool.getPackages`), and `@changesets/assemble-release-plan` 7.1.0 refuses a changeset for any other name
("which is not in the workspace"); `changeset git-tag` would also write `<name>@<version>` (`gitTags.mjs`, `buildGitTag`). So the
proxy itself could no longer be versioned. Without it `changeset` run inside `contract/` finds that folder's `package.json` first, as in
the add-on's repository (`torrent_tv_proxy/.changeset`).

**The proxy imports `../../contract/…` from its own tree.** The root `files` names the four files and `LICENSE` of `contract/`, not the
folder, which would ship its `.changeset/`. So the image and the add-on need no second package, the `Dockerfile` does not change (it
packs `files`), and the proxy never runs with a contract other than its commit's. `tinybase` is a dependency of both.

`main.yml`:

1. Job `version`. Pending changesets, the tag check (`v*` and `contract-v*`) and the amend script look at both folders. For each folder with an
   added changeset the script runs `changeset version` in that package (`../node_modules/.bin/changeset` in `contract/`), then
   the lock file once. `contract/.changeset/config.json` differs from the root one in `"format": false`: `changeset version` formats the
   changelog with `npx @biomejs/biome`, which finds no local copy in `contract/` and would install one from npm in the release job. Allowed paths gain `contract/package.json`, `contract/CHANGELOG.md`, `contract/.changeset/*.md`.
   `resolve_conflict` treats `contract/package.json` as it does the root one: the commit's text with the parent's version.
   The first pending commit is no longer taken with `git log … | head -n 1`: with two pending commits that pipe ended with 141 in 49 of 50
   tries, and `pipefail` stops the step on it.
2. Jobs `plan` and `checks`: the changesets of both folders count; the step that refuses an edited changeset covers both. A new step of `checks`, right after
   the one that runs `commit-changesets` and with the same condition (`github.event_name == 'pull_request' && matrix.head`), runs
   `bash scripts/check.sh contract-changesets origin/main "$HEAD_SHA"`.
3. Job `publish`: today's loop runs for `contract` first, then for the proxy, with the package's folder, name, tag prefix and changelog. In
   `contract/` it runs `changeset publish --no-git-tag` as for the proxy, and tags with `git tag -a contract-v<version>`, because
   `changeset git-tag` would write `v<version>`. Its Release is made with `--latest=false` and titled `contract v<version>`.
   `newest` is set by the proxy's versions only.
4. In every step a commit without `contract/package.json` has no contract version: the summary after the push, the parent's version in `resolve_conflict`, and
   the comparison with the parent in `publish`. An unguarded `git show` would end the step after `main` was already pushed.
5. `dependencies.yml`: `tinybase` joins the packages `ncu` rejects, because it would raise only the root one.

**Tried without publishing**, before the pull request, on a scratch repository with a bare origin: the scripts of the two steps, taken
from `main.yml`, with the real `changeset` and stubs for `npm publish`, `npm view`, `npm info` and `gh` first in `PATH`, each writing its
arguments to a file. The pull request lists each path with its result:

| Path | Expected |
|---|---|
| proxy only; contract with proxy; two commits, one of each kind | the versions, changelogs, tags and publishes of the spec, contract first |
| the commit that creates `contract/`, whose parent has no `contract/package.json`, with no `contract-v*` tag yet | both versions, the summary names both, the step ends with 0; `0.1.0` is published and tagged |
| nothing pending; `main` moved during the run | nothing is changed or published |
| `contract/package.json` edited beside the version by a later commit | both versions survive the rebase |
| the version step changes another path of `contract/` | the step fails and names it |
| stopped after the contract's publish; after its tag; after the proxy's publish; after its tag | the next run completes the rest and publishes nothing twice |
| `npm publish` of the contract fails | the job fails before the proxy is published |
| the contract's tag is on another commit | the job fails and names the tag |

**First publish**, by the coordinator from this Mac, once: npm sets a trusted publisher only for a package that exists. After the
approval and before the merge, in a clean worktree at the approved head: `npm pack --dry-run` in `contract/` (five files and
`package.json`), `npm publish --access public` of version `0.0.0`, then `npm trust github @torrent-tv/contract --file main.yml --repo
torrent-tv/proxy --env production --allow-publish`, checked with `npm trust list @torrent-tv/contract`. This is done when the merge can follow at once: npm wants the first trusted
publish within 2 days of `npm trust`, after which the configuration expires (docs.npmjs.com/trusted-publishers). If it was missed, `npm trust revoke` and `npm trust github` are run again. The merge then publishes `0.1.0` from
the workflow (the changeset is `minor`), and the server pins `0.1.0`. npm may ask for a second factor; that is not known.
If the merge happens first, the publish job fails at the contract, before the proxy, and a re-run after this step completes it.

## Order of release

The server runs in two slots, and a new version serves only when the old one has handed over. The old slot asks each proxy that follows moves
to connect to the new slot, and tells the new slot to serve once each of them has arrived there or has left the old one
(`services/instance-role.js:216-228`, `:330-336` and `:364-367` in the server). A proxy with a key arrives by its proof. The old proxy
does not know the new challenge and sends none, so the new slot closes its connection with 1008 after 10 s (`routes/ws/proxy-tunnel/get.js:6`), and
the proxy tries again 5 s later. Measured on loopback with the released `tunnel-client.js`: it was closed every 15 s, after 80 s the slots
were still `handing-over` and `taking-over`, and the new slot served as soon as the old proxy stopped.

1. The proxy is merged, and npm gets both packages; the add-on's release follows by itself. Measured on three releases: 15 min 17 s, 15 min
   46 s and 17 min 47 s from the merge to the end of the add-on's `Main`. The add-on is not installed yet, so nothing changes for a viewer.
2. The server is merged once npm serves the contract and the add-on is published. Its new slot starts and waits for the proxy. The old
   slot goes on serving the old page with the old proxy: films open and play.
3. When the new slot runs and waits, the host's add-on is updated (`ha-addon/docs/host-update.md`: about 90 s of build). Its restart ends the old
   tunnel, the new slot serves at once, and the new proxy connects to it.

Step 3 follows step 2 at once: the server's `install` job waits at most 1 200 s for the site to run the new version (`.github/workflows/main.yml`,
"Wait until the site runs this version") and fails after that.

What the viewer sees:

1. A film that plays stops when the host restarts the proxy, because its connection ends with it.
2. A page opened before the restart keeps its old code, whose requests the new proxy drops, and has to be reloaded.
3. A new page opens films as soon as the new proxy is connected.

The other order, the host first, is worse: the new proxy drops the old `identity-challenge` and sends no proof, so the old server closes its
tunnel after 10 s, and no film can be opened until the server is new. If the host updates add-ons by itself, this begins with that update.
There is one proxy, one server and no user yet.

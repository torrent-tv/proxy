# Tasks: One contract for messages (proxy)

Issue torrent-tv/meta#574, stage 2. Two commits; each builds, runs and passes `bash scripts/check.sh all` alone.
No test starts a torrent: every channel, socket and local server is a fake or a loopback server without the torrent worker.

## 1. Commit "contract package" (changesets: contract `minor`, proxy `minor`)

- [x] 1.1 `contract/`: `package.json`, `LICENSE`, `asyncapi.json`, `envelope.js`, `replica.js`, generated `validators.js`,
      `.changeset/config.json` and `README.md` as at the root; `scripts/build-contract-validators.mjs`. AC 2.1, 2.3.
- [x] 1.2 Root `package.json` and lock: `files`, `tinybase`, the development dependencies, `"esbuild@0.28.2": false` in `allowScripts`
      (its binary comes as a platform package); `biome.json`: the generated file is left out. The rule of one importer of
      `tinybase` is a test, not a biome rule: each of the 15 layers has its own `noRestrictedImports`, which replaces a general one.
- [x] 1.3 `scripts/check.sh`: `pins` for both packages, with `repository.url` and the same `tinybase`, `contract-changesets` with its self-test, `changeset-format` for both folders. The
      block shared by four repositories does not change: `CHANGESET_DIR` is set for the call.
- [x] 1.4 `main.yml` and `dependencies.yml` as in `design.md`, "Release of two packages"; every path of its table is tried and listed
      in the pull request.
- [x] 1.5 `docs/layout.md`, `AGENTS.md` ("Checks", release), `README.md`: the package and its release.

## 2. Commit "envelope on link, identity and HTTP messages" (changeset: proxy `minor`)

- [x] 2.0 `biome.json`, the layer `services/transport/**` (`:417-433`): `!../../contract/envelope.js` joins its `group`, and its message names that file
      as the form of the messages it carries. No other layer imports the contract in this stage.
- [x] 2.1 `services/transport/data-channel-handler.js`, `delivery-probe.js`, `bin/cli.js` (`proxyId`). AC 2.2.
- [x] 2.2 `services/transport/tunnel-client.js`, with the bound of `proxy-state`. AC 2.2.
- [x] 2.3 The names of the old messages in `README.md` (wire table), `docs/browser-proxy-contract.md`, `docs/layout.md`,
      `docs/logs.md`, `docs/first-frame-wait-model.md`, code comments and the open changes `chunked-request-bodies`,
      `proxy-identity` and `browser-demand-schedule` (`design.md:62`).
- [x] 2.4 Archive this change.

## 3. Outside this repository (the coordinator)

- [ ] 3.1 First publish and trusted publisher (`design.md`, "First publish"), before the merge.
- [ ] 3.2 In meta, a pull request for the tools that speak the old form: `stand/wedge/driver.mjs`,
      `tools/ha-download-comparison/run.mjs`. The rigs under `research/` are records of finished measurements and stay.
- [ ] 3.3 AC 2.4 after the server is live and the host updated.

## Acceptance criteria

| AC | Check |
|---|---|
| 2.1 | `npm test`: the document is valid against the schema of `@asyncapi/specs` and holds every type given to `write(`; the generated file is current |
| 2.2 | `npm test`: the scenarios "Each bad message" of `message-contract` and `link-messages`, on the real handler and tunnel client with fake channels |
| 2.3 | `npm test`: the scenarios marked AC 2.3 of `message-contract`, each comparison on `getMergeableContent()`. The collector is reached inside the test with `v8.setFlagsFromString("--expose-gc")`, as `npm test` passes no such flag |
| 2.4 | Field: a film opens and plays; the logs of proxy, server and page for that opening hold no `[contract] dropped` line |

## Existing tests that hold the old form (for the test writer)

`data-channel-loopback`, `data-channel-send-queue`, `data-channel-tunnel-unseen`, `data-channel-viewer-lifecycle`, `delivery-probe-field`,
`transport-log-levels`, `tunnel-dead-replaced`, `tunnel-hint`, `tunnel-identity`, `tunnel-move`, `tunnel-request-ignored`,
`helpers/tunnel-bench.js`. Found by a search for the old names; some match only by chance.

## Test plan

### Scope and risk

In scope, with the test files (all in `test/no-torrent/`):

| Code | Tests | Commit |
|---|---|---|
| `contract/envelope.js` | `contract-envelope`, `contract-request-id` | 1 |
| `contract/asyncapi.json`, `contract/validators.js`, `contract/package.json`, `scripts/build-contract-validators.mjs` | `contract-document` | 1 |
| `contract/replica.js` | `contract-replica`, `contract-replica-answers`, `contract-replica-bad-body`, `contract-replica-release`, `contract-request-id`, `contract-one-importer` | 1 |
| `package.json`, `files` | `install-native-package` | 1 |
| `scripts/check.sh`: `contract-changesets`, `changeset-format`, `pins` | `check-contract-release` | 1 |
| `services/transport/data-channel-handler.js`, `delivery-probe.js` | `contract-messages-data-channel`, `data-channel-*`, `delivery-probe-field`, `transport-log-levels` | 2 |
| `services/transport/tunnel-client.js` | `contract-messages-tunnel`, `tunnel-*` | 2 |

Out of scope: `bin/cli.js` (one argument, `proxyId`; it is the entry point, which no local test starts; shown by the field check of AC 2.4);
the kinds that keep their old form (their own tests stay as they are); the server and the page (their own changes).

Depth. High, every case below: input from outside (envelope, both channels), the replica (a bad fact, release of memory), the tunnel's
judgement of a dead connection. Low, a passing and a refused case: `check.sh`. Nothing here touches torrent startup, disk or HLS.

### Types, levels and commands

- Unit: `contract-envelope`, `contract-document`, `contract-one-importer`, `delivery-probe-field`.
- Integration, fakes at the edge: `contract-replica*` (the real library on both ends of a line in memory; `contract-replica-bad-body` and
  `contract-replica-answers` run the bad bodies in processes of their own, because without the check the library ends the process), `contract-messages-*`, `data-channel-*`,
  `transport-log-levels`, `tunnel-*` (the real handler or tunnel client, a fake channel or a `ws` server on 127.0.0.1), `check-contract-release` (the real
  `check.sh` in a scratch git repository).
- End to end: AC 2.4 only, on the Home Assistant host, by the coordinator (3.3).

One file: `node --require ./test/no-torrent/support/refuse-torrent.cjs --test test/no-torrent/<name>.test.js`.

### Case coverage

| Requirement | Scenario | Checked by |
|---|---|---|
| One document describes every event | valid and complete; generated file is current | `contract-document`: Ajv with the published schema, each reference, each type of the design; `contract-messages-data-channel` (types sent) |
| An event is written in one form | What is written is read | `contract-envelope`, each type |
| A message is checked before anything uses it | Each bad message; A sender not known yet; A kind in its old form | `contract-envelope`: each required field missing, of another type or added, each reason, the order of reasons, 262 144 bytes and one more |
| A dropped message is logged, and a flood of them is bounded | Text of the sender; A flood | `contract-envelope`; on the real channels `contract-messages-*` |
| Only the writer changes its store | A hostile reader; A reader that missed changes | `contract-replica`: every message type of the library, with a control store that the same messages do change |
| The writer leaves out what a reader would refuse | A fact over its bound; A fact of another type; The first answer stays sendable | `contract-replica`: each bound and one past it, record 10 000 and 10 001, a store filled to its limit, framed and not |
| A message is checked before anything uses it | A request id longer than the library makes it; The longest request id of an honest side | `contract-request-id`: each `*.sync` type with each message number at the bound, one byte above it and with 261 000 bytes, ids of more bytes than characters, the reasons before it, the line; the real library on both ends of a line, its ids measured and read |
| A bad fact ends the replica | Each bad fact; A record that arrives twice; The reader's own callback throws | `contract-replica`: each case of `helpers/contract-bad-facts.js` in the first answer and in a later change |
| A body the library cannot take does not end the process | A marked text that is no JSON; A fact nested too deep; A body nested too deep; The bound of the nesting | `contract-replica-bad-body`: the three marked texts, 20 000 arrays in place of a marked text and of the body, 9 and 8 arrays, each in the first synchronization and after it, for `viewer.sync` and `material.sync` |
| A body the library cannot take does not end the process | An answer of another question's form; Each question and each form | `contract-replica-answers`: questions 1, 4 and 7 in the first synchronization and 4 and 7 after it for both types, 5 and 6 after it for `material.sync` (a reader asks for rows only of a table it has, and `viewer.sync` has none); each with the bodies of the other questions, an empty text, an object of numbers and bodies spoiled in one place; the two bodies that end the process without the check; what a form leaves open |
| A body the library cannot take does not end the process | The bytes kept for one connection | `contract-request-id`: the ids of the newest 1 000 questions that a hostile writer makes a reader ask on one connection, summed; no reading of the heap |
| A body the library cannot take does not end the process | An answer to no question; A late answer of an honest writer | `contract-replica-answers`: an unknown id, `null`, a second answer, a question of another connection, 1 001 questions without an answer; the late answer after the reader was closed (both types) and after its replica was replaced (`viewer.sync`: a `material.sync` reader reads one store only) |
| One change is one call | Two facts in one message | `contract-replica`, both orders |
| A new store replaces the old one | A late message of a gone store; The newest connection closes; Nothing is kept | `contract-replica`: `synchronized` after the close of the only connection, of the newest with an older one synchronized or still waiting, and of an older one, a message after the end of its connection, no question left waiting; `contract-replica-release` (10 000 subjects) |
| One file imports TinyBase | Another importer | `contract-one-importer` |
| Each kind has one form | Each bad message on a data channel; on the tunnel; The old form of a changed kind | `contract-messages-data-channel`, `contract-messages-tunnel` |
| Probes go out on every channel | A silent page | `contract-messages-data-channel` |
| Pings are answered by their id | Two pings | `contract-messages-data-channel` |
| A request is one event and its body is frames | A request with a body; A repeated request; A frame that is no body frame | `contract-messages-data-channel`: no body, one frame, several, an empty last one |
| A request that fails before its status is answered by a status | Each failure | `contract-messages-data-channel`: 400, 408, 413, 502, each at its bound |
| A cancellation ends a request on either side | The page cancels while its body arrives | `contract-messages-data-channel`, also a running and an unknown request, and an answer that breaks off |
| A state too long for a message is shortened, not lost | Too many films | `contract-messages-tunnel`: far above, exactly at and one byte above the bound |
| One owner forwards relayed requests to loopback | all three | `data-channel-loopback` |
| Probe report measurements are finite non-negative numbers | both | `contract-messages-data-channel`, `contract-envelope` |
| `tunnel-liveness`, all requirements | all | `tunnel-dead-replaced`, `tunnel-hint`, with the bench in the new form; A message of today's old form: `data-channel-tunnel-unseen` |
| Two packages are versioned and published from this repository | all four | not by `npm test`: the steps run `npm publish` and `gh`. The implementer tries every path of "Tried without publishing" (`design.md`) and lists the results in the pull request |
| A change of the contract releases both packages | A forgotten changeset | `check-contract-release` |
| Both packages name the repository that publishes them | A missing field | `check-contract-release` |
| The two packages pin the same library | One of them is raised | `check-contract-release` |

Not covered, on purpose:

- The step of `main.yml` that runs `check.sh contract-changesets`: no local check runs a workflow; its run on the pull request shows it.

### Rules and exit

- Every test of the list above that this change adds or converts is marked `todo` with its criterion (`contract-release` for the release checks, which no
  criterion names) and fails before the code exists. For `contract-envelope`, `contract-document`, `contract-replica*` that reason is the missing `contract/`
  or package; that they judge the behaviour is shown by mutation once the code exists.
- Unmarked: the self-tests of the two source searches, the two release checks that hold today, and converted tests that pass in both forms.
- No test sleeps to show an absence: clocks are mocked or moved, and an absence is read after a later message was answered. Bounds are backstops only.
- The release of memory is judged by `FinalizationRegistry` and heap after forced collections, never by elapsed time.
- Exit: `npm test` and `bash scripts/check.sh all`, run by the implementer for each commit alone and by the checks of the pull request.

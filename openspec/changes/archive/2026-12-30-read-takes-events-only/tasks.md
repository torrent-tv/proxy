# Tasks: `read` takes events only (contract)

Issue torrent-tv/meta#574, stage 5. One commit (changesets: contract `minor`, proxy `patch`), the last one of the stage in this repository; it builds, runs and passes the repository's full command. It needs no design: one option goes.
This commit can be dropped only newest first: `read-takes-events-only`, then `questions-in-stores`, then `offers-in-stores`, then `server-stores-own-facts`, each with its counterpart in the server repository.

- [x] 1.1 `contract/envelope.js:104-122`: the option, its branch and its lines in the comment. AC 5.5.
- [x] 1.2 `git grep -n legacy -- contract services bin server.js`: what is left has another meaning (`CompletedFiles.js:381-386`, `source-add-jobs.js:270-280`, `playback-readiness.js:428, 3536`, `CHANGELOG.md`). AC 5.5.
- [x] 1.3 `docs/browser-proxy-contract.md` and `README.md` where they speak of kinds "in today's form".
- [x] 1.4 Archive this change in the same commit.

## Tests that change

- `test/no-torrent/contract-envelope.test.js:29, 223, 331-337`: the old form is refused with `type`, whatever is passed.

## Acceptance

| AC 5.5 | Check |
|---|---|
| `{ "type": "signal" }` | refused with the reason `type`, also when a caller passes `legacy: ["signal"]` |
| The option | `git grep -n legacy -- contract` finds only `CHANGELOG.md` |

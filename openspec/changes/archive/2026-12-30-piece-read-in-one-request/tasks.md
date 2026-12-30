# Tasks: piece-read-in-one-request (torrent-tv/meta#591)

Commit 2 of 3 on `perf/ttv-591-fragments-in-process`. Commit header `perf(server): read a made piece in one request #ttv-591`.

## Pass/fail command

`npm test`, in CI. Locally, under `timeout`:

```
npx biome lint . && node --require ./test/no-torrent/support/refuse-torrent.cjs --test \
  test/no-torrent/read-whole.test.js test/no-torrent/fragment-read-parts.test.js \
  test/no-torrent/held-request-says-why.test.js test/no-torrent/copy-piece-boundary-proof.test.js \
  test/no-torrent/segment-store.test.js test/no-torrent/output-header-kept-at-publish.test.js \
  test/no-torrent/assignments-hold-outputs.test.js
```

## Acceptance criteria

| id | criterion | check |
|---|---|---|
| AC-1 | **Red before the fix**: a made fragment of 14 720 457 bytes is served with one read request. | test: `SegmentServing` over a real `SegmentStore` in a temporary folder; requests counted on the `FileHandle` prototype |
| AC-2 | `readWhole` gives the bytes of a file of 0 bytes, of 1 byte and of more than 512 KiB; a short read is continued; a file that became shorter gives what is there. | `read-whole.test.js` |
| AC-3 | A missing file rejects with `ENOENT`; a failing read rejects with its error; the handle is closed in both and on success. | `read-whole.test.js` |
| AC-4 | A stored piece of a gone output, an init derived for a request and the header kept at publish use the same read. | test: each gives the same bytes as before, over a real `SegmentStore`; no `readFile(` is left in `SegmentStore.js` |
| AC-5 | On the Home Assistant host every `[fragment-file]` read of a second send has fewer `turns` than the requests the old code made for the same bytes, 3 + `bytes` / 524 288 rounded up. Before, none had. | the host run in `fragment-answer-in-process/tasks.md` |

## Test plan

### Scope and risk

| file | covered by |
|---|---|
| `utils/read-whole.js` (new) | `read-whole.test.js` |
| `services/storage/segment-store/SegmentStore.js` (`readSegmentBytes`) | `read-whole.test.js`, through the serving; unchanged behaviour: `segment-store`, `copy-piece-boundary-proof` |
| `services/server/SegmentServing.js` (not changed) | `read-whole.test.js`; unchanged behaviour: `output-header-kept-at-publish`, `fragment-read-parts`, `held-request-says-why`, `assignments-hold-outputs` |

Out of scope: the routes, the store's synchronous reads, `docs/logs.md` and the changeset (text), torrent startup (nothing
here starts a client).

Depth: a wrong or short read reaches the viewer as a broken fragment, so `readWhole` is high risk: every row of
`design.md`, section 5. The four callers of the store's read are low risk: one request and the same bytes at each.

### Levels and commands

`node --require ./test/no-torrent/support/refuse-torrent.cjs --test test/no-torrent/read-whole.test.js`; together, the pass/fail command above; exit:
`npm test`.

| AC | level |
|---|---|
| AC-1 | integration: `SegmentServing` over a real `SegmentStore` in a temporary directory and fake ports beside it |
| AC-2, AC-3 | unit: `readWhole` over real files; a read request changed on the `FileHandle` prototype |
| AC-4 | integration as AC-1: `storedPieceOf`, the header derived for a request, the header kept at publish; and the source text |
| AC-5 | end to end, the host run |

Requests are counted two ways. `async_hooks` counts what the thread asks of the file system (`FSREQPROMISE` and the close):
`readFile` of 14 720 457 bytes makes 32 such requests, one read for the whole length makes 4, and the look for the file or
the piece's size is one more. The `FileHandle` prototype gives the length each read asked for; `readFile` does not pass
through it, so it alone would not show today's requests.

### Cases

| AC | cases |
|---|---|
| AC-1 | 14 720 457 bytes: 5 requests, one read of the whole length, the bytes |
| AC-2 | 0, 1, 524 289 and 1 572 871 bytes; answers of at most 1000 bytes, each next one asking for the rest; the file cut to 100 bytes after its length was taken; the file removed after it was opened; a file the process may only read; a small file's bytes own their memory |
| AC-3 | no such file: `ENOENT`; a read that throws: the same error and the handle closed; success: the handle closed |
| AC-4 | each of the three other reads of a piece: one request and the same bytes; no `readFile(` in `SegmentStore.js` |

Not covered, with the reason: `stat` that fails (it leaves by the same `finally` as a failing read).

Unmarked, because they hold before the change and must hold after it: the bytes of a stored piece of a gone output; the
header derived for a request.

Existing tests changed, two, neither in an assertion:

1. `output-header-kept-at-publish.test.js`, `countReadsIn`, counted `readFile` alone, so after the change its checks of which
   pieces are read would pass on an empty list. It now also counts a handle opened for a file of the directory.
2. `copy-piece-boundary-proof.test.js`, "a whole read spanning a same-path ordinary replacement never returns stale original
   bytes", held the read by replacing `fs.promises.readFile`. It now holds `readFile` or the close of a handle opened for the
   piece, whichever the read takes, and stays unmarked.

### Red before the code

At the test commit every `todo` test fails: those of `readWhole` with `ERR_MODULE_NOT_FOUND` (the module does not exist),
the four of the serving's reads with 32 or 33 requests of the file system in place of 4 or 5, and the source check with the one
`readFile` of `readSegmentBytes`.

## Tasks

1. [x] Test writer: AC-1 to AC-4 as `todo`, red for their reasons; the test plan is added here.
2. [x] Implementer: `design.md`, section 4; the changeset; archive.
   Text changed in the same commit: `docs/logs.md` (the `[fragment-file]` line), `docs/layout.md` (`utils/`), the comment
   of `SegmentStore.readSegmentBytes`.
3. [ ] Reviewer.
4. [ ] Release and host run, with the other changes.

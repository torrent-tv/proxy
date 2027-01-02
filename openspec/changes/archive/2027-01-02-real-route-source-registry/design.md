# Design

## Fixture and request

In `test/no-torrent/support/all-routes.js`, give `nothingHeld()` the real
`createSourceRegistry(200, { bodyRoom })` backed by a new `BodyRoom`. Its two
memory-observation inputs return the same named, fixed 64 MiB value (no host
memory readings); pass the existing real logger. Each call makes new state
and `...held` still follows `...nothingHeld()`. Do not change the route table,
problem setup, or registration. The 27-entry route proof in
`http-problem-answers.test.js` reads direct `server.js` registrations as text,
not as an import; it is not production composition or a new trace route.

`store/source-registry.js` constructs its own map. A `.torrent` upsert admits
bounded metadata via `bodyRoom.takeValues`, derives a key from bytes and gives
back the admission in `finally`. Small metadata takes the always-admitted
branch of `statedNeed` (`utils/body-need.js`); this test does not replace
`body-room.test.js`'s memory arithmetic or test server-level request admission.
The fixed readers isolate varying host/V8 observations
(`uncontrolled-nondeterminism`) while preserving the real admission calculation;
they supply input data rather than replacing a second owner.

Retain the existing `torrentPool: { knownTorrent: () => null, wholeFiles: new Map() }`
stub unchanged in A02. It preserves HTTP handler refusals and registered stats
pending without a torrent or worker. Default production wiring constructs
`WorkerTorrentPool`; its default `TorrentWorkerClient` starts a worker that
constructs `TorrentPool` and WebTorrent, while this fixture starts no worker.
`WorkerTorrentPool` accepts an injected client, so a narrower candidate exists,
but it needs exact parity across the stats, files/subtitles, and warm consumers.
A02 does not certify the existing broad pool stub as the smallest necessary.
The stats handler checks the registry before `knownTorrent`; files and subtitles
also check the registry before torrent access, and warm checks it before viewer access.

Add exactly one test in `test/no-torrent/http-problem-answers.test.js`,
named `a registered synthetic source is visible only in its own route app`.
Set `{ timeout: 5000 }` for this one new test as an asynchronous backstop: the
observed existing POST and stats cases take about 20 ms apiece in concurrent
CI, and the new case makes five injections.
Use `torrentFile({ length: 100, pieceLength: 64, pieces: hashes(2) })` from
`helpers/torrent-file.js`. It returns base64 `source` and independently
computed `infoHash`; it has no announce, URLs, files on disk, or media bytes.
With no consumer or trace headers, inject JSON `{ sourceType: "torrent",
source: fixture.source }` to `POST /api/sources`. Use the URL-encoded **expected**
`torrent:${fixture.infoHash}` in the stats requests, not the returned key.
Keep each status assertion tied to its exact body or problem detail:
empty JSON POST 400 `sourceType and source are required.`; initial stats
404 `Source key was not found.`; valid POST 200 `{ sourceKey, playbackMapVersion:
1 }`; same-app stats 202 `{ pending: true }`; fresh-app stats 404
`Source key was not found.`. Reuse existing problem/media-type assertions for
the three error replies. No positive files, selection, warm, or playback call.

## Execution safety and evidence

Static baseline: published proxy main `91afa7a97418db26bd4eaddedc9f1aeb4934d2f6`.
No differences versus prior A02 pin `bd098058d293eb1a1b70f82c7d9071fdd491998f`
in the fixture, its three consumers, relevant test helpers, source/subtitle
routes, source registry and body-room owners, decoder helpers, runtime preloader
or guard. The wider graph is not identical: the literal-import walk from the
focused test and new owners found 83 repository files; 13 changed, including
trace contracts/observation and the encode-input comment. Inspect changed
transitive files at this pin; the only listener call in that focused graph is
the existing wire-length test, excluded by name from local execution.
`server.js` has other main changes and is read as text in the route count check.
The lock differs only in root proxy version.

The locked direct parser is MIT `parse-torrent@11.0.24`. Its default export
handles the supplied buffer through `decodeTorrentFile` and hashes its info
dictionary; the URL/filesystem acquisition is in the separate, uncalled
`parseTorrentRemote`. `utils/bencoded-strings.js` resolves package manifests
through `findPackageJSON` and loads only local bencode decoders; names of
WebTorrent and discovery packages in that resolution list are not execution
of their package entries. `BodyRoom` adds only local memory arithmetic. Neither
new owner imports the runtime wiring. The test shall still run under both
project no-torrent guards.

Use the existing exact Node 24.22.2 / npm 11.19.1 distribution, not PATH
defaults. The verified local dependency donor has 323 installed lock entries
matching versions/integrities at this pin, all non-optional entries present,
and all 22 symlinks relative, contained and non-dangling. It supplies
`fastify@5.12.10`, `parse-torrent@11.0.24` and `webtorrent@2.8.5` (the latter
only as a package path for this fixture). If the isolated target lacks its own
`node_modules`, clone/copy the vetted tree with macOS `cp -cRP` directly into
that target (same APFS volume); never symlink to a sibling or run an installer.
From the test worktree, use `test ! -e node_modules && test ! -L node_modules
&& cp -cRP ../proxy-ttv-503/node_modules ./node_modules`. Read the installed
`.package-lock.json` and compare every installed path's version/integrity with
the target `package-lock.json` (all non-optional paths must be installed);
read each installed `package.json` to match its version; verify each symlink
is relative, resolves inside the copy, and exists. Apply those same checks to
the donor before copying. No dependency files are
committed. If the exact runtime or isolated copy cannot be verified, do not
execute locally.

Before each execution verify the change is within the safety envelope
(including mutation diffs). From the test's checkout with the exact Node on
PATH, first run `bash scripts/check.sh guard`. Then run the following with
a tracked timeout and stop any orphaned test child on timeout. The passing
CI for the pin (run 53301064137, job 165066982597) measured the complete guarded
Node phase at 384211.314534 ms; rounded up to 385 s this is a conservative
outer bound for the smaller focused class, not an estimate of its duration.
The same log measured the POST refusal at 19.867019 ms and the stats refusal at
16.629006 ms. Tighten the hard bound after a comparable passing local sample,
without retrying unchanged failures.

```sh
A02_NAMES='^(the routes judged here are those the proxy registers|a registered synthetic source is visible only in its own route app|(POST /api/sources(/:sourceKey/warm)?|(GET|HEAD) /api/(sources/:sourceKey/(stats|files(/:fileIndex/(fingerprint|container-metadata|cover))?)|subtitles)) answers .+|a body the server cannot read is answered with a problem of the status it states|the subtitles of a source that is not there|the lines of a track are not sent by the request of a subtitle|an unexpected error in a source is once in the log and not in the answer|the status that an unexpected error in a source states is that of the answer|a source without memory for it is no-capacity)$'
timeout -k 2s 385s node --require ./test/no-torrent/support/refuse-torrent.cjs --test --test-name-pattern "$A02_NAMES" ./test/no-torrent/http-problem-answers.test.js
```

The existing wire-length `listen` case is CI-only. So are the full suite and
the other two fixture consumers: `unexpected-error-details.test.js` and
`words-of-the-proxy.test.js` invoke `managerWithOwnStore`; that can enter
`services/server/wire-outputs.js`'s real FFmpeg cache probe even for
`planless` fixtures. Do not bypass this by editing the tests, providing
fake executables, or broadening the local selection.

## Verification sequence

Keep the regression/test-plan edit and fixture refactor separate in the local
sequence: first add the test as `todo`, check the named assertion is red (valid
POST 500 vs 200 after initial probes succeed; inspect the assertion, not a
TAP/TODO exit code), then update only the fixture and run green. Removing `todo`
is only the assertion change that marks the passing regression test; it does not mean the test and fixture refactor were authored by the same
role. On disposable isolated copies, assert the green test detects each of: lookup always missing after POST (202 assertion sees
404); false presence (initial 404 assertion sees 202); shared registry (fresh
app 404 assertion sees 202); and reversed spread precedence (the injected error
no longer reaches the escaped log and instead returns 500 rather than the expected
503/409; the secret still
remains absent from the response). Mutate only the fixture
for these controls, leave the torrent boundary in place, and restore after
each counterfactual. Never publish a mutation or local work commit. Reviewer
checks all previous fixture overrides and assertions remain byte-identical
apart from the permitted fixture patch and added test. Standard required CI
(guard plus guarded lint/suite and image build) and independent review gate
the single folded commit. No product entry point, Docker, HA or browser
check is authorized on the local machine.

Read `../AGENTS.md` first. It holds the project-wide rules (a link to `meta/AGENTS.md` made by meta's setup script; a task worktree sees the same link). This file adds only what is specific to this repository.

# proxy — `@torrent-tv/proxy`

The proxy downloads a torrent with WebTorrent (in its own worker thread), reads
what each file states about itself, and serves the chosen file to the browser:
the bytes as they are, or HLS made by ffmpeg when the browser cannot play a
track. It keeps a WebSocket tunnel to the server for signalling and its state;
browser requests arrive over a WebRTC data channel and are forwarded to the
proxy's own Fastify routes over loopback, except a `GET` under `/transcode/`,
which the web server answers in process. It is published to npm and installed
by `torrent-tv/ha-addon`.

## Deployment-agnostic

The Home Assistant add-on is one way to run the proxy; it also runs from npm and
from this repository's `Dockerfile`. Keep the code free of Home Assistant
assumptions: anything host-specific (GPU devices, the ffmpeg build, CLI flags of
one host) belongs in `ha-addon`. Hardware detection probes at runtime and falls
back; do not assume Linux (a POSIX-only signal must degrade elsewhere).

## Layout

- `bin/cli.js` — CLI entry and every option (`--help` lists them).
- `server.js` — the composition root (see the rules below).
- `routes/<path>/<method>.js` — one folder per URL path, one file per method;
  thin HTTP translators over `services/server/controllers/`.
- `services/<component>/` — `media`, `torrent`, `encode`, `viewer`, `storage`,
  `server`, `transport`, and `identity`. The components and how they talk:
  [`docs/component-architecture.md`](docs/component-architecture.md); each
  module and its owner: [`docs/layout.md`](docs/layout.md). The import rules
  themselves are the `overrides` in `biome.json`.
- `contract/` — `@torrent-tv/contract`, a second npm package: the messages between page, server
  and proxy and those inside each of them, their checks, and the form of an error answer. After a change of `asyncapi.json` run
  `node scripts/build-contract-validators.mjs`; `validators.js` and `validators-inside.js` are never edited by hand.
- `test/no-torrent/`, `test/with-torrent/` — see "Checks".
- `docs/` — architecture by subject:
  `browser-proxy-contract.md` (request and response fields the page relies
  on), `container-architecture.md`, `download-architecture.md`,
  `encode-architecture.md`, `encode-run-state.md`, `storage-architecture.md`,
  `playback-start-forecast.md`, `first-frame-wait-model.md`,
  `forecast-source-continuity.md`, `original-input-storage.md`, `logs.md`
  (where every log is), `socks5-egress-research.md` (not implemented).
- Planned work that is not in this repository yet: remote access (public
  reachability, per-proxy DNS and TLS, relay) in
  [meta `research/remote-access-direction-2026-07-11.md`](https://github.com/torrent-tv/meta/blob/main/research/remote-access-direction-2026-07-11.md),
  company-hosted cloud proxies in
  [meta `research/cloud-proxy-hosting-2026-07-10.md`](https://github.com/torrent-tv/meta/blob/main/research/cloud-proxy-hosting-2026-07-10.md).

## Rules every change must keep

- **`server.js` composes and does nothing else.** It holds no collection, no
  closure over 40 lines and no algorithm; `services/server/wire-outputs.js`
  assembles the output and encode graph under the same rule. What each of them
  does, step by step: [`docs/layout.md`](docs/layout.md), "Entry and
  composition". `test/no-torrent/composition-root-states-no-facts.test.js`
  refuses violations in both files.
- **Layers import only what their `biome.json` rule allows.** What a module
  needs from another layer is a constructor port, composed in `server.js` or
  `wire-outputs.js`. A controller reaches every layer below it through its
  orchestrator.
- **WebTorrent internals have one owner.** Only
  `services/torrent/worker/WebTorrentTailRepeatAdapter.js` reads or changes
  private WebTorrent state or accesses wire request queues. It defines the
  block size and what counts as a received block. Download and dial policies
  stay with their callers.
- **One owner per fact.** One container per file (`ContainerOrchestrator`), one
  keyframe table per file (`KeyframeTables`), one budget for the machine
  (`MachineBudget`), one place that tells the swarm what to fetch
  (`services/torrent/download/SwarmSelection`). Only the viewers' priority map
  states download demand (`docs/download-architecture.md`).
- **A read whose bytes have not arrived is not an answer about the file.** Every
  container read returns every requested byte or throws `BytesUnavailable`
  (`services/media/container/unavailable.js`); "not here yet" is never kept as
  a value, an empty track list or an unsupported format
  (`docs/container-architecture.md`).
- **The media layer is exercised with plain values.** `services/media/container/`
  and `services/media/tracks/` import only each other and the pure
  `utils/byte-ranges.js`; the files beside them
  reach their own domain and the logger. Torrent contents, held bytes, viewer
  position and encoder cost are handed in.
- **Which thread does a piece of work is decided by measurement.** Today
  containers are parsed on the main thread from bytes in shared memory and the
  torrent thread serves bytes (`test/no-torrent/the-torrent-thread-serves-bytes.test.js`).
  A move needs a measured gain for the viewer and keeps one owner per fact.
- **The only chosen numbers are the operator's.** `--budget adaptive|share|fixed`,
  `--budget-share`, `--budget-bytes`, `--min-memory-bytes`, `--min-disk-bytes`;
  the default is measured (`docs/storage-architecture.md`). A new holder of
  bytes registers in `services/storage/wire.js`.
- **HLS is VOD.** The playlist lists every segment and `#EXT-X-ENDLIST`
  (`services/encode/output/playlists.js`); never use `-hls_playlist_type event`,
  which loses duration and seeking. A segment that is not ready yet is held or
  answered with a retryable 503, never 202 (hls.js cannot consume it).
- **fMP4 fragments are stamped with their own position on serve.** ffmpeg writes
  `tfdt` = 0 in every run that starts after a seek and puts the offset in that
  run's own init segment, while the player fetches one init per session; no
  ffmpeg option avoids it. `services/encode/segment-formats/` rewrites `tfdt`;
  do not remove that. Everything that depends on the segment format
  (`--segment-format fmp4|mpegts`) lives behind that interface.
- **Hardware encoders pass a strict test before use.** `services/encode/hwaccel.js`
  encodes `testsrc2` through the real HLS pipeline and checks that every segment
  decodes on its own; otherwise libx264, and a hardware failure at runtime moves
  to software. `h264_v4l2m2m` fails that test on HA Yellow.

## Checks: with a torrent and without

No check starts a real torrent outside the Home Assistant host, and the checks
are split by that property:

1. `test/no-torrent/` — every check that does not need a real torrent. `npm test`
   runs `biome lint .` and then only `test/no-torrent/**/*.test.js`, in CI and on
   a development machine. Two guards keep them from a torrent:
   `scripts/check-tests-start-no-torrent.mjs` (run by CI before the tests)
   refuses a line that constructs `TorrentPool`, WebTorrent or the torrent
   worker, imports WebTorrent, or names the proxy entry point; and
   `test/no-torrent/support/refuse-torrent.cjs`, loaded with `--require`, makes
   WebTorrent throw on construction and refuses DHT, tracker and
   local-discovery packages in every test process and worker thread.
   `test/no-torrent/refuse-torrent.test.js` fails if the guard is not loaded.
2. `test/with-torrent/` — checks that need a real torrent. Nothing loads them in
   CI or locally; they run only on the Home Assistant host. The folder holds no
   check yet; see its `README.md`.

The committed test-double registry checks JS and MJS under `test/no-torrent/`;
manual owners can also be CJS there, but CJS is not lexically parsed.
Follow the shared rule in `../AGENTS.md`. For a committed pull request, run
`node scripts/check-test-doubles.mjs <base> <head>` with the actual PR endpoints;
`node scripts/check-test-doubles.mjs --derive-index <commit>` derives the current
index groups without changing the audit leads or their dispositions. The
required PR Checks run the range check after the no-torrent guard, before lint
and tests. Neither command executes the indexed source.

## Gotchas

- Both images that install the proxy, this repository's `Dockerfile` and the
  add-on's, install with lifecycle scripts off (`--ignore-scripts`) and then run
  `scripts/install-native.sh`, which checks that `node-datachannel` loads (its
  binary is a per-platform npm package that `npm ci` installs; nothing is built
  or fetched for it) and builds `utp-native`.
  Why scripts stay off (`ip-set`):
  [`ha-addon` AGENTS.md, Gotchas](https://github.com/torrent-tv/ha-addon/blob/main/AGENTS.md#gotchas).
- `utp-native` is our fork, `@torrent-tv/utp-native`, chosen by `overrides` in
  `package.json`. `scripts/install-native.sh` reads that override and fails
  when any other build survives.

## Checks scripts, changesets and release path

`scripts/check.sh` runs the same checks as CI one by one: `tools` (Node and npm
are the versions of `.node-version` and `packageManager`), `pins` (every
dependency, dev dependency and override of both packages is an exact version, both name this repository in
`repository.url`, and both pin the same `tinybase`), `install`
(`npm ci` with its install scripts, retried), `guard` (the no-torrent guard),
`test` (`npm test`), `image` (`docker build`), `copies` and `changeset-format` (a
pull request carries no copy of a commit on `main` and every changeset it adds is plain text), `commit-changesets` (refuses a commit of a pull request that adds no changeset, a commit whose paths are all under `openspec/` or a `.changeset/` folder, and a merge commit; `.githooks/pre-push` runs it before a push, `Checks` runs it on every pull request), `contract-changesets` (refuses a commit of a pull request that changes a file of the contract's package and adds no changeset in `contract/.changeset/`), `changesets-selftest` (all four and the hook on bad input), `workflow-pins` (every action, image, Node version and npm or docker install in a workflow is an exact
version), `workflow-tokens` (the dependency job `update` gives no token to package code, and each job
that pushes holds the App token with the permissions it needs, listed in `WORKFLOW_PUSHES`; it reads the
workflows with the yq that `yq-install` installs at `YQ_VERSION`, its SHA-256 checked against the digest in
`check.sh`), `commit-msg-bot` (the dependency job runs the commit-msg hook on each commit
it prepares), `workflow-refs` (the checkouts of the dependency job `update` are at `main`, so a run
queued behind another starts from the tip of `main`), `workflow-selftest` (all four on bad input) and `all`, which
`dependencies.yml` runs on every commit it prepares. `install`, `test` and
`image` run under `timeout` with a limit named at the top of the script, and
say so when they stop one: `node --test` gives its test processes no limit, so a
test that waits for an event that never comes holds the run for ever.

Changesets, versions, the release and the daily dependency update are shared by
every repository and are written once, in [`../AGENTS.md`](../AGENTS.md) ("Process" rule 10).
What is specific to the proxy:

- The changeset front matter names `"@torrent-tv/proxy"`. A commit that changes a file of the contract's
  package adds a second changeset, in `contract/.changeset/`, that names `"@torrent-tv/contract"`: the
  proxy ships those files too, so both get a version. The two packages are no npm workspace (the reason is in
  [`openspec/changes/archive/2026-12-24-message-contract/design.md`](openspec/changes/archive/2026-12-24-message-contract/design.md), "Release of
  two packages"), so `changeset` is run in each folder. In `contract/.changeset/config.json` `format` is
  `false`: `changeset version` would otherwise start `npx @biomejs/biome` in `contract/`, which has no
  `node_modules`.
- The release builds the image and, for each version, `publish` publishes the package
  to npm from that version's commit (`changeset publish`) before it tags it: first
  `@torrent-tv/contract` (tags `contract-v<version>`), then `@torrent-tv/proxy` (tags
  `v<version>`, the repository's latest Release). Its last step starts `dependencies.yml`
  of `torrent-tv/ha-addon` with the newest proxy version (`proxy-version`); that
  workflow installs it into the add-on.
- `dependencies.yml` pushes `fix(deps)` when `dependencies` in `package.json`
  changes, else `chore(deps)`. WebTorrent, uint8-util and TinyBase are held back on
  purpose (see the comment in the workflow).
- The rules, the states of a commit and the unknowns:
  [`openspec/changes/archive/2026-11-11-release-with-changesets/design.md`](openspec/changes/archive/2026-11-11-release-with-changesets/design.md).

# Tasks: A proxy proves its identity with its own key (proxy side)

Issue torrent-tv/meta#475. Each step is one commit that builds and passes
`npm test`; design.md is normative. The test writer adds the test plan.

- [ ] 1. `services/identity/proxy-key.js`: `loadProxyKey`, `proofText` (new
      file, not yet used). Covers AC-1, AC-8 (key never exposed).
- [ ] 2. `services/transport/tunnel-client.js`: option `identity`, answer
      `identity-challenge` on the same connection, call `onConnect` again after
      the proof; the existing tests pass unchanged. Covers AC-6, AC-8.
- [ ] 3. `bin/cli.js`: use `loadProxyKey`, refuse `--id`, new default name,
      pass `identity`; remove `registerClientSafe`, `registerWithRetry`,
      `registrationInProgress` and the `registerClient` import; delete
      `services/transport/registry-api.js` and
      `services/identity/installation-id.js` (their tests
      `test/no-torrent/installation-id.test.js` and the `installationId` case
      in `test/no-torrent/atomic-json.test.js:213` are removed or moved by the
      test writer in the test commit, since the implementer edits no test);
      `README.md:302`; `knip.jsonc` stays clean. Covers AC-1, AC-7 (proxy half:
      `grep -rn "proxy-clients/register" bin services` empty).
- [ ] 4. Changeset (`.changeset/*.md`, front matter `"@torrent-tv/proxy"`,
      a plain description, simple and as short as possible) so `CHANGELOG.md`
      gets the entry; the OpenSpec change is
      archived with the release as `AGENTS.md` says.
- [ ] 5. Release the proxy (add-on release carrying it) before the server change
      merges.

## Test plan (proxy)

Runner for one file, from the proxy root, after the static check that none of
these files names `TorrentPool`, WebTorrent, the torrent worker or the entry
point (they use `ws` on 127.0.0.1, a temporary state directory and the
source text only):

`node --require ./test/no-torrent/support/refuse-torrent.cjs --test test/no-torrent/<name>.test.js`

Exit: `npm test` (lint, then every `test/no-torrent` test). Every level is
unit or integration (fake server socket); end to end is AC-9 on the Home
Assistant host, outside this plan.

### 1. Scope and risk

1. In scope and tests:
   1. `services/identity/proxy-key.js`: `test/no-torrent/proxy-key.test.js`
      (AC-1, AC-8 key not exposed); `test/no-torrent/atomic-json.test.js` (the
      key file appears by a rename, replaces the `installationId` case).
   2. `services/transport/tunnel-client.js`:
      `test/no-torrent/tunnel-identity.test.js` (AC-6, AC-8, `onConnect` again
      after the proof).
   3. `bin/cli.js`, `services/transport/registry-api.js` (deleted):
      `test/no-torrent/proxy-no-http-registration.test.js` and
      `test/no-torrent/loopback-forward-source.test.js` (AC-7, proxy half).
   4. `test/no-torrent/installation-id.test.js` is removed with
      `services/identity/installation-id.js`.
2. Out of scope: refusing `--id` and the default `proxy-<8 hex>` name live in
   `bin/cli.js`, which no `no-torrent` test may import (it names the proxy
   entry point and starts the proxy); they are checked at review and by AC-9.
   The server side has its own plan.
3. Depth: the proof and the private key are high risk (every case of part 3);
   the key file mode and atomic write are medium; the removed HTTP
   registration is low (source-text checks).

### 2. Levels

1. Unit: `proxy-key.test.js`, `atomic-json.test.js`, source-text checks.
2. Integration: `tunnel-identity.test.js` (the real tunnel client against a
   `ws` server on port 0 that verifies the proof as the server does, host from
   the `Host` header).

### 3. Cases

1. Positive: same key and id after a second load; mode 0600 PKCS#8 PEM; id is
   `k1-` + hex SHA-256 of the raw key; existing file used and left unchanged;
   no state directory gives a process-only key and no file; `sign` verifies;
   `proofText` exact text; proof verifies for nonce and host; connect actions
   run again after the proof (message order endpoint, proof, endpoint); proof
   goes back on the connection that was challenged (during a move); no
   challenge: one connect action, no proof.
2. Negative: damaged or non-Ed25519 key file throws naming the file and is
   not replaced; unwritable state directory warns naming the file and the
   key still works; challenge without a string nonce ignored and logged;
   another nonce or host does not verify; the PEM body, raw private key
   (base64url, base64, hex) absent from every message, header and log line.
3. Boundary: 32-byte key, 64-byte signature lengths; port part of the host.
4. Not covered: default port omission in the host (`ws` strips it; needs a
   listener on port 80 or 443); mid-write kill of the key file (the writer is
   tested in `atomic-json.test.js`).

### 4. Rules and exit

1. Before the code exists each test fails: `proxy-key.test.js` and the
   `atomic-json.test.js` case on the missing module
   `services/identity/proxy-key.js`; `tunnel-identity.test.js` on "no
   identity proof arrives"; the source-text tests on the existing
   `registry-api.js` and `registerWithRetry`.
2. No timers or sleeps: events and a probe round trip (`rtt-probe` and
   `rtt-echo`) show that something did not happen.

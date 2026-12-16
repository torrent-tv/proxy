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
- [ ] 4. Changeset (`.changeset/*.md`, front matter `"@torrent-tv/proxy"`, one
      plain sentence) so `CHANGELOG.md` gets the entry; the OpenSpec change is
      archived with the release as `AGENTS.md` says.
- [ ] 5. Release the proxy (add-on release carrying it) before the server change
      merges.

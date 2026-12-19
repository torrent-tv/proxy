# Tasks: Remove the proxy display name (proxy part)

Issue torrent-tv/meta#538. Branch `ttv-538`. The acceptance criteria below are
the proxy criteria of the issue (AC-1, AC-2) and AC-7 for this repository; AC-8
(release order) is in design.md. The proxy releases after the server change.
Lines are those of the checkout this change was written against (found with
`grep -n`).

- [ ] 1. `services/transport/tunnel-client.js`: remove the typedef property
      `name` (lines 34-36), the parameter `name = ""` (line 121) and the header
      `"x-proxy-name": encodeURIComponent(name)` with the comment above it
      (lines 195-198; the comment on the headers that remain says what they
      are). AC-1, AC-2.
- [ ] 2. `bin/cli.js`: remove `.option("--name <name>", "Display name")`
      (line 94), `const clientName = ...` (line 165) and `name: clientName,`
      (line 637). AC-2.
- [ ] 3. `README.md:302`: remove the `--name` row of the options table. AC-2.
- [ ] 4. A changeset (`.changeset/*.md`, front matter `"@torrent-tv/proxy"`, a plain,
      short description that says `--name` is removed and the proxy sends no
      `x-proxy-name`).
- [x] 5. The open change `openspec/changes/proxy-identity`, in place:
      `proposal.md:40` (the sentence on the default display name goes);
      `design.md:6` (`clientName` leaves the list of things to read first),
      `design.md:59-60` (item 3, the `clientName` default, goes and the items
      after it are renumbered), `design.md:81` (the rollout names the tunnel
      "with its `x-proxy-name` upsert"; it says the tunnel is stored by the
      server without any name, and that the server change
      `remove-proxy-display-name` precedes the proxy that sends no name);
      `tasks.md:11` ("new default name" goes), `tasks.md:55-56` (the default
      `proxy-<8 hex>` name is no longer one of the things `bin/cli.js` holds
      out of the tests); `specs/proxy-identity/spec.md:61` ("its name and base
      URL" becomes "its base URL"). AC-2, AC-7.
- [x] 6. The delta spec `specs/tunnel-connection/spec.md` of this change (a new
      capability: no main spec states the tunnel headers, design.md fact 4).
      AC-7.
- [ ] 7. The test writer, in the test commit (the implementer edits no test):
      `test/no-torrent/tunnel-move.test.js:68,84` (asserts the header; becomes
      "the header is absent" on both connections),
      `test/no-torrent/tunnel-identity.test.js:223` (passes `name`); new cases for
      AC-1 (no `x-proxy-name` on a first and on a renewal connection) and AC-2
      (`--name` is rejected as unknown; no `clientName`, `x-proxy-name` or
      `--name` in `bin/cli.js`, `services/transport/tunnel-client.js` and
      `README.md`).
- [ ] 8. After the release of the server change: release the proxy (and the
      add-on that carries it).

## Acceptance criteria

1. AC-1: the tunnel connection sends no `x-proxy-name` header.
2. AC-2: `--name` is not a CLI option; `clientName` is gone from `bin/cli.js`
   and `services/transport/tunnel-client.js`; `README.md` (line 302) and the
   open `proxy-identity` OpenSpec change (`proposal.md:40`,
   `design.md:6,59,81`) no longer name it.
3. AC-7: the open changes and main specs of this repository that mention the
   name are updated (tasks 5 and 6; no main spec states the header).

# Proposal: Remove the proxy display name (proxy part)

Issue: torrent-tv/meta#538. The server part is the change of the same name in
`server`; it is released first (design.md, "Release order").

## Why

A proxy has an id and, besides it, a display name: the option `--name`, whose
default is `proxy-<8 hex>` of the id (`bin/cli.js:165`), sent on every tunnel
connection as the header `x-proxy-name` (`services/transport/tunnel-client.js:198`).
The owner decided on 2026-12-19: remove the name when there is no clear reason
for it. History found none: the name is a data-model field since the first
commits. The server used the header only as a condition to store a proxy, a
marker for "this proxy also registers over HTTP" that no longer exists, and
shows the name to nobody.

## What changes

1. The tunnel connection sends no `x-proxy-name` header
   (`services/transport/tunnel-client.js`).
2. `--name` is not a CLI option; `clientName` is gone from `bin/cli.js` and
   from `services/transport/tunnel-client.js` (the option `name` of
   `createTunnelClient`).
3. `README.md` (the options table, line 302) no longer lists `--name`.
4. The open change `proxy-identity` no longer names the display name
   (`proposal.md:40`, `design.md:6,59,81`, and `tasks.md`, `specs` where it
   names it).
5. A changeset for `"@torrent-tv/proxy"`.

## Impact

1. A proxy started with `--name` fails to start: the option is unknown to
   `commander`, which reports an error for an unknown option. The Home Assistant
   add-on does not pass it (`ha-addon/torrent_tv_proxy/run.sh` builds the
   arguments; `--name` is not among them) and `infra` has no call of the proxy
   with it; other callers are not known.
2. Against a server that does not yet store a proxy without `x-proxy-name`, the
   proxy would connect and not be listed. The server change is therefore
   released first (design.md).
3. The README line that gave the default as "hostname" did not match the code
   (`bin/cli.js:165` default is `proxy-<8 hex>`); it goes with the option.

## Out of scope

The server and the page (the server change); the legacy HTTP register route of
the server (torrent-tv/meta#475); the historical text of `CHANGELOG.md` and
`research/handover-2026-09-13.md`, which name `--name` as it was; any new issue.

# Design: Remove the proxy display name (proxy part)

Issue torrent-tv/meta#538, owner decision of 2026-12-19: "Да, удали имя, если нет
понимания внятного зачем оно нужно". The history found no reason (proposal.md).

## Facts (checked in this checkout)

1. `bin/cli.js:94` declares `--name <name>`; `bin/cli.js:165` computes
   `clientName` (the option, or `proxy-${clientId.slice(3, 11)}`);
   `bin/cli.js:637` passes it as `name` to `createTunnelClient`.
2. `services/transport/tunnel-client.js`: the typedef `@property {string} [name]`
   (lines 34-36), the parameter `name = ""` (line 121) and the header
   `"x-proxy-name": encodeURIComponent(name)` with the comment above it
   (lines 195-198).
3. `README.md:302` lists `--name` with default "hostname"; the code default is
   `proxy-<8 hex>` (fact 1). The README was wrong; the line goes.
4. No main spec of this repository names the tunnel connection headers
   (`grep -rn x-proxy-id openspec/specs` finds nothing; the headers are named
   only in the open change `proxy-identity`, `design.md:48`, `proposal.md:11`).
   So there is no requirement of a main spec to modify.

## Decisions

1. **No header, no option, no field.** `x-proxy-name` is removed from the
   handshake; `--name` is removed from `bin/cli.js`; `clientName` and the
   `name` option of `createTunnelClient` are removed. The other headers
   (`x-proxy-id`, `x-proxy-token`, `x-proxy-base-url`, `x-proxy-follows-moves`)
   stay.
2. **`--name` is refused by being unknown.** The option is not kept as a
   "refused" option like `--id` (`bin/cli.js:93`): there is no reason to name a
   removed field in a message, and the owner asked for removal.
3. **The open change `proxy-identity` is edited in place** so that it no longer
   describes the name (tasks.md, tasks 5 and 6).
4. **No migration.** The name was never stored on the proxy: it came from the
   option or the id on each start.

## Release order

Server first, proxy second. The current server stores a proxy only when it
sends `x-proxy-name`, so a proxy without it would connect and not be listed or
chosen. The server change `remove-proxy-display-name` (in `server`) stores every
proxy and ignores the header; it is released first. This proxy is released
after that server is live. An older proxy that still sends the header works
against the new server (the header is ignored).

## Specs

There is no main spec that states the tunnel connection headers (fact 4), so
this change modifies none. Its delta is a new capability `tunnel-connection`
with one ADDED requirement for AC-1 and AC-2, which a main spec of the headers
may absorb later.

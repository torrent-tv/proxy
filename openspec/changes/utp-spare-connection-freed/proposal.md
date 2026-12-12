# Proposal: A closed uTP socket frees the spare connection it allocated

Issue: torrent-tv/meta#477. Research: `meta/research/proxy-native-memory-utp-spare-connection-2026-12-12.md`
(torrent-tv/meta#479). License of the dependency: `@torrent-tv/utp-native` is a fork of
mafintosh/utp-native, MIT.

## Why

On 2026-12-12 at 18:17:48 UTC the kernel killed the proxy in a global OOM; its memory had grown
outside the JS heap for hours while a viewer's page stayed connected and paused. A read-only census
of the live process (meta#477, comment 7658724563) found 176 010 live 4232-byte
`utp_napi_connection_t` structs of `@torrent-tv/utp-native` 2.5.3-ttv.9, growing by about 57 a
second while a torrent was live. Root cause: every `UTP` instance allocates a spare connection
(`index.js:29`, `utp_napi_connection_alloc`: a `calloc`ed struct plus a strong `napi_ref` to its
token), and the context's free path in `binding.cc` frees its send requests and itself but never
`next_connection`. WebTorrent opens one `UTP` per outgoing uTP connection, so every dial leaks one
struct and one reference. A loopback reproduction with no torrent: after 2000 and 20000 sockets
closed, every spare token still pointed at memory (2000/2000, 20000/20000), no connection's own
token did (0), and rss grew by 43.6 MB and 215.4 MB.

## What changes

- `@torrent-tv/utp-native` 2.5.3-ttv.10 (SilentImp/utp-native, branch `ttv-build`): when a context
  is freed, its unused spare connection is freed too: its token is pointed at nothing, its
  reference deleted, its memory freed.
- The proxy's `overrides` entry and `package-lock.json` take 2.5.3-ttv.10.
- `test/no-torrent/` gains a test that opens and closes uTP sockets on 127.0.0.1 through the
  installed `utp-native` and checks that no spare token still points at memory.

## Field signal

The `memory:` line already prints `N anon <2MiB`; with the fix, a paused, connected page with a
live torrent no longer raises it (meta#477 AC-3).

## Out of scope

The other native allocations that grew in the same window (musl size class 63, 31.5% of the net
change between the two census dumps, and size class 19); the encode planner churn (meta#478);
removing the fork (meta#86).

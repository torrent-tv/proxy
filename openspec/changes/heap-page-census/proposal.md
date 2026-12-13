# Proposal: The memory lines tell V8 heap pages, V8's own figures and live handles apart

Issue: torrent-tv/meta#477 (3 h census: comment 7667483305).

## Why

A connected, paused page still grows the proxy's small anonymous mappings by about 76 an hour
(1177 at 03:30 UTC to 1383 at 06:12 UTC on 2026-12-13), with no rise of the torrent thread's uTP
population and no stuck peer (`proxy-census-3h.log`). After the viewer left, the count fell from
1390 to 1251 in the same 19 s in which the main thread's heap went from 123 MiB to 63 MiB
(06:21:04 to 06:21:23 UTC), so most of the growth is freed by a collection of the main isolate.
On the idle proxy 907 of 1173 small writable anonymous mappings are exactly 256 KiB
(`/proc/83/maps`, 06:32 UTC), the page size of V8's heap in a Node build without pointer
compression. The memory line cannot say whether the growth is V8 heap pages, memory V8 or Node
allocated with `malloc`, or native objects held by live handles, so the holder cannot be named.

## What changes

- `services/storage/memory-report.js`: the mapping summary also counts the small anonymous mappings
  whose size is exactly 256 KiB. Both memory lines (the process line and each thread's line) carry
  V8's heap statistics of their isolate and the isolate's live libuv handles by type. All of it is
  read only when a line is written; nothing is called on the objects it counts.
- No behaviour of the proxy changes.

## Field signal

On the Home Assistant host, one paused session: the figure that rises with the small mappings and
falls at the collection after the leave names the holder; that reading chooses the fix.

## Out of scope

The fix; the encode planner loop (meta#478).

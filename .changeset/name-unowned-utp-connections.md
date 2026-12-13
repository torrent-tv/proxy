---
"@torrent-tv/proxy": patch
---

Add an `unowned N: dialled D (connected, ended, for a destroyed peer), accepted A (connected, ended)` clause to the torrent worker's `memory:` line, after the `uTP` clause: it counts the live uTP connections that no peer of any live torrent holds, so the growth can be told apart by how the connection came and what state it is in.

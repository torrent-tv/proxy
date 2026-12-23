---
"@torrent-tv/proxy": patch
---

A film reopened right after the proxy restarts gets the same stream it had before: the proxy now waits for its plan of the file before deciding how the sound is sent, so the player keeps its session instead of starting again.

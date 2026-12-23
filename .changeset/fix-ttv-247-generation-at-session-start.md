---
"@torrent-tv/proxy": patch
---

A viewer who seeked before the film opened, or whose proxy restarted, no longer waits for ever on a playback estimate that never arrives: the proxy now takes the page's current viewing from the start of a session, and its log says when it refuses an estimate request from an older one.

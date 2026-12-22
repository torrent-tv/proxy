---
"@torrent-tv/proxy": patch
---

After a seek, the start-up forecast counts the stream the page stopped for that seek as released when the proxy answered the seek, so the page keeps showing a start time while it waits.

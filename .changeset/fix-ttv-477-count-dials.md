---
"@torrent-tv/proxy": patch
---

A torrent no longer starts more outgoing connections than its connection limit leaves room for, counting the ones still connecting, which stops the memory growth of a long peer queue dialled at once.

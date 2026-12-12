---
"@torrent-tv/proxy": patch
---

A closed uTP socket now frees the spare connection it allocated, so the proxy's native memory no longer grows with every outgoing uTP connection (meta#477).

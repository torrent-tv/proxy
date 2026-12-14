---
"@torrent-tv/proxy": patch
---

The torrent worker stops re-dialling an address that failed a whole retry round until a tracker, DHT or PEX reports it again, so the dial queue no longer grows during a pause.

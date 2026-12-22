---
"@torrent-tv/proxy": patch
---

The proxy keeps one reading of the machine's load whether or not an encoder is running, so the start-up forecast no longer loses its processor input for a few seconds after a seek, and the proxy now logs once when that input becomes unknown or known again.

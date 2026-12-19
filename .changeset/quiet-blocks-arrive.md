---
"@torrent-tv/proxy": patch
---

Tail repeat counts a block as received only when it has the complete expected
length, including the short last block. The download forecast uses the same check.

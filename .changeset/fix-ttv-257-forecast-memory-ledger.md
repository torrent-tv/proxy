---
"@torrent-tv/proxy": patch
---

The start forecast reads encoder-input memory from the encoder inputs themselves, so a run waits for exactly the memory it would be charged and is released when its input is.

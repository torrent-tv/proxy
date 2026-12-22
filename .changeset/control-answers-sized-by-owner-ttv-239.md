---
"@torrent-tv/proxy": patch
---

The playback start forecast no longer says the measurements are unavailable after a seek or a progress read: the proxy sizes its own answers instead of asking the page for them.

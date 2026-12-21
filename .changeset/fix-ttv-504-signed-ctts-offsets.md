---
"@torrent-tv/proxy": patch
---

A QuickTime .mov file whose frames are stored ahead of their display order now plays: the proxy reads the frame display offsets as signed numbers, as ffmpeg does, instead of putting some frames billions of ticks late, and logs a line when it meets such offsets.

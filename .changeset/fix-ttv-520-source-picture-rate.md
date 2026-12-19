---
"@torrent-tv/proxy": patch
---

A Matroska video track of any codec states its picture rate (the MPEG-1/2 sequence header, else `DefaultDuration`), and so does a fragmented MP4 track (its `trex` default), so an MPEG-2 file can be priced and played instead of refused. A re-encode whose decoding cannot be priced is refused naming the missing fact, and the plan and encode-choice log lines say the picture's rate and how decoding was priced.

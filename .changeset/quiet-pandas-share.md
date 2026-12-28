---
"@torrent-tv/proxy": patch
---

Opening a damaged AVI or an unusual WMV file no longer makes the player read far more data at once than the file holds or needs: a damaged AVI index is reported as such, and WMV data is read in small portions.

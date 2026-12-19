---
"@torrent-tv/proxy": patch
---

The proxy keeps the decode cost and each encoder's calibration in its state directory and uses them on the next start of the same version on the same host instead of measuring them again; a new version measures them again.

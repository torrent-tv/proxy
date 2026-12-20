---
"@torrent-tv/proxy": patch
---

A start forecast that has told the viewer to wait is no longer recomputed on every progress request because the proxy's free room for the film moved a little: it is computed again when that room no longer holds what the start has to keep, and then the start is computed again, and refused as before if it does not fit.

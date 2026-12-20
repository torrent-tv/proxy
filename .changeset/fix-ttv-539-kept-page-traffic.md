---
"@torrent-tv/proxy": patch
---

A start forecast that has told the viewer to wait is no longer recomputed on every progress request just because the page posted its own logs or finished a request: the proxy now forecasts from the page's requests that load the film, and keeps its finished forecast until one of those changes.

---
"@torrent-tv/proxy": patch
---

The proxy no longer judges a fresh connection to the server dead when the server's first answer is slower than the time the connection took to open, so a server update no longer makes the proxy open an extra connection and log a false failure; a connection that stays silent for a whole keepalive interval is still replaced.

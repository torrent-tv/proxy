---
"@torrent-tv/proxy": patch
---

A long film no longer freezes the proxy for seconds on each progress request while it checks whether its start forecast still holds, so the health check passes and the proxy is not restarted during the wait; the log now shows the time of that check as marks.

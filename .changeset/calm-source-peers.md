---
"@torrent-tv/proxy": patch
---

When the last peer supplying a video leaves, stop predicting arrivals of missing data from its old speed. Keep the buffered video and resume using measured download service when a supplier returns.

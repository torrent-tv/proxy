---
"@torrent-tv/proxy": minor
---

The proxy now takes its id from its own Ed25519 key, proves it to the server on the tunnel, and no longer registers over HTTP or accepts `--id`.

---
"@torrent-tv/proxy": patch
---

A proxy with a key that replaces a connection to the server that stopped answering keeps the old connection until the replacement has answered a ping, and a viewer cannot make it write a log line for every hint.

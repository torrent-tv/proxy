---
"@torrent-tv/proxy": minor
---

The proxy checks every message from the page and from the server before it uses it, and refuses damaged or foreign ones. A request that fails is now answered with the reason and a normal error status. This version works only together with the server version that sends the same messages.

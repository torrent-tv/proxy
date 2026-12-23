---
"@torrent-tv/proxy": patch
---

The encoder's speed no longer counts the time a run spends starting up as slow encoding, so the start forecast and the learned encoder costs are no longer too pessimistic; the first piece of a run is logged as holding that start, and a sound-only run's first piece gives a speed with the start taken off.

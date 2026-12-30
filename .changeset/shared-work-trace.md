---
"@torrent-tv/proxy": patch
---

Optional playback diagnostics now show which source ranges, download attempts, memory reservations and encoding work picture and sound share. The trace distinguishes selection from demand, projected arrivals from physical traffic, and stored bytes from readable data. It shows which original-input reads actually waited, counts a shared copy-service measurement once, and keeps earlier finite-stretch progress separate from the eventual result.

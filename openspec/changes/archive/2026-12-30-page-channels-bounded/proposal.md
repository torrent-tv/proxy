# Proposal: A page has one open data channel of each name it uses (proxy)

Issue: torrent-tv/meta#574, stage 5, acceptance criterion 5.6 (its wording is in `design.md`). Found by the review of stage 4.

## Why

The proxy takes every data channel a page opens on its connection (`services/transport/webrtc-manager.js:412-426`) and gives each its own queue for the stores of the file
(`services/transport/data-channel-handler.js:1008`), its own watch of the send queue and its own probes. Measured by the coordinator on the code of stage 4: 20 channels
that are not read, with a store of 3 MB, took the process from 22 to 219 MB.

What the viewer gets: another page that opens channels without end cannot take the memory of the proxy that serves their film.

## What changes

- A connection keeps one open channel of each name the page uses: `proxy` and `proxy-fast` on the media connection, `proxy-control` on the control connection. Any other is closed at once.

## Impact

- Code: `services/transport/webrtc-manager.js`. No message changes, so it needs no release of the page.
- `meta/stand/wedge/driver.mjs` opens `proxy-control` on its media connection: that channel is closed. Its change is named in `offers-in-stores`, which it needs anyway.

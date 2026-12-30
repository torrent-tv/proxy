# Proposal: Another file ends what was prepared in the file before (proxy)

Issue: torrent-tv/meta#574, stage 3, acceptance criterion 3.8.

## Why

The proxy prepares three things for a viewer: another soundtrack, another quality step, and its own move to another bitrate limit of the height on the screen. Each is a record on the viewer, and opening another file clears none of them:

- the soundtrack prepared in one film decides the mode of the track with the same number in the next, so a browser can be sent a copy it cannot play;
- the step prepared in one film holds a place on the machine while the viewer watches the next;
- the move begun in one film keeps the proxy from any other such move in the next.

## What changes

1. A seek adopted in another file ends all three.
2. A preparation whose output was still being opened when the file changed is not recorded afterwards.

No message, route or status changes.

## Impact

`services/viewer/{Viewers,choices}.js`, `services/server/ViewerRequests.js`, `services/encode/Renditions.js`, `services/encode/quality/QualityController.js`, `services/server/wire-outputs.js`, `docs/logs.md`, `docs/encode-architecture.md`. No new dependency.

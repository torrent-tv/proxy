# Tasks: A page has one open data channel of each name it uses (proxy)

Issue torrent-tv/meta#574, stage 5. One commit (changeset: proxy `patch`); it builds, runs and passes the repository's full command alone. No test starts a torrent: `rtc` is the fake that
`test/no-torrent/webrtc-control-connection.test.js` injects.

- [x] 1.1 `services/transport/webrtc-manager.js:412-426`: the two lists, the set of a peer, the refusal and its lines (`design.md`, "The rule", "The line"). AC 5.6.
- [x] 1.2 `services/transport/data-channel-handler.js`, `handleChannel`: the third argument, called once in the handler of the channel's close and in `connectionGone`. `bin/cli.js` (`onDataChannel` of
      `createWebRtcManager`) hands it on. AC 5.6.
- [x] 1.3 Documents: `docs/browser-proxy-contract.md`, "Separate WebRTC control connection": the names and the bound; `docs/logs.md`: the two lines.
- [x] 1.4 Archive this change in the same commit.

## Tests that change

- `test/no-torrent/webrtc-control-connection.test.js`: its fake channels state a name of the list of their connection.
- `test/no-torrent/opening-signal-observation.test.js`: the same.

## Acceptance

| AC 5.6 | Check |
|---|---|
| 20 channels on the media connection, every one with the name `proxy`, or 20 names | 19, or all but the two named, are closed; `onDataChannel` is called for the kept ones only |
| `proxy-control` on the media connection, `proxy` on the control connection | closed |
| A name whose channel closed | the next one of that name is taken |
| Lines | one for the first refused, one with `more=18` at the end |
| The channels kept | a request on `proxy-control` is answered after the flood |

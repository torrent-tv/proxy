# Tasks: Chunked request bodies (proxy side)

Execute in order; design.md is normative. Read the code regions listed at
its top first.

## 1. Implementation

- [ ] 1.1 `transport/data-channel-handler.js`: factor the execution tail of
      `handleRequest` so a request without a body and one with an
      assembled body run the SAME function. `node --check`.
- [ ] 1.2 `http.request` with `bodyBytes` + binary inbound frames + per-channel assembly
      with the memory rule of `request-body-room`, size-mismatch check, `http.cancel`, TTL
      (60 s), cleanup on channel close. Unknown-requestId frames ignored.
- [ ] 1.3 Logging: `body=<bytes> bytes` on execution; stale-drop
      line on TTL.

## 2. Verification

- [ ] 2.1 Node loopback test (two node-datachannel PeerConnections in one
      script, like the SDP test): drive an `http.request` + 64 KB frames of a
      ~600 KB body through a real channel into a handler instance wired to
      a stub local server; assert the assembled body bytes match and a
      response comes back. Also: `http.cancel` → no reply, state dropped;
      an announcement the memory rule of `request-body-room` does not take → status 409.
- [ ] 2.2 A request without a body starts at once and is answered as one
      with a body is.
- [ ] 2.3 E2E (after the server-side change lands in preview): local stack
      — preview server + local proxy (`node bin/cli.js --server-url
      ws://localhost:8080`), register the real Poirot `.torrent`
      (C:\Users\AntonNemtsev\Downloads\Пуаро_…​.torrent, ~560 KB base64)
      via the UI; plan returns; `[dc] … body=…` in the proxy log.

## 3. Release

- [ ] 3.1 EXTEND the pending 2.9.35 CHANGELOG entry (do not bump again) and
      the pending addon 0.2.56 entry.
- [ ] 3.2 `npm run patch` in proxy (publishes 2.9.35), push addon bump,
      update the addon in HA; verify `Starting @torrent-tv/proxy v2.9.35`
      in the addon log. Proxy FIRST, then addon, then the server-side
      change releases independently.

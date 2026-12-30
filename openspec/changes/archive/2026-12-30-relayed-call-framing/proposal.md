# Proposal: The proxy states the framing of its own call

Issue: torrent-tv/meta#591, criterion 10. Code anchors are proxy `origin/main` ec161784.

## Why

A relayed request is a new HTTP message: the proxy holds the whole body and owns the local connection. Yet every header the
page states is passed into the call (`services/transport/loopback-forward.js:93-97`), so the page also states the length
and the transfer of a message it does not write. A stated length that disagrees with the body fails the call or leaves it
pending. A pending call has no timeout (`:24`): only the page's cancel or the end of the channel ends it, and the memory
promised for its body is held until then (`data-channel-handler.js:1386-1400`).

The change of the body handling (torrent-tv/meta#588) does not close this: the frames are now compared with `bodyBytes`
(`data-channel-handler.js:1238`), the headers are not.

## What changes

`forwardToLoopback` passes on only the headers that are about the request itself. Headers about a connection or about how a
body is framed and sent are left out; the call states its own.

## What the viewer gets

A request is answered whatever the page states about lengths and connections. The page of today states none of them, so
nothing it does changes.

## Can it be undone

Yes: one commit, one function.

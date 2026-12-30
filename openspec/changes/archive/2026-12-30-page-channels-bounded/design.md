# Design: one open channel of each name

Lines are those of proxy `08a60d55` and server `4d77ce02`.

## Which channels a page opens

`git grep -n createDataChannel -- public` in the server repository finds three calls and no other:

| Channel | Where | Connection |
|---|---|---|
| `proxy` | `public/domain/webrtc-proxy.js:725` | media |
| `proxy-fast` | `public/domain/webrtc-proxy.js:730` | media |
| `proxy-control` | `public/domain/transport/control-connection.js:57` | control |

Each is made once, with its `RTCPeerConnection`; the page never opens one again on the same connection. So the bound is a count read from the page, not a chosen number: two on the
media connection, one on the control connection.

## The rule

`createWebRtcManager` gets two constants, `MEDIA_CHANNELS = ["proxy", "proxy-fast"]` and `CONTROL_CHANNELS = ["proxy-control"]`, and for each peer a set of the names that are open.
In `pc.onDataChannel` (l.412), after the check that the peer is the current one:

1. A name that is not of the connection's list, or one that is in the set, is refused: `channel.close()`, nothing else is made for it, `onDataChannel` is not called. The connection and its
   other channels stay.
2. Otherwise the name enters the set and `onDataChannel` is called as today. `data-channel-handler.js` already sets the one `onClosed` handler of the channel. Whether
   node-datachannel keeps a second one was not read, so none is set here: `data-channel-handler.js` tells the end. `onDataChannel(peerId, channel, onEnded)` gets a third
   argument, which `handleChannel` calls in its existing handler of the close. The name then leaves the set.

The control connection is known today by `connectionId !== null`; `offers-in-stores` replaces that by the offer's `role` and keeps the rule.

Closing the channel and not the connection is what the same callback does today for a channel of a wrong name on the control connection (l.413-416).

## The line

`[webrtc] Session <id8>: channel refused name=<name> reason=name|open`, a warning, `<name>` through `logText` of the contract, written for the first refused one of a connection. The rest are
counted, and the end of the connection writes `[webrtc] Session <id8>: channels refused more=<n>` when n is above 0. So a flood writes two lines for each connection.

## Situations

| Situation | What happens |
|---|---|
| A page loses its connection and makes another | another peer, an empty set |
| `proxy-fast` closes alone | its name leaves the set; the page does not open it again |
| A proxy restart, a second tunnel, a hand-over of the server | the peers are not touched |
| A page of another version with a fourth channel | that channel is closed and named in the log; the other three work |

## The wording of the acceptance criterion for the issue

> 5.6. Test: of 20 data channels that a page opens on one connection, the proxy keeps `proxy` and `proxy-fast` on the media connection and `proxy-control` on the control connection, one open
> channel of each name. It closes every other at once, makes no store connection, send queue or probe for it, and writes at most two lines for the connection. The channels kept go on working, and a name
> whose channel has closed can be opened again.

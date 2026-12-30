# Test plan: A page has one open data channel of each name it uses (proxy)

Issue torrent-tv/meta#574, AC 5.6. New tests are marked `todo: "AC 5.6"`.

## 1. Scope and risk

| Files in scope | Tests |
|---|---|
| `services/transport/webrtc-manager.js` | `page-channels.test.js` (peers: `helpers/fake-rtc.js`), `webrtc-control-connection.test.js` |
| `services/transport/data-channel-handler.js` | `page-channels.test.js` |
| `bin/cli.js` | `page-channels.test.js`: read as text (it cannot be started in a check) |

Out of scope: the documents. `webrtc-control-connection.test.js` and `opening-signal-observation.test.js` need no change for this rule: the only
channel they open on a control connection is `proxy-control` or one that is closed already, and they open none twice.

Depth: which channel is kept and which closed is high risk (a wrong refusal stops every film of a page; a missing one is the memory that the change
is about), with every case below. A name that is freed again is high risk. The lines are low risk: the exact text, the level of the first and the
escaping.

## 2. Levels and commands

All in `test/no-torrent/`, with `node --require ./test/no-torrent/support/refuse-torrent.cjs --test <files>`.

| Level | What it shows |
|---|---|
| Unit | the manager: what it keeps, closes, hands on and logs; the handler: that it tells the end of a channel |
| Integration | manager and data-channel handler wired together: no listener and no probe for a refused channel, the kept ones serve |

## 3. Cases

1. 20 channels of one name on a media connection; 20 names; each name of the other connection's list; 20 `proxy-control` on a control connection.
2. Two media connections and one control connection: each counts by itself.
3. A name freed by the end of its channel and taken again, another name still held.
4. The lines: 19 refused and the connection closed by the proxy or failed; a name that is in no list, with a line break and a space; one refused
   (no count); two connections.
5. With the handler: nothing registered on a refused channel and no probe after one probe interval (`PROBE_INTERVAL_MS`); a request and a ping on
   the kept ones; the page closes `proxy-fast` and opens it again.
6. The handler tells the end once: at the channel's close, and when the transport no longer knows the connection (three heartbeats of 5 s).

Not covered: a channel of a peer that is not the current one (unchanged, `webrtc-control-connection.test.js`).

## 4. Rules and exit

Each new test fails before the code exists: the channels that are to be refused are open, no line is written, the handler tells no end. Times are
moved with `t.mock.timers`. Exit: `npm test`.

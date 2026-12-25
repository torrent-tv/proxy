# Tasks: A closed uTP socket frees the spare connection it allocated

Parent: torrent-tv/meta#477. Branch `fix/ttv-477-utp-spare-connection`.

## 1. Code

- [x] 1.1 `@torrent-tv/utp-native` 2.5.3-ttv.10 published from SilentImp/utp-native `ttv-build`.
- [x] 1.2 `package.json` `overrides` and `package-lock.json`: `@torrent-tv/utp-native` 2.5.3-ttv.10.
- [x] 1.3 A changeset for the proxy (`.changeset/`, lower-case file name).

## 2. Test plan

Written by the test writer. Test file: `test/no-torrent/utp-spare-connection.test.js`. The test commit marked it `todo: 'AC-2'`; the commit that takes 2.5.3-ttv.10 removes the mark.

### 2.1 Scope and risk

- In scope: the installed `utp-native` (`index.js` `UTP`, `lib/connection.js`, `binding.cc` context free path), read
  through the `_nextConnection` and `_handle` tokens. Level: integration with the real native module, sockets on
  127.0.0.1 only. A closed uTP socket is high risk for native memory (meta#477); the one fix is covered by every case
  of 2.3.
- Out of scope: the proxy's own code (the fix changes none); the other native allocations of meta#477 "Out of scope"
  and the encode planner churn (meta#478); rss growth (depends on the allocator and the host, so the pointer is
  read instead); accepting a real incoming connection (needs a second peer on the loopback; the free path of an
  *used* spare is the module's earlier behaviour and unchanged).
- Torrent safety: the test imports only `utp-native` and `node:dgram`, constructs no WebTorrent, DHT or tracker, and
  no socket leaves 127.0.0.1; the hook of the agents (`bots/claude-hook.mjs` in `meta`) and `refuse-torrent.cjs` stay in force.

### 2.2 Level and commands

- Integration, one file:
  `node --require ./test/no-torrent/support/refuse-torrent.cjs --test test/no-torrent/utp-spare-connection.test.js`
- Exit: `npm test` (lint plus every `no-torrent` test).
- Needs a built `utp-native`: `npm ci --ignore-scripts` then `sh scripts/install-native.sh .` (what CI and the image do).

### 2.3 Cases

1. Outgoing connections to a closed port (positive, spec scenario 1): 200 sockets (batches of 50, since thousands at
   once fail `bind` with EINVAL), each `UTP.connect(port, "127.0.0.1")` to a port found by binding and closing a dgram
   socket, each connection destroyed, each socket awaited until `close`. Every `_nextConnection` reads `0n`; the
   control, each connection's own `_handle` Buffer taken before closing, reads `0n` after close.
2. A listening socket that accepted nothing (spec scenario 2): `listen(0, "127.0.0.1")`, the token reads non-zero while
   open (so the reading means something), and `0n` after `close`.
- Not covered: a boundary of one socket and of zero sockets (the loop is the module's per-socket free, no count
  threshold); a failing dependency (no input is parsed).

### 2.4 Rules and exit

- Expected failure on 2.5.3-ttv.9: case 1 `200 of 200 spare tokens still point at memory` (control passed), case 2 the
  token reads a non-zero pointer instead of `0n`; run with the command of 2.2.
- No timers or sleeps: each wait is the `close` event; each test has a 60 s `timeout` as a backstop only.

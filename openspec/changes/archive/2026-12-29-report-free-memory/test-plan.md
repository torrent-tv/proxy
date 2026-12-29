# Test plan: the proxy states the largest torrent it takes now

Issue torrent-tv/meta#588, criterion 10. The cases are those of `design.md`, "Tests".

## Scope and risk

In scope: `services/transport/body-room.js` (`test/no-torrent/body-room.test.js`), `bin/cli.js`
(`body-room-wiring.test.js`, source read as text), the metrics of `proxy-state` (`no-disk-figure.test.js`).
Out of scope: `health-collector.js` and the state reporter, which the change leaves as they are.

The risk is a stated number that differs from the decision: tests 1 to 3 cover every measured point, the
half-way values, both ends, the heap and the promises of a body and of values.

## Level and command

Unit and static, `node:test`, free memory and heap set by the test; nothing is started.

`node --require ./test/no-torrent/support/refuse-torrent.cjs --test test/no-torrent/body-room.test.js test/no-torrent/body-room-wiring.test.js test/no-torrent/no-disk-figure.test.js`

## Before the code

Six tests are `todo` `588 AC 10` and fail: four of `body-room.test.js` and the changed one of
`no-disk-figure.test.js` with `room.largest is not a function`, the wiring test because `describeSelf`
does not call `bodyRoom.largest()`. The exit command is `npm test`.

## Not covered

The age of the state (the 5 s reading of the load) and its sending are not changed by this change.

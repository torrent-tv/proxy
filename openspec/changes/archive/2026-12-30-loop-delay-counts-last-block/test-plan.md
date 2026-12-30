# Test plan: the loop delay counts the block just before a reading (AC17 of torrent-tv/meta#588)

## Scope and risk

In scope: `loopDelayMonitor` of `utils/perf.js`, covered by `test/no-torrent/loop-delay-monitor.test.js`.
Out of scope: the two callers (`worker.js`, `HostLoad.js`), which change one call each and keep the
format of their lines; checked on Home Assistant (task 5). Risk: low, a measurement for the log; all
cases of `design.md`, "Tests". Nothing starts a torrent.

## Level and command

Unit, with a clock and a `setInterval` the test moves (`performance.now`, `process.hrtime.bigint`,
`mock.timers`); one check in a real worker thread with real time.

    node --require ./test/no-torrent/support/refuse-torrent.cjs --test test/no-torrent/loop-delay-monitor.test.js

## Contract the tests use

`take()` returns `{ meanMs, p99Ms, maxMs }` or null. Values are compared to one part in 500, the
three significant figures of Node's histograms.

## Cases

A block just before a reading; just after one; exactly the sampling interval; a reading between
two samples; mean, p99 and max, and the emptying; no sample; after `close()`; two monitors; a
message sent before a block, in a worker.

## Expected failures before the code

`take` is not a function. With `take()` as today's `read()` then `reset()`, the reading after a
block is null.

## Exit

`npm test`, as CI runs it.

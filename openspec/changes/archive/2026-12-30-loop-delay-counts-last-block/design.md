# Design: the loop delay counts the block just before a reading

Issue torrent-tv/meta#588. Code references are to commit `d1efc1c6`.

## Cause

`loopDelayMonitor` (`utils/perf.js`) wraps `monitorEventLoopDelay` of Node. That histogram
gets a sample only when its own 20 ms timer fires. Two kinds of block are lost:

1. **A block just before a reading.** A message, a finished file read or an earlier due timer
   that waited during the block is served before the histogram's timer. The reader reads,
   then `reset()` empties the histogram and forgets when the last sample was taken, so the
   block is in neither window.
2. **A block just after a reading.** After `reset()` the first firing of the timer only notes
   the time and records nothing.

Both readers have it: the torrent thread reads on a message (`worker.js:492`), and the main
thread reads after awaiting file reads, in a pass begun by a timer
(`HostLoad.js:724`, `#sayMachine`).

## Measurements

Plain Node 24.23.0 on this Mac, 2026-12-30: a block of 100 ms, 40 times for each case; lost
means that neither the reading at the block nor the next one has a `max` of 100 ms.

| Reader | Today | Reading put off by `setTimeout(0)` | This design |
| --- | --- | --- | --- |
| On a message sent before the block | 40 lost | 0 | 0 |
| On a timer due during the block | 23 | 0 | 0 |
| On a file read that ended during a block in another read's callback | 23 | 15 | 0 |
| On a file read, the block begun by `setImmediate` | 0 | 0 | 0 |
| The block begins right after a reading | 40 | 40 | 0 |

Processor time of an otherwise idle thread over 5 s: 0.1 ms without a monitor, 5.9 ms today,
11.9 ms with this design: 0.24% of one core instead of 0.12%.

## The change

`utils/perf.js`, `loopDelayMonitor()`:

- An unreferenced `setInterval` of `LOOP_SAMPLE_INTERVAL_MS` records the time since the last
  sample in a `createHistogram()` of `node:perf_hooks` and notes the time. The first sample
  counts from the opening of the monitor.
- `take()` replaces `read()` and `reset()`. When the time since the last sample is at least
  the sampling interval, it records it first: that is a block whose timer has not fired yet.
  A shorter time is left to the next window, whose first sample then includes it. It returns
  `{ meanMs, p99Ms, maxMs }`, or null without a sample, and empties the histogram. It is
  synchronous, so no sample falls between the reading and the emptying.
- `close()` stops the interval.

A sample is, as today, the whole time between two samples, the interval of 20 ms included.
Node's own histogram is not kept because its last sample time cannot be read and `reset()`
forgets it; the comment in the code says so.

Callers: `services/torrent/worker/worker.js` (`TORRENT_TOTALS`) and `#sayMachine` of
`services/encode/quality/HostLoad.js` call `take()` once.

## Alternatives

- **Putting the reading off by a timer turn.** Loses the block after a reading, and 15 of 40
  of one case before it.
- **Two overlapping histograms of Node.** Each still loses its first interval, so windows would
  have to overlap and a block could be in both.

## Tests

`test/no-torrent/loop-delay-monitor.test.js`; nothing starts a torrent. Its present test
replaces `monitorEventLoopDelay` and calls `read` and `reset`; it is rewritten for `take()`
with a clock and an interval the test moves, and keeps its claim that two monitors do not
share samples.

1. The clock moves by a block and the interval has not fired: `take()` has the block as `max`,
   and the next window does not.
2. The clock moves by a block right after `take()`: the next window has it.
3. A `take()` between two samples: the next sample includes the time before it.
4. No sample: null. After `close()` nothing is recorded.
5. With real time, in a worker: a message sent before a block of the loop is answered by
   `take()` with a `max` of at least the block.

## Docs

`docs/logs.md`, "Proxy severity and loop delay": a block is counted in the window in which it
ends or is read, also when the reading itself waited for it.

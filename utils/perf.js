/** Independent event-loop delay windows, reported in milliseconds. */

import { monitorEventLoopDelay } from "node:perf_hooks";

const NANOSECONDS_PER_MILLISECOND = 1e6;
// Preserve the sampling interval used by the host and the torrent thread.
const LOOP_SAMPLE_INTERVAL_MS = 20;

/** Create and start a measurement window. An empty window reads as null. */
export function loopDelayMonitor() {
  const histogram = monitorEventLoopDelay({ resolution: LOOP_SAMPLE_INTERVAL_MS });
  histogram.enable();
  return {
    read() {
      if (histogram.count === 0) return null;
      return {
        meanMs: histogram.mean / NANOSECONDS_PER_MILLISECOND,
        p99Ms: histogram.percentile(99) / NANOSECONDS_PER_MILLISECOND,
        maxMs: histogram.max / NANOSECONDS_PER_MILLISECOND
      };
    },
    reset() { histogram.reset(); },
    close() { histogram.disable(); }
  };
}

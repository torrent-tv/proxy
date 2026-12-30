/** Independent event-loop delay windows, reported in milliseconds. */

import { createHistogram } from "node:perf_hooks";

const NANOSECONDS_PER_MILLISECOND = 1e6;
// Preserve the sampling interval used by the host and the torrent thread.
const LOOP_SAMPLE_INTERVAL_MS = 20;

/**
 * Create and start a measurement window. A sample is the whole time between two
 * samples, the interval included.
 *
 * Node's `monitorEventLoopDelay` is not used: it samples only when its own
 * timer fires, its last sample time cannot be read and `reset()` forgets it, so
 * a block just before or just after a reading was in no window
 * (torrent-tv/meta#588).
 */
export function loopDelayMonitor() {
  const histogram = createHistogram();
  let lastSample = performance.now();
  const sample = () => {
    const now = performance.now();
    histogram.record(Math.max(1, Math.round((now - lastSample) * NANOSECONDS_PER_MILLISECOND)));
    lastSample = now;
  };
  const timer = setInterval(sample, LOOP_SAMPLE_INTERVAL_MS);
  timer.unref?.();
  return {
    /** The window's delay, or null without a sample; the window is emptied. */
    take() {
      // A block whose timer has not fired yet. A shorter time is left to the
      // next sample.
      if (performance.now() - lastSample >= LOOP_SAMPLE_INTERVAL_MS) sample();
      if (histogram.count === 0) return null;
      const reading = {
        meanMs: histogram.mean / NANOSECONDS_PER_MILLISECOND,
        p99Ms: histogram.percentile(99) / NANOSECONDS_PER_MILLISECOND,
        maxMs: histogram.max / NANOSECONDS_PER_MILLISECOND
      };
      histogram.reset();
      return reading;
    },
    close() { clearInterval(timer); }
  };
}

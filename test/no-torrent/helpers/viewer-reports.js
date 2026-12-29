/**
 * @file What a page says of itself, in the forms of the message contract (torrent-tv/meta#574, AC 3.2): the fact `report` of
 * its store and the event `link.sample`. Every clock reading is on the page's own clock, which starts at `clockEpoch`.
 */

import { performance } from "node:perf_hooks";

/**
 * The fact `report`: a waiting viewer, unless `over` says otherwise.
 *
 * @param {string} seekId - The seek the page is in.
 * @param {number} positionSeconds
 * @param {object} [over] - Fields in place of these or beside them.
 */
export function reportOf(seekId, positionSeconds, over = {}) {
  return { seekId, positionSeconds, playing: false, waiting: true, ...over };
}

/**
 * The page's reading of its buffer, which a report needs for the forecast to take its buffer, services and requests.
 *
 * @param {{ clockEpoch?: number, startedAt?: number, completedAt?: number }} [capture]
 */
export function captureOf({ clockEpoch = performance.timeOrigin, startedAt = clockEpoch + performance.now(), completedAt = startedAt } = {}) {
  return { captureClockEpoch: clockEpoch, captureStartedAtBrowser: startedAt, captureCompletedAtBrowser: completedAt };
}

/**
 * One transfer that carried `mbps`, as `link.sample` says it; the page's median is the same unless `over` says otherwise.
 *
 * @param {number} mbps
 * @param {object} [over]
 */
export function linkSampleOf(mbps, over = {}) {
  const clockEpoch = over.clockEpoch ?? performance.timeOrigin;
  const completedAt = clockEpoch + performance.now();
  return { mbps, medianMbps: mbps, startedAt: completedAt, completedAt, clockEpoch, ...over };
}

/** The largest report of the kept logs, in bytes of its JSON. */
export const LARGEST_REPORT_BYTES = 60_274;

const times = (count, make) => Array.from({ length: count }, (_, index) => make(index));

/**
 * A report with every field the contract has.
 *
 * @param {string} seekId
 * @param {{ samples?: number, ranges?: number, requests?: number }} [lengths] - How many entries each list of that kind has.
 */
export function fullReport(seekId, { samples = 1, ranges = 1, requests = 1 } = {}) {
  const { captureClockEpoch } = captureOf();
  const range = (index) => ({ start: index * 2, end: index * 2 + 1.5 });
  const appended = (index) => ({ bytes: 200, elapsedMs: 40.5, ageMs: 900, fragmentId: `main:0:1:${index}:0`, fragmentSequence: index,
    partIndex: null, fragmentStartSeconds: index * 4, executeMs: 12.5 });
  const loaded = (index) => {
    const { executeMs: _executeMs, ...common } = appended(index);
    return { ...common, parseElapsedMs: 5, bufferingElapsedMs: 6.5, bufferingAgeMs: 900,
      eventAgesMs: { loadStart: 990, loadFirstByte: null, loadEnd: 950, parseStart: 940, parseEnd: 920, bufferingStart: 910, bufferingEnd: 900 } };
  };
  const service = (sampleAt) => {
    const kind = () => ({ bytes: 200, elapsedMs: 40.5, operations: 1, samples: times(samples, sampleAt) });
    return { video: { init: kind(), media: kind() }, audio: { init: kind(), media: kind() } };
  };
  const request = (index) => ({ id: `GET /transcode/output/segment-00000.mp4 #${index + 1}`, path: "/transcode/output/segment-00000.mp4",
    method: "GET", link: "media", attempt: index + 1, releasedAgeMs: 1000.5, receivedBytes: 10 });
  return {
    ...reportOf(seekId, 3.5), ...captureOf(),
    sessionId: "output", onScreen: true, inPictureInPicture: false,
    bufferedAheadSec: 12.5, bufferLimitSeconds: 30,
    bufferedRanges: { video: times(ranges, range), audio: times(ranges, range), media: times(ranges, range),
      timestampOffsets: { video: -0.083, audio: 0 } },
    appendEpoch: "page-one", appendSnapshotAt: captureClockEpoch + 5, appendService: service(appended), fragmentService: service(loaded),
    requestDemand: {
      available: true, snapshotAt: captureClockEpoch + 5, forwardLimitSeconds: 30,
      streams: { video: { state: "FRAG_LOADING", sn: 0, releasedAgeMs: 1000 }, audio: { state: "STOPPED", sn: null, releasedAgeMs: null, stoppedFor: "seek-restatement" } },
      open: times(requests, request),
      closed: times(requests, (index) => ({ ...request(index + requests), closedAgeMs: 10, outcome: "completed" })),
      cut: { open: 0, closed: 26 }
    }
  };
}

/** A full report whose JSON is exactly `bytes` long: more samples, and the names of the last fragments fill the rest. */
export function reportOfBytes(seekId, bytes) {
  const lengthOf = (report) => Buffer.byteLength(JSON.stringify(report));
  let samples = 1;
  while (lengthOf(fullReport(seekId, { samples: samples + 1 })) <= bytes) samples += 1;
  const report = fullReport(seekId, { samples });
  for (const service of [report.fragmentService, report.appendService]) {
    for (const { init, media } of Object.values(service)) {
      for (const sample of [...init.samples, ...media.samples]) {
        const missing = bytes - lengthOf(report);
        sample.fragmentId = sample.fragmentId.padEnd(Math.min(128, sample.fragmentId.length + missing), "0");
      }
    }
  }
  if (lengthOf(report) !== bytes) throw new Error(`the fixture made a report of ${lengthOf(report)} bytes`);
  return report;
}

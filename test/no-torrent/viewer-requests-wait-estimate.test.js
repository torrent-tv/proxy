import assert from "node:assert/strict";
import test from "node:test";

import { logger } from "../../utils/logger.js";
import { ViewerRequests } from "../../services/server/ViewerRequests.js";
import { ViewerPlaybackState } from "../../services/viewer/ViewerPlaybackState.js";
import { Viewer } from "../../services/viewer/Viewer.js";
import { Viewers } from "../../services/viewer/Viewers.js";
import { linkSampleOf } from "./helpers/viewer-reports.js";
import { adoptSeek, SEEK_A, SEEK_B, withSeek } from "./helpers/viewer-seeks.js";

test("partial source and start-gate facts do not become a first-frame ETA", () => {
  const lines = [];
  const observations = [];
  const originalInfo = logger.info;
  logger.info = message => lines.push(message);
  const viewer = withSeek({ linkReading: () => ({ linkMbps: 32 }) }, SEEK_A);
  const requests = new ViewerRequests({
    viewers: { get: () => viewer },
    viewerPlaybackState: new ViewerPlaybackState(),
    observeWait: (...values) => observations.push(values)
  });
  try {
    const early = requests.noteWaitFileSnapshot({ consumerId: "viewer",
      sourceKey: "torrent:hash", fileIndex: 4, fileName: "Film.mkv", fileLength: 4_000_000, viewerToken: viewer });
    const current = requests.noteWaitSourceSnapshot({ consumerId: "viewer",
      sourceKey: "torrent:hash", fileIndex: 4, fileName: "Film.mkv",
      stats: { fileLength: 4_000_000, downloadSpeed: 1_200_000, headerBytes: 600,
        headerDownloadedBytes: 100, connectedPeers: 8, fileAvailable: false }, viewerToken: viewer,
      processing: { firstRequiredSegmentsSeconds: 0, startGateSeconds: 43_200 } });

    assert.equal(early, undefined);
    assert.equal(current, undefined);
    assert.deepEqual(lines, [], "partial facts do not emit a numerical forecast");
    assert.deepEqual(observations, [], "partial facts do not emit a forecast event");
  } finally {
    logger.info = originalInfo;
  }
});

test("first-frame outcomes remain evaluation observations, not forecast inputs", (t) => {
  const noted = [];
  const clock = { now: 1_800_000_000_000 };
  t.mock.method(Date, "now", () => clock.now);
  const viewer = withSeek(new Viewer("viewer", clock.now), SEEK_A);
  const requests = new ViewerRequests({
    viewers: { get: () => viewer },
    viewerPlaybackState: new ViewerPlaybackState(),
    noteFirstFrame: value => noted.push(value)
  });
  viewer.linkSample(linkSampleOf(50, { medianMbps: 20 }));
  clock.now += 80;
  requests.noteWaitFileSnapshot({ consumerId: "viewer", sourceKey: "torrent:hash",
    fileIndex: 4, fileName: "Film.mkv", fileLength: 4_000_000, viewerToken: viewer });
  viewer.linkSample(linkSampleOf(32));
  clock.now += 30;
  requests.noteWaitSourceSnapshot({ consumerId: "viewer", sourceKey: "torrent:hash",
    fileIndex: 4, fileName: "Film.mkv",
    stats: { downloadSpeed: 100, fileLength: 4_000_000, connectedPeers: 4 }, viewerToken: viewer });

  requests.noteFirstFrameObservation({ consumerId: "viewer", seekId: SEEK_A, waitId: `torrent:hash:4:${SEEK_A}`,
    wait: 4, elapsedMs: 10_000 });

  assert.equal(noted.length, 1);
  assert.equal(noted[0].seconds, 10);
  assert.equal(noted[0].features.downloadSpeed, null,
    "the initial file-list snapshot stays separate from later source measurements");
  assert.equal(noted[0].featureSnapshots.length, 1);
  assert.equal(noted[0].featureSnapshots[0].downloadSpeed, 100);
  assert.deepEqual([noted[0].features.linkMbps, noted[0].features.linkSampleAgeMs], [20, 80],
    "the median of the last sample before the snapshot, and the age of that sample");
  assert.deepEqual([noted[0].featureSnapshots[0].linkMbps, noted[0].featureSnapshots[0].linkSampleAgeMs], [32, 30]);
});

test("a seek starts a new evaluation group before the next source snapshot", () => {
  const noted = [];
  const file = { sourceKey: "source", fileIndex: 2, name: "Film.avi", length: 800 };
  const viewer = new Viewer("viewer", Date.now());
  viewer.source = { sourceKey: "source", selectedFileIndex: 2, visibleFileIndices: [] };
  viewer.outputs.add("session");
  const requests = new ViewerRequests({
    viewers: { get: () => viewer, present: () => viewer, selectsFile: () => viewer },
    viewerPlaybackState: new ViewerPlaybackState(),
    outputs: { get: id => id === "session" ? { id: "session", file } : null, touch() {} },
    planEncodersSoon() {},
    noteFirstFrame: value => noted.push(value)
  });

  assert.deepEqual(adoptSeek({ viewerRequests: requests }, "viewer",
    { id: SEEK_A, positionSeconds: 120, sourceKey: "source", fileIndex: 2 }), { adopted: true });
  assert.equal(requests.noteWaitSourceSnapshot({ consumerId: "viewer",
    sourceKey: "source", fileIndex: 2, fileName: "Film.avi",
    stats: { fileLength: 800, downloadSpeed: 100, fileAvailable: true },
    processing: { firstRequiredSegmentsSeconds: 9 }, viewerToken: viewer }), undefined);
  requests.noteFirstFrameObservation({ consumerId: "viewer", seekId: SEEK_A, waitId: `source:2:${SEEK_A}`,
    wait: 0, elapsedMs: 4_000 });

  assert.equal(noted.length, 1);
  assert.equal(noted[0].seconds, 4);
  assert.equal(noted[0].features.downloadSpeed, null,
    "the initial seek snapshot stays separate from later source measurements");
  assert.equal(noted[0].featureSnapshots[0].downloadSpeed, 100);
});

test("an outcome of another seek cannot enter the current observation group", () => {
  let noted = false;
  const viewer = withSeek({ linkReading: () => ({ linkMbps: 32 }) }, SEEK_B);
  const requests = new ViewerRequests({
    viewers: { get: () => viewer },
    viewerPlaybackState: new ViewerPlaybackState(),
    noteFirstFrame: () => { noted = true; }
  });
  requests.noteWaitSourceSnapshot({ consumerId: "viewer", sourceKey: "source", fileIndex: 0,
    stats: {}, viewerToken: viewer });
  requests.noteFirstFrameObservation({ consumerId: "viewer", seekId: SEEK_A, waitId: `source:0:${SEEK_B}`,
    wait: 0, elapsedMs: 1_000 });
  assert.equal(noted, false);
});

/** A viewer who has read what a source holds and chosen nothing yet, with the snapshots of two of its files. */
function readsFiles({ outputs = { get: () => null, touch() {} } } = {}) {
  const noted = [];
  const viewers = new Viewers();
  const viewer = viewers.selectsSource("viewer", "source");
  const requests = new ViewerRequests({ viewers, viewerPlaybackState: new ViewerPlaybackState(), planEncodersSoon() {},
    outputs, noteFirstFrame: value => noted.push(value) });
  const reads = (fileIndex, linkMbps) => {
    viewer.linkSample(linkSampleOf(linkMbps));
    requests.noteWaitFileSnapshot({ consumerId: "viewer", sourceKey: "source", fileIndex,
      fileName: `Film ${fileIndex}.mkv`, fileLength: 1_000 + fileIndex, viewerToken: viewer });
  };
  const adopts = (id, fileIndex) => adoptSeek({ viewerRequests: requests }, "viewer", { id, sourceKey: "source", fileIndex });
  const shows = (id, fileIndex) => requests.noteFirstFrameObservation({ consumerId: "viewer", seekId: id,
    waitId: `source:${fileIndex}:${id}`, wait: 0, elapsedMs: 4_000 });
  return { viewer, noted, reads, adopts, shows };
}

test("what was known of a file before the first seek is in the wait of that seek (AC 3.2)", () => {
  const { noted, reads, adopts, shows } = readsFiles();
  reads(1, 11);
  reads(2, 22);
  adopts(SEEK_A, 2);
  shows(SEEK_A, 2);
  assert.equal(noted.length, 1);
  assert.deepEqual([noted[0].features.fileLength, noted[0].features.linkMbps], [1_002, 22]);
});

test("what was known of the files not chosen goes with the first seek (AC 3.2)", () => {
  const { noted, reads, adopts, shows } = readsFiles();
  reads(1, 11);
  reads(2, 22);
  adopts(SEEK_A, 2);
  adopts(SEEK_B, 1);
  shows(SEEK_B, 1);
  assert.ok(noted.every(({ features }) => features.linkMbps !== 11), "the link of before the first seek is not the link of this one");
});

test("only the first seek in a file takes over what was known before it: a later one has no part of the wait before (AC 3.2)", () => {
  const { noted, reads, adopts, shows } = readsFiles();
  reads(2, 22);
  adopts(SEEK_A, 2);
  adopts(SEEK_B, 2);
  shows(SEEK_B, 2);
  assert.deepEqual(noted, []);
  shows(SEEK_A, 2);
  assert.equal(noted.length, 1);
});

test("a viewer who has an output already keeps what was known of the file before the first seek, and an id used again is another wait (AC 3.2)", () => {
  const output = { id: "output", file: { sourceKey: "source", fileIndex: 2, name: "Film 2.mkv", length: 1_002 } };
  const { viewer, noted, reads, adopts, shows } = readsFiles({ outputs: { get: () => output, touch() {} } });
  viewer.outputs.add(output.id);
  reads(2, 22);
  viewer.linkSample(linkSampleOf(50));
  adopts(SEEK_A, 2);
  shows(SEEK_A, 2);
  assert.deepEqual(noted.map(({ features }) => features.linkMbps), [22]);
  adopts(SEEK_B, 2);
  adopts(SEEK_A, 2);
  shows(SEEK_A, 2);
  assert.equal(noted.length, 2, "its first frame has not been seen yet");
});

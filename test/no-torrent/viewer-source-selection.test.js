import assert from "node:assert/strict";
import test from "node:test";
import { Viewers } from "../../services/viewer/Viewers.js";
import { handleApiSourcesPost } from "../../routes/api/sources/post.js";
import { OutputLifecycle } from "../../services/server/OutputLifecycle.js";
import { handleApiPlaybackPlanPost } from "../../routes/api/playback-plan/post.js";
import { reportOf } from "./helpers/viewer-reports.js";
import { SEEK_A, withSeek } from "./helpers/viewer-seeks.js";

test("a report places and pauses the viewer who is on that file without an output, and nobody else (AC 3.2)", () => {
  let changes = 0;
  const viewers = new Viewers({ onChange: () => { changes += 1; } });
  const viewer = withSeek(viewers.selectsFile("person", "source", 2, 100));
  const report = reportOf(SEEK_A, 123, { waiting: false, bufferedAheadSec: 8 });
  const before = changes;
  assert.equal(viewers.reportSource("person", "source", 2, report), true);
  assert.equal(changes, before + 1, "what is prepared for them follows the place");
  assert.equal(viewer.positionSeconds(), 123);
  assert.equal(viewer.waiting, false);
  assert.ok(viewer.pausedAt !== null);
  assert.equal(viewer.bufferedSeconds, 8);
  viewers.selectsFile("person", "source", 3);
  assert.equal(viewers.reportSource("person", "source", 2, report), false, "a file they have left");
  viewer.gone = true;
  assert.equal(viewers.reportSource("person", "source", 3, report), false);
  assert.equal(viewers.reportSource("absent", "source", 3, report), false);
  assert.equal(viewers.get("absent"), null);
  viewer.gone = false;
  viewer.outputs.add("encoded");
  assert.equal(viewers.reportSource("person", "source", 3, report), false);
});

test("one viewer exists from connection presence through source selection and output changes", () => {
  const viewers = new Viewers();
  const viewer = viewers.present("person", 10);
  assert.equal(viewer.outputs.size, 0);
  assert.equal(viewers.selectsSource("person", "source", 20), viewer);
  assert.equal(viewer.source.sourceKey, "source");
  const first = { id: "first" };
  assert.equal(viewers.of(first, "person", 30), viewer);
  viewers.leaves(first, "person");
  assert.equal(viewers.get("person"), viewer);
  viewers.of({ id: "second" }, "person", 40);
  viewers.outputGone("second");
  assert.equal(viewers.get("person"), viewer);
  viewers.hasGone("person");
  assert.equal(viewers.size, 0);
});

test("registration records a source before any media or torrent is read", async () => {
  let changes = 0;
  const viewers = new Viewers({ onChange: () => { changes += 1; } });
  const reply = { send: value => value };
  const register = () => handleApiSourcesPost({ body: { sourceType: "torrent", source: "encoded", consumerId: "person" } }, reply,
    { viewers, sourceRegistry: { upsert: async () => "source" } });
  const result = await register();
  assert.deepEqual(result, { sourceKey: "source", playbackMapVersion: 1 });
  assert.equal(viewers.get("person").source.sourceKey, "source");
  assert.equal(viewers.get("person").outputs.size, 0);
  // After a restart the seek has put the viewer on the source before it is registered.
  viewers.selectsFile("person", "source", 2);
  const before = changes;
  await register();
  assert.equal(changes, before + 1, "told once for each registration, also of the source the viewer is on");
  assert.equal(viewers.get("person").source.selectedFileIndex, 2, "and their file is kept");
});

test("a source registered for a viewer who was on none, or on another, is told once (AC 3.2)", () => {
  let changes = 0;
  const viewers = new Viewers({ onChange: () => { changes += 1; } });
  viewers.present("person");
  for (const sourceKey of ["source", "another"]) {
    changes = 0;
    viewers.sourceRegistered("person", sourceKey);
    assert.equal(changes, 1, sourceKey);
  }
});

test("a source registered for a viewer is theirs, and one registered in its place leaves no file (AC 3.2)", () => {
  const viewers = new Viewers();
  viewers.sourceRegistered("person", "source");
  assert.equal(viewers.get("person").isPresent(), true);
  viewers.selectsFile("person", "source", 2);
  viewers.sourceRegistered("person", "another");
  assert.deepEqual([viewers.get("person").source.sourceKey, viewers.get("person").source.selectedFileIndex], ["another", null]);
});

test("reselecting the same source retains selection while another source clears it", () => {
  const viewers = new Viewers();
  const viewer = viewers.selectsSource("person", "first");
  viewer.source.selectedFileIndex = 2;
  viewers.selectsSource("person", "first");
  assert.equal(viewer.source.selectedFileIndex, 2);
  viewers.selectsSource("person", "second");
  assert.equal(viewer.source.selectedFileIndex, null);
});

test("connection closure forgets a viewer still preparing source metadata", async () => {
  const viewers = new Viewers();
  viewers.selectsSource("person", "source");
  const lifecycle = new OutputLifecycle({ viewers });
  assert.equal(await lifecycle.viewerHasGone("person"), 0);
  assert.equal(viewers.size, 0);
});

test("a request for the plan changes neither file, place nor phase of its viewer, and makes none (AC 3.2)", async () => {
  const viewers = new Viewers();
  const viewer = withSeek(viewers.selectsFile("person", "source", 0));
  viewer.moveTo(600);
  Object.assign(viewer, { playing: true, waiting: false });
  const stands = () => [viewer.source.sourceKey, viewer.source.selectedFileIndex, viewer.position?.seconds, viewer.playing, viewer.waiting, viewer.pausedAt];
  const before = stands();
  const waitEvents = [];
  for (const consumerId of ["person", "nobody"]) {
    await handleApiPlaybackPlanPost({ body: { sourceKey: "source", fileIndex: 7, consumerId, positionSeconds: 300, wantsToPlay: false } },
      { send: value => value }, { viewers, playbackPlanner: { getPlan: async () => ({ mode: "hls" }) },
        observeWait: (sourceKey, event, fields) => waitEvents.push({ sourceKey, event, ...fields }) });
  }
  assert.deepEqual(stands(), before);
  assert.equal(viewers.get("nobody"), null);
  assert.deepEqual(waitEvents.slice(0, 2).map(({ process, phase }) => [process, phase]), [["P3", "begin"], ["P3", "end"]]);
  assert.equal(waitEvents[0].sourceKey, "source");
  assert.ok(waitEvents[1].durationMs >= 0);
  assert.equal(waitEvents[1].outcome, "plan-ready");
});

test("visible files use unique source indices and preserve an explicit selection", () => {
  const viewers = new Viewers();
  const viewer = viewers.selectsFile("person", "source", 7);
  assert.equal(viewers.visibleFiles("person", "source", [7, 2, 7]), viewer);
  assert.deepEqual(viewer.source.visibleFileIndices, [7, 2]);
  assert.equal(viewer.source.selectedFileIndex, 7);
  assert.throws(() => viewers.visibleFiles("person", "source", [-1]), /source indices/);
});

test("a new episode resets the previous position", () => {
  const viewers = new Viewers();
  const viewer = viewers.selectsFile("person", "source", 0, 100);
  viewer.moveTo(600, 100);
  viewers.selectsFile("person", "source", 1, 200);
  assert.equal(viewer.positionSeconds(200), 0);
});

/**
 * @file Which output is on a viewer's screen once they have left one (torrent-tv/meta#574, AC 3.5, OpenSpec change
 * `left-step-off-screen`, "The output on a viewer's screen is one they are on"). Plain values; no torrent, no encoder.
 */

import assert from "node:assert/strict";
import test from "node:test";

import { handleApiTranscodeSessionsProgressGet } from "../../routes/api/transcode-sessions/progress/get.js";
import { SourceFile } from "../../services/media/SourceFile.js";
import { activeOutputFor } from "../../services/viewer/active-output.js";
import { noteStepOnScreen, stepOnScreenOf } from "../../services/viewer/choices.js";
import { Viewers } from "../../services/viewer/Viewers.js";
import { managerWithOwnStore } from "./helpers/manager.js";
import { outputOn } from "./helpers/output.js";
import { reportOf } from "./helpers/viewer-reports.js";
import { SEEK_A, withSeek } from "./helpers/viewer-seeks.js";
import { fastifyReply } from "./support/fastify-reply.js";

const VIEWER = "viewer", OTHER = "other-viewer";
const FIRST = "torrent:first", SECOND = "torrent:second";

/** A viewer on the first film's picture and on its step 540, with that step on their screen. */
function onStep540(viewers, { picture, step540 }) {
  viewers.selectsFile(VIEWER, FIRST, 0);
  viewers.of(picture, VIEWER);
  viewers.of(step540, VIEWER);
  noteStepOnScreen(viewers, picture, VIEWER, step540.id);
}

/** The viewer leaves the first film, whose step another viewer keeps alive, and opens a second one. */
function opensSecondFilm(viewers, { picture, step540, second }) {
  onStep540(viewers, { picture, step540 });
  viewers.present(OTHER);
  viewers.of(step540, OTHER);
  viewers.leaves(step540, VIEWER);
  viewers.leaves(picture, VIEWER);
  viewers.selectsFile(VIEWER, SECOND, 0);
  viewers.of(second, VIEWER);
}

test("a second film in the same page: the output on screen is its picture, not the step left in the first (AC 3.5)", () => {
    const viewers = new Viewers();
    const picture = { id: "picture-of-first" }, step540 = { id: "step-540" }, second = { id: "picture-of-second" };
    const outputs = new Map([picture, step540, second].map(output => [output.id, output]));
    opensSecondFilm(viewers, { picture, step540, second });
    assert.equal(activeOutputFor({ base: second, consumerId: VIEWER, outputs, viewers }), second);
  });

test("a second film in the same page: its progress is that film's, not that of the step left in the first (AC 3.5)",
  { timeout: 5000 }, async (t) => {
    const { manager, cleanup } = managerWithOwnStore({ planless: true });
    t.after(async () => {
      await manager.lifecycle.disposeAll();
      cleanup();
    });
    const filmOf = (sourceKey, durationSeconds) =>
      new SourceFile({ sourceKey, fileIndex: 0, name: "video.mkv" }).learn({ durationSeconds });
    const first = filmOf(FIRST, 400), other = filmOf(SECOND, 200);
    const output = (id, file, height = 0) => outputOn(manager, { id, key: `screen-${id}`, file, height });
    const picture = output("1111111122223333", first);
    const step540 = output("2222222233334444", first, 540);
    const second = output("3333333344445555", other);
    opensSecondFilm(manager.viewers, { picture, step540, second });
    // They play, so the progress is answered without a forecast.
    const viewer = withSeek(manager.viewers.get(VIEWER));
    viewer.report(reportOf(SEEK_A, 0, { playing: true, waiting: false }));
    const reply = fastifyReply();
    await handleApiTranscodeSessionsProgressGet({ params: { sessionId: second.id }, query: { consumer: VIEWER } },
      reply, manager);
    assert.equal(reply.status, 200);
    assert.equal(reply.body.totalSeconds, 200, "the second film's length");
  });

test("another output is left: the step stays on screen (AC 3.5)", () => {
  const viewers = new Viewers();
  const picture = { id: "picture" }, step540 = { id: "step-540" };
  onStep540(viewers, { picture, step540 });
  viewers.leaves(picture, VIEWER);
  assert.equal(stepOnScreenOf(viewers, step540, VIEWER), step540.id);
});

test("a move from step 540 to step 720, and 540 is left: step 720 is on screen (AC 3.5)", () => {
  const viewers = new Viewers();
  const picture = { id: "picture" }, step540 = { id: "step-540" }, step720 = { id: "step-720" };
  const outputs = new Map([picture, step540, step720].map(output => [output.id, output]));
  onStep540(viewers, { picture, step540 });
  viewers.of(step720, VIEWER);
  noteStepOnScreen(viewers, picture, VIEWER, step720.id);
  viewers.leaves(step540, VIEWER);
  assert.equal(activeOutputFor({ base: picture, consumerId: VIEWER, outputs, viewers }), step720);
});

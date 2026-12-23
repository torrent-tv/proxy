/**
 * @file What a viewer's own assignment to an output must do.
 *
 * The property under all of it: one viewer's link, seek or choice never moves
 * another viewer's output. That is roadmap item 97, and the record it replaces
 * — one entry per (file, height) for everybody — could not express it.
 */

import test from "node:test";
import assert from "node:assert/strict";
import { Assignments } from "../../services/viewer/Assignments.js";
import { managerWithOwnStore } from "./helpers/manager.js";
import { outputOn } from "./helpers/output.js";

const WINDOW_MS = 30_000;
const make = () => new Assignments({ acceptWindowMs: WINDOW_MS });

test("the acceptance window is given, not invented", () => {
  assert.throws(() => new Assignments({}), TypeError);
  assert.throws(() => new Assignments({ acceptWindowMs: -1 }), TypeError);
});

test("a choice stands until the rule moves it, and a request never moves it", () => {
  const mine = make();

  mine.choose(720, "out-a");
  mine.give(mine.generation, "picture-a", 720, 4, "out-a");

  assert.equal(mine.chosenFor(720), "out-a");
  mine.give(mine.generation, "picture-a", 720, 5, "out-b");
  assert.equal(mine.chosenFor(720), "out-a", "being given something else does not re-choose");
  mine.choose(720, "out-b");
  assert.equal(mine.chosenFor(720), "out-b");
});

test("two viewers do not share an answer", () => {
  const thin = make();
  const thick = make();

  thin.choose(720, "out-540-slow");
  thick.choose(720, "out-720-full");

  assert.equal(thin.chosenFor(720), "out-540-slow");
  assert.equal(thick.chosenFor(720), "out-720-full", "the other viewer's link decided nothing here");
});

test("a repeat of a request is answered by whatever answered it, not decided again", () => {
  const mine = make();
  const first = mine.generation;

  mine.give(first, "picture-a", 720, 9, "out-a");

  assert.equal(mine.givenFor(first, "picture-a", 720, 9), "out-a");
  assert.equal(mine.givenFor(first, "picture-a", 720, 10), "", "a segment nothing answered says so");
  assert.equal(mine.givenFor(first + 1, "picture-a", 720, 9), "", "and a later generation is not the same question");
});

test("a request carries its own generation, so a late one is not read against the current", () => {
  const mine = make();
  const made = mine.generation;

  mine.statedGeneration(1, 1_000);

  assert.equal(mine.generation, 1);
  assert.notEqual(mine.generation, made);
  assert.equal(mine.accepts(made, 1_000 + WINDOW_MS), true, "inside the window it is still answered");
  assert.equal(mine.accepts(made, 1_000 + WINDOW_MS + 1), false, "past it, a new request is not");
  assert.equal(mine.accepts(mine.generation, 1_000 + 10 * WINDOW_MS), true, "the current one never runs out");
});

test("an accepted response keeps its output past its own generation's window", () => {
  const mine = make();
  const made = mine.generation;
  mine.give(made, "picture-a", 720, 3, "out-a");
  const token = mine.accept("out-a");

  mine.statedGeneration(1, 1_000);
  mine.choose(720, "out-b");

  const longAfter = 1_000 + 10 * WINDOW_MS;
  assert.equal(mine.accepts(made, longAfter), false, "no NEW request of that generation is taken");
  assert.ok(
    mine.heldKeys(longAfter).has("out-a"),
    "but the output whose bytes are still going out is held — dropping it is what the second deadline exists to prevent"
  );

  mine.release(token);
  assert.equal(mine.heldKeys(longAfter).has("out-a"), false, "and released once the response is done");
});

test("what was given inside a live generation holds its output, and is forgotten past the window", () => {
  const mine = make();
  const made = mine.generation;
  mine.give(made, "picture-a", 720, 3, "out-a");
  mine.statedGeneration(1, 1_000);

  assert.ok(mine.heldKeys(1_000 + WINDOW_MS).has("out-a"));
  assert.equal(
    mine.heldKeys(1_000 + WINDOW_MS + 1).has("out-a"),
    false,
    "past the window nothing stands on it, so it may be let go"
  );
  assert.equal(
    mine.givenFor(made, "picture-a", 720, 3),
    "",
    "and the generation is pruned rather than kept for the life of the viewing"
  );
});

test("a viewer leaving holds nothing, response in flight included", () => {
  const mine = make();
  mine.choose(720, "out-a");
  mine.accept("out-b");
  mine.give(mine.generation, "picture-a", 720, 1, "out-c");

  mine.clear();

  assert.equal(mine.heldKeys().size, 0);
});

test("the page owns the number, so a lower one does not take the viewer back", () => {
  const mine = make();
  mine.statedGeneration(4, 1_000);

  assert.equal(mine.statedGeneration(2, 2_000), 4, "a reordered or repeated message changes nothing");
  assert.equal(mine.statedGeneration(4, 2_000), 4, "and neither does the one already current");
  assert.equal(mine.generation, 4);
});

test("a request ahead of what the page has announced is still answered", () => {
  const mine = make();

  // The page raises its own number before it sends anything, so a segment
  // request can overtake the seek that announces the new viewing.
  assert.equal(mine.accepts(1), true, "being behind the page means this side has not heard yet");
  assert.equal(mine.accepts(7), true);
});

test("a request that states no generation is answered", () => {
  const mine = make();
  mine.statedGeneration(3, 1_000);

  assert.equal(mine.accepts(Number.NaN, 1_000 + 10 * WINDOW_MS), true);
  assert.equal(mine.accepts(undefined, 1_000 + 10 * WINDOW_MS), true, "a transport with no loader of ours builds no such parameter");
});

// The time the proxy answered a viewer's latest seek, by the generation the page stated with it (torrent-tv/meta#239): a
// stream the page stopped for that seek is released then. The proxy owns that time; it is read only for the viewing the
// viewer is in.
const SESSION_ID = "5555555566667777";
const SEEK_KEY = "seek-answer:fmt=fmp4:grid=uniform:video-only:v=0/copy";

/** A viewer of one output on a manager of its own, with the clock the test moves. */
function viewerOnClock(t) {
  const { manager, cleanup } = managerWithOwnStore({ planless: true });
  const clock = { now: 1_000 };
  t.mock.method(Date, "now", () => clock.now);
  t.after(cleanup);
  const session = outputOn(manager, { id: SESSION_ID, key: SEEK_KEY });
  const viewer = manager.viewers.of(session, "viewer");
  const seek = generation => manager.viewerRequests.requestSeek(SESSION_ID, 10, "viewer", generation);
  return { viewer, clock, seek };
}

test("the proxy keeps the time it answered the latest seek, by the generation the page stated: an earlier generation has none", t => {
  const { viewer, clock, seek } = viewerOnClock(t);
  assert.equal(seek(4), true);
  clock.now = 2_000;
  assert.equal(seek(5), true);
  assert.equal(viewer.assignments.seekAnsweredAt(4), null);
  assert.equal(viewer.assignments.seekAnsweredAt(5), 2_000);
});

test("a second seek of the same generation replaces the time of the first", t => {
  const { viewer, clock, seek } = viewerOnClock(t);
  seek(5);
  clock.now = 4_000;
  seek(5);
  assert.equal(viewer.assignments.seekAnsweredAt(5), 4_000);
});

test("a seek that states no integer generation makes no record and leaves the earlier one", t => {
  const { viewer, clock, seek } = viewerOnClock(t);
  seek(Number.NaN);
  assert.equal(viewer.assignments.seekAnsweredAt(viewer.assignments.generation), null, "a viewer that has not stated one");
  seek(5);
  clock.now = 3_000;
  for (const stated of [Number.NaN, 5.5, undefined]) seek(stated);
  assert.equal(viewer.assignments.seekAnsweredAt(5), 1_000);
});

test("a generation no seek was answered for has no record", t => {
  const { viewer, seek } = viewerOnClock(t);
  seek(5);
  assert.equal(viewer.assignments.seekAnsweredAt(6), null);
});

test("the record is read only for the generation it is of, and only while that is the viewer's current one", t => {
  const { viewer, clock, seek } = viewerOnClock(t);
  seek(5);
  clock.now = 2_000;
  // A seek of a generation the viewer has left, answered after: the record is that seek's, and the viewer is at 5.
  seek(4);
  assert.equal(viewer.assignments.generation, 5);
  assert.equal(viewer.assignments.seekAnsweredAt(4), null, "the generation it is of is not the viewer's current one");
  assert.notEqual(viewer.assignments.seekAnsweredAt(5), 2_000, "the current generation is not given the time of another generation's seek");
});

test("a seek of an older generation, answered later, leaves the record of the current generation as it is", t => {
  const { viewer, clock, seek } = viewerOnClock(t);
  clock.now = 2_000;
  seek(5);
  clock.now = 3_000;
  seek(4);
  assert.equal(viewer.assignments.seekAnsweredAt(5), 2_000);
});

test("a generation that no seek stated has no seek answer: a request ahead of the viewer does not state it", t => {
  const { viewer, clock, seek } = viewerOnClock(t);
  seek(2);
  clock.now = 3_000;
  assert.equal(viewer.assignments.accepts(3, clock.now), true, "a request of a generation ahead is accepted, as before");
  assert.equal(viewer.assignments.seekAnsweredAt(3), null);
  assert.equal(viewer.assignments.generation, 2, "accepting it does not state it");
  assert.equal(viewer.assignments.seekAnsweredAt(2), 1_000, "and the seek answer of the current generation stays");
});

// A start states the generation the page is in (torrent-tv/meta#247, item 10): the viewer joins its viewing in it.

test("a start raises the held generation to the one it states, and the generation left keeps its window", () => {
  const mine = make();
  mine.joinedIn(3, 1_000);
  assert.equal(mine.generation, 3);
  assert.equal(mine.accepts(0, 1_000 + WINDOW_MS), true, "a request of the generation left is answered inside its window");
  assert.equal(mine.accepts(0, 1_000 + WINDOW_MS + 1), false, "and not after it");
});

test("a start whose generation is below the held one leaves the held one", () => {
  const mine = make();
  mine.statedGeneration(5, 1_000);
  mine.joinedIn(3, 2_000);
  assert.equal(mine.generation, 5, "a start does not take the viewer back");
  mine.joinedIn(5, 3_000);
  assert.equal(mine.generation, 5);
  assert.equal(mine.seekAnsweredAt(5), 1_000, "the seek's answer stays the seek's");
});

test("a start answers no seek: after a start with no seek there is no seek answer", () => {
  const mine = make();
  mine.joinedIn(3, 1_000);
  assert.equal(mine.seekAnsweredAt(3), null);
  mine.joinedIn(4, 2_000);
  assert.equal(mine.seekAnsweredAt(4), null);
});

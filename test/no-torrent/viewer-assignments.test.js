/**
 * @file What a viewer's own assignment to an output must do.
 *
 * The property under all of it: one viewer's link, seek or choice never moves
 * another viewer's output. That is roadmap item 97, and the record it replaces
 * — one entry per (file, height) for everybody — could not express it.
 *
 * An entry lives with the requests it answered (torrent-tv/meta#574, OpenSpec change `viewer-intents`): a cancellation
 * takes its request away, an adopted seek takes every entry away.
 */

import test from "node:test";
import assert from "node:assert/strict";
import { Assignments } from "../../services/viewer/Assignments.js";
import { Viewers } from "../../services/viewer/Viewers.js";
import { viewerRelationsFor } from "../../services/viewer/choices.js";

const PICTURE = "picture-a";
const make = () => new Assignments();
/** What stands: the outputs held, in no order. */
const held = (assignments) => [...assignments.heldKeys()].sort();

test("a choice stands until the rule moves it, and a request never moves it", () => {
  const mine = make();

  mine.choose(720, "out-a");
  mine.give(PICTURE, 720, 4, "out-a", "r1");

  assert.equal(mine.chosenFor(720), "out-a");
  mine.give(PICTURE, 720, 5, "out-b", "r2");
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

  mine.give(PICTURE, 720, 9, "out-a", "r1");

  assert.equal(mine.givenFor(PICTURE, 720, 9), "out-a");
  assert.equal(mine.givenFor(PICTURE, 720, 10), "", "a segment nothing answered says so");
  assert.equal(mine.givenFor(PICTURE, 480, 9), "", "and so does another height");
  assert.equal(mine.givenFor("picture-b", 720, 9), "", "and another picture");
  assert.deepEqual(mine.givenUnderOtherPicture("picture-b", 720, 9), { pictureKey: PICTURE, outputKey: "out-a" });
  assert.equal(mine.givenUnderOtherPicture(PICTURE, 720, 9), null);
});

test("the highest segment given is of one picture and height, and the init is not one", () => {
  const mine = make();
  mine.give(PICTURE, 720, -1, "out-a", "r0");
  assert.equal(mine.highestGiven(PICTURE, 720), -1);
  mine.give(PICTURE, 720, 9, "out-a", "r1");
  mine.give(PICTURE, 720, 10, "out-a", "r2");
  mine.give(PICTURE, 480, 30, "out-b", "r3");
  mine.give("picture-b", 720, 40, "out-c", "r4");
  assert.equal(mine.highestGiven(PICTURE, 720), 10);
});

// An entry and its requests.

test("a cancellation takes its request away, and the entry with its last request (AC 3.2)", () => {
  const mine = make();
  mine.give(PICTURE, 720, 9, "out-a", "r1");
  mine.give(PICTURE, 720, 9, "out-a", "r2");

  mine.requestCancelled("r1");
  assert.equal(mine.givenFor(PICTURE, 720, 9), "out-a", "the second request still stands on it");
  assert.deepEqual(held(mine), ["out-a"]);
  mine.requestCancelled("r2");
  assert.equal(mine.givenFor(PICTURE, 720, 9), "");
  assert.equal(mine.highestGiven(PICTURE, 720), -1);
  assert.deepEqual(held(mine), []);
});

test("a cancellation of a request that answered nothing here, or is cancelled a second time, takes nothing else away (AC 3.2)", () => {
  const mine = make();
  mine.give(PICTURE, 720, 9, "out-a", "r1");
  mine.give(PICTURE, 720, 9, "out-a", "r2");
  mine.give(PICTURE, 720, 10, "out-a", "r3");
  mine.requestCancelled("never-seen");
  mine.requestCancelled("r1");
  mine.requestCancelled("r1");
  assert.equal(mine.givenFor(PICTURE, 720, 9), "out-a");
  assert.equal(mine.givenFor(PICTURE, 720, 10), "out-a");
});

test("an address answered again by another output stands for the later one, until its requests are cancelled (AC 3.2)", () => {
  const mine = make();
  mine.give(PICTURE, 720, 9, "out-a", "r1");
  mine.give(PICTURE, 720, 9, "out-b", "r2");
  assert.equal(mine.givenFor(PICTURE, 720, 9), "out-b");
  mine.requestCancelled("r1");
  assert.equal(mine.givenFor(PICTURE, 720, 9), "out-b");
  mine.requestCancelled("r2");
  assert.equal(mine.givenFor(PICTURE, 720, 9), "");
});

test("a request without an id makes an entry that no cancellation ends and an adopted seek does (AC 3.2)", () => {
  const mine = make();
  mine.give(PICTURE, 720, 9, "out-a");
  mine.give(PICTURE, 720, 9, "out-a", "r1");
  mine.requestCancelled("r1");
  mine.requestCancelled(undefined);
  assert.equal(mine.givenFor(PICTURE, 720, 9), "out-a");
  mine.forgetGiven();
  assert.equal(mine.givenFor(PICTURE, 720, 9), "");
});

test("an address moved to another output answers with it for the requests it had, and one given to a third output does not move (AC 3.2)", () => {
  const mine = make();
  mine.give(PICTURE, 720, 9, "out-a", "r1");
  mine.moveGiven(PICTURE, 720, 9, "out-b", "out-c");
  assert.equal(mine.givenFor(PICTURE, 720, 9), "out-a");
  mine.moveGiven(PICTURE, 720, 9, "out-a", "out-b");
  assert.equal(mine.givenFor(PICTURE, 720, 9), "out-b");
  mine.moveGiven(PICTURE, 720, 10, "out-a", "out-b");
  assert.equal(mine.givenFor(PICTURE, 720, 10), "", "what was never given is not made");
  mine.requestCancelled("r1");
  assert.equal(mine.givenFor(PICTURE, 720, 9), "");
});

/** A viewer with one address answered `howMany` times, without a cancellation, and the lines of the log. */
function answeredOften(howMany) {
  const lines = [];
  const write = (line) => { lines.push(String(line)); };
  const viewers = new Viewers({ logger: { info: write, warn: write, error: write } });
  const relations = viewerRelationsFor(viewers, { isRequestOpen: () => true });
  const viewer = viewers.present("viewer");
  const answers = (from, to, segment = 9) => {
    for (let n = from; n <= to; n += 1) relations.noteGivenOutput("viewer", PICTURE, 720, segment, "out-a", `r${segment}-${n}`);
  };
  const cancels = (from, to) => { for (let n = from; n <= to; n += 1) viewer.assignments.requestCancelled(`r9-${n}`); };
  answers(1, howMany);
  return { lines, answers, cancels, assignments: viewer.assignments };
}

test("an entry of 64 requests ends with their cancellations (AC 3.2)", () => {
  const { lines, cancels, assignments } = answeredOften(64);
  cancels(1, 63);
  assert.equal(assignments.givenFor(PICTURE, 720, 9), "out-a");
  cancels(64, 64);
  assert.equal(assignments.givenFor(PICTURE, 720, 9), "");
  assert.deepEqual(lines, []);
});

test("an address answered a 65th time keeps no id and stands until the next adopted seek, and one line for the entry says so (AC 3.2)",
  () => {
    const { lines, answers, cancels, assignments } = answeredOften(64);
    answers(65, 65);
    assert.equal(lines.length, 1, "one line says it");
    assert.match(lines[0], /^\[assignment\] stands until the next seek viewer=viewer address=\S+ requests=64$/);
    answers(66, 67);
    assert.equal(lines.length, 1, "once for the entry");
    cancels(1, 67);
    assert.equal(assignments.givenFor(PICTURE, 720, 9), "out-a", "the entry stays after every cancellation");
    answers(1, 65, 10);
    assert.equal(lines.length, 2, "another entry has its own line");
    assignments.forgetGiven();
    assert.equal(assignments.givenFor(PICTURE, 720, 9), "");
  });

test("an id that an entry of 64 keeps already is not a 65th: the entry still ends with their cancellations (AC 3.2)", () => {
  const { lines, answers, cancels, assignments } = answeredOften(64);
  answers(1, 1);
  assert.deepEqual(lines, []);
  cancels(1, 64);
  assert.equal(assignments.givenFor(PICTURE, 720, 9), "");
});

test("the viewer and the address of that line are written so that they cannot begin a line of their own (AC 3.2)", () => {
  const lines = [];
  const mine = new Assignments({ viewerId: "view\ner", logger: { info: (line) => { lines.push(line); } } });
  for (let n = 1; n <= 65; n += 1) mine.give("pic\nture", 720, 9, "out-a", `r${n}`);
  assert.deepEqual(lines, ["[assignment] stands until the next seek viewer=view\\ner address=pic\\nture#720:9 requests=64"]);
});

// An adopted seek.

test("a seek takes every address given away, and keeps the chosen output and a response being sent (AC 3.2)", () => {
  const mine = make();
  mine.choose(720, "out-a");
  mine.give(PICTURE, 720, 3, "out-b", "r1");
  mine.give(PICTURE, 480, 3, "out-c", "r2");
  const token = mine.accept("out-b");

  mine.forgetGiven();

  assert.equal(mine.givenFor(PICTURE, 720, 3), "");
  assert.equal(mine.givenFor(PICTURE, 480, 3), "");
  assert.equal(mine.highestGiven(PICTURE, 720), -1);
  assert.equal(mine.chosenFor(720), "out-a");
  assert.deepEqual(held(mine), ["out-a", "out-b"], "the bytes of out-b are still going out");
  assert.equal(mine.responseHolds("out-b"), true);

  mine.release(token);
  assert.deepEqual(held(mine), ["out-a"], "and its hold ends with its response");
});

test("a request of before a seek that is cancelled after it takes nothing of the new viewing away (AC 3.2)", () => {
  const mine = make();
  mine.give(PICTURE, 720, 3, "out-a", "r1");
  mine.forgetGiven();
  mine.give(PICTURE, 720, 3, "out-b", "r2");
  mine.requestCancelled("r1");
  assert.equal(mine.givenFor(PICTURE, 720, 3), "out-b");
});

test("a viewer leaving holds nothing, response in flight included", () => {
  const mine = make();
  mine.choose(720, "out-a");
  mine.accept("out-b");
  mine.give(PICTURE, 720, 1, "out-c", "r1");

  mine.clear();

  assert.equal(mine.heldKeys().size, 0);
});

// Whether a request is still open is the transport's to know.

test("a request that is no longer open makes no entry, and one the transport never saw makes one (AC 3.2)", () => {
  const viewers = new Viewers();
  const open = new Set(["r-open"]);
  const asked = [];
  const relations = viewerRelationsFor(viewers, { isRequestOpen: (id) => { asked.push(id); return open.has(id); } });
  const viewer = viewers.present("viewer");
  relations.noteGivenOutput("viewer", PICTURE, 720, 1, "out-a", "r-cancelled");
  relations.noteGivenOutput("viewer", PICTURE, 720, 2, "out-a", "r-open");
  relations.noteGivenOutput("viewer", PICTURE, 720, 3, "out-a", "");
  relations.noteGivenOutput("viewer", PICTURE, 720, 4, "out-a");
  assert.deepEqual([1, 2, 3, 4].map((segment) => viewer.assignments.givenFor(PICTURE, 720, segment)), ["", "out-a", "out-a", "out-a"]);
  assert.deepEqual(asked, ["r-cancelled", "r-open"], "plain HTTP on the host has no id to ask for");
  assert.equal(relations.givenOutputOf("viewer", PICTURE, 720, 2), "out-a");
});

test("one viewer's cancellation and seek leave another's entries as they are (AC 3.2)", () => {
  const viewers = new Viewers();
  const relations = viewerRelationsFor(viewers, { isRequestOpen: () => true });
  const [one, other] = ["one", "other"].map((id) => viewers.present(id));
  // Two pages may give two requests the same id.
  relations.noteGivenOutput("one", PICTURE, 720, 9, "out-a", "r1");
  relations.noteGivenOutput("other", PICTURE, 720, 9, "out-a", "r1");
  one.assignments.requestCancelled("r1");
  one.assignments.forgetGiven();
  assert.equal(relations.givenOutputOf("one", PICTURE, 720, 9), "");
  assert.equal(relations.givenOutputOf("other", PICTURE, 720, 9), "out-a");
  assert.equal(viewers.assignmentsHold({ outputKey: "out-a" }), true, "the output stays while the other's entry does");
  other.assignments.requestCancelled("r1");
  assert.equal(viewers.assignmentsHold({ outputKey: "out-a" }), false);
});

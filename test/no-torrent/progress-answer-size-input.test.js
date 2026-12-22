/**
 * @file The size of the proxy's latest progress answer reaches the start forecast as the next input's
 * `requestDemand.controlAnswerBytes.progress` of the viewer it was written to (torrent-tv/meta#239, AC-39).
 *
 * A waiting viewer on a real manager whose every forecast call is captured (`support/captured-input.js`); the route is
 * asked with a reply that answers as Fastify does, so the body's bytes are the ones written. The source, the encoder and
 * the page's report are plain values: nothing here reaches a torrent.
 */

import assert from "node:assert/strict";
import test from "node:test";
import { capturedScene } from "./support/captured-input.js";

/** Time the stated wait of `answer` and a second more: the kept result is no longer true and the forecast runs again. */
const pastTheWaitOf = answer => (answer.body.playbackReadiness.delaySeconds + 1) * 1000;

test("the size of the progress answer written to a viewer is the next forecast input's controlAnswerBytes.progress, and null before any",
  async t => {
    const { scene, calls } = capturedScene(t);
    const first = await scene.route("viewer");
    assert.equal(first.status, 200);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].requestDemand.controlAnswerBytes?.progress, null, "no progress answer had been written to this viewer");
    scene.advance(pastTheWaitOf(first));
    const second = await scene.route("viewer");
    assert.equal(calls.length, 2, "the stated wait passed: the forecast ran again");
    assert.equal(calls[1].requestDemand.controlAnswerBytes?.progress, first.bytes);
    scene.advance(pastTheWaitOf(second));
    await scene.route("viewer");
    assert.equal(calls.length, 3);
    assert.equal(calls[2].requestDemand.controlAnswerBytes?.progress, second.bytes, "the latest answer's size, not the first's");
  });

test("another viewer's progress answer is not the size read for this viewer: its input says null",
  async t => {
    const { scene, calls } = capturedScene(t);
    scene.manager.viewers.selectsFile("other", "torrent:abc", 0);
    scene.manager.viewers.of(scene.session, "other");
    const first = await scene.route("viewer");
    scene.advance(pastTheWaitOf(first));
    await scene.route("viewer");
    assert.equal(typeof calls.at(-1).requestDemand.controlAnswerBytes?.progress, "number", "the first viewer was answered");
    const before = calls.length;
    await scene.route("other");
    assert.equal(calls.length, before + 1, "the other viewer's request ran the forecast");
    assert.equal(calls.at(-1).requestDemand.controlAnswerBytes?.progress, null, "none was written to the other viewer");
  });

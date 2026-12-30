/**
 * @file The witnesses of the opening trace at the peer of an offer: the offer's
 * id is the link, and `openingTrace` in the offer says that the page observes
 * (torrent-tv/meta#597; torrent-tv/meta#574, AC 5.4, OpenSpec change
 * `offers-in-stores`).
 *
 * The real WebRTC manager with peers that exist only in memory. No native peer,
 * no network, no torrent.
 */

import assert from "node:assert/strict";
import { test } from "node:test";

import { createActualTrace, validateActualTrace } from "../../contract/envelope.js";
import { createWebRtcManager } from "../../services/transport/webrtc-manager.js";
import { fakeRtc } from "./helpers/fake-rtc.js";
import { offerOf } from "./helpers/offers.js";

function setup(t) {
  const { rtc, peers } = fakeRtc();
  /** @type {object[]} */
  const records = [];
  const now = () => 100;
  const manager = createWebRtcManager({
    rtc,
    onAnswer: () => {},
    onDataChannel: () => {},
    openingTrace: { stream: createActualTrace({ producer: "proxy", incarnation: "signal-offer-owner", now, emit: (row) => records.push(row) }), now }
  });
  t.after(() => manager.dispose());
  assert.equal(typeof manager.takeOffer, "function", "the manager takes no offer");
  const witnesses = (phase) => records.filter((row) => row.event === "opening-witness" && row.row === "Signal" && (!phase || row.phase === phase));
  return { manager, peers, witnesses };
}

const observed = (role) => offerOf(role, { openingTrace: true });

test("each observed offer's id links its accepted offer and its one answer, in whatever order the answers come", (t) => {
  const { manager, peers, witnesses } = setup(t);
  const [media, control] = [observed("media"), observed("control")];
  manager.takeOffer(media);
  manager.takeOffer(control);
  assert.deepEqual(witnesses("signal-accept").map((row) => row.link), [media.id, control.id]);
  peers[1].answer("control-answer");
  peers[0].answer("media-answer");
  peers[0].answer("media-answer-again");
  peers[0].candidate("candidate:1 1 UDP 1 192.168.1.2 5000 typ host", "0");
  manager.takeOffer(media);
  assert.deepEqual(witnesses("signal-answer").map((row) => row.link), [control.id, media.id]);
  assert.equal(witnesses("signal-accept").length, 2);
  for (const row of witnesses()) assert.equal(validateActualTrace(row), null);
});

test("an offer without openingTrace, and one whose peer was made before one with it arrived, have no witness", (t) => {
  const { manager, peers, witnesses } = setup(t);
  const plain = offerOf();
  const late = offerOf();
  manager.takeOffer(plain);
  manager.takeOffer(late);
  manager.takeOffer({ ...late, openingTrace: true });
  peers[0].answer("plain-answer");
  peers[1].answer("late-answer");
  // The check can fail: an observed offer beside them has its witnesses.
  const seen = observed("media");
  manager.takeOffer(seen);
  peers[2].answer("seen-answer");
  assert.deepEqual(witnesses().filter((row) => row.phase !== "reject").map((row) => [row.phase, row.link]),
    [["signal-accept", seen.id], ["signal-answer", seen.id]]);
});

test("the late answer of a closed peer writes no witness of an answer", (t) => {
  const { manager, peers, witnesses } = setup(t);
  const offer = observed("media");
  manager.takeOffer(offer);
  manager.closeSession(offer.id);
  peers[0].answer("late");
  assert.deepEqual(witnesses("signal-accept").map((row) => row.link), [offer.id]);
  assert.deepEqual(witnesses("signal-answer"), []);
});

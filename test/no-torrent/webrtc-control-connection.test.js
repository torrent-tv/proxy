import test from "node:test";
import assert from "node:assert/strict";
import { createWebRtcManager } from "../../services/transport/webrtc-manager.js";
import { FakeChannel, fakeRtc } from "./helpers/fake-rtc.js";
import { offerOf, pageCandidate } from "./helpers/offers.js";

// No native peer or network is created. Only the signalling dispatch is real.
function setup(t) {
  const { rtc, peers, open } = fakeRtc();
  const answers = [];
  const channels = [];
  const manager = createWebRtcManager({
    rtc,
    onAnswer: (offerId, answer) => answers.push({ offerId, sdp: answer.description.sdp, candidates: answer.candidates.length }),
    onDataChannel: (peerId, channel) => channels.push({ peerId, channel })
  });
  t.after(() => manager.dispose());
  assert.equal(typeof manager.takeOffer, "function", "the manager takes no offer");
  return { manager, peers, open, answers, channels };
}

test("media and control offers have independent peers, and what each says stays with its offer", t => {
  const { manager, peers, answers, channels } = setup(t);
  const media = offerOf("media", { candidates: [pageCandidate(1)] });
  const control = offerOf("control", { candidates: [pageCandidate(2)] });
  manager.takeOffer(media);
  manager.takeOffer(control);
  assert.equal(peers.length, 2);
  assert.deepEqual(peers.map(peer => peer.added.map(([candidate]) => candidate)),
    [[pageCandidate(1).candidate], [pageCandidate(2).candidate]]);
  peers[1].answer("control-answer");
  peers[0].answer("media-answer");
  peers[1].candidate("local-control", "0");
  assert.deepEqual(answers, [
    { offerId: control.id, sdp: "control-answer", candidates: 0 },
    { offerId: media.id, sdp: "media-answer", candidates: 0 },
    { offerId: control.id, sdp: "control-answer", candidates: 1 }
  ]);
  const channel = new FakeChannel("proxy-control");
  peers[1].channel(channel);
  assert.deepEqual(channels, [{ peerId: control.id, channel }]);
  assert.ok(manager.getTransportSnapshot(media.id));
  assert.ok(manager.getTransportSnapshot(control.id));
});

test("a second control offer closes no peer, and a control peer carries no media channel", t => {
  const { manager, peers, open, channels } = setup(t);
  for (const role of ["control", "media", "control"]) manager.takeOffer(offerOf(role));
  assert.equal(open().length, 3);
  for (const peer of [peers[0], peers[2]]) {
    const channel = new FakeChannel("proxy");
    peer.channel(channel);
    assert.equal(channel.isClosed, true, "a control connection carried a media channel");
  }
  assert.deepEqual(channels, []);
});

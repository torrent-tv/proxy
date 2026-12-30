import assert from "node:assert/strict";
import { test } from "node:test";
import { createActualTrace, validateActualTrace } from "../../contract/envelope.js";
import { createWebRtcManager } from "../../services/transport/webrtc-manager.js";
import { startBench } from "./helpers/tunnel-bench.js";

function setup(t, options = {}) {
  const peers = [];
  const signals = [];
  class Peer {
    constructor() { peers.push(this); this.offers = []; }
    onLocalDescription(callback) { this.answer = description => callback(description, "answer"); }
    onLocalCandidate() {}
    onGatheringStateChange() {}
    onIceStateChange() {}
    onStateChange() {}
    onDataChannel() {}
    setRemoteDescription(sdp, type) { this.offers.push({ sdp, type }); }
    close() { this.closed = true; }
  }
  const manager = createWebRtcManager({ rtc: { PeerConnection: Peer },
    sendSignal: (sessionId, message) => signals.push({ sessionId, ...message }),
    onDataChannel() {}, ...options });
  t.after(() => manager.dispose());
  return { peers, signals, manager };
}

test("reverse native callbacks retain each exact offer nonce and never cross media and control", t => {
  const { peers, signals, manager } = setup(t);
  manager.handleSignal("session-local", { type: "offer", sdp: "media-offer", openingTraceId: "media-nonce" });
  manager.handleSignal("session-local", { type: "offer", sdp: "control-offer", connectionId: "control-1", openingTraceId: "control-nonce" });
  assert.deepEqual(peers.flatMap(peer => peer.offers), [{ sdp: "media-offer", type: "offer" }, { sdp: "control-offer", type: "offer" }]);
  peers[1].answer("control-answer");
  peers[0].answer("media-answer");
  assert.deepEqual(signals.map(({ sdp, connectionId }) => [sdp, connectionId]), [["control-answer", "control-1"], ["media-answer", undefined]]);
  assert.deepEqual(signals.map(signal => signal.openingTraceId), ["control-nonce", "media-nonce"]);
});

test("ambiguous offers, retired peers and malformed optional nonces never certify a native answer", t => {
  const { peers, signals, manager } = setup(t);
  manager.handleSignal("session-one", { type: "offer", sdp: "ambiguous-first", openingTraceId: "first-nonce" });
  manager.handleSignal("session-one", { type: "offer", sdp: "ambiguous-second", openingTraceId: "second-nonce" });
  peers[0].answer("ambiguous-answer");
  manager.handleSignal("session-one", { type: "offer", sdp: "old-control", connectionId: "old", openingTraceId: "old-nonce" });
  manager.handleSignal("session-one", { type: "offer", sdp: "current-control", connectionId: "current", openingTraceId: "current-nonce" });
  peers[1].answer("old-answer");
  peers[2].answer("current-answer");
  manager.handleSignal("session-two", { type: "offer", sdp: "ordinary", openingTraceId: "https://private.invalid/nonce" });
  peers[3].answer("ordinary-answer");

  assert.deepEqual(peers.map(peer => peer.offers.length), [2, 1, 1, 1], "the diagnostic never changes accepted native offers");
  assert.ok(signals.some(signal => signal.sdp === "ordinary-answer"), "malformed diagnostics cannot block routing");
  assert.deepEqual(signals.filter(signal => Object.hasOwn(signal, "openingTraceId")).map(signal => [signal.sdp, signal.openingTraceId]),
    [["current-answer", "current-nonce"]]);
});

test("a closed peer cannot bind its late answer to a fresh peer with the same ordinary session", t => {
  const { peers, signals, manager } = setup(t);
  manager.handleSignal("same-session", { type: "offer", sdp: "old", openingTraceId: "old-nonce" });
  manager.closeSession("same-session");
  manager.handleSignal("same-session", { type: "offer", sdp: "fresh", openingTraceId: "fresh-nonce" });
  peers[0].answer("late-old");
  peers[1].answer("fresh-answer");
  assert.deepEqual(signals.filter(signal => Object.hasOwn(signal, "openingTraceId")).map(signal => [signal.sdp, signal.openingTraceId]),
    [["fresh-answer", "fresh-nonce"]]);
});

test("an invalidated tunnel cannot certify its old native answer on the surviving peer", { timeout: 5000 }, async t => {
  const records = [];
  let tick = 100;
  const now = () => tick;
  const openingTrace = { stream: createActualTrace({ producer: "proxy", incarnation: "signal-tunnel-owner",
    now, emit: row => records.push(row) }), now };
  const oldOffer = Promise.withResolvers();
  const newOffer = Promise.withResolvers();
  let client;
  const { manager, peers } = setup(t, { openingTrace, sendSignal: (...args) => client.sendSignal(...args) });
  const bench = await startBench(t, { stores: true, client: { openingTrace, onCanServeRequest: () => ({ copy: [], transcode: [] }),
    onSignal(...args) {
      manager.handleSignal(...args);
      if (args[1].sdp === "old-offer") oldOffer.resolve();
      if (args[1].sdp === "fresh-offer") newOffer.resolve();
    } } });
  client = bench.client;
  client.connect();
  await bench.connected(1);
  const [old] = bench.accepted;
  const sessionId = "same-live-native";
  const offer = (tunnel, sdp, openingTraceId) => tunnel.socket.send(JSON.stringify({ type: "signal", sessionId,
    signal: { type: "offer", sdp, openingTraceId } }));
  offer(old, "old-offer", "old-tunnel-nonce");
  await oldOffer.promise;
  bench.moving(old);
  await bench.connected(2);
  const current = bench.accepted[1];
  old.socket.close(1000, "moved");
  await bench.waitFor(() => bench.lines.some(line => line.includes("Tunnel handed over")), "the old tunnel to be invalidated");
  assert.equal(peers.length, 1);
  assert.equal(peers[0].closed, undefined, "tunnel handover does not close the native peer");
  tick = 120;
  peers[0].answer("late-old-answer");
  await bench.barrier(current);
  const historical = records.slice();
  tick = 125;
  offer(current, "fresh-offer", "fresh-tunnel-nonce");
  await newOffer.promise;
  assert.equal(peers.length, 1, "the fresh negotiation uses the exact same live native peer");
  tick = 140;
  peers[0].answer("fresh-answer");
  await bench.barrier(current);

  const answers = current.received.filter(message => message.type === "signal").map(message => message.signal);
  assert.deepEqual(answers.map(answer => answer.sdp), ["late-old-answer", "fresh-answer"], "ordinary native routing is unchanged");
  assert.deepEqual(answers.map(answer => answer.openingTraceId), [undefined, "fresh-tunnel-nonce"],
    "an old native answer cannot carry the invalidated nonce, but a fresh answer can");
  const witnesses = rows => rows.filter(row => row.event === "opening-witness" && row.row === "Signal" && row.phase === "signal-answer");
  assert.ok(!witnesses(historical).some(row => row.link === "old-tunnel-nonce"));
  const freshWitnesses = witnesses(records);
  assert.deepEqual(freshWitnesses.map(row => row.link), ["fresh-tunnel-nonce"], "only the live exact answer owns a Signal witness");
  for (const row of freshWitnesses) assert.equal(validateActualTrace(row), null);
});

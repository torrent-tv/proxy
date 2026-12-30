/**
 * @file A connection of a page has one open data channel of each name the page
 * uses (torrent-tv/meta#574, AC 5.6, OpenSpec change `page-channels-bounded`).
 *
 * The real WebRTC manager with peers that exist only in memory
 * (`helpers/fake-rtc.js`), and, where a check is about what is made for a
 * channel, the real data-channel handler wired to it as `bin/cli.js` wires the
 * two. No native peer, no network, no torrent.
 */

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import path from "node:path";
import test from "node:test";

import { createDataChannelHandler } from "../../services/transport/data-channel-handler.js";
import { PROBE_INTERVAL_MS } from "../../services/transport/delivery-probe.js";
import { createWebRtcManager } from "../../services/transport/webrtc-manager.js";
import { eventOf, inLine } from "./helpers/contract-events.js";
import { FakeChannel, fakeRtc } from "./helpers/fake-rtc.js";
import { offerOf } from "./helpers/offers.js";
import { codeOf, sourceOf } from "./helpers/source-text.js";
import { settle } from "./helpers/wait.js";

const AC = {};
const SESSION = "1234abcd-session";
const MEDIA = ["proxy", "proxy-fast"];
const VIEWER = `/viewers/${randomUUID()}`;

/** A manager whose log lines are kept with their level. */
function setup(t, { onDataChannel } = {}) {
  const { rtc, peers } = fakeRtc();
  /** @type {Array<{ level: string, line: string }>} */
  const log = [];
  /** @type {Array<{ peerId: string, channel: FakeChannel, onEnded: (() => void) | undefined }>} */
  const given = [];
  const manager = createWebRtcManager({
    rtc,
    onAnswer: () => {},
    onDataChannel: (peerId, channel, onEnded) => {
      given.push({ peerId, channel, onEnded });
      onDataChannel?.(peerId, channel, onEnded);
    },
    logger: Object.fromEntries(["info", "warn", "error"].map((level) => [level, (line) => { log.push({ level, line }); }]))
  });
  t.after(() => manager.dispose());
  /** The media connection of a page, or its control connection. */
  const connect = (session = SESSION, control = null) => {
    // The offer's id is what names the connection: in its lines, and for whoever closes it.
    manager.takeOffer(offerOf(control ? "control" : "media", { id: control ? `${control}-of-${session}` : session }));
    return peers.at(-1);
  };
  const refusedLines = () => log.map(({ line }) => line).filter((line) => /channels? refused/.test(line));
  return { manager, peers, log, given, connect, refusedLines };
}

/** The page opens a channel of each of these names on a peer. */
function open(peer, names) {
  return names.map((name) => {
    const channel = new FakeChannel(name);
    peer.channel(channel);
    return channel;
  });
}

const kept = (channels) => channels.filter((channel) => !channel.isClosed).map((channel) => channel.label);

test("of 20 channels named proxy on a media connection the first is kept and 19 are closed at once", AC, (t) => {
  const { connect, given } = setup(t);
  const peer = connect();
  const channels = [];
  for (let index = 0; index < 20; index += 1) {
    const [channel] = open(peer, ["proxy"]);
    channels.push(channel);
    assert.equal(channel.isClosed, index > 0, `channel ${index + 1}`);
  }
  assert.deepEqual(given.map((one) => one.channel), [channels[0]]);
  assert.equal(peer.closed, 0, "the connection stays");
});

test("of 20 names a media connection keeps proxy and proxy-fast and closes the other 18", AC, (t) => {
  const { connect, given } = setup(t);
  const peer = connect();
  const names = [...MEDIA, "proxy-control", ...Array.from({ length: 17 }, (_, index) => `other-${index}`)];
  const channels = open(peer, names);
  assert.deepEqual(kept(channels), MEDIA);
  assert.deepEqual(given.map((one) => one.channel.label), MEDIA);
});

test("a control connection keeps one proxy-control and closes proxy, proxy-fast and a second proxy-control", AC, (t) => {
  const { connect, given } = setup(t);
  connect();
  const control = connect(SESSION, "control-1");
  const channels = open(control, ["proxy", "proxy-fast", "proxy-control", "proxy-control"]);
  assert.deepEqual(channels.map((channel) => channel.isClosed), [true, true, false, true]);
  assert.deepEqual(given.map((one) => one.channel), [channels[2]]);
});

test("the names are counted for each connection by itself", AC, (t) => {
  const { connect, given } = setup(t);
  const [one, other, control] = [connect(), connect("5678efab-session"), connect(SESSION, "control-1")];
  assert.deepEqual([one, other].map((peer) => kept(open(peer, ["proxy", "proxy"]))), [["proxy"], ["proxy"]]);
  assert.deepEqual(kept(open(control, ["proxy-control", "proxy-control"])), ["proxy-control"]);
  assert.equal(given.length, 3);
});

test("a name is taken again when its channel has ended, and only that name", AC, (t) => {
  const { connect, given } = setup(t);
  const peer = connect();
  open(peer, MEDIA);
  assert.deepEqual(kept(open(peer, ["proxy-fast"])), []);
  given[1].onEnded();
  assert.deepEqual(kept(open(peer, ["proxy-fast", "proxy-fast", "proxy"])), ["proxy-fast"]);
});

for (const [what, end] of [
  ["the proxy closes the session", ({ manager }) => manager.closeSession(SESSION)],
  ["the connection fails", (_, peer) => peer.state("failed")]
]) {
  test(`19 refused channels write one warning and one count of 18, when ${what}`, AC, (t) => {
    const bench = setup(t);
    const peer = bench.connect();
    open(peer, Array(20).fill("proxy"));
    const first = "[webrtc] Session 1234abcd: channel refused name=proxy reason=open";
    assert.deepEqual(bench.refusedLines(), [first]);
    assert.equal(bench.log.find(({ line }) => line === first).level, "warn");
    end(bench, peer);
    assert.deepEqual(bench.refusedLines(), [first, "[webrtc] Session 1234abcd: channels refused more=18"]);
  });
}

test("a name that is no name of the connection is written with reason=name, escaped onto one line", AC, (t) => {
  const { connect, refusedLines, manager } = setup(t);
  const name = "evil\nname x";
  open(connect(), [name]);
  assert.deepEqual(refusedLines(), [`[webrtc] Session 1234abcd: channel refused name=${inLine(name)} reason=name`]);
  manager.closeSession(SESSION);
  assert.equal(refusedLines().length, 1, "one refused channel leaves nothing to count");
});

test("each connection writes its own first refusal and its own count", AC, (t) => {
  const { connect, refusedLines, manager } = setup(t);
  open(connect(), ["proxy", "proxy", "proxy"]);
  open(connect("5678efab-session"), ["proxy-control", "proxy", "proxy"]);
  manager.closeSession(SESSION);
  manager.closeSession("5678efab-session");
  assert.deepEqual(refusedLines(), [
    "[webrtc] Session 1234abcd: channel refused name=proxy reason=open",
    "[webrtc] Session 5678efab: channel refused name=proxy-control reason=name",
    "[webrtc] Session 1234abcd: channels refused more=1",
    "[webrtc] Session 5678efab: channels refused more=1"
  ]);
});

/** The manager and the handler together, with what the handler told of stores. */
function withHandler(t) {
  const stores = [];
  const handler = createDataChannelHandler({
    proxyPort: 9,
    proxyId: "p1",
    getTransportSnapshot: () => ({ bytesSent: 0, bytesReceived: 0 }),
    onStoreEvent: (connection, event) => { stores.push(event); }
  });
  const bench = setup(t, {
    onDataChannel: (peerId, channel, onEnded) => handler.handleChannel(peerId, channel, onEnded)
  });
  const opened = [];
  t.after(() => { for (const channel of opened) channel.close(); });
  return { ...bench, stores, open: (peer, names) => { const made = open(peer, names); opened.push(...made); return made; } };
}

test("a refused channel gets no listener and no probe, and the kept channels go on working", AC, async (t) => {
  t.mock.timers.enable({ apis: ["setInterval", "setTimeout", "Date"] });
  t.mock.method(globalThis, "fetch", async () => new Response("ok"));
  const bench = withHandler(t);
  const media = bench.open(bench.connect(), [...MEDIA, ...Array(18).fill("proxy")]);
  const control = bench.open(bench.connect(SESSION, "control-1"), Array(20).fill("proxy-control"));
  t.mock.timers.tick(PROBE_INTERVAL_MS);

  const held = [media[0], media[1], control[0]];
  const refused = [...media.slice(2), ...control.slice(1)];
  assert.deepEqual(refused.map((channel) => [channel.message, channel.texts.length]), refused.map(() => [undefined, 0]));
  for (const channel of held) assert.equal(channel.events("link.probe").length, 1, channel.label);

  const request = eventOf("http.request", VIEWER, { method: "GET", path: "/healthz", query: "", headers: {}, bodyBytes: 0 });
  control[0].say(request);
  const ping = eventOf("link.ping", VIEWER);
  media[0].say(ping);
  await settle(5);
  assert.deepEqual(control[0].events("http.response").map((event) => event.causationid), [request.id]);
  assert.deepEqual(media[0].events("link.echo").map((event) => event.causationid), [ping.id]);
});

test("a channel the page closes frees its name, and the next one of that name is served", AC, (t) => {
  const bench = withHandler(t);
  const peer = bench.connect();
  const [, fast] = bench.open(peer, MEDIA);
  assert.deepEqual(kept(bench.open(peer, ["proxy-fast"])), []);
  fast.close();
  const [again] = bench.open(peer, ["proxy-fast"]);
  assert.equal(again.isClosed, false);
  const ping = eventOf("link.ping", VIEWER);
  again.say(ping);
  assert.deepEqual(again.events("link.echo").map((event) => event.causationid), [ping.id]);
});

test("the handler tells the end of a channel once, when the channel closes", AC, (t) => {
  const handler = createDataChannelHandler({ proxyPort: 9, proxyId: "p1", getTransportSnapshot: () => ({ bytesSent: 0, bytesReceived: 0 }) });
  const channel = new FakeChannel("proxy");
  let ends = 0;
  handler.handleChannel(SESSION, channel, () => { ends += 1; });
  assert.equal(ends, 0);
  channel.close();
  assert.equal(ends, 1);
});

test("the handler tells the end of a channel of a connection the transport no longer knows, once", AC, (t) => {
  t.mock.timers.enable({ apis: ["setInterval", "setTimeout", "Date"] });
  const handler = createDataChannelHandler({ proxyPort: 9, proxyId: "p1", getTransportSnapshot: () => null });
  const channel = new FakeChannel("proxy");
  let ends = 0;
  handler.handleChannel(SESSION, channel, () => { ends += 1; });
  // Three heartbeats of 5 s with no transport, moved in the watch's own steps of 1 s.
  for (let second = 0; second < 20; second += 1) t.mock.timers.tick(1_000);
  assert.equal(ends, 1);
  channel.close();
  assert.equal(ends, 1, "told once");
});

const CLI = path.join("bin", "cli.js");

test(`${CLI} hands the handler what ends a channel's name`, AC, () => {
  const HANDED_ON = /onDataChannel\(\s*\w+,\s*\w+,\s*(\w+)\s*\)\s*\{\s*dataChannelHandler\??\.handleChannel\(\s*\w+,\s*\w+,\s*\1\s*\)/;
  assert.ok(HANDED_ON.test(codeOf(sourceOf(CLI))), `onDataChannel of ${CLI} drops its third argument`);
});

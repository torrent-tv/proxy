/**
 * @file The lines that say who is on a connection, who stays and who left hold the id of the page cut and escaped
 * (found by torrent-tv/meta#574; OpenSpec change `viewer-id-in-connection-lines`).
 */

import assert from "node:assert/strict";
import test from "node:test";

import { MAX_MESSAGE_BYTES, sourceOf } from "../../contract/envelope.js";
import { createDataChannelHandler } from "../../services/transport/data-channel-handler.js";
import { roomFor } from "./helpers/body-room.js";
import { eventOf } from "./helpers/contract-events.js";

/** The most characters of an id that a line holds. */
const LOGGED = 64;

/** The id of no request. */
const UNKNOWN = "00000000-0000-4000-8000-000000000000";

const cancelOf = (viewerId) => JSON.stringify(eventOf("http.cancel", sourceOf("viewers", viewerId), {}, { causationid: UNKNOWN }));

/** The longest id that fits a message of the page. */
const LONGEST = "v".repeat(MAX_MESSAGE_BYTES - Buffer.byteLength(cancelOf("")));

/** One viewer on two connections that go one after the other: the lines about them, and the ids told on. */
function comeAndGo(viewerId) {
  const lines = [];
  const present = [];
  const gone = [];
  const write = (line) => { lines.push(line); };
  const handler = createDataChannelHandler({
    proxyPort: 9,
    proxyId: "p1",
    logger: { info: write, warn: write, error: write },
    getTransportSnapshot: () => ({ bytesSent: 0, bytesReceived: 0 }),
    bodyRoom: roomFor(),
    onViewerPresent: (id) => { present.push(id); },
    onViewerGone: (id) => { gone.push(id); }
  });
  const connect = (peerId) => {
    const channel = {
      getLabel: () => "proxy", onError() {}, bufferedAmount: () => 0, sendMessage() {}, sendMessageBinary() {},
      onMessage(callback) { this.message = callback; },
      onClosed(callback) { this.closed = callback; },
      close() { this.closed?.(); this.closed = null; }
    };
    handler.handleChannel(peerId, channel);
    channel.message(cancelOf(viewerId));
    return channel;
  };
  const channels = [connect("aaaaaaaa-1"), connect("bbbbbbbb-2")];
  for (const channel of channels) channel.close();
  return { present, gone, lines: lines.filter((line) => / viewer .*(is on this connection|stays — |left — )/s.test(line)) };
}

const COMMON = "0f8fad5b-d9cb-469f-a165-70867728950e";

for (const [name, viewerId, written, options] of [
  ["the id a page makes is whole", COMMON, COMMON, {}],
  [`an id of ${LOGGED} characters is whole`, "v".repeat(LOGGED), "v".repeat(LOGGED), {}],
  [`an id of ${LOGGED + 1} characters is cut`, `${"v".repeat(LOGGED)}w`, "v".repeat(LOGGED), {}],
  ["the longest id is cut", LONGEST, "v".repeat(LOGGED), {}],
  ["a line break in an id is escaped", "a\nb", "a\\u000ab", {}],
  ["an id with a line break is cut before it is escaped", `a\n${"v".repeat(LOGGED)}`, `a\\u000a${"v".repeat(LOGGED - 2)}`, {}]
]) {
  test(`in the lines of a connection ${name}, and the id told on is as it came`, options, () => {
    const { lines, present, gone } = comeAndGo(viewerId);
    assert.deepEqual(lines.map((line) => line.replace(/( — ).*$/s, "$1").slice(0, 400)), [
      `[dc] Session aaaaaaaa: viewer ${written} is on this connection`,
      `[dc] Session bbbbbbbb: viewer ${written} is on this connection`,
      `[dc] Session aaaaaaaa: viewer ${written} stays — `,
      `[dc] Session bbbbbbbb: viewer ${written} left — `
    ]);
    assert.ok(present.every((id) => id === viewerId) && present.length > 0);
    assert.deepEqual(gone.map((id) => id === viewerId), [true]);
  });
}

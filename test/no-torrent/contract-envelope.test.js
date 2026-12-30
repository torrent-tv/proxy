/**
 * @file How an event is written, checked and refused (torrent-tv/meta#574,
 * AC 2.2, OpenSpec change `message-contract`, spec `message-contract`).
 *
 * Only `contract/envelope.js` and texts; no channel, no socket, no torrent.
 */

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";

import { EVENTS, eventOf, PREFIX, sampleOf, SYNC_TYPES, UUID, wrongFields } from "./helpers/contract-events.js";

const envelope = () => import("../../contract/envelope.js");
const TYPES = Object.keys(EVENTS);
/** The type that is not there yet. */
const VIEWER = `/viewers/${randomUUID()}`;
const MAX_TEXT = 262_144;

/** What `read` says about an event object, read as its own sender's. */
async function readEvent(event, options = {}) {
  const { read } = await envelope();
  return read(JSON.stringify(event), { source: event.source, types: [...TYPES, ...SYNC_TYPES], ...options });
}

/** `type` is what `read` says of the message's type; a text it could not read has none. */
function refused(result, reason, path, type = reason === "size" || reason === "json" ? "" : undefined) {
  assert.equal(result.event, undefined);
  assert.equal(result.legacy, undefined);
  assert.equal(result.reason, reason);
  if (path !== undefined) assert.equal(result.path, path);
  if (type !== undefined) assert.equal(result.type, type);
}

test("the bounds of the contract are the numbers of the design", async () => {
  const { MAX_MESSAGE_BYTES, MAX_FRAMED_EVENT_BYTES, MAX_DROP_LINES } = await envelope();
  assert.deepEqual([MAX_MESSAGE_BYTES, MAX_FRAMED_EVENT_BYTES, MAX_DROP_LINES], [262_144, 4_194_304, 20]);
});

test("a sender's path is its kind and its id, with the id escaped", async () => {
  const { sourceOf } = await envelope();
  assert.equal(sourceOf("viewers", "a/b ?"), "/viewers/a%2Fb%20%3F");
  assert.equal(sourceOf("proxies", "k1-0a"), "/proxies/k1-0a");
  assert.equal(sourceOf("servers", "s"), "/servers/s");
});

test("an event is written with the CloudEvents attributes and only the optional ones that were given", async () => {
  const { write } = await envelope();
  const plain = write("link.ping", VIEWER, {});
  assert.match(plain.id, UUID);
  assert.deepEqual(JSON.parse(plain.text), { specversion: "1.0", id: plain.id, source: VIEWER, type: `${PREFIX}link.ping`, data: {} });

  const causationid = randomUUID();
  const answer = write("link.echo", "/proxies/p", { sentAt: 1 }, { causationid });
  assert.deepEqual(JSON.parse(answer.text), {
    specversion: "1.0", id: answer.id, source: "/proxies/p", type: `${PREFIX}link.echo`, causationid, data: { sentAt: 1 }
  });

  const subject = randomUUID();
  const sync = write("viewer.sync", VIEWER, [null, 1, ""], { subject });
  assert.deepEqual(JSON.parse(sync.text), {
    specversion: "1.0", id: sync.id, source: VIEWER, type: `${PREFIX}viewer.sync`, subject, data: [null, 1, ""]
  });
  assert.equal(new Set([plain.id, answer.id, sync.id]).size, 3, "every event has an id of its own");
});

for (const type of TYPES) {
  test(`${type}: what is written is read with the same id, source, causationid and data`, async () => {
    const { read, write } = await envelope();
    for (const kind of EVENTS[type].from) {
      const sample = sampleOf(type, `/${kind}/${randomUUID()}`);
      const { id, text } = write(type, sample.source, sample.data, { causationid: sample.causationid });
      const { event, reason, path } = read(text, { source: sample.source, types: [type] });
      assert.ok(event, `refused: ${reason} ${path}`);
      assert.equal(event.id, id);
      assert.equal(event.source, sample.source);
      assert.equal(event.type, type);
      assert.equal(event.causationid, sample.causationid);
      assert.equal(event.subject, undefined);
      assert.deepEqual(event.data, sample.data);
    }
  });

  test(`${type}: a field missing, of another type or added is refused as schema with the field's path`, async () => {
    const wrong = wrongFields(type);
    assert.ok(wrong.length >= 3, "the check spoils something");
    for (const { what, path, event } of wrong) {
      const result = await readEvent(event);
      refused(result, "schema", path);
      assert.equal(result.type, type, what);
    }
  });

  test(`${type}: each optional field may be left out`, async () => {
    for (const pointer of EVENTS[type].optional ?? []) {
      const event = sampleOf(type);
      const keys = pointer.slice(1).split("/");
      const last = keys.pop();
      delete keys.reduce((inner, key) => inner[key], event)[last];
      assert.ok((await readEvent(event)).event, `refused without ${pointer}`);
    }
    assert.ok((await readEvent(sampleOf(type))).event);
  });

  test(`${type}: a causationid is ${EVENTS[type].answers ? "required" : "refused"} and a subject is refused`, async () => {
    const other = { ...sampleOf(type), causationid: EVENTS[type].answers ? undefined : randomUUID() };
    refused(await readEvent(other), "schema", "/causationid");
    refused(await readEvent({ ...sampleOf(type), subject: randomUUID() }), "schema", "/subject");
  });
}

for (const type of SYNC_TYPES) {
  test(`${type}: the library's message and its store are read; without a subject or in another shape it is refused`, async () => {
    const subject = randomUUID();
    for (const data of [["q", 3, [[{}], [{}], 1]], [null, 0, null], ["q", 1, ""]]) {
      const { event } = await readEvent(eventOf(type, VIEWER, data, { subject }));
      assert.deepEqual(event?.data, data);
      assert.equal(event.subject, subject);
    }
    refused(await readEvent(eventOf(type, VIEWER, ["q", 1, ""])), "schema", "/subject");
    refused(await readEvent(eventOf(type, VIEWER, ["q", 1, ""], { subject, causationid: randomUUID() })), "schema", "/causationid");
    for (const data of [{}, ["q", 1], ["q", 1, "", 4], [7, 1, ""], ["q", 1.5, ""], ["q", "1", ""]]) {
      refused(await readEvent(eventOf(type, VIEWER, data, { subject })), "schema");
    }
  });
}

test("an attribute missing, wrong or unknown is refused as schema with its path", async () => {
  const cases = [
    ["/specversion", { specversion: undefined }], ["/specversion", { specversion: "1.1" }], ["/specversion", { specversion: 1 }],
    ["/id", { id: undefined }], ["/id", { id: "" }], ["/id", { id: 7 }], ["/id", { id: "ping-1" }], ["/id", { id: randomUUID().toUpperCase().replace(/^./, "A") }],
    ["/time", { time: "2026-12-24T00:00:00Z" }], ["/datacontenttype", { datacontenttype: "application/json" }]
  ];
  for (const [path, over] of cases) {
    refused(await readEvent(eventOf("link.ping", VIEWER, {}, over)), "schema", path, "link.ping");
  }
  // Each group of a UUID is in lower case.
  for (let group = 0; group < 5; group += 1) {
    const id = "0a4c2f4b-0f3b-4f5e-9a53-0a4c2f4be001".split("-").map((part, index) => (index === group ? part.toUpperCase() : part)).join("-");
    refused(await readEvent(eventOf("link.ping", VIEWER, {}, { id })), "schema", "/id");
  }
  for (const causationid of ["", "x", 7, null]) {
    refused(await readEvent(eventOf("link.echo", "/proxies/p", {}, { causationid })), "schema", "/causationid");
  }
});

test("the values at each bound of a field are taken and those beyond are refused", async () => {
  const cases = [
    ["link.probe", "seq", [1, 2 ** 40], [0, -1, 1.5]],
    ["identity.challenge", "nonce", ["x"], [""]],
    ["identity.proof", "publicKey", ["x"], [""]],
    ["identity.proof", "signature", ["x"], [""]],
    ["http.request", "method", ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE"], ["get", "OPTIONS", "CONNECT", ""]],
    ["http.request", "bodyBytes", [0, 1, 32 * 1024 * 1024 + 1], [-1, 0.5]],
    // The handler answers a bad path with a status, so the schema lets it through.
    ["http.request", "path", ["", "/media", "../x"], []],
    ["http.response", "status", [200, 599], [199, 600, 204.5]]
  ];
  for (const [type, field, good, bad] of cases) {
    const withValue = (value) => {
      const event = sampleOf(type);
      event.data[field] = value;
      return readEvent(event);
    };
    for (const value of good) assert.ok((await withValue(value)).event, `${type} ${field}=${value} was refused`);
    for (const value of bad) refused(await withValue(value), "schema", `/data/${field}`);
  }
});

test("a link sample has numbers from 0, its median null before the page has one, and no number that orders it (AC 3.2)", async () => {
  const withValue = (field, value) => {
    const event = sampleOf("link.sample");
    event.data[field] = value;
    return readEvent(event);
  };
  for (const field of Object.keys(EVENTS["link.sample"].data)) {
    for (const value of [0, 0.5, 2 ** 53]) assert.ok((await withValue(field, value)).event, `${field}=${value} was refused`);
    for (const value of [-0.5, true, [1]]) refused(await withValue(field, value), "schema", `/data/${field}`);
  }
  assert.ok((await withValue("medianMbps", null)).event);
  for (const field of ["mbps", "startedAt", "completedAt", "clockEpoch"]) refused(await withValue(field, null), "schema", `/data/${field}`);
  for (const field of ["seq", "revision", "generation"]) refused(await withValue(field, 1), "schema", `/data/${field}`);
});

test("a report takes only the visibilities, counts, times and channels of the design", async () => {
  const withReport = (change) => {
    const event = sampleOf("link.report");
    change(event.data);
    return readEvent(event);
  };
  for (const visibility of ["visible", "hidden", "?"]) {
    assert.ok((await withReport((data) => { data.report.visibility = visibility; })).event, visibility);
  }
  assert.ok((await withReport((data) => {
    Object.assign(data, { seen: {}, seenAt: {} });
    Object.assign(data.report, { transportBytesReceived: null, channels: {}, loopLagMs: 0, handlerMaxMs: 0 });
  })).event, "nothing measured yet");
  const bad = [
    ["/data/report/visibility", (data) => { data.report.visibility = "prerender"; }],
    ["/data/report/pending", (data) => { data.report.pending = -1; }],
    ["/data/report/pending", (data) => { data.report.pending = null; }],
    ["/data/report/loopLagMs", (data) => { data.report.loopLagMs = -0.5; }],
    ["/data/report/loopLagMs", (data) => { data.report.loopLagMs = null; }],
    ["/data/report/handlerMaxMs", (data) => { data.report.handlerMaxMs = -1; }],
    ["/data/report/transportBytesReceived", (data) => { data.report.transportBytesReceived = -1; }],
    ["/data/report/channels/proxy/bytes", (data) => { data.report.channels.proxy.bytes = -1; }],
    ...["proxy", "proxy-fast", "proxy-control"].flatMap((label) => [0, 1.5].map((seen) => [`/data/seen/${label}`, (data) => { data.seen[label] = seen; }]))
  ];
  for (const [path, change] of bad) refused(await withReport(change), "schema", path);
});

test("a number beyond the finite range is no count", async () => {
  const { read } = await envelope();
  const event = sampleOf("link.report");
  const text = JSON.stringify(event).replace('"pending":0', '"pending":1e309');
  assert.equal(JSON.parse(text).data.report.pending, Number.POSITIVE_INFINITY);
  refused(read(text, { source: event.source, types: TYPES }), "schema", "/data/report/pending");
});

test("what is no JSON object is refused as json with an empty path, and read never throws", async () => {
  const { read } = await envelope();
  for (const text of ["", "{", "{\"type\":", "null", "7", "true", "\"link.ping\"", "[]", undefined, null, 7, {}, Buffer.from("{}")]) {
    refused(read(text, { source: VIEWER, types: TYPES, legacy: ["signal"] }), "json", "");
  }
});

test("a type that is unknown, not among the types asked for or without the prefix is refused as type", async () => {
  const ping = eventOf("link.ping", VIEWER);
  const cases = [
    { ...ping, type: `${PREFIX}link.pong` }, { ...ping, type: `${PREFIX}constructor` }, { ...ping, type: `${PREFIX}__proto__` },
    { ...ping, type: PREFIX }, { ...ping, type: "link.ping" }, { ...ping, type: `x.${PREFIX}link.ping` },
    { ...ping, type: `${"x".repeat(PREFIX.length)}link.ping` },
    { ...ping, type: 7 }, { ...ping, type: null }, { ...ping, type: [`${PREFIX}link.ping`] }, { type: "request" }, {}
  ];
  for (const event of cases) refused(await readEvent(event, { source: VIEWER }), "type", "/type", typeof event.type === "string" ? event.type : "");
  refused(await readEvent(ping, { types: ["link.probe"] }), "type", "/type", ping.type);
});

test("another sender, or none, is refused as source", async () => {
  for (const source of [`/viewers/${randomUUID()}`, `${VIEWER}0`, VIEWER.slice(1), "", undefined, 7, null, [VIEWER]]) {
    refused(await readEvent(eventOf("link.ping", source), { source: VIEWER }), "source", "/source", "link.ping");
  }
});

test("of a sender not known yet only the kind is fixed", async () => {
  const id = randomUUID();
  for (const kind of ["/viewers/", "/proxies/", "/servers/"]) {
    for (const other of ["/viewers/", "/proxies/", "/servers/"]) {
      const result = await readEvent(eventOf("link.ping", `${other}${id}`), { source: kind });
      if (other === kind) assert.equal(result.event?.source, `${kind}${id}`);
      else refused(result, "source", "/source");
    }
    refused(await readEvent(eventOf("link.ping", kind), { source: kind }), "source", "/source");
    for (const wrong of [`${kind}a/b`, `${kind}%`, `${kind}%zz`, undefined, 7, null, [kind]]) {
      refused(await readEvent(eventOf("link.ping", wrong), { source: kind }), "source", "/source");
    }
  }
});

test("the first reason that applies is given: size, json, type, source, schema", async () => {
  const { read } = await envelope();
  const options = { source: VIEWER, types: ["link.ping"] };
  refused(read("{".repeat(MAX_TEXT + 1), options), "size", "");
  const wrong = { specversion: "2", id: 7, source: "/proxies/p", type: "x", data: 7 };
  refused(read(JSON.stringify(wrong), options), "type", "/type");
  refused(read(JSON.stringify({ ...wrong, type: `${PREFIX}link.ping` }), options), "source", "/source");
  refused(read(JSON.stringify({ ...wrong, type: `${PREFIX}link.ping`, source: VIEWER }), options), "schema");
});

test("a text of 262144 bytes in UTF-8 is read and one of a byte more is refused, however few its characters", async () => {
  const { read } = await envelope();
  const event = sampleOf("http.request", VIEWER);
  const textOf = (bytes) => {
    event.data.query = "";
    const room = bytes - Buffer.byteLength(JSON.stringify(event));
    event.data.query = "é".repeat(Math.floor(room / 2)) + "a".repeat(room % 2);
    return JSON.stringify(event);
  };
  const fits = textOf(MAX_TEXT);
  assert.equal(Buffer.byteLength(fits), MAX_TEXT);
  assert.ok(read(fits, { source: VIEWER, types: TYPES }).event);
  const over = textOf(MAX_TEXT + 1);
  assert.ok(over.length < MAX_TEXT);
  refused(read(over, { source: VIEWER, types: TYPES }), "size", "");
});

/** An event of a file's store whose text has this many bytes, in fewer characters. */
function longEvent(bytes, over = {}) {
  const textOf = (room) => JSON.stringify(eventOf("material.sync", VIEWER, [null, 3, "é".repeat(Math.floor(room / 2)) + "a".repeat(room % 2)],
    { subject: over.subject ?? randomUUID(), ...over }));
  const text = textOf(bytes - Buffer.byteLength(textOf(0)));
  assert.equal(Buffer.byteLength(text), bytes);
  return text;
}
const FRAMED = { source: VIEWER, types: ["material.sync"], framed: true };

test("the flags of a frame are exported: the last of its id, and the bytes of an event (AC 4.1)", async () => {
  const { FRAME_LAST, FRAME_EVENT } = await envelope();
  assert.deepEqual([FRAME_LAST, FRAME_EVENT], [1, 2]);
});

test("an event of 531313 bytes is refused as size, and read when it was joined from frames (AC 4.1)", async () => {
  const { read } = await envelope();
  const text = longEvent(531_313);
  refused(read(text, { ...FRAMED, framed: undefined }), "size", "");
  refused(read(text, { ...FRAMED, framed: false }), "size", "");
  assert.deepEqual(read(text, FRAMED).event, { ...JSON.parse(text), type: "material.sync" });
});

test("a joined event of 4194304 bytes in UTF-8 is read and one of a byte more is refused, however few its characters (AC 4.1)", async () => {
  const { MAX_FRAMED_EVENT_BYTES, read } = await envelope();
  assert.equal(MAX_FRAMED_EVENT_BYTES, 4_194_304);
  assert.ok(read(longEvent(MAX_FRAMED_EVENT_BYTES), FRAMED).event);
  const over = longEvent(MAX_FRAMED_EVENT_BYTES + 1);
  assert.ok(over.length < MAX_FRAMED_EVENT_BYTES);
  refused(read(over, FRAMED), "size", "");
});

test("a joined event is checked in everything else as one that came whole (AC 4.1)", async () => {
  const { read } = await envelope();
  const long = 300_000;
  refused(read("{".repeat(long), FRAMED), "json", "");
  refused(read(longEvent(long, { type: `${PREFIX}viewing.sync` }), FRAMED), "type", "/type");
  refused(read(longEvent(long, { source: `/viewers/${randomUUID()}` }), FRAMED), "source", "/source");
  refused(read(longEvent(long, { subject: "x" }), FRAMED), "schema", "/subject");
  refused(read(longEvent(long).replace("[null,3,", `["${"q".repeat(18)}",3,`), FRAMED), "id", "/data/0");
});

test("a kind in its old form is returned whole when it is listed, and is a bad type when it is not", async () => {
  const signal = { type: "signal", sessionId: "s", signal: { type: "offer", sdp: "o" } };
  const listed = await readEvent(signal, { source: "/servers/", legacy: ["signal"] });
  assert.deepEqual(listed.legacy, signal);
  assert.equal(listed.event, undefined);
  refused(await readEvent(signal, { source: "/servers/" }), "type", "/type");
  refused(await readEvent(signal, { source: "/servers/", legacy: ["viewer"] }), "type", "/type");
  refused(await readEvent({ ...signal, specversion: "1.0" }, { source: "/servers/", legacy: ["signal"] }), "type", "/type");
  refused(await readEvent({ type: ["signal"] }, { source: "/servers/", legacy: ["signal"] }), "type", "/type");
});

/** A drop log whose lines the check holds. */
async function dropLog(from = "abcdefgh") {
  const { createDropLog } = await envelope();
  const lines = [];
  return { lines, log: createDropLog({ from, warn: (line) => { lines.push(line); } }) };
}

test("a dropped message is one line with its type, reason, path and sender, and - for an empty value", async () => {
  const { lines, log } = await dropLog();
  log.dropped({ reason: "schema", type: "link.report", path: "/data/report/pending" });
  log.dropped({ reason: "json", type: "", path: "" });
  assert.deepEqual(lines, [
    "[contract] dropped type=link.report reason=schema path=/data/report/pending from=abcdefgh",
    "[contract] dropped type=- reason=json path=- from=abcdefgh"
  ]);
});

test("the sender's text is escaped and cut to 64 characters in type and path", async () => {
  const { lines, log } = await dropLog();
  log.dropped({ reason: "type", type: "a\nb c", path: "/é\u2028\u007f~!" });
  log.dropped({ reason: "type", type: "t".repeat(65), path: "/type" });
  log.dropped({ reason: "type", type: "\n".repeat(65), path: "p".repeat(64) });
  assert.deepEqual(lines, [
    "[contract] dropped type=a\\u000ab\\u0020c reason=type path=/\\u00e9\\u2028\\u007f~! from=abcdefgh",
    `[contract] dropped type=${"t".repeat(64)} reason=type path=/type from=abcdefgh`,
    `[contract] dropped type=${"\\u000a".repeat(64)} reason=type path=${"p".repeat(64)} from=abcdefgh`
  ]);
});

test("the text a message brought reaches the line through read, on one line", async () => {
  const { lines, log } = await dropLog();
  log.dropped(await readEvent({ type: "a\nb c" }, { source: VIEWER }));
  assert.deepEqual(lines, ["[contract] dropped type=a\\u000ab\\u0020c reason=type path=/type from=abcdefgh"]);
});

test("a flood writes 20 lines and the count of the rest at the close; without a rest the close writes nothing", async () => {
  const flood = await dropLog("server");
  for (let index = 0; index < 1_000; index += 1) flood.log.dropped({ reason: "type", type: `t${index}`, path: "/type" });
  assert.equal(flood.lines.length, 20);
  assert.ok(flood.lines[19].includes("type=t19 "));
  flood.log.close();
  assert.deepEqual(flood.lines.slice(20), ["[contract] dropped more=980 from=server"]);

  const few = await dropLog();
  for (let index = 0; index < 20; index += 1) few.log.dropped({ reason: "type", type: "t", path: "/type" });
  few.log.close();
  assert.equal(few.lines.length, 20);
});

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { createActualTrace, validateActualTrace } from "../../contract/envelope.js";

const scope = Object.freeze({ page: "page", action: "action", revision: 1, consumer: "viewer", seekId: "seek-a", generation: 0 });
const browser = { producer: "browser", incarnation: scope.page };
const proxy = { producer: "proxy", incarnation: "proxy-a" };
const wire = { request: "request-a", wire: "wire-a", association: "association-a", lane: "lane-a", direction: "down" };
const media = { player: "player-a", selection: "selection-a", stream: "main", item: "movie-a", sn: 0 };
const record = (owner, event, fields) => ({ version: 2, ...owner, sequence: 2, at: 20, event, ...fields });
const edge = (owner, row, kind, phase, fields = {}) =>
  record(owner, "delivery-edge", { scope, row, kind, phase, op: "operation-a", ...fields });

function accepted(row, why) {
  assert.equal(validateActualTrace(row), null, why);
}
function refused(row, why) {
  assert.ok(validateActualTrace(row)?.reason, why);
}

test("accepted allocation, adopted position and actual playlist attempt are different typed observations", () => {
  accepted(edge(proxy, "B1", "output-new", "end", { request: 0, output: "output-a", outcome: "success" }), "accept the real allocated proxy lifetime");
  accepted(edge(proxy, "B4.alloc", "position", "observe", { request: 0, value: 8.25 }), "a restated position is media seconds and not a new POST");
  accepted(edge(browser, "B3", "master-only", "end", { request: 1, item: "master-a", outcome: "success" }), "master-only is separate from ready media");
  accepted(edge(browser, "AudioList", "inventory", "observe", { selection: "selection-a", audioState: "absent", trackCount: 0 }), "a measured empty inventory is not unknown");
  for (const audioState of ["unknown", "muxed", "separate"]) {
    accepted(edge(browser, "AudioList", "inventory", "observe", { selection: "selection-a", audioState,
      ...(audioState === "unknown" ? { reason: "audio-unknown" } : { trackCount: 1 }) }), audioState);
  }
  refused(edge(proxy, "B1", "output-new", "end", { request: 0, outcome: "success" }), "an allocated output must have an owner lifetime");
  refused(edge(proxy, "B4.live", "allocation-seek", "begin", { request: 0 }), "live seek is not a second allocation row");
  refused(edge(proxy, "B3", "playlist-valid", "end", { request: 1, outcome: "success" }), "proxy cannot validate a browser poll");
  refused(edge(browser, "B5", "level-playlist", "end", { request: 2, position: 10, outcome: "success" }), "unknown field or row-specific quantity");
});

test("only a retry arm may contain a deadline and only an actual successor can dispatch", () => {
  const retry = edge(browser, "PlaylistRetry", "retry-timer", "queue", { dueAt: 60, reason: "retry-timer" });
  const timer = { owner: scope.page, op: retry.op, phase: "queue", sequence: retry.sequence };
  accepted(retry, "a queued retry can publish its real timer due time");
  accepted({ ...edge(browser, "PlaylistRetry", "retry-timer", "release", { predecessor: timer }),
    sequence: 3, at: 63 }, "actual wake has its own timestamp and no planned due timestamp");
  accepted({ ...edge(browser, "PlaylistRetry", "retry-dispatch", "dispatch", { request: 2,
    predecessor: { ...timer, phase: "release", sequence: 3 } }), sequence: 4, at: 64 }, "record the new real request");
  refused({ ...retry, phase: "receive" }, "timer due time is not response delivery");
  refused({ ...retry, dueAt: Number.POSITIVE_INFINITY }, "deadline is finite");
  refused({ ...retry, dueAt: -1 }, "deadline is nonnegative");
  refused({ ...retry, predecessor: { ...timer, sequence: 0 } }, "an edge reference starts at sequence 1");
});

test("only scoped, validated operations can name retained init or received body evidence", () => {
  const retained = edge(proxy, "P13.a", "init-retained", "end", {
    request: "r2", output: "sound-a", item: "sound-init", initMode: "proxy-retained", sizeBytes: 23, outcome: "success"
  });
  const opening = edge(proxy, "P13.v", "init-file", "end", {
    request: "r1", output: "picture-a", item: "picture-init", initMode: "opening-file", sizeBytes: 29, outcome: "success"
  });
  const pending = edge(proxy, "P13.v", "init-lookup", "block", {
    request: "r1", output: "picture-a", item: "picture-init", initMode: "pending-unknown", reason: "size-unknown"
  });
  for (const row of [retained, opening, pending, { ...opening, kind: "init-derived", initMode: "first-piece" }]) {
    accepted(row, `admit distinct init alternative ${row.initMode}`);
  }
  refused({ ...retained, producer: "browser", incarnation: scope.page }, "page cannot attest to retained proxy material");
  refused({ ...retained, output: "https://private.invalid/movie" }, "output lifetime cannot leak a URL");
  refused({ ...retained, sizeBytes: -1 }, "negative byte count");
  refused({ ...retained, sizeBytes: 1.5 }, "fractional byte count");
  refused({ ...retained, initMode: "page-retained" }, "retained only on the proxy cannot be renamed to page-held");
  refused({ ...pending, outcome: "success", sizeBytes: 0 }, "missing size cannot be a successful zero-byte init");
  const body = edge(browser, "B7.v", "body-validated", "end", { ...wire, ...media, outcome: "success", sizeBytes: 11 });
  accepted(body, "accepted body belongs to the actual current attempt");
  refused({ ...body, phase: "discard" }, "discard cannot claim success");
  refused({ ...body, phase: "end", outcome: "failed", reason: undefined }, "failed body needs a bounded reason");
  refused({ ...body, status: 200 }, "loader validation is not HTTP response headers");
});

test("raw, attempted, admitted, received and accepted counters are typed by stable owner and representation", () => {
  const counter = record(proxy, "delivery-counter", { scope, ...wire, op: "operation-a", traffic: "media",
    layer: "body-read", mark: "first", counter: "epoch-a", bytes: 0 });
  accepted(counter, "an observed zero boundary differs from an absent counter");
  const large = { ...counter, mark: "last", bytes: Number.MAX_SAFE_INTEGER, totalBytes: Number.MAX_SAFE_INTEGER };
  accepted(large, "last representable exact body count");
  for (const layer of ["application-attempted", "application-admitted"]) {
    accepted({ ...counter, layer, mark: "sample", bytes: 7, backlogBytes: 4 }, layer);
  }
  accepted({ ...counter, ...browser, layer: "body-received", mark: "sample", bytes: 11 }, "arrival before semantic body acceptance");
  accepted({ ...counter, ...browser, layer: "body-accepted", mark: "last", bytes: 11, totalBytes: 11 }, "validated body has an exact total");
  accepted(record(proxy, "delivery-counter", { layer: "native-aggregate", mark: "sample", counter: "native-a",
    bytes: 24, direction: "down", association: "association-a" }), "association-only native aggregate admits no invented request");
  for (const [patch, why] of [
    [{ totalBytes: 1, bytes: 2 }, "cumulative exceeds total"],
    [{ bytes: Number.MAX_SAFE_INTEGER + 1 }, "out of safe integer capacity"],
    [{ backlogBytes: 2 }, "payload-read cannot observe library queue"],
    [{ ...browser }, "page does not own the proxy reader"],
    [{ layer: "body-accepted" }, "proxy cannot claim browser acceptance"],
    [{ lane: undefined }, "attributed body requires the exact lane"],
    [{ scope: undefined }, "attributed body requires immutable scope"],
    [{ request: undefined }, "attributed body requires request"],
    [{ wire: undefined }, "attributed body requires physical wire"],
    [{ layer: "native-aggregate" }, "aggregate cannot be counted as individual body"],
    [{ opaquePayload: "private-bytes" }, "closed privacy allowlist"]
  ]) refused({ ...counter, ...patch }, why);
});

test("only an observed current physical buffer can publish ordered half-open track ranges", () => {
  const snapshot = record(browser, "delivery-range", { scope, op: "append", player: "player-a", buffer: "buffer-a",
    selection: "selection-a", track: "audio-2", trackType: "audio", item: "movie-a", chunk: "part-a", attempt: 0,
    snapshot: "snapshot-a", phase: "ack", ranges: [[0, 1.25], [2, 3]] });
  accepted(snapshot, "accept sampled ranges from the acked buffer");
  accepted({ ...snapshot, ranges: [] }, "an observed empty buffer is valid");
  accepted({ ...snapshot, ranges: Array.from({ length: 32 }, (_, i) => [2 * i, 2 * i + 1]), slice: 0, slices: 4 }, "one full bounded slice");
  for (const [patch, why] of [
    [{ ...proxy }, "proxy cannot certify a browser buffer"],
    [{ selection: undefined }, "no selection lifetime"],
    [{ buffer: undefined }, "no physical buffer lifetime"],
    [{ trackType: "element" }, "element aggregate is not a track buffer"],
    [{ ranges: [[3, 4], [0, 1]] }, "unsorted intervals"],
    [{ ranges: [[0, 1], [0.9, 2]] }, "overlap"],
    [{ ranges: [[0, 0]] }, "empty interval"],
    [{ ranges: [[0, Infinity]] }, "finite half-open endpoints"],
    [{ ranges: Array.from({ length: 33 }, (_, i) => [2 * i, 2 * i + 1]) }, "record cap"],
    [{ slice: 2, slices: 2 }, "out-of-bounds slice"],
    [{ slice: 0 }, "missing declared slice count"]
  ]) refused({ ...snapshot, ...patch }, why);
});

test("a delayed private-free observation keeps local interval marks and late publication separate", () => {
  const longTask = edge(browser, "R6", "long-task", "end", { startedAt: 1.2, endedAt: 9.75, outcome: "success" });
  accepted(longTask, "a late task callback keeps measured times in interval fields");
  refused({ ...longTask, observedAt: 30 }, "cannot backdate a delivery envelope");
  refused({ ...longTask, endedAt: 21 }, "interval cannot extend beyond publication");
  refused({ ...longTask, startedAt: 10 }, "interval cannot be inverted");
  refused({ ...longTask, phase: "start" }, "phase vocabulary is closed");
  refused({ ...longTask, name: "private-extension-name" }, "does not upload task names");
  const big = "x".repeat(128);
  const large = edge(browser, "Drain", "response-receive", "receive", {
    ...wire, ...media, scope: { ...scope, action: big, consumer: big, seekId: big, generation: big }, op: big,
    request: big, wire: big, association: big, lane: big, item: big, player: big, selection: big, track: big
  });
  assert.ok(Buffer.byteLength(JSON.stringify(large)) > 1900);
  assert.equal(validateActualTrace(large)?.reason, "size", "otherwise typed record cannot outrun the shared byte cap");
});

test("the shared reader and sink admit a browser cut while rejecting foreign or spoofed cuts", () => {
  const cut = record(browser, "delivery-cut", { scope, cut: "audio-block", kind: "page-blocked",
    originAt: 0, op: "audio-wait", item: "fragment-audio", player: "player-a", selection: "selection-a" });
  accepted(cut, "a concrete current-owner cut preserves the zero origin");
  for (const [patch, why] of [
    [{ ...proxy }, "proxy cannot select a browser cut"],
    [{ incarnation: "other-page" }, "page incarnation must bind scope"],
    [{ originAt: 21 }, "intent cannot be after cut publication"],
    [{ version: 1 }, "not an old envelope"],
    [{ sequence: 0 }, "no zero sequence"],
    [{ scope: { ...scope, seekId: undefined } }, "separate explicit nullable seek field"],
    [{ scope: { ...scope, generation: -1 } }, "invalid generation"],
    [{ kind: "first-frame" }, "not a presentation cut"],
    [{ op: undefined }, "cut cannot be a free-floating timestamp"]
  ]) refused({ ...cut, ...patch }, why);
  const rows = [];
  const trace = createActualTrace({ ...browser, now: () => 20, emit: row => rows.push(row) });
  const { version: _version, producer: _producer, incarnation: _incarnation, sequence: _sequence, at: _at, event, ...fields } = cut;
  trace.write(event, fields);
  trace.close();
  assert.deepEqual(rows, [
    { ...browser, version: 2, sequence: 1, at: 20, event: "stream", phase: "begin" },
    cut,
    { ...browser, version: 2, sequence: 3, at: 20, event: "stream", phase: "end", highWater: 3 }
  ]);
});

test("the published contract carries the delivery decoder and replay alongside the existing trace entry point", () => {
  const manifest = JSON.parse(readFileSync(new URL("../../contract/package.json", import.meta.url), "utf8"));
  assert.ok(manifest.files.includes("delivery-trace.js"), "pack the record decoder required by the actual trace entry point");
  assert.ok(manifest.files.includes("delivery-trace-replay.js"), "pack the offline replay used by paired captures");
  assert.equal(manifest.exports["./envelope.js"], "./envelope.js", "preserve the existing public contract used by the proxy and page");
  assert.equal(manifest.exports["./delivery-trace-replay.js"], "./delivery-trace-replay.js", "the delivery subpath cannot resolve to historical opening replay");
  const proxyManifest = JSON.parse(readFileSync(new URL("../../package.json", import.meta.url), "utf8"));
  for (const path of ["contract/delivery-trace.js", "contract/delivery-trace-replay.js"]) {
    assert.ok(proxyManifest.files.includes(path) || proxyManifest.files.includes("contract/"), `packed proxy ships ${path}`);
  }
});

test("only a validated delivery record handed to the sink is a write reference", () => {
  const seen = [];
  const trace = createActualTrace({ ...browser, now: () => 31, emit: row => {
    if (row.cut === "sink-failure") throw new Error("test sink refused the record");
    seen.push(row);
  } });
  const fields = { scope, cut: "observed", kind: "page-blocked", originAt: 3, op: "clock-wait" };
  const written = trace.write("delivery-cut", fields, 31);
  assert.deepEqual(written, { version: 2, ...browser, sequence: 2, at: 31, event: "delivery-cut", ...fields },
    "a successfully validated delivery write exposes the allocated owner record");
  assert.equal(written, seen[1], "the reference is the actual sink record, not a predicted sequence or replay");
  assert.equal(trace.write("delivery-cut", { ...fields, originAt: 32 }), undefined, "a loss never exposes the rejected record");
  assert.deepEqual(seen[2], { version: 2, ...browser, sequence: 3, at: 31, event: "loss", reason: "invalid-context", count: 1 });
  assert.equal(trace.write("delivery-cut", { ...fields, cut: "sink-failure" }), undefined, "an exception is not a returned reference");
  assert.equal(seen.length, 3, "a failed sink leaves its allocated sequence unobserved");
  const next = trace.write("delivery-cut", { ...fields, cut: "recovery" });
  assert.equal(next.sequence, 5, "do not reuse the allocated but lost sequence");
  trace.close();
  assert.equal(trace.write("delivery-cut", fields), undefined, "closed writes do not allocate a reference");
  assert.equal(seen.length, 5);
  assert.deepEqual(seen[4], { version: 2, ...browser, sequence: 6, at: 31, event: "stream", phase: "end", highWater: 6 });
});

test("HTTP status belongs to the actual outcome, not a loader cancellation or serializer start", () => {
  const refusal = edge(browser, "HlsCancel", "loader-refusal", "discard", {
    ...wire, ...media, outcome: "refused", reason: "retryable-response", status: 503
  });
  accepted(refusal, "the actual loader can observe a retryable 503");
  accepted(edge(proxy, "HTTP", "headers", "observe", { request: "request-a", status: 100 }), "the first valid HTTP status");
  accepted(edge(proxy, "HTTP", "headers", "observe", { request: "request-a", status: 599 }), "the last valid HTTP status");
  for (const status of [99, 600, 503.5]) refused({ ...refusal, status }, `invalid HTTP status ${status}`);
  refused({ ...refusal, kind: "loader-cancel", outcome: "cancelled", reason: "aborted" }, "manual cancellation has no HTTP status");
  refused(edge(proxy, "HTTP", "serialize", "begin", { request: "request-a", status: 503 }), "serialization start has not observed the response");
});

test("adoption can be requestless and provisional body validation must name missing identity", () => {
  accepted(edge(proxy, "B4.alloc", "position", "observe", { value: 0 }), "an adopted position is not a fabricated request");
  accepted(edge(browser, "B4.alloc", "allocation-seek", "observe"), "adopted seek is in scope even when there is no request");
  refused(edge(browser, "B2", "progress-poll", "begin"), "an actual progress request needs its locator");
  const body = edge(browser, "B7.v", "body-validated", "end", {
    ...wire, item: "item-a", stream: "main", sn: 0, outcome: "success", sizeBytes: 11
  });
  accepted({ ...body, player: media.player, selection: media.selection }, "known player and selection are preserved");
  accepted({ ...body, reason: "missing-identity" }, "record actual body acceptance before its player identity exists");
  refused(body, "silently missing player and selection cannot appear as current ownership");
  refused({ ...body, player: media.player }, "silently missing selection cannot appear as current ownership");
  refused({ ...body, selection: media.selection }, "silently missing player cannot appear as current ownership");
});

test("native receipts and byte counters require the exact owner, lane, and proof layer", () => {
  const receipt = edge(browser, "Drain", "response-receive", "receive", { ...wire, sizeBytes: 7 });
  accepted(receipt, "actual receiving endpoint reports the native payload");
  refused({ ...receipt, ...proxy }, "the proxy cannot observe browser receipt");
  refused({ ...receipt, lane: undefined }, "wire ID is not proof of a lane");
  const count = record(browser, "delivery-counter", { scope, ...wire, op: "loader", layer: "body-accepted",
    mark: "terminal", counter: "body", bytes: 7, totalBytes: 7, traffic: "media" });
  accepted(count, "the actual accepted body is final");
  refused({ ...count, mark: "sample" }, "an observed sample is not semantic body acceptance");
  const anonymous = record(browser, "delivery-counter", { layer: "application-received", ...wire,
    request: undefined, wire: undefined, mark: "sample", counter: "local-lane", bytes: 7, traffic: "unassigned" });
  accepted(anonymous, "unassigned application traffic keeps only endpoint identity");
  refused({ ...anonymous, layer: "body-received" }, "anonymous lane traffic cannot become an individual body");
  const pending = edge(proxy, "P13.a", "init-lookup", "block", {
    request: "init-r", output: "audio-out", item: "audio-init", initMode: "pending-unknown", reason: "size-unknown"
  });
  accepted(pending, "pending has an explicitly unknown size");
  refused({ ...pending, sizeBytes: 0 }, "blocked unknown size cannot be measured zero");
});

test("RC16 successful append acknowledgements require the actual execution and logical membership", () => {
  const ack = edge(browser, "B12.a", "append-media", "ack", {
    ...media, stream: "alt-audio", track: "sound-track", trackType: "audio", buffer: "native-audio-buffer",
    chunk: "actual-audio-chunk", attempt: 0, outcome: "success"
  });
  accepted(ack, "actual acknowledgement on the identified owner buffer");
  for (const field of ["player", "selection", "item", "chunk", "trackType", "buffer", "attempt"]) {
    refused({ ...ack, [field]: undefined }, `success cannot omit ${field}`);
  }
  const queued = { ...ack, phase: "queue", buffer: undefined, attempt: undefined, outcome: undefined };
  accepted(queued, "an actual queue insertion has no physical buffer or execution attempt before creation");
});

test("RC16 only the real row, producer and phase may assert a successful proof", () => {
  const manifest = edge(browser, "B5", "manifest", "begin", { request: "manifest-r", item: "browser-master" });
  accepted(manifest, "the loader's actual manifest attempt belongs to B5");
  refused({ ...manifest, row: "B7.a" }, "a fragment row does not own a manifest");
  const intake = edge(proxy, "Drain", "request-intake", "receive", { ...wire, direction: "up", traffic: "media" });
  accepted(intake, "authenticated receive belongs to the proxy and includes its real lane");
  refused({ ...intake, ...browser }, "browser does not own the proxy intake even if all coordinates are present");
  for (const field of ["request", "wire", "association", "lane"]) {
    refused({ ...intake, [field]: undefined }, `actual intake cannot omit ${field}`);
  }
  const available = edge(browser, "AudioClock", "clock-available", "ready",
    { ...media, track: "main-picture", level: 2, cc: 1, part: 0, chunk: "actual-main-input" });
  accepted(available, "the real MAIN clock owner identifies the exact part");
  refused({ ...available, phase: "end", outcome: "success", player: undefined, selection: undefined,
    item: undefined, track: undefined, sn: undefined, cc: undefined, level: undefined, part: undefined, chunk: undefined },
  "an unidentified clock at an unrelated phase cannot become a successful availability proof");
  accepted(edge(browser, "B8.a", "parse-bound", "observe", { reason: "unsupported" }),
    "truthful unobservable parser internals remain typed non-proof");
  accepted(edge(browser, "B7.a", "body-validated", "end", { ...wire, ...media, selection: undefined,
    stream: "alt-audio", sizeBytes: 17, outcome: "success", reason: "missing-identity" }),
  "a real semantic result with unknown selection is still a diagnostic body observation");
});

test("RC12 native frame kind and RC3 current seek position have narrow exact record meanings", () => {
  const body = edge(browser, "Drain", "response-receive", "receive",
    { ...wire, traffic: "media", frameKind: "body", sizeBytes: 38 });
  accepted(body, "actual encoded frame received, not decoded body admission");
  accepted({ ...body, frameKind: "header", status: 206 }, "header owns the actual response status");
  refused({ ...body, status: 206 }, "ordinary encoded body is not an HTTP header");
  refused({ ...body, frameKind: "done" }, "a final native marker is not a sampled ordinary frame");
  refused({ ...body, phase: "end" }, "receive coordinates do not certify a different phase");
  const retained = record(browser, "delivery-range", { scope, op: "retain-current", player: "player-a", selection: "selection-a",
    item: "movie-a", track: "current-sound", trackType: "audio", buffer: "sound-buffer",
    phase: "retained", snapshot: "sound-at-seek", ranges: [[0, 1]], targetPosition: 0 });
  accepted(retained, "zero can be an observed seek position");
  accepted({ ...retained, targetPosition: undefined, reason: "unobserved" }, "unreadable position remains an observation");
  for (const targetPosition of [-1, Number.POSITIVE_INFINITY, Number.NaN]) {
    refused({ ...retained, targetPosition }, "position is exact finite nonnegative media seconds");
  }
  refused({ ...retained, phase: "ack" }, "the retained seek target is not an append statistic");
});

test("RC13 unscoped native report proof identifies only the actual authenticated viewer", () => {
  const report = edge(proxy, "C2", "replica-wire", "receive", { ...wire, request: undefined,
    scope: undefined, consumer: scope.consumer, direction: "up", traffic: "report", sizeBytes: 71 });
  accepted(report, "a real proxy report envelope need not know the browser action");
  accepted({ ...report, scope }, "independently known scope must agree with authenticated consumer");
  refused({ ...report, consumer: undefined }, "missing scope and authenticated viewer cannot be inferred from a lane");
  refused({ ...report, scope: { ...scope, consumer: "unrelated-caller" } }, "a foreign scope contradicts the actual native caller");
  refused({ ...report, ...browser, reportMode: "full" }, "unscoped receipt does not belong to a browser emitter");
  const publication = edge(browser, "C2", "report-published", "end", { outcome: "success", reportMode: "reduced" });
  accepted(publication, "actual outbound publication reports the accepted size class");
  refused({ ...publication, reportMode: "unavailable" }, "the actual accepted report mode is a closed enum");
  refused({ ...publication, phase: "discard", outcome: "refused", reason: "refused" },
    "a refused publication cannot claim a transmitted report mode");
});

test("RC4 the shared writer preserves high-precision legal slice boundaries under the byte cap", () => {
  const id = suffix => `${"v".repeat(suffix === "page" ? 120 : 78)}-${suffix}`;
  const exact = index => [100 * index + 0.12345678901234567, 100 * index + 0.9876543210987654];
  const longScope = { page: id("page"), action: id("act"), revision: 0, consumer: id("cli"),
    seekId: id("seek"), generation: id("gen") };
  const fields = { scope: longScope, op: id("op"), player: id("play"), selection: id("sel"),
    item: id("item"), track: id("trk"), buffer: id("buf"), trackType: "video",
    phase: "retained", snapshot: id("snap"), targetPosition: exact(0)[0] };
  for (const count of [0, 32, 33, 128]) {
    const records = [];
    const trace = createActualTrace({ producer: "browser", incarnation: longScope.page, now: () => 2, emit: row => records.push(row) });
    const ranges = Array.from({ length: count }, (_, index) => exact(index));
    const slices = Math.max(1, Math.ceil(count / 8));
    for (let slice = 0; slice < slices; slice++) {
      assert.ok(trace.write("delivery-range", { ...fields, slice, slices, ranges: ranges.slice(slice * 8, slice * 8 + 8) }, 2));
    }
    trace.close();
    const snapshots = records.filter(row => row.event === "delivery-range");
    assert.equal(snapshots.length, slices);
    for (const row of snapshots) {
      accepted(row, "actual writer output passes the same shared reader");
      assert.ok(Buffer.byteLength(JSON.stringify(row), "utf8") <= 1900);
    }
    assert.deepEqual(snapshots.flatMap(row => row.ranges), ranges, "numeric endpoints are exact, including empty");
  }
});

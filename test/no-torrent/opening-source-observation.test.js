import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { test } from "node:test";
import { readActualContext, validateActualTrace } from "../../contract/envelope.js";
import { handleApiSourcesPost } from "../../routes/api/sources/post.js";
import { handleApiSourceFilesGet } from "../../routes/api/sources/files/get.js";
import { ViewerRequests } from "../../services/server/ViewerRequests.js";
import { createSourceAddJobs } from "../../services/torrent/worker/channel.js";
import { ViewerPlaybackState } from "../../services/viewer/ViewerPlaybackState.js";
import { Viewers } from "../../services/viewer/Viewers.js";
import { createSourceRegistry } from "../../store/source-registry.js";
import { SourceWaitTrace } from "../../utils/wait-trace.js";
import { roomFor } from "./helpers/body-room.js";
import { adoptSeek, SEEK_A, SEEK_B } from "./helpers/viewer-seeks.js";

const hash = "0123456789abcdef0123456789abcdef01234567";
const sourceKey = `torrent:${hash}`;
const magnet = `magnet:?xt=urn:btih:${hash}&dn=private-name`;
const firstScope = { page: "page", action: "open", revision: 1, consumer: "viewer", generation: 1, request: "request" };
const secondScope = { ...firstScope, revision: 2, generation: 2 };
const context = selected => {
  const { request: _request, ...scope } = selected;
  return scope;
};
const fakeFile = (name, length) => ({ name, path: name, length });
const wireContext = ({ page, action, revision, consumer, request }, seekId = null) =>
  ({ page, action, revision, consumer, seekId, request });
const typedAccepts = records => records.filter(row => row.event === "opening-witness" && row.phase === "accept");
const absentHeader = Symbol("absent header");

function traceHarness() {
  const rows = [];
  const hooks = {};
  let tick = 107;
  const viewers = new Viewers();
  const viewerRequests = new ViewerRequests({ viewers, outputs: { get: () => null }, viewerPlaybackState: new ViewerPlaybackState(),
    planEncodersSoon() {}, onSeekAdopted: () => trace.pruneViewers(viewers) });
  const trace = new SourceWaitTrace({ incarnation: "proxy-source-tests", now: () => tick,
    emit: row => rows.push(row), ownsContext: (req, selected, key, registrationViewer) =>
      viewerRequests.traceOwnershipOf(selected, req, key, registrationViewer) });
  trace.install({ addHook: (name, callback) => { hooks[name] = callback; } });
  async function begin({ method = "GET", url = `/api/sources/${sourceKey}/files`, scope, body, query = { consumerId: "viewer" },
    seekId = null, traced = true, supplied = JSON.stringify(wireContext(scope, seekId)),
    generation = JSON.stringify(scope.generation), rawDuplicates = [] }) {
    const headers = traced ? {
      "x-ttv-wait-trace": "page", "x-ttv-wait-operation": "b1", "x-ttv-wait-attempt": "1",
      "x-ttv-forwarded-request-id": `transport-${scope.request}`
    } : {};
    if (supplied !== absentHeader && traced) headers["x-ttv-actual-context"] = supplied;
    if (generation !== absentHeader) headers["x-ttv-opening-generation"] = generation;
    const raw = { socket: { remoteAddress: "127.0.0.1" },
      rawHeaders: [...Object.entries(headers).flatMap(([name, value]) => Array.isArray(value) ? value.flatMap(v => [name, v]) : [name, value]),
        ...rawDuplicates.flat()] };
    const req = { method, url, body, params: { sourceKey }, query, id: "local-request", headers, raw };
    const reply = { raw: new EventEmitter(), statusCode: 200, code(value) { this.statusCode = value; return this; },
      send(value) { this.output = value; return this; } };
    await hooks.onRequest(req, reply);
    await hooks.preHandler(req, reply);
    return { req, reply };
  }
  async function finish({ req, reply }) {
    await hooks.preSerialization(req, reply, reply.output);
    await hooks.onSend(req, reply, JSON.stringify(reply.output));
    reply.raw.emit("finish");
  }
  return { rows, hooks, trace, begin, finish, viewers, viewerRequests, at: value => { tick = value; } };
}

test("a magnet registers an exact request while its first file listing waits without claiming zero files", { timeout: 5000 }, async () => {
  const { trace, rows, begin, finish, viewers, viewerRequests, at } = traceHarness();
  const registry = createSourceRegistry(2, { bodyRoom: roomFor() });
  const register = await begin({ method: "POST", url: "/api/sources", scope: firstScope, body: { sourceType: "magnet", source: magnet, consumerId: firstScope.consumer } });
  await handleApiSourcesPost(register.req, register.reply, { sourceRegistry: registry, viewers, associateWaitTrace: trace.associate.bind(trace) });
  await finish(register);
  assert.deepEqual(register.reply.output, { sourceKey, playbackMapVersion: 1 });
  assert.equal(registry.get(sourceKey).sourceType, "magnet");

  const filesScope = { ...firstScope, request: "files" };
  const list = await begin({ scope: filesScope });
  const metadata = Promise.withResolvers();
  let requests = 0;
  const done = handleApiSourceFilesGet(list.req, list.reply, { sourceRegistry: registry, viewers, viewerRequests,
    torrentPool: { getTorrent(type, input) { requests++; assert.deepEqual([type, input], ["magnet", magnet]); return metadata.promise; } } });
  assert.equal(requests, 1);
  assert.equal(list.reply.output, undefined);
  const duringWait = rows.slice();
  at(170);
  metadata.resolve({ infoHash: hash, name: "Fixture", files: [fakeFile("private-fixture.mkv", 45), fakeFile("private-fixture.srt", 3)] });
  await done;
  assert.deepEqual(list.reply.output.files.map(file => file.length), [45, 3]);
  assert.equal(viewers.get(firstScope.consumer).source.sourceKey, sourceKey);
  await finish(list);
  assert.ok(duringWait.some(row => row.event === "opening-op" && row.producer === "proxy" && row.row === "A4" &&
    row.phase === "end" && row.outcome === "success"), "registration must record its own accepted owner result");
  assert.ok(duringWait.some(row => row.event === "opening-witness" && row.phase === "accept" &&
    row.request === "files" && row.scope?.generation === 1), "metadata demand is joined to its exact request");
  assert.ok(!duringWait.some(row => row.event === "opening-work" && row.unit === "files" && row.total === 0));
  const openingRecords = rows.filter(row => row.event.startsWith("opening-"));
  for (const row of openingRecords) assert.equal(validateActualTrace(row), null);
  assert.doesNotMatch(JSON.stringify(openingRecords), /magnet:|private-name|private-fixture|0123456789abcdef/);
});

test("an old request closing cannot detach a reused request identifier in another generation", { timeout: 5000 }, async () => {
  const { trace, begin, rows, viewers, at } = traceHarness();
  viewers.selectsSource(firstScope.consumer, sourceKey);
  const old = await begin({ scope: firstScope });
  at(108);
  const current = await begin({ scope: secondScope });
  assert.deepEqual(trace.contexts(sourceKey), [wireContext(secondScope)]);
  at(109);
  old.reply.raw.emit("close");
  assert.deepEqual(trace.contexts(sourceKey), [wireContext(secondScope)], "old close must inspect full scope, not the equal request text");
  assert.deepEqual(rows.filter(row => row.event === "opening-witness" && row.phase === "accept" && row.request === "request")
    .map(row => row.scope.generation), [1, 2]);
  current.reply.raw.emit("finish");
});

test("legacy-only reply close retires exactly its current request without changing source ownership", { timeout: 5000 }, async () => {
  const { trace, begin, viewers, viewerRequests, rows, at } = traceHarness();
  const registry = createSourceRegistry(2, { bodyRoom: roomFor() });
  await registry.upsert("magnet", magnet);
  const viewer = viewers.sourceRegistered("viewer", sourceKey);
  const detached = [];
  trace.onDetach = (key, actual) => detached.push([key, actual]);
  const metadata = Promise.withResolvers();
  let requests = 0;
  const torrentPool = { getTorrent(type, value) {
    requests++;
    assert.deepEqual([type, value], ["magnet", magnet]);
    return metadata.promise;
  } };
  const open = async (revision, request) => {
    const scope = { ...firstScope, revision, request };
    const pending = await begin({ scope, generation: absentHeader });
    assert.ok(!Object.hasOwn(pending.req.headers, "x-ttv-opening-generation"));
    const done = handleApiSourceFilesGet(pending.req, pending.reply, { sourceRegistry: registry, viewers, viewerRequests, torrentPool });
    assert.equal(pending.reply.output, undefined, "the real source request is awaiting metadata");
    return { ...pending, done, actual: wireContext(scope) };
  };
  const stillOwnsSource = () => {
    assert.equal(viewers.get("viewer"), viewer, "closing this reply does not replace the real viewer");
    assert.equal(viewer.source.sourceKey, sourceKey);
    assert.equal(registry.get(sourceKey).sourceType, "magnet", "closing a reply does not forget the registered source");
  };

  const first = await open(1, "legacy-first");
  assert.deepEqual(trace.contexts(sourceKey), [first.actual]);
  at(110);
  first.reply.raw.emit("close");
  assert.deepEqual(trace.contexts(sourceKey), [], "close immediately removes the exactly current legacy demand");
  assert.deepEqual(detached, [[sourceKey, first.actual]], "the existing detach port receives the strict legacy scope once");
  first.reply.raw.emit("close");
  first.reply.raw.emit("finish");
  await first.done;
  assert.equal(first.reply.output, undefined);
  assert.deepEqual(detached, [[sourceKey, first.actual]], "repeated close/finish cannot detach it twice");
  stillOwnsSource();

  at(112);
  const old = await open(2, "legacy-old");
  at(113);
  const current = await open(3, "legacy-current");
  assert.deepEqual(trace.contexts(sourceKey), [current.actual]);
  at(114);
  old.reply.raw.emit("close");
  assert.deepEqual(trace.contexts(sourceKey), [current.actual], "an old close cannot remove its newer distinct request");
  assert.deepEqual(detached, [[sourceKey, first.actual]], "the old close does not notify a detach for the newer request");
  await old.done;
  assert.equal(old.reply.output, undefined);
  stillOwnsSource();

  at(115);
  current.reply.raw.emit("close");
  assert.deepEqual(trace.contexts(sourceKey), [], "the new request is independently removed on its own close");
  assert.deepEqual(detached, [[sourceKey, first.actual], [sourceKey, current.actual]]);
  current.reply.raw.emit("finish");
  await current.done;
  assert.equal(current.reply.output, undefined);
  stillOwnsSource();
  metadata.resolve({ infoHash: hash, name: "Fixture", files: [fakeFile("private-fixture.mkv", 45)] });
  assert.equal(requests, 3, "each real listing asked the unchanged source metadata port");
  const starts = rows.filter(row => row.version === 1 && row.event === "http-start");
  assert.deepEqual(starts.map(row => row.requestId), ["transport-legacy-first", "transport-legacy-old", "transport-legacy-current"]);
  assert.deepEqual(rows.filter(row => row.version === 1 && row.event === "http-end").map(row => row.outcome), ["closed", "closed", "closed"]);
  for (const { actual } of [first, old, current]) assert.ok(rows.some(row => row.event === "identity" &&
    row.request === actual.request && row.revision === actual.revision && row.seekId === null));
  assert.ok(!rows.some(row => row.event.startsWith("opening-")), "legacy-only demand must not invent typed opening evidence");
});

async function bridgeListing({ scope, adopted = null, seekId = adopted, traced = true,
  generation = traced ? JSON.stringify(scope.generation) : absentHeader, supplied = JSON.stringify(wireContext(scope, seekId)),
  rawDuplicates = [] }) {
  const { trace, begin, finish, viewers, viewerRequests, rows } = traceHarness();
  const registry = createSourceRegistry(2, { bodyRoom: roomFor() });
  await registry.upsert("magnet", magnet);
  viewers.sourceRegistered("viewer", sourceKey);
  if (adopted !== null) assert.deepEqual(adoptSeek({ viewerRequests }, "viewer", { id: adopted, sourceKey, positionSeconds: 2 }), { adopted: true });
  const viewer = viewers.get("viewer");
  const selectedBefore = viewer.source.selectedFileIndex;
  const request = await begin({ scope, seekId, traced, supplied, generation, rawDuplicates });
  let calls = 0;
  await handleApiSourceFilesGet(request.req, request.reply, { sourceRegistry: registry, viewers, viewerRequests,
    torrentPool: { async getTorrent(type, value) {
      calls++;
      assert.deepEqual([type, value], ["magnet", magnet]);
      return { infoHash: hash, name: "Fixture", files: [fakeFile("private-fixture.mkv", 45)] };
    } } });
  await finish(request);
  assert.equal(viewers.get("viewer"), viewer, "diagnostics never replace the real viewer");
  assert.equal(viewer.source.selectedFileIndex, selectedBefore, "the current file list does not choose a video");
  const product = { reply: request.reply.output, status: request.reply.statusCode, calls,
    selected: viewer.source.selectedFileIndex, seek: viewer.seek?.id ?? null,
    visible: viewer.source.visibleFileIndices, position: viewer.position?.seconds };
  const typed = rows.filter(row => row.event.startsWith("opening-"));
  for (const row of typed) assert.equal(validateActualTrace(row), null, JSON.stringify(row));
  return { product, typed, records: rows, contexts: trace.contexts(sourceKey) };
}

test("the current viewer-intent bridge admits only a matching strict request and a separately valid typed generation", { timeout: 5000 }, async () => {
  const scope = { ...firstScope, generation: 0 };
  const wire = wireContext(scope);
  assert.deepEqual(readActualContext(JSON.stringify(wire)), wire);
  assert.equal(readActualContext(JSON.stringify(scope)), null, "legacy generation is not a wire seek identity");
  assert.equal(readActualContext(JSON.stringify({ ...wire, generation: 0 })), null, "the strict authority header is not extended");

  const cases = [
    { label: "null before any seek", scope },
    { label: "adopted seek with numeric generation", scope: { ...scope, generation: 7 }, adopted: SEEK_A },
    { label: "same adopted seek with opaque generation", scope: { ...scope, generation: "7", request: "opaque-generation" }, adopted: SEEK_A },
    { label: "maximum safe ordinal", scope: { ...scope, generation: Number.MAX_SAFE_INTEGER }, adopted: SEEK_A },
    { label: "bounded opaque identity", scope: { ...scope, generation: "g".repeat(128) }, adopted: SEEK_A }
  ];
  const positives = [];
  for (const scenario of cases) {
    const result = await bridgeListing(scenario);
    const off = await bridgeListing({ ...scenario, traced: false });
    assert.deepEqual(result.product, off.product, scenario.label);
    assert.deepEqual([result.product.status, result.product.calls], [200, 1], scenario.label);
    const strict = wireContext(scenario.scope, scenario.adopted ?? null);
    assert.ok(result.records.some(row => row.event === "identity" && row.request === strict.request && row.seekId === strict.seekId),
      "the existing #574 strict observation remains intact");
    assert.deepEqual(result.contexts, [strict], "the legacy context accessor does not acquire a second playback authority");
    positives.push([scenario, result]);
  }

  const current = { ...scope, generation: 7 };
  const strict = wireContext(current, SEEK_A);
  const invalidCases = [
    ["opt-out", { traced: false }],
    ["standalone generation without tracing", { traced: false, generation: "7" }],
    ["missing diagnostic header", { generation: absentHeader }],
    ["malformed JSON", { generation: "{" }],
    ["wrong JSON type null", { generation: "null" }],
    ["wrong JSON type object", { generation: '{"generation":7}' }],
    ["wrong JSON type array", { generation: "[7]" }],
    ["boolean", { generation: "true" }],
    ["negative ordinal", { generation: "-1" }],
    ["fractional ordinal", { generation: "7.5" }],
    ["unsafe ordinal", { generation: "9007199254740992" }],
    ["noncanonical ordinal", { generation: "7e0" }],
    ["noncanonical whitespace", { generation: " 7 " }],
    ["empty opaque generation", { generation: '""' }],
    ["unbounded generation", { generation: JSON.stringify("x".repeat(129)) }],
    ["invalid opaque generation", { generation: '"private value"' }],
    ["duplicate normalized header", { generation: "7, 7" }],
    ["duplicate header array", { generation: ["7", "7"] }],
    ["duplicate raw generation with normalized first value", { rawDuplicates: [["x-ttv-opening-generation", "7"]] }],
    ["case-variant duplicate raw generation with normalized first value", { rawDuplicates: [["X-Ttv-Opening-Generation", '"7"']] }],
    ["missing strict authority header", { supplied: absentHeader }],
    ["malformed strict authority header", { supplied: "{" }],
    ["duplicate strict authority header", { supplied: [JSON.stringify(strict), JSON.stringify(strict)] }],
    ["duplicate raw strict authority with normalized first value", { rawDuplicates: [["X-Ttv-Actual-Context", JSON.stringify(strict)]] }],
    ["obsolete generation authority", { supplied: JSON.stringify(current) }],
    ["extra legacy generation", { supplied: JSON.stringify({ ...strict, generation: current.generation }) }],
    ["wrong viewer", { supplied: JSON.stringify({ ...strict, consumer: "another-viewer" }) }],
    ["wrong adopted seek", { seekId: SEEK_B, supplied: JSON.stringify(wireContext(current, SEEK_B)) }],
    ["null seek after adoption", { seekId: null, supplied: JSON.stringify(wireContext(current)) }]
  ];
  const off = await bridgeListing({ scope: current, adopted: SEEK_A, traced: false });
  for (const [label, patch] of invalidCases) {
    const result = await bridgeListing({ scope: current, adopted: SEEK_A, ...patch });
    assert.deepEqual(result.product, off.product, label);
    assert.ok(!result.typed.some(row => row.scope?.request === current.request || row.request === current.request ||
      row.scope?.page === current.page), `${label}: no typed opening attribution or remote adoption`);
    if (Object.hasOwn(patch, "generation") && patch.traced !== false && !Object.hasOwn(patch, "supplied")) {
      assert.ok(result.records.some(row => row.event === "identity" && row.request === current.request && row.seekId === SEEK_A),
        `${label}: rejecting diagnostics must preserve the ordinary current #574 identity`);
      assert.deepEqual(result.contexts, [strict], label);
    }
  }
  for (const [scenario, result] of positives) {
    const expected = context(scenario.scope);
    const accepted = typedAccepts(result.typed).filter(row => row.request === scenario.scope.request);
    assert.ok(accepted.length > 0, `${scenario.label}: accepted real viewer request has a typed proxy witness`);
    for (const row of accepted) {
      assert.equal(row.producer, "proxy");
      assert.deepEqual(row.scope, expected, `${scenario.label}: the separately typed generation and owner scope are preserved`);
      const prepared = result.typed.find(value => value.event === "opening-witness" && value.phase === "prepare" &&
        value.request === row.request && value.link === row.link && value.incarnation === row.incarnation);
      assert.ok(prepared, `${scenario.label}: the accepted request's actual response keeps the exact owner's witness link`);
      assert.deepEqual(prepared.scope, expected);
    }
    assert.ok(!result.typed.some(row => row.scope && Object.hasOwn(row.scope, "seekId")), "seek is not an alias of opening generation");
  }
});

test("a request captured before real seek adoption cannot earn current typed reply proof afterward", { timeout: 5000 }, async () => {
  const cases = [
    { label: "future seek before first adoption", before: null, requested: SEEK_B },
    { label: "future seek while another is adopted", before: SEEK_A, requested: SEEK_B },
    { label: "accepted no-seek before first adoption", before: null, requested: null }
  ];
  const controls = [];
  for (const { label, before, requested } of cases) {
    const { trace, begin, finish, viewers, viewerRequests, rows, at } = traceHarness();
    const registry = createSourceRegistry(2, { bodyRoom: roomFor() });
    await registry.upsert("magnet", magnet);
    const viewer = viewers.sourceRegistered("viewer", sourceKey);
    if (before !== null) assert.deepEqual(adoptSeek({ viewerRequests }, "viewer", { id: before, sourceKey }), { adopted: true });
    const oldScope = { ...firstScope, request: "old-list", generation: "initial-generation" };
    const previous = await begin({ scope: oldScope, seekId: requested });
    const metadata = Promise.withResolvers();
    const reads = [];
    const listed = { infoHash: hash, name: "Fixture", files: [fakeFile("private-fixture.mkv", 45)] };
    const torrentPool = { getTorrent(type, value) { reads.push([type, value]); return metadata.promise; } };
    const done = handleApiSourceFilesGet(previous.req, previous.reply, { sourceRegistry: registry, viewers, viewerRequests, torrentPool });
    assert.deepEqual(reads, [["magnet", magnet]], label);
    assert.equal(previous.reply.output, undefined, `${label}: the actual list request is still in flight`);
    assert.equal(viewer.seek?.id ?? null, before, label);
    const beforeAdoption = rows.slice();

    at(121);
    assert.deepEqual(adoptSeek({ viewerRequests }, "viewer", { id: SEEK_B, sourceKey, positionSeconds: 2 }), { adopted: true });
    assert.equal(viewers.get("viewer"), viewer, label);
    assert.equal(viewer.seek?.id, SEEK_B, label);
    assert.equal(viewer.source.selectedFileIndex, 0, label);

    at(135);
    metadata.resolve(listed);
    await done;
    await finish(previous);
    assert.equal(previous.reply.statusCode, 200, label);
    assert.equal(previous.reply.output.files[0].length, 45, label);
    assert.equal(viewer.seek?.id, SEEK_B, `${label}: the old product reply does not move the present seek`);
    const afterAdoption = rows.slice(beforeAdoption.length);
    const currentScope = { ...oldScope, request: "fresh-list", revision: oldScope.revision + 1, generation: "actual-current-generation" };
    at(145);
    const fresh = await begin({ scope: currentScope, seekId: SEEK_B });
    await handleApiSourceFilesGet(fresh.req, fresh.reply, { sourceRegistry: registry, viewers, viewerRequests, torrentPool });
    await finish(fresh);
    assert.deepEqual(fresh.reply.output, previous.reply.output, `${label}: tracing preserves both actual source replies`);
    assert.deepEqual(reads, [["magnet", magnet], ["magnet", magnet]], label);
    assert.equal(trace.contexts(sourceKey).at(-1)?.seekId, SEEK_B, label);

    const exact = (row, selected) => row.event === "opening-witness" && row.request === selected.request &&
      row.scope?.generation === selected.generation;
    const fromOldRequest = row => row.event === "opening-witness" && row.request === oldScope.request;
    assert.ok(!afterAdoption.some(row => fromOldRequest(row) && ["accept", "prepare"].includes(row.phase)),
      `${label}: the accepted old request cannot become a current typed acceptance or prepared reply after adoption`);
    if (requested !== null) {
      assert.ok(!beforeAdoption.some(row => fromOldRequest(row) && row.phase === "accept"),
        `${label}: a seek that had not yet been adopted did not own current diagnostic demand`);
    }
    controls.push({ label, beforeAdoption, oldScope, requested, fresh: rows.filter(row => exact(row, currentScope)) });
  }
  for (const { label, beforeAdoption, oldScope, requested, fresh } of controls) {
    if (requested === null) {
      assert.ok(beforeAdoption.some(row => row.event === "opening-witness" && row.phase === "accept" &&
        row.request === oldScope.request && row.scope?.generation === oldScope.generation),
      "the real no-seek request had historically valid proof before first adoption");
    }
    for (const event of fresh) assert.equal(validateActualTrace(event), null);
    const accept = fresh.find(row => row.phase === "accept");
    assert.ok(accept, `${label}: a newly dispatched exactly current seek does receive fresh typed acceptance`);
    assert.ok(fresh.some(row => row.phase === "prepare" && row.link === accept.link),
      `${label}: the new actual request alone keeps its accepted reply proof`);
  }
});

test("registration without the separate generation keeps legacy identity but emits no typed A4 proof", { timeout: 5000 }, async () => {
  async function register(generation) {
    const { trace, begin, finish, viewers, rows } = traceHarness();
    const registry = createSourceRegistry(2, { bodyRoom: roomFor() });
    const request = await begin({ method: "POST", url: "/api/sources", scope: firstScope, generation,
      body: { sourceType: "magnet", source: magnet, consumerId: firstScope.consumer } });
    await handleApiSourcesPost(request.req, request.reply, { sourceRegistry: registry, viewers, associateWaitTrace: trace.associate.bind(trace) });
    await finish(request);
    assert.deepEqual(request.reply.output, { sourceKey, playbackMapVersion: 1 });
    assert.equal(viewers.get(firstScope.consumer).source.sourceKey, sourceKey);
    assert.equal(registry.get(sourceKey).sourceType, "magnet");
    assert.ok(rows.some(row => row.version === 1 && row.event === "http-end" && row.outcome === "finished"));
    assert.ok(rows.some(row => row.version === 2 && row.event === "identity" && row.request === firstScope.request && row.seekId === null),
      "the existing valid no-seek #574 identity still reaches the legacy trace");
    return { product: request.reply.output, typed: rows.filter(row => row.event.startsWith("opening-") && row.row === "A4") };
  }
  const ordinary = await register(absentHeader);
  const bridged = await register(JSON.stringify(firstScope.generation));
  assert.deepEqual(ordinary.product, bridged.product);
  assert.deepEqual(ordinary.typed, [], "legacy-only registration cannot create typed A4 evidence");
  for (const row of bridged.typed) assert.equal(validateActualTrace(row), null);
  assert.ok(bridged.typed.some(row => row.event === "opening-op" && row.phase === "end" && row.outcome === "success"),
    "the actual valid bridged registration does record its own typed A4 success");
});

function workerHarness(acquire) {
  const records = [];
  const owner = createSourceAddJobs({ incarnation: "worker-source-tests", now: () => at, emit: row => records.push(row), acquire });
  let at = 100;
  const jobs = () => records.filter(row => row.event === "opening-op" && row.row === "W1");
  const edges = () => records.filter(row => row.event === "opening-link" && row.row === "W1");
  return { owner, records, jobs, edges, tick: value => { at = value; } };
}

test("one physical source add satisfies only the remaining exact requester", { timeout: 5000 }, async () => {
  const pending = Promise.withResolvers();
  const otherScope = { ...firstScope, page: "second-page", consumer: "second-viewer", request: "second-request" };
  const contents = { files: [fakeFile("private-single.mkv", 45)] };
  let adds = 0;
  const { owner, records, jobs, edges, tick } = workerHarness(() => { adds++; return pending.promise; });
  const first = owner.add(sourceKey, firstScope);
  tick(112);
  const second = owner.add(sourceKey, otherScope);
  tick(115);
  owner.detach(sourceKey, firstScope);
  const waiting = records.slice();
  tick(150);
  pending.resolve(contents);
  assert.deepEqual(await Promise.all([first, second]), [contents, contents]);
  assert.equal(adds, 1, "the concrete pending acquisition is shared");
  const work = jobs();
  const physical = new Set(work.filter(row => ["dispatch", "start"].includes(row.phase)).map(row => row.op));
  assert.equal(physical.size, 1, "trace has one physical add and not a per-viewer synthetic job");
  assert.ok(work.some(row => row.phase === "end" && row.at === 150 && row.outcome === "success"));
  const links = edges();
  const attached = links.filter(row => row.phase === "attach");
  assert.equal(attached.length, 2);
  assert.equal(new Set(attached.map(row => row.edge)).size, 2);
  assert.deepEqual(attached.map(row => [row.scope, row.request]), [[context(firstScope), firstScope.request], [context(otherScope), otherScope.request]]);
  assert.deepEqual(links.filter(row => row.phase === "detach").map(row => row.edge), [attached[0].edge]);
  assert.deepEqual(links.filter(row => row.phase === "satisfy").map(row => row.edge), [attached[1].edge]);
  assert.ok(!waiting.some(row => row.event === "opening-cache" && row.cache === "hit"));
  assert.doesNotMatch(JSON.stringify(records.filter(row => row.event.startsWith("opening-"))), /private-single|0123456789abcdef/);
  owner.close();
});

test("forgetting a source retires its old add even if the same source key returns later", { timeout: 5000 }, async () => {
  const old = Promise.withResolvers();
  const replacement = Promise.withResolvers();
  const pending = [old, replacement];
  let adds = 0;
  const { owner, jobs, edges, tick } = workerHarness(() => pending[adds++].promise);
  const original = owner.add(sourceKey, firstScope);
  tick(121);
  owner.forget(sourceKey);
  const fresh = owner.add(sourceKey, secondScope);
  const fileA = { files: [fakeFile("old.mkv", 5)] };
  const fileB = { files: [fakeFile("current.mkv", 10), fakeFile("current.srt", 1)] };
  tick(122);
  old.resolve(fileA);
  await original;
  const whileFreshPending = edges().slice();
  tick(140);
  replacement.resolve(fileB);
  assert.equal(await fresh, fileB);
  assert.equal(adds, 2);
  const attached = edges().filter(row => row.phase === "attach");
  assert.equal(new Set(attached.map(row => row.resource)).size, 2, "same text key does not identify a physical lifetime");
  assert.ok(!whileFreshPending.some(row => row.phase === "satisfy"));
  assert.deepEqual(edges().filter(row => row.phase === "satisfy").map(row => row.scope.generation), [2]);
  const lateSuccess = jobs().filter(row => row.phase === "end" && row.outcome === "success");
  assert.deepEqual(lateSuccess.map(row => row.at), [140]);
  owner.close();
});

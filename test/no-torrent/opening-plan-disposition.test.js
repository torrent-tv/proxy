import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { test } from "node:test";
import { createActualTrace, readActualContext, validateActualTrace } from "../../contract/envelope.js";
import { handleApiPlaybackPlanPost } from "../../routes/api/playback-plan/post.js";
import { OutputCatalog } from "../../services/encode/output/OutputCatalog.js";
import { ContainerOrchestrator } from "../../services/media/ContainerOrchestrator.js";
import { createPlaybackPlanner } from "../../services/media/playback-planner.js";
import { ProbeRequests } from "../../services/media/ProbeRequests.js";
import { readPlaybackDeclarations } from "../../services/media/read-playback-declarations.js";
import { ViewerRequests } from "../../services/server/ViewerRequests.js";
import { contentsOf } from "../../services/torrent/Contents.js";
import { DownloadMaps } from "../../services/viewer/DownloadMaps.js";
import { ViewerPlaybackState } from "../../services/viewer/ViewerPlaybackState.js";
import { Viewers } from "../../services/viewer/Viewers.js";
import { SourceWaitTrace } from "../../utils/wait-trace.js";
import { movieFile } from "./helpers/mp4-movie.js";
import { adoptSeek, SEEK_A, SEEK_B } from "./helpers/viewer-seeks.js";
import { fastifyReply } from "./support/fastify-reply.js";

const sourceKey = "fixture-source";
const fileIndex = 0;
const file = { sourceKey, fileIndex };
const scope = Object.freeze({ page: "page", action: "open", revision: 1, consumer: "viewer", generation: 0 });
const nativeBytes = movieFile({ movieTimescale: 1000, movieDuration: 4000,
  tracks: [{ id: 1, kind: "video", timescale: 25, durations: [[100, 1]] }] });
const probeRecords = [
  { kind: "stream", index: "0", codec_type: "video", codec_name: "vp8", width: "64", height: "64", r_frame_rate: "10/1", has_b_frames: "0", start_time: "0" },
  { kind: "format", format_name: "other", start_time: "0", duration: "4" }
];

async function declarations(context, openingTrace, { fallback = false, missing = false, isCurrent = () => true } = {}) {
  const orchestrator = new ContainerOrchestrator();
  const bytes = fallback ? Buffer.alloc(nativeBytes.length) : nativeBytes;
  const probes = new ProbeRequests({ openingTrace, publish() {} });
  const probed = [];
  const read = [];
  const opening = context ? { openingContext: context, openingTrace, openingIsCurrent: isCurrent } : {};
  const result = await readPlaybackDeclarations(orchestrator, { ...file, ...opening, requestId: context?.request ?? "untraced",
    label: "fixture.mp4", fileSize: bytes.length,
    readRange: async (start, end) => {
      read.push([start, end]);
      if (missing && start !== 0) return null;
      return bytes.subarray(start, end + 1);
    },
    probe: statement => probes.read({ ...file, ...opening, statement, probe: () => { probed.push(statement); return probeRecords; } })
  });
  return { result, probed, read, format: orchestrator.known(sourceKey, fileIndex)?.formatName };
}

const dispositions = (records, row, state, reason, request) => records.filter(fact =>
  fact.event === "opening-state" && fact.row === row && fact.state === state && fact.reason === reason && fact.request === request);

function exactBranch(records, row, state, reason, request) {
  const matches = dispositions(records, row, state, reason, request);
  assert.ok(matches.length > 0, `the actual ${row} branch records ${state} / ${reason} for ${request}`);
  const [disposition] = matches;
  assert.equal(validateActualTrace(disposition), null);
  assert.deepEqual(disposition.scope, scope);
  assert.ok(records.some(fact => fact.event === "opening-op" && fact.row === row && fact.mark === "branch-selected" &&
    fact.incarnation === disposition.incarnation && fact.op === disposition.op && fact.resource === disposition.resource),
  `${row} disposition must be backed by the same selected physical owner branch`);
  return disposition;
}

test("accepted native declarations skip the probe only on the exact current file", { timeout: 5000 }, async () => {
  const records = [];
  const now = () => 70;
  const openingTrace = { stream: createActualTrace({ producer: "proxy", incarnation: "native-plan-owner", now,
    emit: row => records.push(row) }), now };
  const context = request => Object.freeze({ ...scope, request });
  const native = await declarations(context("native"), openingTrace);
  const untraced = await declarations(null, null);
  const fallback = await declarations(context("required-probe"), openingTrace, { fallback: true });
  const missing = await declarations(context("missing-native"), openingTrace, { missing: true });
  await declarations(context("stale-native"), openingTrace, { isCurrent: () => false });
  assert.equal(native.result.kind, "result");
  assert.deepEqual([native.format, native.result.value.media.durationSeconds, native.probed], ["mp4", 4, []]);
  assert.deepEqual(native.read, untraced.read, "tracing neither probes nor reads native bytes again");
  assert.equal(fallback.result.kind, "result");
  assert.deepEqual([fallback.format, fallback.result.value.media.durationSeconds, fallback.probed], ["ffprobe", 4, ["streams"]]);
  assert.equal(missing.result.kind, "needs-ranges", "a native container with unavailable declarations is still pending");

  exactBranch(records, "X1", "inapplicable", "skipped-native", "native");
  for (const request of ["required-probe", "missing-native", "stale-native"]) {
    assert.deepEqual(dispositions(records, "X1", "inapplicable", "skipped-native", request), [], `${request} does not prove a native skip`);
  }
  assert.ok(records.some(row => row.event === "opening-op" && row.row === "X1" && row.phase === "start"),
    "the real required probe still records its actual work");
});

async function planUnder(mode, { requiredSidecar = false } = {}) {
  const records = [];
  const hooks = {};
  const publications = [];
  const ownerReads = [];
  const now = () => 110;
  const outputs = new OutputCatalog({ now });
  const viewers = new Viewers();
  const enteredMap = Promise.withResolvers();
  const finishedMap = Promise.withResolvers();
  const maps = new DownloadMaps({ now, clock: now, publish(map) { publications.push(map); return { appliedMs: 1 }; },
    resolvePlayback(map) { enteredMap.resolve(); return mode === "pending-map" ? finishedMap.promise : map.zones; } });
  const requests = new ViewerRequests({ outputs, viewers, viewerPlaybackState: new ViewerPlaybackState(),
    planEncodersSoon() {}, onSeekAdopted: () => trace.pruneViewers(viewers),
    hasPlaybackDemand: (...args) => mode === "ambiguous" ? undefined : maps.hasPlaybackDemand?.(...args) });
  const trace = new SourceWaitTrace({ incarnation: "selected-plan-owner", now, emit: row => records.push(row),
    ownsContext: (req, context, key, registrationViewer) => requests.traceOwnershipOf(context, req, key, registrationViewer) });
  const openingTrace = mode === "untraced" ? null : { stream: trace.actual, now };
  trace.install({ addHook: (name, handler) => { hooks[name] = handler; } });
  assert.deepEqual(adoptSeek({ viewerRequests: requests }, scope.consumer, { id: SEEK_A, sourceKey, fileIndex }), { adopted: true });
  const originalViewer = viewers.get(scope.consumer);

  const declare = Promise.withResolvers();
  const resume = Promise.withResolvers();
  const sidecarStarted = Promise.withResolvers();
  const sidecarAnswer = Promise.withResolvers();
  const orchestrator = new ContainerOrchestrator();
  const probes = new ProbeRequests({ openingTrace, publish() {} });
  const probeCalls = [];
  const sidecarBytes = Buffer.alloc(64);
  const torrent = { files: [{ name: "film.mp4", length: nativeBytes.length },
    ...(requiredSidecar ? [{ name: "film.mka", length: sidecarBytes.length }] : [])] };
  const paramsFor = selection => {
    const opening = openingForRequest(req);
    const sidecar = selection.fileIndex === 1;
    const bytes = sidecar ? sidecarBytes : nativeBytes;
    const diagnostic = opening ? { openingContext: opening.openingContext, openingTrace, openingIsCurrent: opening.isCurrent } : {};
    return { ...selection, ...diagnostic, requestId: opening?.openingContext.request ?? "untraced",
      label: torrent.files[selection.fileIndex].name, fileSize: bytes.length,
      readRange: async (start, end) => mode === "pending-plan" && start !== 0 ? null : bytes.subarray(start, end + 1),
      probe: statement => probes.read({ ...selection, ...diagnostic, statement, probe: () => {
        probeCalls.push([selection.fileIndex, statement]);
        if (!sidecar) return probeRecords;
        sidecarStarted.resolve();
        return sidecarAnswer.promise;
      } })
    };
  };
  const playbackPlanner = createPlaybackPlanner({ transcodeAudioEnabled: true, localBaseUrl: "http://127.0.0.1:9090",
    sourceRegistry: { get: () => ({ sourceType: "fake", source: "fixture" }) },
    torrentPool: { getTorrent: async () => torrent },
    sidecarsFromTorrent: (listed, index) => contentsOf(listed).sidecarsOf(index),
    declaredTracksOf: requiredSidecar ? selection => orchestrator.getTracks(paramsFor(selection)) : null,
    readDeclarations: async selection => {
      declare.resolve();
      if (mode === "stale") await resume.promise;
      return readPlaybackDeclarations(orchestrator, paramsFor(selection));
    } });

  if (mode === "preparation") {
    await maps.metadata({ ...file, statement: "tracks", result: { kind: "needs-ranges", ranges: [[0, 15]] }, scope: "preparation" });
    outputs.set("other-file", { id: "other-file", outputKey: "other-output", file: { sourceKey, fileIndex: 8 },
      spec: { sourceFileIndexes: [8, 9] } });
  }
  if (mode === "sidecar") {
    outputs.set("sidecar", { id: "sidecar", outputKey: "sidecar-output", file: { sourceKey, fileIndex: 8 },
      spec: { sourceFileIndexes: [8, fileIndex] } });
  }
  let pendingMap;
  if (["pending-map", "applied-map"].includes(mode)) {
    pendingMap = maps.playback({ ...file, durationSeconds: 4, zones: [{ from: 0, to: 4,
      byteStart: 10, byteEnd: 25, priority: 100, urgent: true, deadlineAt: 1000 }] });
    await enteredMap.promise;
    if (mode === "applied-map") await pendingMap;
  }
  const initialPublications = publications.length;
  const context = Object.freeze({ ...scope, request: `plan-${mode}` });
  const { page, action, revision, consumer, generation, request } = context;
  const wireContext = { page, action, revision, consumer, seekId: SEEK_A, request };
  const req = { raw: new EventEmitter(), method: "POST", url: "/api/playback-plan", id: "local-plan",
    body: { ...file, consumerId: consumer }, headers: mode === "untraced" ? {} : {
      "x-ttv-wait-trace": page, "x-ttv-wait-operation": "b1", "x-ttv-wait-attempt": "1",
      "x-ttv-forwarded-request-id": `transport-${mode}`, "x-ttv-actual-context": JSON.stringify(wireContext),
      "x-ttv-opening-generation": JSON.stringify(generation)
    } };
  req.raw.socket = { remoteAddress: "127.0.0.1" };
  req.raw.rawHeaders = Object.entries(req.headers).flat();
  const reply = Object.assign(fastifyReply(), { raw: new EventEmitter(), statusCode: 200 });
  let atReply;
  const send = reply.send;
  reply.send = value => { atReply = records.slice(); return send(value); };
  const openingForRequest = candidate => {
    if (candidate !== req) return null;
    const strict = readActualContext(candidate.headers["x-ttv-actual-context"]);
    if (!strict) return null;
    const accepted = records.find(row => row.event === "opening-witness" && row.phase === "accept" &&
      row.request === strict.request && row.scope?.page === strict.page && row.scope.action === strict.action &&
      row.scope.revision === strict.revision && row.scope.consumer === strict.consumer);
    if (!accepted) return null;
    assert.equal(validateActualTrace(accepted), null);
    const openingContext = Object.freeze({ ...accepted.scope, request: accepted.request });
    const isCurrent = () => {
      const owned = requests.traceOwnershipOf(strict, candidate, sourceKey);
      return trace.contexts(sourceKey).some(row => row.request === strict.request && row.revision === strict.revision &&
        row.seekId === strict.seekId && row.page === strict.page && row.action === strict.action && row.consumer === strict.consumer) &&
        owned?.viewer === originalViewer && owned.fileIndex === fileIndex && owned.viewer.seek?.id === strict.seekId;
    };
    return { openingTrace, openingContext, isCurrent };
  };
  await hooks.onRequest(req, reply);
  await hooks.preHandler(req, reply);
  const done = handleApiPlaybackPlanPost(req, reply, { playbackPlanner, viewers, openingForRequest,
    associateWaitTrace: (...args) => trace.associate(...args),
    openingPlaybackFacts: selection => {
      const facts = requests.openingPlaybackFacts?.(selection) ?? null;
      ownerReads.push({ ...selection, facts });
      return facts;
    } });
  try {
    if (mode === "stale") {
      await Promise.race([declare.promise, done.then(() => assert.fail("the stale fixture never reached the declarations"))]);
      assert.deepEqual(adoptSeek({ viewerRequests: requests }, scope.consumer, { id: SEEK_B, sourceKey, fileIndex: 1 }), { adopted: true });
      resume.resolve();
    }
    if (requiredSidecar) {
      await Promise.race([sidecarStarted.promise, done.then(() => assert.fail("the accepted plan did not require the matched sidecar probe"))]);
      assert.equal(atReply, undefined, "the plan still depends on the sidecar's awaited declaration");
      sidecarAnswer.resolve([
        { kind: "stream", index: "0", codec_type: "audio", codec_name: "mp3", sample_rate: "48000", channels: "2", start_time: "0" },
        { kind: "format", format_name: "matroska", duration: "4" }
      ]);
    }
    await done;
    assert.equal(reply.status, 200, reply.text);
    assert.equal(viewers.get(scope.consumer), originalViewer, "the plan never chooses or replaces a viewer");
    assert.equal(originalViewer.source.selectedFileIndex, mode === "stale" ? 1 : fileIndex);
    assert.equal(originalViewer.seek?.id, mode === "stale" ? SEEK_B : SEEK_A);
    if (mode === "pending-plan") assert.equal(reply.body.pending, true, "required unavailable native declarations leave the plan pending");
    else {
      assert.equal(reply.body.durationSeconds, 4, "the route returns the native plan without any map prerequisite");
      assert.notEqual(reply.body.pending, true);
    }
    assert.equal(publications.length, initialPublications, "diagnostic owner queries never publish a map");
    const epoch = maps.epoch(sourceKey, fileIndex);
    reply.raw.emit("finish");
    return { atReply, context, epoch, ownerReads, plan: reply.body, probeCalls,
      nativeFormat: orchestrator.known(sourceKey, fileIndex)?.formatName };
  } finally {
    sidecarAnswer.resolve([]);
    finishedMap.resolve([]);
    if (pendingMap) await pendingMap;
  }
}

test("a prepared native plan observes unreleased maps only for the exact live absent-output branch", { timeout: 5000 }, async () => {
  const absent = await planUnder("absent");
  const prepared = await planUnder("preparation");
  const off = await planUnder("untraced");
  assert.deepEqual(absent.plan, off.plan);
  assert.equal(absent.epoch, 0, "looking at an absent map does not allocate it");
  assert.ok(prepared.epoch > 0, "preparation really created a map entry, not playback demand");
  assert.deepEqual(off.ownerReads, [], "an untraced route does not inspect diagnostic owner state");
  for (const result of [absent, prepared]) {
    for (const row of ["P4", "P4.1"]) {
      const unreleased = exactBranch(result.atReply, row, "not-released", "not-reached", result.context.request);
      assert.deepEqual([unreleased.mapRevision, unreleased.pass, unreleased.segment], [undefined, undefined, undefined],
        "an unreleased map cannot have a fictitious pass or segment");
    }
    assert.ok(result.ownerReads.some(read => read.sourceKey === sourceKey && read.fileIndex === fileIndex &&
      read.openingContext.request === result.context.request && read.facts?.outputCount === 0 && read.facts?.hasPlaybackDemand === false),
    "the actual viewer and map owners attest exact selected absence, before the reply");
    exactBranch(result.atReply, "X1", "inapplicable", "skipped-native", result.context.request);
  }
});

test("a live sidecar, pending or applied map, unavailable owner or stale selection never proves map absence", { timeout: 5000 }, async () => {
  const modes = ["sidecar", "pending-map", "applied-map", "ambiguous", "stale", "pending-plan"];
  const results = await Promise.all(modes.map(planUnder));
  const [sidecar, pending, applied, ambiguous, stale] = results;
  assert.ok(sidecar.ownerReads.some(read => read.facts?.outputCount === 1), "the actual catalog says the live output reads this sidecar");
  for (const result of [pending, applied]) {
    assert.ok(result.ownerReads.some(read => read.facts?.hasPlaybackDemand === true), "the current playback demand counts before acknowledgement too");
  }
  assert.ok(ambiguous.ownerReads.some(read => read.facts === null), "an unavailable owner answer stays unknown");
  assert.deepEqual(dispositions(stale.atReply, "X1", "inapplicable", "skipped-native", stale.context.request), [],
    "native declarations that finish after the file selection changed do not credit the old request");
  for (const result of results) {
    for (const row of ["P4", "P4.1"]) {
      assert.deepEqual(dispositions(result.atReply, row, "not-released", "not-reached", result.context.request), [],
        `${result.context.request} did not prove that the selected map was unreleased`);
    }
  }
});

test("an accepted plan with a required sidecar probe cannot certify X1 skipped by its native primary", { timeout: 5000 }, async () => {
  const withSidecar = await planUnder("required-sidecar", { requiredSidecar: true });
  const withoutTrace = await planUnder("untraced", { requiredSidecar: true });
  const nativeOnly = await planUnder("absent");
  assert.deepEqual(withSidecar.plan, withoutTrace.plan, "the observation does not change the accepted sidecar plan");
  assert.equal(withSidecar.nativeFormat, "mp4");
  assert.deepEqual(withSidecar.probeCalls, [[1, "streams"]], "only the separate required sidecar is really probed");
  assert.deepEqual(withSidecar.probeCalls, withoutTrace.probeCalls);
  assert.ok(withSidecar.plan.audioTracks.some(track =>
    track.kind === "sidecar" && track.fileIndex === 1 && track.fileName === "film.mka" && track.codec === "mp3"),
  "the accepted inventory contains the real sidecar declaration, not just its filename");
  assert.ok(withSidecar.atReply.some(row => row.event === "opening-op" && row.row === "X1" && row.phase === "start"),
    "the actual sidecar probe has typed physical X1 work before the accepted reply");
  assert.deepEqual(dispositions(withSidecar.atReply, "X1", "inapplicable", "skipped-native", withSidecar.context.request), [],
    "the native primary must not mask this required sidecar probe");
  assert.deepEqual(nativeOnly.probeCalls, []);
  exactBranch(nativeOnly.atReply, "X1", "inapplicable", "skipped-native", nativeOnly.context.request);
});

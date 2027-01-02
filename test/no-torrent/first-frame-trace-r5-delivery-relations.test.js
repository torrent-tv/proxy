import assert from "node:assert/strict";
import { test } from "node:test";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { validateActualTrace } from "../../contract/actual-trace.js";
import { reconstructDeliveryCut } from "../../contract/delivery-trace-replay.js";
import { actionLifecycle } from "../../scripts/first-frame-trace/action.js";
import { buildPhysical } from "../../scripts/first-frame-trace/physical.js";
import { projectOperations } from "../../scripts/first-frame-trace/operations.js";
import { point, viewer } from "./fixtures/first-frame-trace/causal/tapes.js";

const slot = row => JSON.stringify([row.incarnation, row.sequence]);
const seen = (evidence, row) => evidence.some(loc => loc.owner === row.incarnation && loc.sequence === row.sequence);
const versions = { proxy: "2.123.11", contract: "0.21.0", server: "0.79.9", addon: null };
function fixture({ quality = null, laterClock = false, laterInventory = false, interveningAudioState = null, recoverSound = false } = {}) {
  const v = viewer("native-relations-page", { setup: { route: "hls", audio: "separate", subtitles: "off" } });
  const scope = { ...v.scope, revision: 3, generation: 2 };
  v.write(101, "action", { ...v.intent, revision: 3, phase: "revise" });
  const remoteOwner = "native-relations-proxy", proxy = [];
  const p = (at, event, fields) => {
    const row = { version: 2, producer: "proxy", incarnation: remoteOwner, sequence: proxy.length + 1, at, event, ...fields };
    proxy.push(row); return row;
  };
  p(90000, "stream", { phase: "begin" });
  const be = (at, row, op, kind, phase, fields) => v.edge(at, row, op, kind, phase, { scope, ...fields });
  const pe = (at, row, op, kind, phase, fields) => p(at, "delivery-edge", { scope, row, op, kind, phase, ...fields });
  const cut = (at, id, kind, row) => v.write(at, "delivery-cut", { scope, cut: id, kind, originAt: v.origin, op: row.op,
    player: row.player, selection: row.selection, item: row.item });
  be(102, "AudioList", "audio-inventory", "inventory", "end",
    { player: "native-player", selection: "sound-selection", audioState: "separate", trackCount: 1, outcome: "success" });
  be(103, "Quality", "picture-applied", "picture-quality", "end", { player: "native-player", selection: "picture-selection", outcome: "success" });
  const media = type => ({ player: "native-player", selection: type === "video" ? "picture-selection" : "sound-selection",
    stream: type === "video" ? "main" : "alt-audio", track: type === "video" ? "picture-track" : "sound-track",
    sn: type === "video" ? 3 : 8, level: 0, cc: 4, part: 0 });
  let remoteAt = 90000;
  function transfer(type, init, from, to) {
    const id = type + (init ? "-init" : "-media"), op = id + "-envelope", item = id + "-item";
    const info = { ...media(type), item, ...(init ? { sn: "init" } : {}), attempt: 0 };
    const request = id + "-request", wire = id + "-wire", traffic = init ? "init" : "media", size = init ? 21 : 100;
    const bw = { request, wire, traffic, association: "browser-association", lane: "browser-media", direction: "down" };
    const pw = { request, wire, traffic, association: "remote-association", lane: "remote-media", direction: "down" };
    const browserRow = init ? type === "video" ? "B6.v" : "B6.a.i" : type === "video" ? "B7.v" : "B7.a";
    const proxyRow = init ? type === "video" ? "P13.v" : "P13.a" : type === "video" ? "P12.v" : "P12.a";
    const loadOp = id + "-loader", intake = id + "-intake", file = id + "-file";
    const counter = (write, at, fields) => write(at, "delivery-counter", { scope, ...fields });
    be(from, "Drain", op, "request-dispatch", "dispatch", { ...bw, ...info, direction: "up" });
    be(from, browserRow, loadOp, init ? "init-map" : "fragment", "begin", { ...bw, ...info });
    pe(remoteAt, "Drain", intake, "request-intake", "receive", { ...pw, direction: "up" });
    pe(remoteAt + 1, proxyRow, file, init ? "init-lookup" : "fragment-route", "begin", { ...pw, output: "output", item });
    pe(remoteAt + 2, proxyRow, file, init ? "init-file" : "fragment-ready", "end",
      { ...pw, output: "output", item, ...(init ? { initMode: "opening-file" } : {}), sizeBytes: size, outcome: "success" });
    counter(p, remoteAt + 2, { ...pw, op: intake, layer: "body-read", counter: id + "-read", mark: "first", bytes: 0, totalBytes: size });
    counter(p, remoteAt + 3, { ...pw, op: intake, layer: "body-read", counter: id + "-read", mark: "last", bytes: size, totalBytes: size });
    const done = pe(remoteAt + 4, "Drain", intake, "done-marker", "dispatch", pw);
    remoteAt += 10;
    be(to, "Drain", op, "response-receive", "receive", { ...bw, ...info, frameKind: "header", status: 200, sizeBytes: 31 });
    be(to, "Drain", op, "done-marker", "receive", { ...bw, ...info, predecessor: point(done), startedAt: from, endedAt: to });
    counter(v.write, to, { ...bw, op, layer: "body-received", counter: id + "-received", mark: "last", bytes: size, totalBytes: size });
    const body = be(to, browserRow, loadOp, "body-validated", "end", { ...bw, ...info, sizeBytes: size, outcome: "success" });
    const admission = be(to, "Drain", op, "transfer-accepted", "end", { ...bw, ...info, sizeBytes: size, outcome: "success" });
    counter(v.write, to, { ...bw, op, layer: "body-accepted", counter: id + "-accepted", mark: "terminal", bytes: size, totalBytes: size });
    return { info, request, wire, body, admission };
  }
  function parse(type, mediaTransfer, predecessor, at) {
    const { attempt: _attempt, ...info } = mediaTransfer.info;
    const parent = { ...info, chunk: type + "-chunk", request: mediaTransfer.request, wire: mediaTransfer.wire };
    const row = type === "video" ? "B8.v" : "B8.a";
    const dispatch = be(at, row, type + "-parse", "parse-dispatch", "dispatch", { ...parent, predecessor: point(predecessor) });
    const result = be(at + 1, row, dispatch.op, "parse-result", "end", { ...parent, outcome: "success" });
    return { dispatch, result };
  }
  function appendInit(type, map, parseResult, at) {
    const { attempt: _attempt, ...init } = map.info;
    const row = type === "video" ? "B10.v" : "B10.a";
    const physical = { player: init.player, selection: init.selection, buffer: type + "-buffer", trackType: type };
    const fields = { ...init, chunk: parseResult.chunk, trackType: type };
    const queue = be(at, row, type + "-append-init", "append-init", "queue", { ...fields, predecessor: point(parseResult) });
    const creation = be(at + 1, "B9", type + "-create", "buffer-created", "end", { ...physical, outcome: "success" });
    be(at + 1, "B9", type + "-attach", "buffer-attached", "end",
      { ...physical, track: init.track, stream: init.stream, item: init.item, outcome: "success", predecessor: point(creation) });
    const dispatch = be(at + 2, row, queue.op, "append-init", "dispatch", { ...fields, ...physical, attempt: 0, predecessor: point(queue) });
    const ack = be(at + 3, row, queue.op, "append-init", "ack", { ...fields, ...physical, attempt: 0, outcome: "success", predecessor: point(dispatch) });
    v.write(at + 3, "delivery-range", { scope, ...physical, track: init.track, op: ack.op, item: init.item, chunk: fields.chunk,
      attempt: 0, snapshot: type + "-init-range", phase: "ack", ranges: [] });
    return { queue, dispatch, ack, cut: cut(at + 4, type + "-init-observed", "buffer-observed", ack) };
  }
  const videoMap = transfer("video", true, 104, 106);
  const videoBody = transfer("video", false, 107, 109);
  const audioMap = transfer("audio", true, 110, 112);
  const audioBody = transfer("audio", false, 113, 115);
  const video = parse("video", videoBody, videoBody.body, 116);
  const videoInit = appendInit("video", videoMap, video.result, 118);
  const { attempt: _attempt, ...picture } = videoBody.info;
  const available = be(123, "AudioClock", "main-clock", "clock-available", "ready",
    { ...picture, chunk: video.result.chunk, predecessor: point(video.result) });
  if (quality) be(124, "Quality", "later-picture-selection", "picture-quality", "end",
    { player: picture.player, selection: quality, outcome: "success" });
  if (laterClock) be(124, "AudioClock", "later-main-clock", "clock-available", "ready",
    { ...picture, chunk: video.result.chunk, predecessor: point(video.result) });
  const { attempt: _audioAttempt, ...sound } = audioBody.info;
  if (interveningAudioState) be(124, "AudioList", "changed-audio-inventory", "inventory", interveningAudioState === "unknown" ? "observe" : "end",
    { player: sound.player, selection: sound.selection, audioState: interveningAudioState,
      ...(interveningAudioState === "unknown" ? { reason: "audio-unknown" } : { outcome: "success" }) });
  if (recoverSound) be(124, "AudioList", "restored-audio-inventory", "inventory", "end",
    { player: sound.player, selection: sound.selection, audioState: "separate", trackCount: 1, outcome: "success" });
  const consumed = be(125, "AudioClock", "audio-clock-use", "clock-consumed", "release",
    { ...sound, chunk: "audio-chunk", predecessor: point(available) });
  const applied = be(126, "AudioClock", consumed.op, "clock-consumed", "end",
    { ...sound, chunk: consumed.chunk, outcome: "success", predecessor: point(consumed) });
  const audio = parse("audio", audioBody, consumed, 127);
  const parsedCut = cut(130, "audio-parsed", "parsed", audio.result);
  const audioInit = appendInit("audio", audioMap, audio.result, 131);
  if (laterInventory) {
    be(139, "B6.a.p", "earlier-audio-playlist", "parse-playlist", "end",
      { player: "native-player", selection: "sound-selection", stream: "alt-audio", outcome: "success" });
    v.write(140, "action", { ...v.intent, revision: 4, phase: "revise" });
    be(141, "AudioList", "current-audio-inventory", "inventory", "end", { scope: { ...scope, revision: 4 },
      player: "native-player", selection: "sound-selection", audioState: "separate", trackCount: 1, outcome: "success" });
  }
  v.end(150, laterInventory ? "success" : "failed", { revision: laterInventory ? 4 : 3 });
  v.close();
  p(remoteAt, "stream", { phase: "end", highWater: proxy.length + 1 });
  return { v, proxy, rows: [...v.rows, ...proxy], videoMap, videoBody, audioMap, audioBody, video, audio, videoInit, audioInit,
    available, consumed, applied, parsedCut, scope };
}
function entries(rows) {
  const roleLines = new Map();
  return rows.map(record => {
    assert.equal(validateActualTrace(record), null, JSON.stringify(record));
    const role = record.producer === "worker" ? "proxy" : record.producer;
    const line = (roleLines.get(role) ?? 0) + 1;
    roleLines.set(role, line);
    return { record, source: { role, line, owner: record.incarnation, sequence: record.sequence } };
  });
}
function model(t, rows = t.rows) {
  const input = entries(rows);
  const lifecycle = actionLifecycle(input, t.v.selected, { prospective: true });
  const graph = buildPhysical(input, { scope: lifecycle.scope, prospective: true, audit: true });
  const operations = projectOperations(input, t.v.selected, lifecycle, graph, [], { producerVersions: versions, audit: true });
  return { ...graph, operations: operations.operations };
}
const edged = (graph, from, to) => graph.physical.edges.find(edge => edge.kind === "dependency" && edge.from === slot(from) && edge.to === slot(to));
function exactEdge(graph, from, to) {
  const edge = edged(graph, from, to);
  assert.ok(edge && seen(edge.evidence, from) && seen(edge.evidence, to), from.kind + " -> " + to.kind);
  assert.ok(!graph.diagnostics.some(row => row.source && seen([row.source], to) && ["stale-identity", "missing-dependency"].includes(row.code)));
}
const mutate = (t, row, fields) => t.rows.map(record => record === row ? { ...record, ...fields } : record);
const remove = (t, row) => t.rows.filter(record => record !== row);
const proof = (t, cut, rows = t.rows) => reconstructDeliveryCut(rows, { ...t.scope, cut: cut.cut });
const item = (result, id) => result.items.find(row => row.item === id);
function duplicateDispatch(t, parse, append) {
  // A distinct native slot, not repeat delivery. Renumber every later
  // browser slot and exact predecessor locator, preserving causal identity.
  const owner = parse.dispatch.incarnation, atSequence = parse.result.sequence;
  const moved = new Map();
  const rows = t.rows.flatMap(row => {
    const next = { ...row };
    if (row.incarnation === owner && row.sequence >= atSequence) next.sequence++;
    if (row.incarnation === owner && row.event === "stream" && row.phase === "end") next.highWater++;
    if (row.predecessor?.owner === owner && row.predecessor.sequence >= atSequence)
      next.predecessor = { ...row.predecessor, sequence: row.predecessor.sequence + 1 };
    moved.set(row, next);
    return row === parse.result ? [{ ...parse.dispatch, sequence: atSequence }, next] : [next];
  });
  return { rows, parser: moved.get(parse.result), queue: moved.get(append.queue), cut: moved.get(append.cut) };
}

test("exact native derived video and audio init queues link their distinct parent parser without claiming media service", { timeout: 10000 }, () => {
  const t = fixture();
  const pairs = [[t.videoMap, t.video, t.videoInit], [t.audioMap, t.audio, t.audioInit]];
  for (const [map, parse, append] of pairs) {
    const parsed = parse.result;
    const oracle = item(proof(t, append.cut), map.info.item);
    assert.equal(oracle?.transfer.state, "completed");
    assert.equal(oracle.page.state, "completed");
    assert.ok(oracle.page.predecessors.concat(oracle.buffers.flatMap(row => row.evidence)).some(loc => loc.sequence === parsed.sequence && loc.owner === parsed.incarnation));
    assert.deepEqual(oracle.buffers.find(row => row.state === "completed")?.ranges, []);
    for (const [label, rows] of [
      ["wrong chunk", mutate(t, append.queue, { chunk: "wrong-chunk" })],
      ["wrong player", mutate(t, append.queue, { player: "wrong-player" })],
      ["wrong selection", mutate(t, append.queue, { selection: "wrong-selection" })],
      ["wrong scope", mutate(t, append.queue, { scope: { ...t.scope, revision: 2 } })],
      ["wrong track", mutate(t, append.queue, { track: "wrong-track" })],
      ["wrong stream", mutate(t, append.queue, { stream: append.queue.stream === "main" ? "alt-audio" : "main" })],
      ["wrong predecessor", mutate(t, append.queue, { predecessor: point(map.body) })],
      ["missing own init body", remove(t, map.body)],
      ["missing map transfer acceptance", remove(t, map.admission)],
      ["missing parent parse dispatch", remove(t, parse.dispatch)]
    ]) {
      assert.ok(!edged(model(t, rows), parsed, append.queue), label);
      assert.notEqual(item(proof(t, append.cut, rows), map.info.item)?.page.state, "completed", label);
    }
    const duplicate = duplicateDispatch(t, parse, append);
    assert.ok(!edged(model(t, duplicate.rows), duplicate.parser, duplicate.queue), "ambiguous distinct native parse dispatch");
    assert.notEqual(item(proof(t, duplicate.cut, duplicate.rows), map.info.item)?.page.state, "completed");
  }
  const graph = model(t);
  for (const [_map, parse, append] of pairs) {
    exactEdge(graph, parse.result, append.queue);
    exactEdge(graph, append.queue, append.dispatch);
    assert.ok(graph.operations.filter(op => op.evidence.some(loc => seen([loc], append.queue))).every(op => op.service === null && op.work === null));
  }
});

test("current main-video clock release proves exact alternate audio parser and apply only with same native player and cc", { timeout: 10000 }, () => {
  const t = fixture();
  const used = item(proof(t, t.parsedCut), t.audioBody.info.item);
  assert.ok(used?.page.predecessors.some(loc => loc.owner === t.available.incarnation && loc.sequence === t.available.sequence));
  for (const [label, rows] of [
    ["wrong discontinuity", mutate(t, t.consumed, { cc: 5 })],
    ["wrong player", mutate(t, t.consumed, { player: "wrong-player" })],
    ["wrong scope", mutate(t, t.consumed, { scope: { ...t.scope, revision: 2 } })],
    ["unproved clock", remove(t, t.video.dispatch)],
    ["wrong anchor", mutate(t, t.consumed, { predecessor: point(t.video.result) })]
  ]) {
    const graph = model(t, rows);
    assert.ok(!edged(graph, t.available, t.consumed), label);
    assert.ok(!edged(graph, t.consumed, t.audio.dispatch), label);
  }
  for (const fields of [{ item: "foreign-item" }, { selection: "foreign-selection" }, { track: "foreign-track" },
    { request: "foreign-request" }, { wire: "foreign-wire" }]) {
    const rows = mutate(t, t.audio.dispatch, fields);
    assert.ok(!edged(model(t, rows), t.consumed, t.audio.dispatch), JSON.stringify(fields));
  }
  const stale = fixture({ quality: "different-picture-selection" });
  const old = item(proof(stale, stale.parsedCut), stale.audioBody.info.item);
  assert.ok(!old.page.predecessors.some(loc => loc.sequence === stale.available.sequence));
  assert.ok(!edged(model(stale), stale.available, stale.consumed));
  const replaced = fixture({ laterClock: true });
  const latest = item(proof(replaced, replaced.parsedCut), replaced.audioBody.info.item);
  assert.ok(!latest.page.predecessors.some(loc => loc.sequence === replaced.available.sequence));
  assert.ok(!edged(model(replaced), replaced.available, replaced.consumed));
  const graph = model(t);
  exactEdge(graph, t.video.result, t.available);
  exactEdge(graph, t.available, t.consumed);
  exactEdge(graph, t.consumed, t.applied);
  exactEdge(graph, t.consumed, t.audio.dispatch);
  exactEdge(graph, t.audio.dispatch, t.audio.result);
  const prefix = model(t, t.rows.filter(row => row.incarnation !== t.consumed.incarnation || row.sequence < t.consumed.sequence));
  assert.ok(!edged(prefix, t.available, t.consumed));
});

test("current revision same-player separate-audio inventory does not prove retained earlier playlist", { timeout: 10000 }, () => {
  const t = fixture({ laterInventory: true });
  const playlist = model(t).operations.filter(op => op.key === "B6.a.p" && op.identity.revision === 4);
  assert.ok(playlist.some(op => op.applicability === "required" && op.state === "unknown"));
  assert.ok(!playlist.some(op => op.state === "completed" || op.state === "cached"));
});

test("standard and selected audit preserve exact native relation locators at the admitted append cut", { timeout: 20000 }, context => {
  const t = fixture(), dir = mkdtempSync(join(tmpdir(), "native-relation-audit-"));
  context.after(() => rmSync(dir, { recursive: true, force: true }));
  const captures = { browser: { format: "typed-v2", mode: "stream", owners: [{ incarnation: t.v.scope.page }] },
    proxy: { format: "typed-v2", mode: "stream", owners: [{ incarnation: t.proxy[0].incarnation }] } };
  const manifest = { version: 1, producerVersions: versions, captures, actions: [t.v.selected] };
  const inputs = {}, captured = { browser: t.v.rows, proxy: t.proxy };
  for (const [role, rows] of Object.entries(captured)) {
    const data = rows.map(row => JSON.stringify(row) + "\n").join("");
    const name = role + ".ndjson";
    inputs[role] = join(dir, name);
    writeFileSync(inputs[role], data);
    captures[role].fragments = [{ id: role, path: name, bytes: Buffer.byteLength(data), records: rows.length, sourceLineStart: 1,
      sha256: createHash("sha256").update(data).digest("hex") }];
  }
  const auditManifest = join(dir, "audit.json"), standardManifest = join(dir, "standard.json"), output = join(dir, "selected");
  writeFileSync(auditManifest, JSON.stringify(manifest));
  for (const capture of Object.values(captures)) delete capture.fragments;
  writeFileSync(standardManifest, JSON.stringify(manifest));
  const script = fileURLToPath(new URL("../../scripts/check-first-frame-trace.mjs", import.meta.url));
  const guard = fileURLToPath(new URL("./support/refuse-torrent.cjs", import.meta.url));
  function run(args) {
    const child = spawnSync(process.execPath, ["--require", guard, script, ...args],
      { encoding: "utf8", timeout: 5000, maxBuffer: 8 * 1024 * 1024 });
    assert.ifError(child.error); assert.equal(child.signal, null); assert.ok(child.stdout, child.stderr);
    const report = JSON.parse(child.stdout);
    assert.ok([0, 1].includes(child.status), JSON.stringify(report.diagnostics));
    return report;
  }
  const standard = run(["--scenario", standardManifest, "--browser", inputs.browser, "--proxy", inputs.proxy]);
  const std = standard.actions[0].cuts.find(cut => cut.sequence === t.audioInit.cut.sequence);
  assert.ok(std);
  const audition = run(["--audit", "--scenario", auditManifest, "--page", t.v.scope.page, "--action", t.v.scope.action,
    "--output-dir", output, "--cut-sequence", String(t.audioInit.cut.sequence), "--cut-kind", std.kind]);
  const rows = section => audition.audit.parts.filter(part => part.section === section).flatMap(part => {
    const bytes = readFileSync(join(output, part.path));
    assert.equal(createHash("sha256").update(bytes).digest("hex"), part.sha256);
    return bytes.toString("utf8").trim().split("\n").filter(Boolean).map(line => JSON.parse(line));
  });
  const selected = rows("cuts")[0];
  const edgeKey = edge => JSON.stringify([edge.from, edge.to, edge.kind]);
  const global = new Map(rows("edges").map(edge => [edgeKey(edge), edge]));
  const edges = rows("cut-graph").filter(row => row.section === "edges").map(row => row.value ?? global.get(row.key));
  for (const [from, to] of [[t.video.result, t.videoInit.queue], [t.available, t.consumed], [t.consumed, t.audio.dispatch],
    [t.audio.dispatch, t.audio.result], [t.audio.result, t.audioInit.queue]]) {
    const standardGraph = { physical: std.facts.physical, diagnostics: std.facts.diagnostics };
    const auditGraph = { physical: { edges }, diagnostics: selected.facts.diagnostics };
    exactEdge(standardGraph, from, to);
    exactEdge(auditGraph, from, to);
    const rich = edged(auditGraph, from, to);
    assert.deepEqual({ ...rich, evidence: rich.evidence.map(({ fragment, fragmentLine, sourceLine, ...native }) => {
      assert.equal(fragment, native.role);
      assert.equal(fragmentLine, native.line);
      assert.equal(sourceLine, fragmentLine);
      const record = captured[native.role][fragmentLine - 1];
      assert.deepEqual([record.incarnation, record.sequence], [native.owner, native.sequence]);
      return native;
    }) }, edged(standardGraph, from, to));
  }
});

// Insert a distinct native slot without artificial gaps or stale predecessor
// references. Every changed locator remains an exact native sequence.
function insertBefore(t, before, extra) {
  const owner = before.incarnation, sequence = before.sequence;
  const rows = t.rows.flatMap(row => {
    const next = { ...row };
    if (row.incarnation === owner && row.sequence >= sequence) next.sequence++;
    if (row.incarnation === owner && row.event === "stream" && row.phase === "end") next.highWater++;
    if (row.predecessor?.owner === owner && row.predecessor.sequence >= sequence)
      next.predecessor = { ...row.predecessor, sequence: row.predecessor.sequence + 1 };
    return row === before ? [{ ...extra, incarnation: owner, sequence, at: before.at }, next] : [next];
  });
  const shifted = row => rows.find(value => value.incarnation === row.incarnation &&
    value.sequence === row.sequence + Number(row.incarnation === owner && row.sequence >= sequence));
  return { rows, shifted };
}

test("derived init requires exact unique native wire peer, endpoint and counter history, including implicit final receipt", { timeout: 10000 }, () => {
  const t = fixture(), map = t.videoMap, queue = t.videoInit.queue, parse = t.video.result, cut = t.videoInit.cut;
  const withWire = (kind, phase) => t.rows.find(row => row.wire === map.wire && row.kind === kind && row.phase === phase);
  const header = withWire("response-receive", "receive");
  const receipt = withWire("done-marker", "receive"), sent = withWire("done-marker", "dispatch");
  const intake = withWire("request-intake", "receive"), dispatch = withWire("request-dispatch", "dispatch");
  const acceptedCounter = t.rows.find(row => row.wire === map.wire && row.layer === "body-accepted");
  const arrival = t.rows.find(row => row.wire === map.wire && row.layer === "body-received");
  assert.equal(validateActualTrace({ ...dispatch, direction: "down" })?.reason, "invalid-fields");
  const negatives = [
    ["header lane", mutate(t, header, { lane: "foreign-lane" })],
    ["header association", mutate(t, header, { association: "foreign-association" })],
    ["admission attempt", mutate(t, map.admission, { attempt: 1 })],
    ["implicit receipt missing peer", t.rows.map(row => row === receipt ? { ...row, predecessor: undefined } :
      row === sent ? { ...row, request: "foreign-request" } : row)],
    ["implicit receipt missing intake", t.rows.map(row => row === receipt ? { ...row, predecessor: undefined } :
      row === intake ? { ...row, request: "foreign-request" } : row)]
  ];
  for (const [label, rows] of negatives) {
    assert.notEqual(item(proof(t, cut, rows), map.info.item)?.transfer.state, "completed", label);
    assert.ok(!edged(model(t, rows), parse, queue), label);
  }
  for (const [label, before, extra] of [
    ["distinct dispatch on same wire", header, { ...dispatch, op: "other-envelope" }],
    ["ambiguous implicit intake", sent, { ...intake, op: "other-intake" }],
    ["ambiguous implicit final", sent, { ...sent, op: "other-final" }],
    ["counter after terminal", acceptedCounter, { ...acceptedCounter }],
    ["counter first after arrival", map.body, { ...arrival, mark: "first", bytes: 0 }]
  ]) {
    const added = insertBefore(t, before, extra);
    const rows = label.startsWith("ambiguous implicit") ? added.rows.map(row =>
      row === added.shifted(receipt) ? { ...row, predecessor: undefined } : row) : added.rows;
    assert.notEqual(item(proof(t, added.shifted(cut), rows), map.info.item)?.transfer.state, "completed", label);
    assert.ok(!edged(model(t, rows), added.shifted(parse), added.shifted(queue)), label);
  }
  const implicit = mutate(t, receipt, { predecessor: undefined });
  assert.equal(item(proof(t, cut, implicit), map.info.item)?.transfer.state, "completed");
  exactEdge(model(t, implicit), parse, queue);
});

test("latest current same-player audio inventory retracts previous separate selection until fresh observed recovery", { timeout: 10000 }, () => {
  for (const state of ["absent", "muxed", "unknown"]) {
    const t = fixture({ interveningAudioState: state });
    const graph = model(t);
    assert.ok(!edged(graph, t.available, t.consumed), state);
    assert.ok(!edged(graph, t.consumed, t.audio.dispatch), state);
  }
  for (const state of ["absent", "muxed", "unknown"]) {
    const recovered = fixture({ interveningAudioState: state, recoverSound: true });
    const valid = model(recovered);
    exactEdge(valid, recovered.available, recovered.consumed);
    exactEdge(valid, recovered.consumed, recovered.audio.dispatch);
  }
});

const R6_BACKGROUND = { timeout: 10000 };
function pendingVideo({ after = true, wrongRequest = false, actual = false, wrongWire = false } = {}) {
  const t = fixture();
  const { v, proxy, scope } = t;
  const oldTerminal = v.rows.find(row => row.event === "action" && row.phase === "end");
  v.rows.splice(v.rows.indexOf(oldTerminal));
  const remoteEnd = proxy.pop();
  assert.equal(remoteEnd.event, "stream");
  const owner = proxy[0].incarnation;
  const p = (at, event, fields) => { const record = { version: 2, producer: "proxy", incarnation: owner, sequence: proxy.length + 1, at, event, ...fields }; proxy.push(record); return record; };
  const item = "background-picture", output = "current-output", request = "new-native-request", wire = "new-native-wire";
  const time = after ? 160 : 145;
  const b = { request, wire, association: "browser-native-association", lane: "browser-native-lane", traffic: "media", player: "native-player", selection: "video-selection", item, stream: "main", attempt: 0, sn: 7 };
  const dispatch = () => {
    if (actual) {
      const gate = v.edge(time, "B7.v", "background-loader", "loader-gate", "release", { scope, ...b, direction: "down" });
      v.edge(time, "Demand", "background-loader", "demand-release", "release", { scope, ...b, direction: "down" });
      v.edge(time, "Drain", "background-loader", "request-dispatch", "dispatch", { scope, ...b, direction: "up" });
      v.edge(time, "B7.v", "background-loader", "fragment", "dispatch", { scope, ...b, direction: "down", predecessor: point(gate) });
    } else {
      v.edge(time, "Drain", "background-dispatch", "request-dispatch", "dispatch", { scope, ...b, direction: "up" });
      v.edge(time, "B7.v", "background-loader", "fragment", "begin", { scope, ...b, direction: "down" });
    }
  };
  if (!after) dispatch(); const terminal = v.end(150, "success", { revision: scope.revision }); if (after) dispatch(); v.close();
  const r = { scope, request: wrongRequest ? "foreign-request" : request, wire: wrongWire ? "foreign-wire" : wire, association: "remote-native-association", lane: "remote-native-lane", traffic: "media" };
  p(remoteEnd.at + 1, "delivery-edge", { ...r, row: "Drain", op: "background-intake", kind: "request-intake", phase: "receive", direction: "up" });
  const remoteMedia = { output, item: actual ? "independent-proxy-item" : item, sn: 7, ...(!actual ? { attempt: 0 } : {}) };
  p(remoteEnd.at + 2, "delivery-edge", { ...r, row: "P12.v", op: "background-video-route", kind: "fragment-route", phase: "begin", ...remoteMedia });
  const held = p(remoteEnd.at + 3, "delivery-edge", { ...r, row: "P12.v", op: "background-video-route", kind: "fragment-held", phase: "block", reason: "producer-pending", ...remoteMedia });
  p(remoteEnd.at + 4, "stream", { phase: "end", highWater: proxy.length + 1 });
  return { v, terminal, held, rows: [...v.rows, ...proxy] };
}
test("R6 new exact postterminal pending video request remains visible without earlier first-frame closure obligation", R6_BACKGROUND, () => {
  const inspect = (t, rows = t.rows, prospective = false) => {
    const input = entries(rows), life = actionLifecycle(input, t.v.selected, { prospective });
    const graph = buildPhysical(input, { scope: life.scope, prospective });
    return projectOperations(input, t.v.selected, life, graph, [], { producerVersions: { ...versions, contract: "0.23.0" } });
  };
  const t = pendingVideo(), result = inspect(t);
  const operation = result.operations.find(op => op.key === "P12.v" && op.identity.op === t.held.op);
  assert.ok(operation && seen(operation.evidence, t.held));
  assert.ok(!result.diagnostics.some(row => row.row === "P12.v" && row.identity?.op === t.held.op && ["missing-operation", "missing-terminal"].includes(row.code)));
  assert.ok(!["completed", "cached"].includes(operation.state)); assert.equal(operation.service, null);
  for (const options of [{ after: false }, { wrongRequest: true }, { actual: true, after: false }, { actual: true, wrongWire: true }]) {
    const other = pendingVideo(options), negative = inspect(other);
    assert.ok(negative.diagnostics.some(row => row.row === "P12.v" && row.identity?.op === other.held.op && ["missing-operation", "missing-terminal"].includes(row.code)), JSON.stringify(options));
  }
  const actual = pendingVideo({ actual: true }), actualResult = inspect(actual);
  const actualOperation = actualResult.operations.find(op => op.key === "P12.v" && op.identity.op === actual.held.op);
  assert.ok(actualOperation && seen(actualOperation.evidence, actual.held));
  assert.ok(!actualResult.diagnostics.some(row => row.row === "P12.v" && row.identity?.op === actual.held.op && ["missing-operation", "missing-terminal"].includes(row.code)));
  assert.ok(!["completed", "cached"].includes(actualOperation.state)); assert.equal(actualOperation.service, null);
  const previous = inspect(t, t.rows.filter(row => row.producer === "browser" && row.sequence <= t.terminal.sequence), true);
  assert.ok(!previous.operations.some(op => op.identity.op === t.held.op));
});

function detachedRun({ detach = true, reattach = false, wrongJob = false, output = "native-run-output" } = {}) {
  const t = fixture();
  const { v, proxy, scope } = t;
  const terminal = v.rows.find(row => row.event === "action" && row.phase === "end"); terminal.outcome = "success";
  const end = proxy.pop(), owner = proxy[0].incarnation;
  let at = end.at + 1;
  const p = (event, fields) => { const record = { version: 2, producer: "proxy", incarnation: owner, sequence: proxy.length + 1, at: at++, event, ...fields }; proxy.push(record); return record; };
  const run = "competing-run", segment = "competing-segment-envelope", memory = "competing-memory", opening = "competing-open";
  const link = (job, relation, value) => p("work-link", { job, relation, value });
  const envelope = job => p("work-link", { job, relation: "envelope", relatedJob: segment, relatedJobOwner: owner });
  const dependency = (job, phase) => p("dependency", { page: scope.page, action: scope.action, revision: scope.revision, job, jobOwner: owner, phase });
  p("job", { job: segment, process: "P8.v", resource: "competing-input", phase: "start" });
  link(segment, "run", run); link(segment, "segment", 7); link(segment, "output", output);
  const startMemory = p("job", { job: memory, process: "Memory", resource: "encoder-slots", phase: "start" });
  envelope(memory); link(memory, "run", run); link(memory, "segment", 7); link(memory, "output", output);
  dependency(memory, "attach");
  const requested = p("work-claim", { job: memory, claim: "competing-slot", resource: "encoder-slots", kind: "slot", phase: "requested", amount: 1, unit: "count" });
  const startOpen = p("job", { job: opening, process: "Open", resource: "encoder", phase: "start" });
  envelope(opening); link(opening, "run", run); link(opening, "segment", 7); link(opening, "output", output);
  dependency(opening, "attach");
  const granted = p("work-claim", { job: memory, claim: "competing-slot", resource: "encoder-slots", kind: "slot", phase: "granted", amount: 1, unit: "count" });
  p("work-member", { job: opening, resource: "encoder", scope: run, kind: "active", phase: "join" });
  const unavailable = p("work-service", { job: opening, sample: "competing-native-open", resource: "encoder", kind: "open", sampleStart: startOpen.at, sampleEnd: at,
    provenance: "unavailable", reason: "device-unavailable" });
  const progress = p("quantity", { job: opening, unit: "seconds", total: 24, done: 4, remaining: 20, activeMs: 1,
    sampleStart: startOpen.at, sampleEnd: at, provenance: "measured" });
  const detached = detach ? [dependency(wrongJob ? "unrelated-memory" : memory, "detach"), dependency(wrongJob ? "unrelated-open" : opening, "detach")] : [];
  if (reattach) { dependency(memory, "attach"); dependency(opening, "attach"); }
  p("stream", { phase: "end", highWater: proxy.length + 1 });
  return { ...t, terminal, memory, opening, startMemory, startOpen, requested, granted, unavailable, progress, detached, rows: [...v.rows, ...proxy] };
}
test("R6 exact admitted dependency detach removes only retrospective action terminal obligation for ongoing Memory/Open", R6_BACKGROUND, () => {
  const inspect = (t, rows = t.rows, prospective = false) => {
    const input = entries(rows), life = actionLifecycle(input, t.v.selected, { prospective });
    const graph = buildPhysical(input, { scope: life.scope, prospective });
    const result = projectOperations(input, t.v.selected, life, graph, [], { producerVersions: { ...versions, contract: "0.23.0" } });
    return { ...result, graph };
  };
  const missing = (result, key, job) => result.diagnostics.some(row => row.row === key && row.identity?.job === job && ["missing-operation", "missing-terminal"].includes(row.code));
  const t = detachedRun(), result = inspect(t);
  const previous = inspect(t, t.rows.filter(row => row.producer === "browser" ? row.sequence <= t.terminal.sequence : row.sequence < t.detached[0].sequence), true);
  for (const [key, job] of [["Memory", t.memory], ["Open", t.opening]]) {
    assert.ok(previous.operations.some(op => op.key === key && op.identity.job === job && !["completed", "cached"].includes(op.state)), key);
    assert.ok(missing(previous, key, job), key);
  }
  for (const [key, job] of [["Memory", t.memory], ["Open", t.opening]]) {
    const op = result.operations.find(row => row.key === key && row.identity.job === job);
    assert.ok(op, key);
    assert.ok(!missing(result, key, job), key);
    assert.ok(!["completed", "cached"].includes(op.state)); assert.equal(op.service, null);
    assert.ok(result.graph.physical.jobs.some(value => value.job === job && value.intervals.some(span => span.end === null)), key);
  }
  const sameSpelling = detachedRun({ output: "output" }), sameResult = inspect(sameSpelling);
  for (const [key, job] of [["Memory", sameSpelling.memory], ["Open", sameSpelling.opening]]) assert.ok(!missing(sameResult, key, job), key);
  for (const options of [{ detach: false }, { reattach: true }, { wrongJob: true }]) {
    const other = detachedRun(options), negative = inspect(other);
    assert.ok(negative.diagnostics.some(row => ["Memory", "Open"].includes(row.row) && [other.memory, other.opening].includes(row.identity?.job) && ["missing-operation", "missing-terminal"].includes(row.code)), JSON.stringify(options));
  }
});

import { readFileSync } from "node:fs";

const versions = { proxy: "2.123.0", contract: "0.18.0", server: "0.79.5", addon: "0.110.0" };
const capture = (records, mode) => ({
  format: "typed-v2", mode,
  owners: [...new Set(records.map(row => row.incarnation))].map(incarnation => ({ incarnation }))
});

export const point = row => ({ owner: row.incarnation, sequence: row.sequence, op: row.op, phase: row.phase });

function stream(producer, incarnation, start) {
  const rows = [];
  const write = (at, event, fields = {}) => {
    const row = { version: 2, producer, incarnation, sequence: rows.length + 1, at, event, ...fields };
    rows.push(row);
    return row;
  };
  write(start, "stream", { phase: "begin" });
  return { incarnation, rows, write, close: () => write(rows.at(-1).observedAt ?? rows.at(-1).at,
    "stream", { phase: "end", highWater: rows.length + 1 }) };
}

export function viewer(page, { origin = 100, kind = "open", setup = {}, deferred = false } = {}) {
  const owner = stream("browser", page, origin);
  const action = "viewer-action";
  const input = `${page}-gesture`;
  const scope = { page, action, revision: 1, consumer: `${page}-consumer`, seekId: kind === "seek" ? "exact-seek" : null, generation: 1 };
  const intent = { page, action, revision: scope.revision, originAt: origin, kind };
  const gesture = { page, input, kind, originAt: origin };
  owner.write(origin, "input", { ...gesture, phase: "begin" });
  owner.write(origin, "action", { ...intent, phase: "begin" });
  owner.write(origin, "identity", { page, action, revision: scope.revision, input });
  if (!deferred) owner.write(origin, "input", { ...gesture, phase: "end", outcome: "success", endedAt: origin });
  return {
    ...owner, scope, intent, gesture, origin,
    selected: { page, action, kind, setup },
    end: (at, outcome = "success", fields = {}) => owner.write(at, "action", { ...intent, phase: "end", outcome, endedAt: at, ...fields }),
    edge: (at, row, op, kind, phase, fields = {}) => owner.write(at, "delivery-edge", { scope, row, op, kind, phase, ...fields })
  };
}

function fixture(viewers, owners, relays = []) {
  for (const owner of [...viewers, ...owners, ...relays]) owner.close();
  const browser = viewers.flatMap(viewer => viewer.rows);
  const proxy = owners.flatMap(owner => owner.rows);
  const relay = relays.flatMap(owner => owner.rows);
  return { browser, proxy, ...(relay.length ? { relay } : {}), scenario: { version: 1, producerVersions: versions,
    captures: { browser: capture(browser, "stream"), proxy: capture(proxy, "stream"), ...(relay.length ? { relay: capture(relay, "stream") } : {}) },
    actions: viewers.map(viewer => viewer.selected) } };
}

function job(owner, at, job, process, resource, phase, fields = {}) {
  return owner.write(at, "job", { job, process, resource, phase, ...(phase === "end" ? { outcome: "success" } : {}), ...fields });
}

function depend(owner, at, viewer, job, phase, fields = {}) {
  const { page, action, revision } = viewer.scope;
  return owner.write(at, "dependency", { page, action, revision, jobOwner: owner.incarnation, job, phase, ...fields });
}

function relation(owner, at, job, relation, relatedJobOwner, relatedJob) {
  return owner.write(at, "work-link", { job, relation, relatedJobOwner, relatedJob });
}

const media = (track = "picture", extra = {}) => ({ player: "player", selection: "selection", stream: track === "picture" ? "main" : "alt-audio",
  track: `${track}-track`, item: `${track}-item`, sn: 0, level: 0, cc: 0, part: 0, ...extra });

function receive(viewer, proxy, from, to, track = "picture", partialBytes = 0, attempt) {
  const op = `${track}-transfer`;
  const row = track === "picture" ? "B7.v" : "B7.a";
  const remoteRow = track === "picture" ? "P12.v" : "P12.a";
  const scoped = { ...media(track), ...(attempt === undefined ? {} : { attempt }), request: `${track}-request`, wire: `${track}-wire`, association: "shared-link",
    lane: "media-lane", traffic: "media" };
  const counterFields = { scope: viewer.scope, request: scoped.request, wire: scoped.wire, association: scoped.association,
    lane: scoped.lane, traffic: "media", direction: "down", op, layer: "body-received", counter: `${track}-bytes`, totalBytes: 100 };
  const dispatch = viewer.edge(from, "Drain", op, "request-dispatch", "dispatch", { ...scoped, direction: "up" });
  viewer.edge(from, row, `${op}-loader`, "fragment", "begin", { ...scoped, direction: "down" });
  const remoteAt = proxy.rows[0].at + from;
  const remoteLane = { ...scoped, association: "remote-association", lane: "remote-lane" };
  const remote = (at, row, op, kind, phase, extra) => proxy.write(at, "delivery-edge", { scope: viewer.scope, ...remoteLane, row, op, kind, phase, ...extra });
  remote(remoteAt, "Drain", `intake-${op}`, "request-intake", "receive", { direction: "up" });
  remote(remoteAt + 1, remoteRow, `file-${op}`, "fragment-route", "begin", { direction: "down", output: "output" });
  remote(remoteAt + 2, remoteRow, `file-${op}`, "fragment-ready", "end", { direction: "down", output: "output", outcome: "success", sizeBytes: 100 });
  const done = remote(remoteAt + 3, "Drain", `intake-${op}`, "done-marker", "dispatch", { direction: "down" });
  viewer.edge(from, "Drain", op, "response-receive", "receive", { ...scoped, direction: "down", frameKind: "header", status: 200, sizeBytes: 10 });
  const first = viewer.write(from, "delivery-counter", { ...counterFields, mark: "first", bytes: partialBytes });
  const last = viewer.write(to, "delivery-counter", { ...counterFields, mark: "last", bytes: 100 });
  const receipt = viewer.edge(to, "Drain", op, "done-marker", "receive", { ...scoped, direction: "down", startedAt: from, endedAt: to,
    predecessor: point(done) });
  const received = viewer.edge(to, "Drain", op, "transfer-accepted", "end", { ...scoped, direction: "down", sizeBytes: 100,
    predecessor: point(receipt), outcome: "success" });
  const accepted = viewer.write(to, "delivery-counter", { ...counterFields, layer: "body-accepted", counter: `${track}-accepted`,
    mark: "terminal", bytes: 100 });
  viewer.edge(to, row, `${op}-loader`, "body-validated", "end", { ...scoped, direction: "down", sizeBytes: 100, outcome: "success" });
  viewer.write(to, "delivery-cut", { scope: viewer.scope, cut: `${op}-received`, kind: "body-accepted", originAt: viewer.origin,
    op, item: scoped.item, player: scoped.player, selection: scoped.selection, request: scoped.request });
  return { scoped, op, dispatch, received, first, last, accepted };
}

export function transferParse({ seek = false } = {}) {
  const setup = { route: "hls", audio: "none", subtitles: "off", ...(seek ? { seek: "unbuffered", targetSeconds: 30 } : {}) };
  const v = viewer("parse-page", { origin: 0, setup, kind: seek ? "seek" : "open" });
  const px = stream("proxy", "proxy", 90000);
  if (seek) v.write(0, "identity", { page: v.scope.page, action: v.scope.action, revision: v.scope.revision,
    consumer: v.scope.consumer, seekId: v.scope.seekId, request: "picture-request", attempt: 2 });
  const { scoped, received, first, last, accepted } = receive(v, px, 0, 2000, "picture", 25, seek ? 2 : undefined);
  const decoy = v.edge(2000, "Drain", "wrong-track-transfer", "transfer-accepted", "end", { ...scoped,
    ...media("sound"), direction: "down", sizeBytes: 70, outcome: "success", scope: { ...v.scope, generation: 0 } });
  const parse = v.edge(2000, "B8.v", "picture-parse", "parse-dispatch", "dispatch", { ...scoped, chunk: "picture-chunk", predecessor: point(received) });
  const parsed = v.edge(3000, "B8.v", "picture-parse", "parse-result", "end", { ...scoped, chunk: "picture-chunk",
    predecessor: point(parse), startedAt: 2000, endedAt: 3000, outcome: "success" });
  v.write(3000, "delivery-cut", { scope: v.scope, cut: "picture-parsed", kind: "parsed", originAt: v.origin, op: parsed.op, item: scoped.item });
  const terminal = v.end(3000);
  return { ...fixture([v], [px]), v, first, last, accepted, received, decoy, parse, parsed, terminal };
}

export function parseCompletionScope(stale) {
  const t = transferParse({ seek: true });
  const old = {
    attempt: { attempt: 1 },
    consumer: { scope: { ...t.parsed.scope, consumer: "previous-consumer" } },
    seek: { scope: { ...t.parsed.scope, seekId: "previous-seek" } }
  };
  // Keep the current dispatch and upstream transfer even when its only
  // terminal belongs to a different attempt, consumer, or seek.
  const current = t.parsed;
  const completion = { ...current, ...old[stale] };
  const neutral = row => ({ version: 2, producer: row.producer, incarnation: row.incarnation, sequence: row.sequence,
    at: row.at, event: "identity", page: current.scope.page, action: current.scope.action,
    revision: current.scope.revision, request: current.request });
  const browser = t.browser.map(row => row === current ? completion :
    row.event === "delivery-cut" && row.op === current.op ? neutral(row) : row);
  return { ...t, browser, completion };
}

export function releasedMedia(firstTrack, secondTrack) {
  const v = viewer("media-page", { origin: 0, setup: { route: "hls", audio: [firstTrack, secondTrack].includes("sound") ? "separate" : "none", subtitles: "off" } });
  const px = stream("proxy", "proxy", 50000);
  v.edge(0, "AudioList", "audio-choice", "inventory", "end", { audioState: v.selected.setup.audio === "none" ? "absent" : "separate", outcome: "success" });
  const tracks = [receive(v, px, 1000, 2000, firstTrack)];
  if (secondTrack) tracks.push(receive(v, px, 10000, 11000, secondTrack));
  v.end(secondTrack ? 11000 : 2000);
  return { ...fixture([v], [px]), v, tracks };
}

export function envelopeAudit() {
  const v = viewer("envelope-page", { origin: 9898.8, setup: { route: "hls" } });
  const px = stream("proxy", "proxy", 0);
  const geometry = { ...media(), buffer: "video-buffer", trackType: "video", attempt: 0 };
  v.edge(9898.8, "B8.v", "parse-zero", "parse-bound", "begin", { ...media(), startedAt: 9898.8 });
  v.edge(9904.2, "B10.v", "append-init", "append-init", "queue", { ...geometry, chunk: "init-chunk", startedAt: 9904.2 });
  v.edge(9904.6, "B12.v", "append-media", "append-media", "queue", { ...geometry, chunk: "media-chunk", startedAt: 9904.6 });
  v.edge(9905.2, "B8.v", "parse-zero", "parse-bound", "end", { ...media(), startedAt: 9898.8, endedAt: 9905.2, outcome: "success", reason: "native-internals" });
  v.edge(9930.7, "B10.v", "append-init", "append-init", "ack", { ...geometry, chunk: "init-chunk", startedAt: 9904.2, endedAt: 9930.7, outcome: "success", reason: "native-internals" });
  v.edge(9944.4, "B12.v", "append-media", "append-media", "ack", { ...geometry, chunk: "media-chunk", startedAt: 9904.6, endedAt: 9944.4, outcome: "success", reason: "native-internals" });
  const position = v.edge(9944.4, "B4.alloc", "allocation-position", "position", "end", { value: 0, outcome: "success" });
  v.write(9944.4, "delivery-cut", { scope: v.scope, cut: "historical-envelopes", kind: "allocation-ready", originAt: v.origin, op: position.op });
  v.end(9944.4);
  return { ...fixture([v], [px]), v };
}

function openingBracket(v, p, { from, to, receivedAt, preparedAt, generation = 1, request = "scope-request", phase = "send" }) {
  const { page, action, revision, consumer, seekId } = v.scope;
  const scope = { page, action, revision, consumer, generation };
  if (phase === "send") {
    v.write(from, "identity", { page, action, revision, consumer, seekId, request });
    return v.write(from, "opening-witness", { row: "A12", phase: "send", scope, request, link: request,
      attempt: "opening-attempt", epoch: "known-clock" });
  }
  p.write(preparedAt, "opening-witness", { row: "P3", phase: "prepare", scope, request, link: request, epoch: "known-clock" });
  const receipt = v.write(to, "opening-witness", { row: "A12", phase: "receipt", scope, request, link: request,
    attempt: "opening-attempt", epoch: "known-clock" });
  const clock = v.write(to, "clock", { page, action, revision, seekId, request, owner: p.incarnation, epoch: "known-clock",
    sentAt: from, receivedAt, captureStart: receivedAt, captureEnd: preparedAt, preparedAt, receiptAt: to, ageMinMs: 0, ageMaxMs: to - from });
  return { receipt, clock };
}

export function openingTimeline(copyEnds, { lateDependency, withPlanCut = false } = {}) {
  const v = viewer("opening-page", { origin: 0, setup: { inputKind: "torrent", fileCount: 1, route: "hls", audio: "none", subtitles: "off" } });
  const p = stream("proxy", "opening-proxy", 100000);
  const end = Math.max(7000, copyEnds) + 1000;
  const values = { from: 0, to: end, receivedAt: 100000, preparedAt: 100000 + end };
  const send = openingBracket(v, p, values);
  const scope = send.scope;
  p.write(100000, "opening-witness", { row: "P3", phase: "accept", scope, request: "scope-request", link: "scope-request", epoch: "known-clock" });
  job(p, 100000, "opening-envelope", "P3", "opening-envelope-resource", "start");
  depend(p, 100000, v, "opening-envelope", "attach");
  const jobs = [
    ["input", "Header", "copy-device", 0, 2000], ["open", "Open", "encoder", 2000, 7000],
    ["deferred", "Stretch", "copy-device", 2000, copyEnds], ["process", "F2.v", "encoder", end - 1000, end]
  ];
  const edges = [];
  const envelopes = [];
  const emit = jobs.flatMap(([id, process, resource, start, stop]) => [[start, 1, () => {
    job(p, 100000 + start, id, process, resource, "start");
    depend(p, 100000 + start, v, id, "attach");
    envelopes.push(relation(p, 100000 + start, id, "envelope", p.incarnation, "opening-envelope"));
    if (["open", "deferred"].includes(id)) edges.push(relation(p, 100000 + start, id, "predecessor", p.incarnation, "input"));
    if (id === "process") for (const predecessor of withPlanCut ? ["open"] : ["open", "deferred"]) {
      if (lateDependency && predecessor === "open") continue;
      edges.push(relation(p, 100000 + start, id, "predecessor", p.incarnation, predecessor));
    }
  }], [stop, 0, () => {
    job(p, 100000 + stop, id, process, resource, "end");
    depend(p, 100000 + stop, v, id, "satisfy");
  }]]);
  for (const [, , write] of emit.sort((a, b) => a[0] - b[0] || a[1] - b[1])) write();
  job(p, 100000 + end, "opening-envelope", "P3", "opening-envelope-resource", "end");
  depend(p, 100000 + end, v, "opening-envelope", "satisfy");
  const { clock } = openingBracket(v, p, { ...values, phase: "receipt" });
  if (withPlanCut) v.write(end + 1, "opening-witness", { row: "A12", phase: "adopt", scope: send.scope,
    request: send.request, link: send.link, attempt: send.attempt, epoch: "known-clock" });
  const planCut = withPlanCut ? v.write(end + 2, "opening-cut", { scope: send.scope, attempt: send.attempt, request: send.request,
    link: send.link, kind: "plan", originAt: v.origin }) : null;
  if (lateDependency) edges.push(relation(p, 100000 + end + 2, "process", "predecessor", p.incarnation, "open"));
  v.end(withPlanCut ? end + 10 : end);
  return { ...fixture([v], [p]), v, p, edges, envelopes, clock, planCut };
}

export function crossClock({ unknown = false, tight = false, impossible = false } = {}) {
  const v = viewer("clock-page", { origin: 100 });
  const p = stream("proxy", "clock-join", 50000);
  const remote = stream("proxy", "remote-proxy", 100000);
  const a = { from: 100, to: impossible ? 3400 : tight ? 2100 : 3100, receivedAt: 100000,
    preparedAt: impossible ? 103200 : 102000, request: "far-request" };
  const b = { from: 100, to: 3500, receivedAt: 50000, preparedAt: 53400, request: "near-request" };
  const farSend = openingBracket(v, remote, a);
  const nearSend = openingBracket(v, p, b);
  const accepted = (owner, bracket, send) => owner.write(bracket.receivedAt, "opening-witness", { row: "P3", phase: "accept",
    scope: send.scope, request: bracket.request, link: bracket.request, epoch: "known-clock" });
  accepted(remote, a, farSend);
  accepted(p, b, nearSend);
  job(remote, 101000, "far-read", "Open", "far-encoder", "start");
  depend(remote, 101000, v, "far-read", "attach");
  const farEnd = job(remote, a.preparedAt, "far-read", "Open", "far-encoder", "end");
  depend(remote, a.preparedAt, v, "far-read", "satisfy");
  const { clock } = openingBracket(v, remote, { ...a, phase: "receipt" });
  if (unknown) {
    clock.epoch = "unknown";
    clock.reason = "clock-epoch";
    delete clock.ageMinMs;
    delete clock.ageMaxMs;
  }
  job(p, 51000, "local-read", "Header", "local-copy", "start");
  depend(p, 51000, v, "local-read", "attach");
  const localEnd = job(p, 52500, "local-read", "Header", "local-copy", "end");
  depend(p, 52500, v, "local-read", "satisfy");
  const join = job(p, 53100, "join", "F2.v", "local-encoder", "start");
  depend(p, 53100, v, "join", "attach");
  const edges = [relation(p, 53100, "join", "predecessor", p.incarnation, "local-read"),
    relation(p, 53100, "join", "predecessor", remote.incarnation, "far-read")];
  job(p, 53400, "join", "F2.v", "local-encoder", "end");
  depend(p, 53400, v, "join", "satisfy");
  openingBracket(v, p, { ...b, phase: "receipt" });
  v.end(3500);
  return { ...fixture([v], [p, remote]), v, p, remote, farEnd, localEnd, join, edges, clock };
}

export function sharedWork() {
  const a = viewer("first-viewer", { setup: { controls: ["cancel"] } });
  const b = viewer("second-viewer", { origin: 20100, setup: { connection: "retained", source: "retained" } });
  const p = stream("proxy", "shared-proxy", 50000);
  const old = stream("proxy", "old-proxy", 5);
  const claimed = { job: "picture", claim: "picture-memory", resource: "memory", kind: "memory", amount: 8, unit: "bytes" };
  const member = (at, name, phase) => p.write(at, "work-member", { job: name, resource: "encoder", scope: "running", kind: "active", phase });
  const service = (sample, from, to, done) => p.write(to, "work-service", { job: "picture", kind: "processing", resource: "encoder", sample,
    scope: "running", model: "effective", calibration: "encoder-counter", output: "picture-output", path: "encode", codec: "h264", configuration: "software",
    sampleStart: from, sampleEnd: to, activeMs: to - from, unit: "seconds", total: done, done, remaining: 0, provenance: "measured" });
  job(old, 5, "picture", "F2.v", "encoder", "start");
  job(old, 6, "picture", "F2.v", "encoder", "end");
  job(p, 50000, "picture", "F2.v", "encoder", "start");
  p.write(50000, "work-claim", { ...claimed, phase: "granted" });
  const active = member(50000, "picture", "join");
  job(p, 50000, "competing", "F2.a", "encoder", "start");
  member(50000, "competing", "join");
  depend(p, 50010, a, "picture", "attach");
  depend(p, 50300, b, "picture", "attach");
  p.write(50300, "work-claim", { ...claimed, phase: "reused" });
  p.write(50300, "work-claim", { job: "competing", claim: "refused-slot", resource: "memory", kind: "memory", phase: "refused", reason: "capacity" });
  const detached = depend(p, 50700, a, "picture", "detach");
  a.end(800, "cancelled");
  const firstSample = service("contended", 50000, 51000, 1);
  member(51000, "competing", "leave");
  job(p, 51000, "competing", "F2.a", "encoder", "end", { outcome: "cancelled", reason: "stopped" });
  const secondSample = service("alone", 51000, 54000, 9);
  member(54000, "picture", "leave");
  job(p, 54000, "picture", "F2.v", "encoder", "suspend", { reason: "starved" });
  p.write(56000, "work-service", { job: "picture", kind: "processing", resource: "encoder", sample: "starvation",
    provenance: "unavailable", reason: "not-measured", sampleStart: 54000, sampleEnd: 56000 });
  job(p, 56000, "picture", "F2.v", "encoder", "resume");
  member(56000, "picture", "join");
  member(56200, "picture", "leave");
  job(p, 56200, "picture", "F2.v", "encoder", "end");
  p.write(56200, "work-claim", { ...claimed, phase: "released" });
  const satisfied = depend(p, 56200, b, "picture", "satisfy");
  b.end(26500);
  return { ...fixture([a, b], [p, old]), a, b, p, old, active, detached, satisfied, firstSample, secondSample };
}

export function lateSampleLink() {
  const v = viewer("late-sample-page", { origin: 100 });
  const p = stream("proxy", "sample-proxy", 1000);
  const values = { from: 100, to: 300, receivedAt: 1000, preparedAt: 1200 };
  const send = openingBracket(v, p, values);
  p.write(1000, "opening-witness", { row: "P3", phase: "accept", scope: send.scope, request: "scope-request", link: "scope-request", epoch: "known-clock" });
  const resource = "copy-device";
  for (const [id, process] of [["header-copy", "Header"], ["stretch-copy", "Stretch"]]) {
    job(p, 1100, id, process, resource, "start");
    depend(p, 1100, v, id, "attach");
  }
  const sample = p.write(1190, "work-service", { resource, sample: "shared-period", kind: "stretch-copy", provenance: "measured",
    sampleStart: 1100, sampleEnd: 1190, periodMs: 90, activeMs: 90, participantCount: 2, scope: "busy-scope", model: "effective",
    calibration: "copy-busy-period", unit: "bytes", total: 900, done: 900, remaining: 0 });
  const first = p.write(1190, "work-link", { job: "header-copy", relation: "sample", value: sample.sample });
  const { receipt } = openingBracket(v, p, { ...values, phase: "receipt" });
  const cut = v.write(300, "opening-cut", { scope: send.scope, attempt: send.attempt, kind: "plan", originAt: 100,
    request: send.request, link: send.link });
  const late = p.write(1220, "work-link", { job: "stretch-copy", relation: "sample", value: sample.sample });
  for (const [id, process] of [["header-copy", "Header"], ["stretch-copy", "Stretch"]]) {
    job(p, 1240, id, process, resource, "end");
    depend(p, 1240, v, id, "satisfy");
  }
  v.end(350);
  return { ...fixture([v], [p]), v, p, sample, first, receipt, cut, late };
}

export function framePublication({ seek = "buffered", target = 12 } = {}) {
  const v = viewer("frame-page", { origin: 100, kind: "seek", setup: { route: "hls", seek, targetSeconds: target, subtitles: "off" } });
  const p = stream("proxy", "proxy", 0);
  const buffer = { player: "player", selection: "selection", buffer: "existing-buffer", trackType: "video" };
  const membership = { ...buffer, item: "retained-picture", track: "picture-track" };
  const prior = { ...v.scope, action: "old-open", generation: 0, seekId: null };
  v.write(100, "action", { page: prior.page, action: prior.action, originAt: 100, kind: "open", revision: 1, phase: "begin" });
  const created = v.edge(100, "B9", "create-buffer", "buffer-created", "end", { scope: prior, ...buffer, outcome: "success" });
  const old = v.edge(100, "B9", "old-attachment", "buffer-attached", "end", { scope: prior, ...membership, predecessor: point(created), outcome: "success" });
  v.write(100, "action", { page: prior.page, action: prior.action, originAt: 100, kind: "open", revision: 1, phase: "end", outcome: "success", endedAt: 100 });
  v.edge(109, "AudioList", "no-audio", "inventory", "observe", { player: buffer.player, selection: buffer.selection, audioState: "absent", trackCount: 0 });
  const retained = v.edge(110, "B9", "retained-range", "buffer-attached", "end", { ...membership,
    reason: "retained-page", outcome: "success", predecessor: point(old) });
  const retention = v.write(110, "delivery-range", { scope: v.scope, ...membership, op: retained.op, snapshot: "retained-target",
    phase: "retained", ranges: [[10, 14]], targetPosition: target });
  const mark = v.write(111, "delivery-cut", { scope: v.scope, cut: "early-buffer", kind: "buffer-observed", originAt: 100,
    op: retained.op, item: membership.item, player: buffer.player, selection: buffer.selection });
  const before = v.edge(1099, "B11", "before-deadline", "metadata", "observe", { readyState: 2 });
  const atDeadline = v.edge(1100, "B11", "at-deadline", "metadata", "observe", { readyState: 3 });
  const end = v.end(1095, "success", { observedAt: 1150 });
  return { ...fixture([v], [p]), v, p, retention, mark, before, atDeadline, end };
}

export function retryLifecycle() {
  const v = viewer("retry-page", { origin: 100, setup: { controls: ["pause", "resume", "retry"] } });
  const p = stream("proxy", "proxy", 0);
  v.end(200, "failed");
  const revised = v.write(250, "action", { ...v.intent, kind: "retry", revision: 2, phase: "revise" });
  v.write(250, "identity", { page: v.scope.page, action: v.scope.action, revision: 2, attempt: "retry-2", consumer: "retry-consumer" });
  const old = v.edge(270, "B11", "old-ready", "metadata", "observe", { readyState: 4 });
  const end = v.end(400, "failed", { revision: 2, kind: "retry" });
  return { ...fixture([v], [p]), v, revised, old, end };
}

export function observedFailure() {
  const v = viewer("failed-intent", { origin: 100, deferred: true });
  const p = stream("proxy", "proxy", 0);
  const op = { row: "A0.0", op: "read-intent", resource: "input" };
  const scope = { page: v.scope.page, action: v.scope.action, revision: v.scope.revision,
    consumer: v.scope.consumer, generation: v.scope.generation };
  const attached = { ...op, scope, edge: "input-demand", attempt: "input-attempt" };
  v.write(100, "opening-op", { ...op, phase: "start" });
  v.write(100, "opening-link", { ...attached, phase: "attach" });
  const observed = v.write(101, "opening-work", { ...op, unit: "bytes", provenance: "unavailable", reason: "workload-unknown" });
  v.write(101, "opening-op", { ...op, phase: "end", outcome: "failed", reason: "invalid-result" });
  v.write(101, "opening-link", { ...attached, phase: "detach" });
  v.write(101, "input", { ...v.gesture, phase: "end", outcome: "failed", endedAt: 101 });
  const end = v.end(101, "failed");
  return { ...fixture([v], [p]), v, observed, end };
}

export function retainedExcerpt() {
  const read = role => readFileSync(new URL(`r10-${role}.ndjson`, import.meta.url), "utf8").trimEnd().split("\n").map(line => JSON.parse(line));
  const browser = read("browser");
  const proxy = read("proxy");
  const page = browser[0].incarnation;
  return { browser, proxy, page, action: "frame-1", scenario: { version: 1, producerVersions: versions,
    captures: { browser: capture(browser, "partial"), proxy: capture(proxy, "partial") }, actions: [{ page, action: "frame-1", kind: "open", setup: {} }] } };
}

export function publishedConflict() {
  const v = viewer("conflict-page");
  const p = stream("proxy", "conflict-proxy", 0);
  const end = v.end(180, "failed", { observedAt: 200 });
  v.write(270, "identity", { page: v.scope.page, action: v.scope.action, revision: v.scope.revision, consumer: v.scope.consumer });
  const later = { ...end, outcome: "success", observedAt: 260 };
  return { ...fixture([v], [p]), v, end, later };
}

export function atOnlyConflict(disputed = false) {
  const v = viewer("at-only-conflict-page");
  const p = stream("proxy", "at-only-conflict-proxy", 0);
  const observation = job(v, 200, "install-source", "A1", "page-thread", "start");
  depend(v, 200, v, observation.job, "attach");
  job(v, 220, observation.job, "A1", observation.resource, "end");
  depend(v, 220, v, observation.job, "satisfy");
  const end = v.end(230, "failed");
  const { page, action, revision, consumer } = v.scope;
  v.write(270, "identity", { page, action, revision, consumer });
  const tape = fixture([v], [p]);
  const later = { ...observation, resource: "other-page-resource", observedAt: 260 };
  return { ...tape, browser: disputed ? [...tape.browser.slice(0, -2), later, ...tape.browser.slice(-2)] : tape.browser,
    v, observation, end, later };
}

export function ownerReceipts({ splitWorker = false } = {}) {
  const v = viewer("receipt-page", { setup: { inputKind: "torrent", fileCount: 1, connection: "new", source: "cold" } });
  const p = stream("proxy", "receipt-proxy", 1000);
  const w = stream("worker", "receipt-worker", 8000);
  const old = stream("worker", "retired-worker", 7900);
  const r = stream("relay", "receipt-relay", 90000);
  const schedule = { from: 100, to: 300, receivedAt: 1000, preparedAt: 1200 };
  const send = openingBracket(v, p, schedule);
  const { scope, request, attempt, link } = send;
  const cut = (at, kind) => v.write(at, "opening-cut", { scope, attempt, request, link, kind, originAt: v.origin });
  const signal = { row: "Signal", op: "signal-candidate", resource: "signal-lifetime", peer: "signal-peer" };
  const signalDemand = { ...signal, scope, request, attempt, edge: "signal-demand" };
  v.write(100, "opening-op", { ...signal, phase: "start" });
  v.write(100, "opening-link", { ...signalDemand, phase: "attach" });
  const early = cut(110, "first-dispatch");
  const witness = { ...signal, link: "accepted-signal" };
  const relayForward = r.write(90010, "opening-witness", { ...witness, phase: "signal-forward" });
  const relayAnswer = r.write(90020, "opening-witness", { ...witness, phase: "signal-answer" });
  const relayFuture = r.write(90030, "opening-witness", { ...witness, phase: "signal-forward", link: "later-signal" });
  p.write(1000, "opening-witness", { row: "P3", phase: "accept", scope, request, link, epoch: "known-clock" });
  p.write(1005, "opening-witness", { ...witness, phase: "signal-accept" });
  p.write(1010, "opening-witness", { ...witness, phase: "signal-answer" });
  const acceptSignal = v.write(150, "opening-witness", { ...witness, scope, request, attempt, phase: "signal-accept" });
  v.write(150, "opening-op", { ...signal, phase: "end", outcome: "success" });
  const signalCut = cut(151, "first-progress");
  const ipc = { scope, request, link: "source-ipc", resource: "source-lifetime" };
  const proxyIpc = { ...ipc, row: "P1", op: "source-add-client" };
  const workerIpc = { ...ipc, row: "W1", op: "source-add-worker" };
  p.write(1011, "opening-witness", { ...proxyIpc, phase: "ipc-send" });
  w.write(8010, "opening-witness", { ...workerIpc, phase: "ipc-accept" });
  const op = { row: "W4", op: "wait-metadata", resource: ipc.resource };
  const demand = { ...op, scope, request, edge: "metadata-demand" };
  w.write(8011, "opening-op", { ...op, phase: "start" });
  w.write(8011, "opening-link", { ...demand, phase: "attach" });
  const workerCompleted = w.write(8020, "opening-op", { ...op, phase: "end", outcome: "success" });
  w.write(8020, "opening-link", { ...demand, phase: "satisfy" });
  const workerReply = (splitWorker ? old : w).write(8021, "opening-witness", { ...workerIpc, phase: "ipc-reply" });
  if (splitWorker) w.write(8021, "opening-state", { ...op, scope, request, state: "unknown", reason: "not-observed" });
  const workerFuture = w.write(8022, "opening-op", { row: "W5", op: "late-store", resource: ipc.resource, phase: "start" });
  const acceptIpc = p.write(1050, "opening-witness", { ...proxyIpc, phase: "ipc-receipt" });
  const plan = { row: "P3", op: "plan-materialization", resource: "plan-lifetime" };
  const planDemand = { ...plan, scope, request, edge: "plan-demand" };
  p.write(1051, "opening-op", { ...plan, phase: "start" });
  p.write(1051, "opening-link", { ...planDemand, phase: "attach" });
  p.write(1199, "opening-op", { ...plan, phase: "end", outcome: "success" });
  p.write(1199, "opening-link", { ...planDemand, phase: "satisfy" });
  const { receipt } = openingBracket(v, p, { ...schedule, phase: "receipt" });
  v.write(301, "opening-witness", { row: "A12", phase: "adopt", scope, request, link, attempt, epoch: "known-clock" });
  const planCut = cut(302, "plan");
  v.end(320);
  return { ...fixture([v], [p, w, old], [r]), v, early, signalCut, planCut, receipt, acceptSignal, acceptIpc, workerCompleted, workerReply,
    workerFuture, relayForward, relayAnswer, relayFuture };
}

export function sameOwnerOrder() {
  const v = viewer("late-predecessor-page");
  const p = stream("proxy", "unordered-proxy", 1000);
  job(p, 1001, "prior", "Header", "copy-device", "start");
  depend(p, 1001, v, "prior", "attach");
  const successor = job(p, 1005, "next", "Open", "encoder", "start");
  depend(p, 1005, v, "next", "attach");
  const link = relation(p, 1005, "next", "predecessor", p.incarnation, "prior");
  const predecessor = job(p, 1010, "prior", "Header", "copy-device", "end");
  depend(p, 1010, v, "prior", "satisfy");
  job(p, 1020, "next", "Open", "encoder", "end");
  depend(p, 1020, v, "next", "satisfy");
  v.end(150);
  return { ...fixture([v], [p]), v, link, predecessor, successor };
}

export function sameOwnerPredecessors() {
  const v = viewer("local-recency-page");
  const p = stream("proxy", "continuous-proxy", 1000);
  const start = (at, id, process) => {
    const row = job(p, at, id, process, "copy-device", "start");
    depend(p, at, v, id, "attach");
    return row;
  };
  const end = (at, id, process) => {
    const row = job(p, at, id, process, "copy-device", "end");
    depend(p, at, v, id, "satisfy");
    return row;
  };
  start(1010, "earlier", "Header");
  start(1020, "later", "Stretch");
  const earlier = end(1040, "earlier", "Header");
  const later = end(1050, "later", "Stretch");
  const join = start(1060, "join", "Open");
  relation(p, 1060, join.job, "predecessor", p.incarnation, earlier.job);
  relation(p, 1060, join.job, "predecessor", p.incarnation, later.job);
  end(1070, join.job, "Open");
  v.end(200);
  return { ...fixture([v], [p]), v, earlier, later, join };
}

export function openingSamples() {
  const v = viewer("opening-sample-page", { origin: 100, deferred: true });
  const p = stream("proxy", "opening-sample-proxy", 0);
  const op = { row: "A0.0", op: "read-user-input", resource: "input-reader" };
  const scope = { page: v.scope.page, action: v.scope.action, revision: v.scope.revision,
    consumer: v.scope.consumer, generation: v.scope.generation };
  const demand = { ...op, scope, attempt: "current-input-attempt", edge: "read-user-demand" };
  v.write(100, "opening-op", { ...op, phase: "start" });
  const attached = v.write(100, "opening-link", { ...demand, phase: "attach" });
  const first = v.write(120, "opening-work", { ...op, unit: "bytes", provenance: "measured",
    total: 60, done: 30, remaining: 30, activeMs: 20, sampleStart: 100, sampleEnd: 120 });
  v.write(140, "opening-op", { ...op, phase: "suspend", reason: "paused" });
  v.write(160, "opening-op", { ...op, phase: "resume" });
  const second = v.write(180, "opening-work", { ...op, unit: "bytes", provenance: "measured",
    total: 60, done: 60, remaining: 0, activeMs: 40, sampleStart: 120, sampleEnd: 180 });
  const completed = v.write(180, "opening-op", { ...op, phase: "end", outcome: "success" });
  const satisfied = v.write(180, "opening-link", { ...demand, phase: "satisfy" });
  v.write(180, "input", { ...v.gesture, phase: "end", endedAt: 180, outcome: "success" });
  const end = v.end(180);
  return { ...fixture([v], [p]), v, op, attached, first, second, completed, satisfied, end };
}

export function occupancyEpochs() {
  const v = viewer("occupancy-page");
  const p = stream("proxy", "occupancy-proxy", 1000);
  const resource = "epoch-copy";
  const member = (at, name, phase) => p.write(at, "work-member", { job: name, resource, scope: "busy", kind: "active", phase });
  const measuring = (name, start, end, process) => {
    job(p, start, name, process, resource, "start");
    depend(p, start, v, name, "attach");
    const joined = member(start, name, "join");
    member(end, name, "leave");
    job(p, end, name, process, resource, "end");
    depend(p, end, v, name, "satisfy");
    return joined;
  };
  const before = measuring("old-copy", 1010, 1040, "Header");
  const mark = p.write(1050, "discontinuity", { reason: "clock-discontinuity" });
  const after = measuring("new-copy", 1060, 1080, "Stretch");
  v.end(250);
  return { ...fixture([v], [p]), v, p, resource, before, mark, after };
}

export function changingObservations() {
  const v = viewer("changing-page");
  const p = stream("proxy", "changing-proxy", 0);
  const scoped = { scope: { page: v.scope.page, action: v.scope.action, revision: v.scope.revision,
    consumer: v.scope.consumer, generation: v.scope.generation }, attempt: "input-attempt" };
  const observe = (at, state, reason) => v.write(at, "opening-state", { ...scoped, row: "A1", state, reason });
  const begin = observe(110, "queued", "dependency-pending");
  const repeatFirst = observe(120, "queued", "dependency-pending");
  const working = observe(130, "active", "not-reached");
  const returned = observe(140, "queued", "dependency-pending");
  const repeatLast = observe(150, "queued", "dependency-pending");
  v.end(170, "failed");
  return { ...fixture([v], [p]), v, begin, repeatFirst, working, returned, repeatLast };
}

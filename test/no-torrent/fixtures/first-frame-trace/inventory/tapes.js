export const page = "inventory-page";
export const proxyOwner = "inventory-proxy";
export const relayOwner = "inventory-relay";

export function action(kind = "open", setup = {}, name = "inventory-action", browser = page) {
  return { page: browser, action: name, kind, setup };
}

export function record(at, event, fields) {
  return { at, event, ...fields };
}

export function stream(producer, incarnation, events, start = 1, end = 50) {
  const close = events.length + 2;
  return [
    record(start, "stream", { phase: "begin" }),
    ...events,
    record(end, "stream", { phase: "end", highWater: close })
  ].map((entry, index) => ({ version: 2, producer, incarnation, sequence: index + 1, ...entry }));
}

export function scopeFor(selected, seekId = null, revision = 1) {
  return { page: selected.page, action: selected.action, revision, consumer: selected.page, generation: 1, seekId };
}

export function actionFacts(selected, middle = [], outcome = "failed", terminalAt = 40) {
  const { page: browser, action: name, kind } = selected;
  const input = { page: browser, input: "viewer-intent", kind, originAt: 2 };
  const common = { page: browser, action: name, revision: 1, originAt: 2, kind };
  return [
    record(2, "input", { ...input, phase: "begin" }),
    record(2, "action", { ...common, phase: "begin" }),
    record(2, "identity", { page: browser, action: name, revision: 1, input: input.input }),
    ...middle,
    record(terminalAt, "action", { ...common, phase: "end", outcome, endedAt: terminalAt }),
    record(terminalAt, "input", { ...input, phase: "end", outcome, endedAt: terminalAt })
  ];
}

function browserOperation(selected, row, op, start, end, extra = []) {
  const { seekId: _seekId, ...scope } = scopeFor(selected);
  const fields = { row, op, resource: "page-thread" };
  const link = { ...fields, scope, attempt: "opening-attempt", edge: op + "-demand" };
  return [
    record(start, "opening-op", { ...fields, phase: "start" }),
    record(start, "opening-link", { ...link, phase: "attach" }),
    ...extra.map(fieldsExtra => record(end, "opening-work", { ...fields, ...fieldsExtra })),
    record(end, "opening-op", { ...fields, phase: "end", outcome: "success" }),
    record(end, "opening-link", { ...link, phase: "satisfy" })
  ];
}

export function tape(selected, middle = [], { outcome, proxy = [], relay, captures = {} } = {}) {
  const capture = incarnation => ({ format: "typed-v2", mode: "stream", owners: [{ incarnation }] });
  return {
    scenario: {
      version: 1,
      producerVersions: { proxy: "2.123.0", contract: "0.18.0", server: "0.79.5", addon: "0.110.0" },
      captures: { browser: capture(selected.page), proxy: capture(proxyOwner),
        ...(relay === undefined ? {} : { relay: capture(relayOwner) }), ...captures },
      actions: [selected]
    },
    browser: stream("browser", selected.page, actionFacts(selected, middle, outcome)),
    proxy: stream("proxy", proxyOwner, proxy, 900, 950),
    relay: relay === undefined ? undefined : stream("relay", relayOwner, relay, 600, 650)
  };
}

export function fileOpening(includeRead = true) {
  const selected = action("open", { inputKind: "torrent", fileCount: 1, source: "cold", connection: "new" });
  const read = browserOperation(selected, "A0.1", "read-file", 3, 5, [
    { unit: "bytes", provenance: "unavailable", reason: "device-service-unobserved" }
  ]);
  const parse = browserOperation(selected, "A0.2", "parse-source", 6, 8);
  const install = browserOperation(selected, "A1", "install-source", 9, 10);
  return tape(selected, [
    ...(includeRead ? read : []), ...parse, ...install,
    record(10, "identity", { page, action: selected.action, revision: 1, source: "parsed-source", file: 0 })
  ]);
}

export function magnetOpening() {
  const selected = action("open", { inputKind: "magnet", fileCount: 1, source: "cold", connection: "new" });
  return tape(selected, [
    ...browserOperation(selected, "Magnet", "accept-magnet", 3, 4),
    record(4, "identity", { page, action: selected.action, revision: 1, source: "magnet-source", file: 0 })
  ]);
}

export function seekWithAllocation({ audio = "none", route = "hls", seek = "unbuffered" } = {}) {
  const selected = action("seek", { route, seek, audio, subtitles: "off", targetSeconds: 30, controls: ["seek"] });
  const scope = scopeFor(selected, "explicit-seek");
  return tape(selected, [
    record(3, "identity", { page, action: selected.action, revision: 1, seekId: scope.seekId, request: "seek-request" }),
    record(10, "delivery-edge", { row: "B4.alloc", op: "allocated-position", kind: "position",
      phase: "end", scope, value: 30, outcome: "success" }),
    record(12, "delivery-edge", { row: "AudioList", op: "audio-inventory", kind: "inventory",
      phase: "end", scope, audioState: audio === "none" ? "absent" : audio, outcome: "success" })
  ]);
}

const withoutEnvelope = ({ version: _version, producer: _producer, incarnation: _incarnation,
  sequence: _sequence, ...fields }) => fields;
export const point = row => ({ owner: row.incarnation, op: row.op, phase: row.phase, sequence: row.sequence });

export function windowWithIndependentReceipts() {
  const selected = action();
  const scope = scopeFor(selected);
  const transfer = (at, suffix) => record(at, "delivery-edge", { row: "Drain", kind: "done-marker", phase: "dispatch",
    scope, op: `send-${suffix}`, request: `request-${suffix}`, wire: `wire-${suffix}`,
    association: "bounded-association", lane: "control-lane", traffic: "control", direction: "down" });
  const proxy = stream("proxy", proxyOwner, [transfer(910, "left"), transfer(930, "right")], 900, 950).slice(1, -1);
  const receive = (at, row) => record(at, "delivery-edge", { ...withoutEnvelope(row), at,
    op: `receipt-${row.request}`, phase: "receive", predecessor: point(row) });
  const scene = tape(selected, [receive(10, proxy[0]), receive(20, proxy[1])]);
  scene.proxy = proxy;
  const locator = index => ({ role: "browser", line: index + 1, owner: page, sequence: scene.browser[index].sequence });
  scene.scenario.captures.proxy = { format: "typed-v2", mode: "window", owners: [{ incarnation: proxyOwner,
    fromSequence: proxy[0].sequence, throughSequence: proxy[1].sequence, start: locator(4), end: locator(5) }] };
  return scene;
}

export function allocationRestatement({ changed = true, restated = true } = {}) {
  const selected = action("open", { route: "hls", inputKind: "torrent" });
  const oldScope = scopeFor(selected, "old-placement");
  const adopted = changed ? scopeFor(selected, "new-placement") : oldScope;
  const allocation = { scope: oldScope, row: "B1", op: "allocate-output", request: "allocation-request" };
  const report = { scope: adopted, row: "C2", op: "progress-report", consumer: adopted.consumer,
    wire: "report-wire", lane: "report-lane", association: "report-association", direction: "up", traffic: "report" };
  const proxy = [record(905, "delivery-edge", { ...allocation, kind: "allocation", phase: "begin" })];
  const initial = { owner: proxyOwner, op: "initial-position", phase: "observe", sequence: 3 };
  if (restated) proxy.push(record(906, "delivery-edge", { row: "B4.alloc", op: initial.op, kind: "position", phase: "observe",
    scope: oldScope, request: allocation.request, value: 2 }));
  const received = { owner: proxyOwner, op: report.op, phase: "receive", sequence: proxy.length + 2 };
  proxy.push(record(910, "delivery-edge", { ...report, kind: "replica-wire", phase: "receive", sizeBytes: 27 }),
    record(915, "delivery-edge", { ...report, kind: "report-adopted", phase: "end", outcome: "success", predecessor: received }));
  if (restated) {
    const position = { owner: proxyOwner, op: "adopted-position", phase: "observe", sequence: proxy.length + 2 };
    proxy.push(record(917, "delivery-edge", { row: "B4.alloc", op: position.op, kind: "allocation-seek", phase: "observe",
      scope: adopted, request: allocation.request, ...(changed ? { reason: "seek-changed" } : {}), predecessor: initial }),
    record(918, "delivery-edge", { row: "B4.alloc", op: "retold-position", kind: "position", phase: "observe",
      scope: adopted, request: allocation.request, value: changed ? 7.25 : 2, predecessor: position }));
  }
  proxy.push(record(925, "delivery-edge", { ...allocation, kind: "output-new", phase: "end",
    output: "observed-output", outcome: "success", audioState: "absent" }));
  const { generation: _generation, ...identity } = adopted;
  const { consumer: _reportConsumer, ...browserReport } = report;
  const browserAllocation = { ...allocation, scope: adopted, kind: "allocation", attempt: 0 };
  const answered = { row: "B4.alloc", op: "allocation-seek-answer", kind: "allocation-seek",
    phase: "end", scope: adopted, outcome: "success", reason: "seek-answer" };
  const mid = [
    record(10, "identity", { ...identity, request: allocation.request, attempt: browserAllocation.attempt }),
    record(11, "delivery-edge", { ...browserReport, kind: "report-capture", phase: "begin" }),
    record(12, "delivery-edge", { ...browserReport, kind: "replica-wire", phase: "end" })
  ];
  // The actual browser B1 dispatch carries the allocation-seek terminal as
  // its predecessor. Replace only the deleted slot with an identity mark to
  // preserve a contiguous stream and the original B1 locator.
  const seek = { owner: selected.page, op: answered.op, phase: answered.phase,
    sequence: actionFacts(selected).length + mid.length };
  mid.push(changed && restated ? record(13, "delivery-edge", answered) :
    record(13, "identity", { ...identity, request: allocation.request, attempt: browserAllocation.attempt }));
  mid.push(record(14, "delivery-edge", { ...browserAllocation, phase: "dispatch", ...(changed ? { predecessor: seek } : {}) }),
    record(25, "delivery-edge", { ...browserAllocation, phase: "end", outcome: "success", output: "observed-output" }));
  return tape(selected, mid, { proxy });
}

export function frameScopeQuery({ query = true, answer = true } = {}) {
  const selected = action();
  const { generation: _generation, ...scope } = scopeFor(selected);
  const request = "frame-query";
  const { consumer: _consumer, ...clockScope } = scope;
  const events = [record(10, "identity", { ...scope, request })];
  if (query) events.push(record(10, "identity", { ...scope, request, frameScope: request }));
  if (answer) events.push(record(20, "clock", { ...clockScope, request,
    epoch: "unknown", owner: "proxy", sentAt: 10, receiptAt: 20, reason: "not-observed" }));
  return tape(selected, events);
}

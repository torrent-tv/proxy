import { sharedWork, ownerReceipts } from "../causal/tapes.js";
import { action, record, stream, tape } from "../inventory/tapes.js";

export const FRAGMENT_ROWS = 4096;
export const LARGE_ROWS = 37542;
export const ACTUAL_MARKERS = 140;

// Native rows span fragments without any artificial stream markers. The
// independently measured encoder job serves two actions across the boundary.
export function largeTape() {
  const tape = sharedWork();
  const firstOwner = tape.p.incarnation;
  const lastBrowser = tape.b.rows.at(-2);
  const markerScope = tape.b.scope;
  const markers = Array.from({ length: ACTUAL_MARKERS }, (_, index) => ({
    version: 2, producer: "browser", incarnation: tape.b.incarnation, at: 20500 + index,
    event: "delivery-cut", scope: markerScope, cut: "audit-marker-" + index, kind: "buffer-observed",
    originAt: tape.b.origin, op: "audit-buffer"
  }));
  const browser = [...tape.a.rows, ...tape.b.rows.slice(0, -2), ...markers, lastBrowser, tape.b.rows.at(-1)];
  const attach = tape.proxy.findIndex(row => row.event === "dependency" && row.page === tape.b.scope.page && row.phase === "attach");
  const padding = LARGE_ROWS - browser.length - tape.proxy.length;
  const filler = Array.from({ length: padding }, (_, index) => ({
    version: 2, producer: "proxy", incarnation: firstOwner, at: 50100, event: "identity",
    page: tape.b.scope.page, action: tape.b.scope.action, revision: 1, file: index % 2
  }));
  const proxy = [...tape.proxy.slice(0, attach), ...filler, ...tape.proxy.slice(attach)];
  function native(rows) {
    const counts = new Map();
    return rows.map(row => {
      const sequence = (counts.get(row.incarnation) ?? 0) + 1;
      counts.set(row.incarnation, sequence);
      return { ...row, sequence, ...(row.event === "stream" && row.phase === "end" ? { highWater: sequence } : {}) };
    });
  }
  return { scenario: structuredClone(tape.scenario), browser: native(browser), proxy: native(proxy), selected: tape.b.selected };
}

export function boundaryTape({ duplicate = false, conflict = false, partial = false } = {}) {
  const tape = largeTape();
  // One exact native slot appears on both sides of a shard boundary.
  const slot = tape.proxy[FRAGMENT_ROWS - 1];
  if (duplicate || conflict) {
    tape.proxy.splice(FRAGMENT_ROWS, 0, conflict ? { ...slot, file: slot.file === 0 ? 1 : 0 } : structuredClone(slot));
  }
  if (partial) {
    const owner = tape.proxy.find(row => row.event === "stream" && row.phase === "end");
    const i = tape.proxy.indexOf(owner);
    tape.proxy[i] = { version: 2, producer: owner.producer, incarnation: owner.incarnation,
      sequence: owner.sequence, at: owner.at, event: "loss", reason: "capture-gap", count: 1 };
  }
  return { ...tape, slot };
}

export { ownerReceipts };

// One physical operation is attached to 320 independently named scopes, and
// 320 owner-local work facts apply to it. Native facts are not duplicate
// slots: preserving all scoped occurrence references requires 102,400 joins.
export function bindingExpansionTape() {
  const count = 320;
  const selected = action("open", { inputKind: "torrent", source: "cold" });
  const op = { row: "P3", op: "bounded-plan", resource: "plan-resource" };
  const proxy = [record(901, "opening-op", { ...op, phase: "start" })];
  for (let index = 0; index < count; index++) {
    proxy.push(record(902, "opening-link", { ...op, edge: "demand-" + index, phase: "attach",
      scope: { page: selected.page, action: selected.action, revision: 1, generation: index + 1,
        consumer: "consumer-" + index }, request: "request-" + index }));
  }
  for (let index = 0; index < count; index++) {
    proxy.push(record(903, "opening-work", { ...op, unit: "bytes", provenance: "measured",
      total: count, done: index, remaining: count - index }));
  }
  return { ...tape(selected, [], { proxy }), selected, bindings: count, observations: count };
}

export function markerRevisionTape() {
  const selected = action("open");
  const sample = tape(selected);
  const scope = { page: selected.page, action: selected.action, originAt: 2, kind: "open" };
  const input = { page: selected.page, input: "viewer-intent", originAt: 2, kind: "open" };
  sample.browser = stream("browser", selected.page, [
    record(2, "input", { ...input, phase: "begin" }),
    record(2, "action", { ...scope, revision: 1, phase: "begin" }),
    record(3, "identity", { page: selected.page, action: selected.action, revision: 1, input: input.input }),
    record(1001, "delivery-counter", { layer: "native-aggregate", mark: "sample", counter: "native-counter",
      bytes: 42, direction: "down", association: "native-association" }),
    record(1200, "action", { ...scope, revision: 2, phase: "revise" }),
    record(1300, "action", { ...scope, revision: 2, phase: "end", outcome: "failed", endedAt: 1300 }),
    record(1300, "input", { ...input, phase: "end", outcome: "failed", endedAt: 1300 })
  ], 1, 1400);
  return { ...sample, selected, counter: sample.browser[4], terminal: sample.browser[6] };
}

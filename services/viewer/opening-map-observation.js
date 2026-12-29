/**
 * The map publisher's optional observation port. The shared stream owns
 * validation and sequence; it takes no part in building or publishing a map.
 */
const streams = new WeakMap();

export function openingMapObservation(port, file, mapRevision, reserve) {
  let stream = streams.get(port.stream);
  if (!stream) streams.set(port.stream, stream = { files: new WeakMap(), next: 0, operation: 0, edge: 0 });
  const write = (event, fields) => {
    try { port.stream.write(event, fields); } catch { /* The map still publishes. */ }
  };
  const slot = kind => {
    if (reserve) return reserve(port, kind);
    // Standalone owners given only the recording port still bound live work.
    if (stream[kind] >= (kind === "edge" ? 64 : 128)) {
      write("loss", { reason: "overflow", count: 1 });
      return null;
    }
    stream[kind]++;
    return () => { stream[kind]--; };
  };
  const release = slot("operation");
  if (!release) return null;
  let resource = stream.files.get(file);
  if (!resource) stream.files.set(file, resource = `map-${++stream.next}`);
  const fields = { row: "P4", file: resource, op: `map-${++stream.next}`, resource, mapRevision };
  let active = true;
  const edges = [];
  return {
    mark(phase, detail) {
      if (active) write("opening-op", { ...fields, ...detail, phase });
    },
    attach(context, _signal, isCurrent) {
      if (!context || !isCurrent()) return;
      const releaseEdge = slot("edge");
      if (!releaseEdge) return;
      const { page, action, revision, consumer, generation, request } = context;
      const link = { ...fields, scope: { page, action, revision, consumer, generation }, request, edge: `map-${++stream.next}` };
      write("opening-link", { ...link, phase: "attach" });
      edges.push({ link, releaseEdge, isCurrent });
    },
    finish(outcome, reason, phase = "end") {
      if (!active) return;
      active = false;
      write("opening-op", { ...fields, phase, outcome, ...(reason ? { reason } : {}) });
      for (const { link, releaseEdge, isCurrent } of edges) {
        releaseEdge();
        write("opening-link", { ...link, phase: outcome === "success" && isCurrent() ? "satisfy" : "detach" });
      }
      release();
    }
  };
}

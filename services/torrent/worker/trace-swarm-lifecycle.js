import { openingScope, openingScopeKey } from "../../../utils/wait-trace.js";

const swarmLinksByDemandSnapshot = new WeakMap();

export function detachSwarmDemand(snapshot, context) {
  for (const detach of swarmLinksByDemandSnapshot.get(snapshot) ?? []) detach(openingScopeKey(context));
}

export function releaseSwarmDemands(snapshot) {
  swarmLinksByDemandSnapshot.delete(snapshot);
}

/** Record first-peer and metadata waits on the torrent worker's monotonic clock. */
export function beginSwarmLifecycleTrace(timing, trace, metadataAvailable, now = () => performance.now()) {
  if (timing.firstPeerAtMonotonic !== null) {
    trace("W3", "event", { outcome: "peer-already-connected" });
  } else if (timing.peerWaitStartedAt !== null) {
    trace("W3", "begin", { startedAt: timing.peerWaitStartedAt });
  }

  if (metadataAvailable) {
    trace("W4", "event", { outcome: "already-available" });
  } else if (timing.firstPeerAtMonotonic !== null) {
    timing.metadataWaitStartedAt = now();
    trace("W4", "begin", { startedAt: timing.metadataWaitStartedAt });
  }
}

export function noteSwarmDiscovery(timing, trace, endedAt) {
  if (timing.firstPeerAtMonotonic !== null || timing.peerWaitStartedAt !== null) return;
  timing.peerWaitStartedAt = endedAt;
  trace("W3", "begin", { startedAt: endedAt });
}

export function noteSwarmPeer(timing, trace, metadataAvailable, now = () => performance.now()) {
  if (timing.firstPeerAtMonotonic !== null) return;
  const endedAt = now();
  timing.firstPeerAtMonotonic = endedAt;
  if (timing.peerWaitStartedAt !== null) {
    trace("W3", "end", { startedAt: timing.peerWaitStartedAt, endedAt,
      durationMs: endedAt - timing.peerWaitStartedAt, outcome: "peer-connected" });
  } else {
    trace("W3", "event", { outcome: "peer-connected-before-trace" });
  }
  if (!metadataAvailable) {
    timing.metadataWaitStartedAt = endedAt;
    trace("W4", "begin", { startedAt: endedAt });
  }
}

export function noteSwarmMetadata(timing, trace, files, now = () => performance.now()) {
  const endedAt = now();
  if (timing.metadataWaitStartedAt !== null) {
    const startedAt = timing.metadataWaitStartedAt;
    timing.metadataWaitStartedAt = null;
    trace("W4", "end", { startedAt, endedAt, durationMs: endedAt - startedAt,
      outcome: "available", files });
  } else {
    trace("W4", "event", { outcome: "available", files });
  }
}

/** One trace-only observer for the concrete torrent used by this acquisition. */
export function openingSwarm(torrent, options) {
  const { openingTrace, openingContext, openingCurrent, openingDemands } = options;
  if (!openingTrace) return null;
  const { stream } = openingTrace;
  const resource = options.openingResource ?? crypto.randomUUID();
  const current = () => !torrent.destroyed && openingCurrent?.() !== false;
  const op = row => ({ row, op: crypto.randomUUID(), resource });
  const note = (fields, phase, extra = {}) => stream.write("opening-op", { ...fields, phase, ...extra });
  const work = (fields, unit, provenance, extra) => stream.write("opening-work", { ...fields, unit, provenance, ...extra });

  // Physical facts have their own operation and clock. A logical waiter is
  // attached only at an observed edge while it belongs to this acquisition.
  function linksFor(fields) {
    const edges = new Map();
    const detach = key => {
      const link = edges.get(key);
      if (!edges.delete(key)) return;
      stream.write("opening-link", { ...link, phase: "detach" });
    };
    let detaches = openingDemands && swarmLinksByDemandSnapshot.get(openingDemands);
    if (openingDemands && !detaches) swarmLinksByDemandSnapshot.set(openingDemands, detaches = new Set());
    detaches?.add(detach);
    return {
      observe(state, reason) {
        const scopes = openingDemands ? openingDemands() : openingContext ? [openingContext] : [];
        const live = new Map(scopes.map(context => [openingScopeKey(context), context]));
        for (const key of edges.keys()) if (!live.has(key)) detach(key);
        for (const [key, context] of live) {
          if (edges.has(key)) continue;
          const exact = openingScope(context);
          const link = { ...fields, ...exact, edge: crypto.randomUUID() };
          edges.set(key, link);
          stream.write("opening-link", { ...link, phase: "attach" });
          if (state) stream.write("opening-state", { ...fields, ...exact, state, reason });
        }
      },
      finish(phase) {
        if (phase) for (const link of edges.values()) stream.write("opening-link", { ...link, phase });
        edges.clear();
        detaches?.delete(detach);
      }
    };
  }

  function wait(row, reason) {
    const fields = op(row);
    note(fields, "demand", { role: "external", reason });
    const links = linksFor(fields);
    links.observe("blocked", reason);
    return { fields, links };
  }

  let firstWire;
  let metadata;
  let readyRecorded = false;
  function arrivedMetadata(retained) {
    if (!current() || !torrent.metadata || !Array.isArray(torrent.files) || torrent.files.length === 0 || !metadata) return;
    const { fields, links } = metadata;
    metadata = null;
    links.observe();
    if (retained) stream.write("opening-cache", { ...fields, kind: "metadata", cache: "hit", proof: "metadata-accepted" });
    work(fields, "files", "measured", { total: torrent.files.length, done: torrent.files.length, remaining: 0 });
    note(fields, "end", { outcome: "success", mark: "metadata-ready", ...(retained ? { reason: "already-held" } : {}) });
    links.finish(retained ? "retain" : "satisfy");
  }
  if (current()) {
    if (torrent.wires?.length > 0) {
      const fields = op("W3");
      note(fields, "milestone", { reason: "already-held" });
      const links = linksFor(fields);
      links.observe("unknown", "no-snapshot");
      links.finish();
    } else {
      firstWire = wait("W3", "first-peer-pending");
      work(firstWire.fields, "operations", "unavailable", { reason: "first-peer-pending" });
    }
    if (torrent.metadata && torrent.files?.length) {
      const fields = op("W4");
      metadata = { fields, links: linksFor(fields) };
      arrivedMetadata(true);
    } else {
      metadata = wait("W4", "metadata-pending");
    }
  }

  return {
    call(row) {
      if (!current()) return null;
      const fields = op(row);
      note(fields, "start", { statement: row === "W2" ? "discovery" : "store" });
      const links = row === "W2" ? linksFor(fields) : null;
      links?.observe();
      return (outcome, reason) => {
        if (!current()) return;
        links?.observe();
        note(fields, "end", { outcome, ...(reason ? { reason } : {}) });
        links?.finish(outcome === "success" ? "satisfy" : null);
      };
    },
    wire() {
      if (!current() || !firstWire) return;
      const { fields, links } = firstWire;
      firstWire = null;
      links.observe();
      note(fields, "end", { outcome: "success", mark: "wire-first" });
      links.finish("satisfy");
      if (!torrent.metadata) metadata?.links.observe("blocked", "metadata-pending");
    },
    metadata: () => arrivedMetadata(false),
    ready() {
      if (!current() || readyRecorded) return;
      readyRecorded = true;
      // The event proves the store made its handle ready, not a byte or a peer.
      note(op("W6"), "milestone", { mark: "store-ready" });
    },
    skipVerification() {
      if (!current()) return;
      const fields = op("W5");
      work(fields, "pieces", "inapplicable", { reason: "skipped-native" });
      const links = linksFor(fields);
      links.observe("inapplicable", "skipped-native");
      links.finish();
    },
    verification() {
      if (!current()) return null;
      const outer = op("W5");
      note(outer, "start", { statement: "verify" });
      work(outer, "pieces", "unavailable", { reason: "workload-unknown" });
      const outerLinks = linksFor(outer);
      outerLinks.observe();
      let closed = false;
      return {
        batch(total) {
          if (!current() || closed) return null;
          const fields = op("W5");
          const links = linksFor(fields);
          let done = 0;
          let ended = false;
          const sample = () => {
            links.observe();
            work(fields, "pieces", "measured", { done, total, remaining: total - done, reason: "mixed-service" });
          };
          note(fields, "dispatch", { statement: "verify", predecessor: outer.op });
          if (total) sample();
          else {
            work(fields, "pieces", "inapplicable", { reason: "no-change" });
            links.observe("inapplicable", "no-change");
          }
          return {
            checked(error) {
              if (error || ended || !current() || done >= total) return;
              done++;
              // Report literal counts without one log per piece on a large source.
              if (done <= 8 || Number.isInteger(Math.log2(done)) || done === total) sample();
            },
            end(error) {
              if (ended) return;
              ended = true;
              if (!current()) return;
              if (total && done < total) sample();
              else links.observe();
              note(fields, "end", { outcome: error ? "failed" : total ? "success" : "no-change" });
              links.finish(!error && total ? "satisfy" : null);
            }
          };
        },
        end(error) {
          if (closed) return;
          closed = true;
          if (!current()) return;
          outerLinks.observe();
          note(outer, "end", { outcome: error ? "failed" : "success" });
          outerLinks.finish(error ? null : "satisfy");
        }
      };
    }
  };
}

import { isOpeningId } from "../../../contract/envelope.js";
import { pieceEnd, pieceStart } from "../demand/pieces.js";
import { observedSwarmSelections, observeSwarmSelectionCollection } from "./WebTorrentTailRepeatAdapter.js";

const observations = new WeakMap();
const observedTorrents = new WeakMap();
const MAX_DEMANDS = 512;
const MAX_RANGES = 512;
export const isReadableLocation = location => ["memory", "disk", "whole-file"].includes(location);

/** A synchronous map application owns the register changes made inside it. */
export function applyObservedMap(register, work, apply, projection) {
  const observation = observations.get(register);
  if (!observation || !work) return apply();
  const previous = observation.map;
  observation.map = work;
  try {
    if (projection) observation.project(projection, work);
    return apply();
  } finally { observation.map = previous; }
}

/** Link a physical operation to the windows that intersect the actual bytes. */
export function linkDownloadDemands(torrent, work, piece, from, to) {
  const offset = pieceStart(piece, torrent.pieceLength);
  const observation = observedTorrents.get(torrent);
  observation?.intersections(work, offset + from, offset + to);
  observation?.selectionAtDispatch?.(work, piece);
}

export function linkFileDemands(torrent, work, file) {
  if (file) observedTorrents.get(torrent)?.intersections(work, file.offset, file.offset + file.length);
}

/** The register owns a window until replacement or withdrawal, even across map revisions. */
export function observeDownloadWork(torrent, { register, selection }, start, source, merged = () => false,
  now = () => performance.now()) {
  const previous = observedTorrents.get(torrent);
  if (previous && previous.source === source && !previous.missed && !previous.paused) return;
  const observation = { source, missed: false, paused: false };
  observations.set(register, observation);
  observedTorrents.set(torrent, observation);
  const demands = new Map();
  const projected = new Map();
  let markedGap = false;
  const begin = resource => {
    if (observation.paused) return;
    const work = start("W7", resource);
    if (!work) observation.missed = true;
    else if (!markedGap && previous && (previous.missed || previous.paused)) {
      markedGap = true;
      work.gap?.();
    }
    return work;
  };
  const edge = (work, window, added, demand, registerOwned = true) => {
    work.range(added ? "demand-add" : "demand-remove", "file", window.fileIndex,
      window.byteStart, window.byteEnd + 1, { demand });
    if (registerOwned) work.link("resource", `revision-${register.revision}`);
  };
  register.observeWindow = (window, added) => {
    // A merged scheduler instruction is not a consumer. Exact playback
    // purposes arrive separately; the register still owns genuine readers.
    if (merged(window)) return;
    if (!added && !demands.has(window)) return;
    const work = begin("priority-map");
    if (!work) return;
    work.relate("envelope", observation.map);
    if (added) {
      if (demands.size >= MAX_DEMANDS) work.gap?.("capacity");
      else {
        const demand = crypto.randomUUID();
        demands.set(window, { demand, job: work.job, owner: work.owner, source: work.source });
        edge(work, window, true, demand);
      }
    } else {
      const prior = demands.get(window);
      demands.delete(window);
      edge(work, window, false, prior.demand);
    }
    work.end();
  };

  observation.project = ({ fileIndex, purposes }, map) => {
    const file = torrent.files[fileIndex];
    if (!file) return;
    const old = projected.get(fileIndex) ?? new Map();
    const next = new Map();
    if (Array.isArray(purposes) && purposes.length <= MAX_DEMANDS) {
      for (const purpose of purposes) {
        if (!isOpeningId(purpose?.job) || !isOpeningId(purpose.owner) || !Array.isArray(purpose.ranges) ||
            purpose.ranges.length > MAX_RANGES) {
          map.gap?.("invalid-context");
          continue;
        }
        for (const range of purpose.ranges) {
          const { from, to } = range ?? {};
          if (!Number.isSafeInteger(from) || !Number.isSafeInteger(to) || from < 0 || from >= to || from >= file.length) continue;
          const byteEnd = Math.min(file.length, to) - 1;
          const key = JSON.stringify([purpose.owner, purpose.job, from, byteEnd]);
          if (next.has(key)) continue;
          if (next.size >= MAX_RANGES) {
            map.gap?.("capacity");
            break;
          }
          const kept = old.get(key);
          if (kept) next.set(key, kept);
          else {
            const work = begin("priority-map");
            if (!work) continue;
            const entry = { fileIndex, byteStart: from, byteEnd, demand: crypto.randomUUID(), job: work.job, owner: work.owner, source: work.source };
            work.relate("envelope", map);
            work.relate("envelope", purpose);
            edge(work, entry, true, entry.demand, false);
            work.end();
            next.set(key, entry);
          }
        }
      }
    } else if (purposes !== undefined) map.gap?.("invalid-context");
    // A map without the evidence sidecar cannot prove the old purposes live.
    // Likewise, an empty list is an observed withdrawal, not a lost sample.
    if (purposes === undefined) map.gap?.();
    for (const [key, prior] of old) {
      if (next.has(key)) continue;
      const work = begin("priority-map");
      if (!work) continue;
      work.relate("envelope", map);
      work.relate("envelope", prior);
      edge(work, prior, false, prior.demand, false);
      work.end();
    }
    if (next.size) projected.set(fileIndex, next);
    else projected.delete(fileIndex);
  };

  observation.intersections = (work, first, past) => {
    const intersects = (window, proof) => {
      const file = torrent.files[window.fileIndex];
      if (proof.source === work.source && file && file.offset + window.byteStart < past && file.offset + window.byteEnd >= first) {
        work.relate("envelope", proof);
      }
    };
    for (const [window, proof] of demands) intersects(window, proof);
    for (const file of projected.values()) for (const entry of file.values()) intersects(entry, entry);
  };

  for (const window of register.windows()) register.observeWindow(window, true);
  const stateSelection = (work, from, to, phase) => {
    const first = pieceStart(from, torrent.pieceLength);
    const past = pieceEnd(to, torrent.pieceLength);
    observation.intersections(work, first, past);
    for (const [index, file] of torrent.files.entries()) {
      const begin = Math.max(first - file.offset, 0);
      const end = Math.min(past - file.offset, file.length);
      if (begin < end) work.range(phase, "file", index, begin, end);
    }
  };
  const beginSelection = () => {
    const work = begin("swarm");
    if (!work) return;
    work.relate("envelope", observation.map);
    work.link("resource", `revision-${register.revision}`);
    return work;
  };
  selection.observeSelection = (from, to, phase = "selected") => {
    const work = beginSelection();
    if (!work) return;
    stateSelection(work, from, to, phase);
    work.end();
  };

  let known = source && observedSwarmSelections(torrent);
  let watching;
  const watchSelection = (work, sampleStart) => {
    const previous = watching;
    let uncertain = false;
    const job = () => (work ??= beginSelection());
    const observe = piece => {
      if (observation.paused || observedTorrents.get(torrent) !== observation) return;
      const current = observedSwarmSelections(torrent);
      if (current) {
        const removed = subtractSelections(known || [], current);
        const added = subtractSelections(current, known || []);
        known = current;
        if (removed.length || added.length) {
          const owner = job();
          if (owner) {
            for (const [from, to] of removed) stateSelection(owner, from, to, "deselected");
            for (const [from, to] of added) stateSelection(owner, from, to, "selected");
          }
        }
      }
      // The native list may not be inspectable, even during a synchronous
      // ask. The request alone cannot prove that a selection was in force.
      if (!current || piece !== undefined && !current.some(([from, to]) => piece >= from && piece <= to)) {
        if (!uncertain) {
          uncertain = true;
          const owner = job();
          owner?.gap?.("unavailable");
          owner?.observation("availability", { sampleStart, reason: "not-observed" });
        }
      } else uncertain = false;
    };
    watching = { observe, work: () => work };
    return (applied = true) => {
      try { observe(); }
      finally {
        watching = previous;
        work?.end(applied ? "success" : "failed");
      }
    };
  };
  selection.observeSelectionChange = () => {
    const work = beginSelection();
    if (work) return watchSelection(work, work.started);
  };
  observation.selectionAtDispatch = (work, piece) => {
    if (!watching || work.source !== source) return;
    try {
      watching.observe(piece);
      work.relate("envelope", watching.work());
    } catch { /* Observation must not interrupt a native request. */ }
  };
  if (source) {
    if (known) for (const [from, to] of known) selection.observeSelection(from, to);
    else {
      const work = beginSelection();
      work?.gap?.("unavailable");
      work?.observation("availability", { reason: "not-observed" });
      work?.end();
    }
    observeSwarmSelectionCollection(torrent, () => {
      if (!observation.paused) return watchSelection(undefined, now());
    });
  }
  if (source && !markedGap && previous && (previous.missed || previous.paused)) {
    begin("swarm")?.end();
  }
}

/** Difference of two ordered unions of inclusive piece ranges. */
function subtractSelections(ranges, excluded) {
  const remaining = [];
  let index = 0;
  for (const [from, to] of ranges) {
    let first = from;
    while (index < excluded.length && excluded[index][1] < first) index++;
    while (index < excluded.length && excluded[index][0] <= to) {
      const [start, end] = excluded[index];
      if (start > first) remaining.push([first, start - 1]);
      first = Math.max(first, end + 1);
      if (first > to) break;
      index++;
    }
    if (first <= to) remaining.push([first, to]);
  }
  return remaining;
}

export function observeMapProjection(torrent, work, projection) {
  observedTorrents.get(torrent)?.project(projection, work);
}

export function pauseDownloadWork(torrent) {
  const observation = observedTorrents.get(torrent);
  if (observation) observation.paused = true;
}

/** Capture the store's own byte spans. File statistics are not a download interval. */
export function observeStats(work, revision, file, stats, forecast, supply, capture = {}) {
  if (!work) return;
  if (Number.isSafeInteger(file)) work.link("file", file);
  work.link("resource", `capture-${revision}`);
  const sampleEnd = work.now();
  const quantity = (unit, done, total, provenance) => work.write("quantity", {
    unit, total, done, remaining: total - done, provenance, activeMs: 0, sampleStart: sampleEnd, sampleEnd
  });
  const residence = capture.residence ?? stats?.residence;
  let ready = false;
  if (residence) {
    let held = 0;
    let emitted = 0;
    for (const { start, end, location } of residence) {
      if (!isReadableLocation(location)) continue;
      held += end - start;
      if (++emitted <= MAX_RANGES) work.range("readable", "file", file, start, end);
      else if (emitted === MAX_RANGES + 1) work.gap?.("capacity");
    }
    quantity("bytes", held, stats.fileLength, "measured");
    ready = held === stats.fileLength;
  } else if (Number.isSafeInteger(stats?.whole)) {
    if (stats.whole > 0) work.range("readable", "file", file, 0, stats.whole);
    quantity("bytes", stats.whole, stats.whole, "measured");
    ready = true;
  }
  const bracket = { sampleStart: capture.forecastStart ?? work.started, sampleEnd: capture.forecastEnd ?? sampleEnd };
  let observed = 0;
  if (forecast && capture.forecastRequested) for (const { from, to, availableAt } of capture.forecastRanges ?? []) {
    if (!Number.isFinite(availableAt) || availableAt < 0 || !Number.isSafeInteger(file) || file < 0 ||
        !Number.isSafeInteger(from) || !Number.isSafeInteger(to) || from < 0 || to <= from || to > stats?.fileLength) continue;
    if (++observed > MAX_RANGES) {
      work.gap?.("capacity");
      break;
    }
    work.range("arrival-projected", "file", file, from, to, { availableAt });
  }
  if (observed > 0) {
    work.write("work-service", { kind: "availability", resource: "file-stats", sample: crypto.randomUUID(),
      provenance: "projected", ...bracket, ...(Number.isFinite(capture.forecastAgeMs) && capture.forecastAgeMs >= 0
        ? { ageMs: capture.forecastAgeMs } : {}) });
  } else if (capture.forecastRequested && !ready) work.service("availability", { ...bracket, reason: "unavailable" });
  else work.write("work-service", { kind: "availability", resource: "file-stats", sample: crypto.randomUUID(),
    provenance: "inapplicable", ...bracket });
  if (supply) {
    quantity("samples", supply.samples, supply.samples, "measured");
    quantity("seconds", supply.worstWaitSec, supply.worstWaitSec, "measured");
  }
  // The instantaneous speed in FILE_STATS exposes no start of measurement.
  work.service("download", { reason: "not-measured" });
  work.end(stats ? "success" : "failed");
}
